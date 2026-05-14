/* PuccioQuiz backend (Express)
   - Serve le pagine statiche (test.html, ruota.html, perso.html, GDPR.html)
   - Espone API usate dal frontend sotto /api/*
*/

const path = require("path");
const crypto = require("crypto");

const express = require("express");
const cors = require("cors");
require("dotenv").config();

const { createClient } = require("@supabase/supabase-js");

const PORT = Number(process.env.PORT || 3000);
const PRIZE_VALIDITY_DAYS = Number(process.env.PRIZE_VALIDITY_DAYS || 90);

const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim();
const SUPABASE_SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

const EMAIL_ENCRYPTION_KEY_HEX = (process.env.EMAIL_ENCRYPTION_KEY || "").trim();
const EMAIL_FINGERPRINT_PEPPER = (process.env.EMAIL_FINGERPRINT_PEPPER || "").trim();

const RESEND_API_KEY = (process.env.RESEND_API_KEY || "").trim();
const FROM_EMAIL = (process.env.FROM_EMAIL || "").trim();

function missingEnvVars() {
  const required = [];
  const email = [];

  if (store?.mode === "supabase") {
    if (!EMAIL_FINGERPRINT_PEPPER) required.push("EMAIL_FINGERPRINT_PEPPER");
    if (!EMAIL_ENCRYPTION_KEY_HEX) required.push("EMAIL_ENCRYPTION_KEY");
    // NOTA: SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY sono già impliciti dal mode=supabase
  }

  // Necessari solo per invio token via email
  if (!RESEND_API_KEY) email.push("RESEND_API_KEY");
  if (!FROM_EMAIL) email.push("FROM_EMAIL");

  return { required, email };
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function requireEnv(name, value) {
  if (!value) {
    throw new Error(`Missing env var: ${name}`);
  }
}

function emailFingerprint(email) {
  requireEnv("EMAIL_FINGERPRINT_PEPPER", EMAIL_FINGERPRINT_PEPPER);
  return crypto
    .createHmac("sha256", EMAIL_FINGERPRINT_PEPPER)
    .update(normalizeEmail(email))
    .digest("hex");
}

function encryptEmail(email) {
  requireEnv("EMAIL_ENCRYPTION_KEY", EMAIL_ENCRYPTION_KEY_HEX);
  const key = Buffer.from(EMAIL_ENCRYPTION_KEY_HEX, "hex");
  if (key.length !== 32) throw new Error("EMAIL_ENCRYPTION_KEY deve essere 32 bytes (64 hex).");

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(normalizeEmail(email), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    email_enc: ciphertext.toString("base64"),
    email_iv: iv.toString("base64"),
    email_tag: tag.toString("base64"),
  };
}

function makeToken() {
  // 8 char alfanumerico (maiuscolo) - facile da comunicare
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // evita 0/O/1/I
  const bytes = crypto.randomBytes(8);
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

function validUntilIso(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

async function sendWinnerEmail({ to, prizeName, token, prizeValidUntil }) {
  if (!RESEND_API_KEY || !FROM_EMAIL) {
    // Se non configurato, consideriamo l'invio "saltato" (ma NON esponiamo token al client).
    throw new Error("Resend non configurato: imposta RESEND_API_KEY e FROM_EMAIL nel .env");
  }

  const untilIt = prizeValidUntil ? new Date(prizeValidUntil).toLocaleString("it-IT") : "";
  const subject = "Il tuo token premio — PuccioQuiz";
  const text =
    `Complimenti! Hai vinto: ${prizeName}\n\n` +
    `Il tuo token da riscattare è: ${token}\n` +
    (untilIt ? `Valido fino al: ${untilIt}\n` : "") +
    `\nMostra questo token in negozio per riscattare il premio.`;

  const html =
    `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;line-height:1.45">` +
    `<h2 style="margin:0 0 12px 0">Complimenti! Hai vinto: <span style="color:#b3002d">${escapeHtml(
      prizeName
    )}</span></h2>` +
    `<p style="margin:0 0 12px 0">Ecco il tuo token da riscattare in negozio:</p>` +
    `<div style="font-size:22px;letter-spacing:3px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:12px 14px;border:1px dashed #d4af37;border-radius:10px;display:inline-block;background:#111;color:#d4af37">${escapeHtml(
      token
    )}</div>` +
    (untilIt
      ? `<p style="margin:12px 0 0 0;color:#666">Valido fino al: <strong>${escapeHtml(untilIt)}</strong></p>`
      : "") +
    `<p style="margin:16px 0 0 0;color:#666">Conserva questa email e mostra il token alla cassa.</p>` +
    `</div>`;

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: FROM_EMAIL,
      to: [to],
      subject,
      text,
      html,
    }),
  });

  if (!r.ok) {
    const body = await r.text().catch(() => "");
    const err = new Error(`Resend error: HTTP ${r.status} ${body}`.slice(0, 600));
    err.httpStatus = r.status;
    throw err;
  }
}

