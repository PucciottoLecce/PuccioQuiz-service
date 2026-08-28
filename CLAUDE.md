# CLAUDE.md — Memoria di lavoro per Claude

> Caricato in automatico a ogni sessione su questo repo. Promemoria per Claude, non doc per l'utente.

## Contesto (leggere sempre)
- **Tutti i progetti dell'utente sono per il suo LOCALE / attività reale → alta posta in gioco.** Massima serietà e precisione su ogni task. Prima di deploy/push su `main`/modifiche a servizi live/cron/DB: verificare e spiegare semplice (utente non tecnico, italiano, risposta secca).
- **Vincolo forte: risorse gratuite.** Render Free = **750 ore/mese CONDIVISE** tra i 2 servizi. Non sforare mai. Il contatore sale solo; risparmio = crescita giornaliera più bassa. Lasciar dormire i servizi quando non servono.

## Architettura PuccioQuiz
- Backend (questo repo): Node/Express su **Render Free**, branch `main`, `server/index.js` → `puccioquiz-service.onrender.com`.
- Frontend: Vercel `quiz.pucciotto.it` (repo `PuccioQuiz-service-vercel`, non toccare).
- DB: **Supabase Free** (progetto PuccioQUIZ), tabella `public.quiz_entries`, chiavi in `.env.example` (mai hardcodare).
- Altro servizio: **OrderPucciotto** (repo/Render separati) → `orderpucciotto.onrender.com`, gestionale ordini, ha già `/ping`.

## Keep-alive (stato attuale, funzionante)
- Supabase va in pausa dopo 7 giorni senza query → serve una query VERA periodica.
- **PuccioQuiz `/keep-db-alive`**: fa `select id from quiz_entries limit 1`. Cron cron-job.org **doppio**: `0 12 * * *` (sveglia, spesso 503 = normale) + `5 12 * * *` (fa la query, deve essere verde).
- **OrderPucciotto `/ping`**: tiene sveglio Render, cron `*/5 0,9-23 * * *` (no gemello: la frequenza lo tiene caldo).
- Su tutti i job cron-job.org: "disabilita per troppi fallimenti" **OFF**, "notifica se fallisce" **ON** (spenta sul job sveglia delle 12:00). Timeout max del piano = 30s; cold start Render ~50s.

## Nota
Questo file è come Claude ricorda tra sessioni SU QUESTO repo. Replicare un CLAUDE.md simile negli altri repo dell'utente quando ci si lavora.
