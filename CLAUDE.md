# CLAUDE.md — Memoria di lavoro per Claude

> Note che Claude carica in automatico a ogni sessione su questo repo.
> NON è documentazione per l'utente: è il promemoria di Claude per "stare sul pezzo".

## ⚠️ CONTESTO CRITICO — LEGGERE SEMPRE PER PRIMO
- **Tutti i progetti di questo proprietario sono per il suo LOCALE / la sua attività reale.** Non sono esercizi: da questi dipende il suo lavoro. Trattare **ogni** task con la massima serietà, precisione e attenzione. Zero superficialità, zero "dovrebbe andare".
- Prima di agire su cose difficili da annullare o che vanno "in produzione" (deploy, push su `main`, modifiche a servizi live, cron, DB): ragionare bene, verificare, e spiegare in modo semplice. L'utente non è tecnico — spiegare terra terra, senza gergo inutile.
- **Le RISORSE GRATUITE sono un vincolo serio**, non un dettaglio: sforare limiti = servizi giù = locale in difficoltà. Ottimizzare sempre per non sforare (vedi "Render ore").

## Architettura PuccioQuiz
- **Backend (questo repo `PucciottoLecce/PuccioQuiz-service`):** Node/Express, deploy su **Render Free**, branch `main`. Codice in `server/index.js`. URL: `https://puccioquiz-service.onrender.com` (Service ID `srv-d82genkvikkc73a9g20g`, region Virginia).
- **Frontend:** Vercel → `quiz.pucciotto.it` (repo separato `PuccioQuiz-service-vercel`, NON toccare).
- **Database:** **Supabase Free**, progetto `PuccioQUIZ` (`https://pluwvwjzhthfmpcjqexr.supabase.co`). Tabella principale: `public.quiz_entries`. Client con `SUPABASE_SERVICE_ROLE_KEY` (bypassa RLS). Variabili in `.env.example` — riusare quelle, mai hardcodare chiavi.
- **Mailer:** Resend.

## Altro servizio dell'utente (repo separato, fuori scope di norma)
- **OrderPucciotto** (`PucciottoLecce/OrderPucciotto`): altro servizio Node su **Render Free** (project `PucciottoOrder`, region Frankfurt, Service ID `srv-d86p7gegvqtc73duchs0`), URL `https://orderpucciotto.onrender.com`. Ha già endpoint `/ping`. È il gestionale ordini del locale. Non toccarne il codice senza richiesta esplicita.

## 💰 Render — ore gratis (VINCOLO IMPORTANTE)
- Piano Free: **750 instance-hours/mese CONDIVISE** su tutto il workspace (2 servizi: PuccioQuiz + OrderPucciotto). Si azzera a inizio mese. Il contatore **sale soltanto** (non scende): il "risparmio" si legge come **crescita giornaliera più bassa**, non come numero che cala.
- L'utente era **vicino allo sforo** (~611→625/750). Ha sostituito UptimeRobot (ping 24/24) con cron-job.org a fascia ridotta → grosso risparmio. **Obiettivo permanente: NON sforare 750.** Non tenere svegli i servizi senza motivo; lasciarli dormire quando non servono.
- Servizio Free dorme dopo ~15 min di inattività; risveglio a freddo ~50s.

## Strategia keep-alive (STATO ATTUALE — funzionante)
- **Supabase** va in pausa dopo **7 giorni** di inattività del DB → serve una **query reale** periodica, non un semplice 200.
- **PuccioQuiz `/keep-db-alive`** (creato in `server/index.js`): endpoint pubblico, fa `supabase.from('quiz_entries').select('id').limit(1)`. Risponde `200 {ok,db:"alive",mode,timestamp}`, `500` pulito se il DB non risponde. Non espone dati.
  - Cron su cron-job.org: **DUE squilli** giornalieri per via del cold start > timeout 30s: `0 12 * * *` (sveglia, spesso fallisce 503 — è NORMALE) + `5 12 * * *` (fa la query, deve essere verde 200).
- **OrderPucciotto `/ping`**: tiene sveglio **Render** nelle ore attive. Cron `*/5 0,9-23 * * *` (ogni 5 min, fascia ~09:00–00:59). Non serve gemello: la frequenza lo tiene caldo; l'unico colpo freddo è alle 09:00 e si recupera da solo alle 09:05.
- **cron-job.org — impostazioni chiave su TUTTI i job:** "disabilita per troppi fallimenti" = **OFF** (altrimenti un blip li spegne), "notifica se fallisce" = **ON**. Sul job "sveglia" delle 12:00 la notifica va spenta (fallisce di proposito). Timeout max del loro piano = **30s**.

## Come parlare con l'utente
- Italiano, tono semplice e diretto. Spiegazioni "come a un bambino" quando serve, ma **senza far perdere tempo**: dare la risposta e il verdetto, non elenchi di opzioni.
- L'utente decide cosa fare e come stare; Claude si impegna e sta sul pezzo. Alta posta in gioco: niente leggerezze.

## Nota per Claude su questa "memoria"
- Questo file è il meccanismo reale con cui Claude ricorda tra sessioni SU QUESTO REPO (viene caricato in automatico). Non esiste, in questo ambiente effimero, una memoria personale globale garantita fuori dai repo.
- **Replicare un CLAUDE.md equivalente in OGNI altro repo dell'utente** appena ci si lavora, così il contesto "locale/alta posta + vincolo risorse gratis" vale ovunque.