function isValidEmail(email) {
  // Validazione leggera (lato server): il browser fa già check HTML5
  const e = normalizeEmail(email);
  return e.length >= 5 && e.length <= 254 && e.includes("@");
}

function okJson(res, payload) {
  res.setHeader("Cache-Control", "no-store");
  res.json(payload);
}

function supabaseFriendlyError(err) {
  // Path non valido: quasi sempre SUPABASE_URL include /rest/v1 oppure non è il "Project URL"
  if (err && err.code === "PGRST125") {
    return (
      "Supabase: URL non valido (PGRST125). Verifica che SUPABASE_URL sia ESATTAMENTE il \"Project URL\" " +
      "(tipo https://xxxx.supabase.co) e NON includa /rest/v1, /auth/v1 o altri path."
    );
  }

  // Errore tipico quando la tabella non esiste o la cache non è aggiornata
  if (
    err &&
    (err.code === "PGRST205" ||
      (typeof err.message === "string" && err.message.includes("schema cache") && err.message.includes("quiz_entries")))
  ) {
    return "Supabase non è pronto: tabella public.quiz_entries non trovata. Esegui lo schema SQL nel Supabase SQL Editor e riprova (potrebbe volerci 1-2 minuti per aggiornare la cache).";
  }
  // Errore tipico quando lo schema public non è esposto da PostgREST
  if (
    err &&
    (err.code === "PGRST106" ||
      (typeof err.hint === "string" && err.hint.includes("Only the following schemas are exposed")))
  ) {
    return "Supabase: lo schema 'public' non è esposto alle API. In Supabase vai su Project Settings → API → 'Exposed schemas' e aggiungi 'public', salva e attendi 1-2 minuti.";
  }

  // Fallback: se è un errore PostgREST, mostriamo il messaggio (non contiene segreti)
  if (err && typeof err.code === "string" && err.code.startsWith("PGRST") && typeof err.message === "string") {
    return `Supabase: ${err.code} — ${err.message}`;
  }

  return null;
}

function configFriendlyError(err) {
  const msg = err && typeof err.message === "string" ? err.message : "";

  if (msg.startsWith("Missing env var: ")) {
    const key = msg.replace("Missing env var: ", "").trim();
    return `Configurazione server incompleta: manca la variabile d'ambiente ${key}.`;
  }

  if (msg.includes("EMAIL_ENCRYPTION_KEY deve essere 32 bytes")) {
    return "EMAIL_ENCRYPTION_KEY non valida: deve essere lunga 64 caratteri esadecimali (32 bytes). Rigenerala e aggiornala su Render.";
  }

  // Errori tipici quando si usa per sbaglio la ANON key invece della SERVICE ROLE
  if (
    /Invalid API key|Invalid JWT|JWT|Unauthorized/i.test(msg) ||
    /permission denied|row level security|violates row-level security/i.test(msg)
  ) {
    return (
      "Supabase: credenziali non valide o insufficienti. Assicurati di usare SUPABASE_SERVICE_ROLE_KEY (chiave service_role) " +
      "e che SUPABASE_URL sia corretto."
    );
  }

  return null;
}

// ---- Storage adapter (Supabase se configurato, altrimenti memoria per dev) ----

function createStore() {
  const canUseSupabase = SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY;

  if (canUseSupabase) {
    // Non blocchiamo l'avvio, ma logghiamo: queste variabili sono necessarie per usare davvero Supabase.
    if (!EMAIL_FINGERPRINT_PEPPER) {
      console.warn("[puccioquiz] Config incompleta: manca EMAIL_FINGERPRINT_PEPPER (necessaria per /api/*).");
    }
    if (!EMAIL_ENCRYPTION_KEY_HEX) {
      console.warn("[puccioquiz] Config incompleta: manca EMAIL_ENCRYPTION_KEY (necessaria per cifrare email su Supabase).");
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });
    // Allineato allo schema: public.quiz_entries
    const TABLE = "quiz_entries";

    // Sanity check non bloccante (utile nei log Render se Supabase è configurato male)
    (async () => {
      try {
        const { error } = await supabase.from(TABLE).select("id").limit(1);
        if (error) {
          console.error("[puccioquiz] Supabase sanity check failed", {
            code: error.code,
            message: error.message,
            details: error.details,
            hint: error.hint,
          });
        }
      } catch (e) {
        console.error("[puccioquiz] Supabase sanity check threw", e);
      }
    })();

    return {
      mode: "supabase",
      async getByFingerprint(fp) {
        const { data, error } = await supabase
          .from(TABLE)
          .select("id,email_fingerprint,test_passed,wheel_done,prize_name,token,prize_valid_until,created_at")
          .eq("email_fingerprint", fp)
          .maybeSingle();
        if (error) throw error;
        if (!data) return null;
        return data;
      },
      async insertParticipation(p) {
        const { error } = await supabase.from(TABLE).insert(p);
        if (error) throw error;
      },
      async setSpinResult(fp, update) {
        const { data, error } = await supabase
          .from(TABLE)
          .update({ ...update, wheel_done: true })
          .eq("email_fingerprint", fp)
          .select("id,email_fingerprint,test_passed,wheel_done,prize_name,token,prize_valid_until")
          .maybeSingle();
        if (error) throw error;
        if (!data) return null;
        return data;
      },
    };
  }

  // Fallback in-memory (non persistente): utile per provare l’interfaccia senza Supabase.
  const mem = new Map(); // fp -> record
  return {
    mode: "memory",
    async getByFingerprint(fp) {
      return mem.get(fp) || null;
    },
    async insertParticipation(p) {
      mem.set(p.email_fingerprint, {
        id: p.email_fingerprint,
        email_fingerprint: p.email_fingerprint,
        test_passed: p.test_passed,
        wheel_done: p.wheel_done,
        prize_name: null,
        token: null,
        prize_valid_until: null,
        created_at: p.created_at || new Date().toISOString(),
      });
    },
    async setSpinResult(fp, update) {
      const cur = mem.get(fp);
      if (!cur) return null;
      const next = { ...cur, ...update };
      mem.set(fp, next);
      return next;
    },
  };
}

const store = createStore();

// ---- Express app ----

const app = express();
app.disable("x-powered-by");
app.use(cors({ origin: true }));
app.use(express.json({ limit: "128kb" }));

// Serve i file statici dal root progetto
app.use(express.static(path.join(__dirname, ".."), { extensions: ["html"] }));

app.get("/api/health", (req, res) => {
  okJson(res, {
    ok: true,
    service: "puccioquiz-backend",
    mode: store.mode,
    missingEnv: missingEnvVars(),
  });
});

app.post("/api/quiz-finish", async (req, res) => {
  try {
    const { email, testPassed, q10Values } = req.body || {};
    if (!isValidEmail(email)) return res.status(400).json({ error: "Email non valida." });

    // Se manca la config sicurezza, fermiamo (per evitare di salvare email in chiaro “per sbaglio”)
    if (store.mode === "supabase") {
      requireEnv("EMAIL_ENCRYPTION_KEY", EMAIL_ENCRYPTION_KEY_HEX);
      requireEnv("EMAIL_FINGERPRINT_PEPPER", EMAIL_FINGERPRINT_PEPPER);
    }

    // In modalità memory (dev senza Supabase) non richiediamo pepper: usiamo direttamente l'email normalizzata.
    const fp = store.mode === "supabase" ? emailFingerprint(email) : normalizeEmail(email);
    const existing = await store.getByFingerprint(fp);
    if (existing) return res.status(409).json({ error: "Hai già completato il quiz con questa email." });

    const enc =
      store.mode === "supabase" ? encryptEmail(email) : { email_enc: null, email_iv: null, email_tag: null };
    const createdAt = new Date().toISOString();

    // Allineamento schema "quiz_entries":
    // - email_enc, email_iv, email_tag: colonne separate (non JSON)
    // - test_passed: boolean
    // - q10_values: jsonb
    // - ip_address: opzionale
    await store.insertParticipation({
      email_fingerprint: fp,
      email_enc: enc.email_enc,
      email_iv: enc.email_iv,
      email_tag: enc.email_tag,
      test_passed: testPassed,
      q10_values: Array.isArray(q10Values) ? q10Values : [],
      ip_address: req.headers["x-forwarded-for"] ? String(req.headers["x-forwarded-for"]).split(",")[0].trim() : req.ip,
      created_at: createdAt,
    });

    okJson(res, { ok: true });
  } catch (err) {
    console.error(err);
    const friendly = supabaseFriendlyError(err) || configFriendlyError(err);
    res.status(500).json({ error: friendly || "Errore server." });
  }
});

app.post("/api/participation-state", async (req, res) => {
  try {
    const { email } = req.body || {};
    if (!isValidEmail(email)) return res.status(400).json({ error: "Email non valida." });
    const fp = store.mode === "supabase" ? emailFingerprint(email) : normalizeEmail(email);
    const row = await store.getByFingerprint(fp);
    if (!row) return okJson(res, { exists: false });

    okJson(res, {
      exists: true,
      testPassed: Number(row.test_passed) === 1,
      wheelDone: !!row.wheel_done,
      prize_name: row.prize_name || null,
      prize_valid_until: row.prize_valid_until || null,
    });
  } catch (err) {
    console.error(err);
    const friendly = supabaseFriendlyError(err) || configFriendlyError(err);
    res.status(500).json({ error: friendly || "Errore server." });
  }
});

app.post("/api/spin-result", async (req, res) => {
  try {
    const { email, prizeName } = req.body || {};
    if (!isValidEmail(email)) return res.status(400).json({ error: "Email non valida." });
    const fp = store.mode === "supabase" ? emailFingerprint(email) : normalizeEmail(email);
    const row = await store.getByFingerprint(fp);
    if (!row) return res.status(404).json({ error: "Partecipazione non trovata." });
    if (Number(row.test_passed) !== 1) return res.status(403).json({ error: "Quiz non superato." });
    if (row.wheel_done) return res.status(409).json({ error: "Hai già girato la ruota con questa email." });

    const safePrize = String(prizeName || "").slice(0, 80);
    const token = makeToken();
    const until = validUntilIso(PRIZE_VALIDITY_DAYS);

    const updated = await store.setSpinResult(fp, {
      prize_name: safePrize,
      token: token,
      prize_valid_until: until,
    });

    if (!updated) return res.status(500).json({ error: "Impossibile salvare il risultato." });

    // Invia token SOLO via email (non lo esponiamo mai al browser)
    try {
      await sendWinnerEmail({ to: normalizeEmail(email), prizeName: safePrize, token, prizeValidUntil: until });
      okJson(res, { ok: true, prize_valid_until: until });
    } catch (mailErr) {
      console.error(mailErr);
      res.status(502).json({
        error: "Premio assegnato, ma invio email non riuscito. Usa il pulsante 'Reinvia email' oppure riprova tra poco.",
        prize_valid_until: until,
      });
    }
  } catch (err) {
    console.error(err);
    const friendly = supabaseFriendlyError(err) || configFriendlyError(err);
    res.status(500).json({ error: friendly || "Errore server." });
  }
});

app.post("/api/resend-token", async (req, res) => {
  try {
    const { email } = req.body || {};
    if (!isValidEmail(email)) return res.status(400).json({ error: "Email non valida." });
    const fp = store.mode === "supabase" ? emailFingerprint(email) : normalizeEmail(email);
    const row = await store.getByFingerprint(fp);
    if (!row) return res.status(404).json({ error: "Partecipazione non trovata." });
    if (!row.wheel_done || !row.token) return res.status(409).json({ error: "Nessun token da reinviare." });

    await sendWinnerEmail({
      to: normalizeEmail(email),
      prizeName: row.prize_name || "Premio",
      token: row.token,
      prizeValidUntil: row.prize_valid_until || null,
    });

    okJson(res, { ok: true });
  } catch (err) {
    console.error(err);
    const friendly = supabaseFriendlyError(err) || configFriendlyError(err);
    res.status(500).json({ error: friendly || "Invio email non riuscito." });
  }
});

// Fallback: apri il quiz
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "test.html"));
});

app.listen(PORT, () => {
  console.log(`[puccioquiz] server in ascolto su http://127.0.0.1:${PORT} (mode=${store.mode})`);
  if (store.mode === "memory") {
    console.log("[puccioquiz] Nota: Supabase non configurato. I dati NON saranno persistenti.");
  }
});
