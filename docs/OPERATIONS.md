# Operazioni, Deploy, Firebase & Troubleshooting

## 1. Ambiente Test vs Produzione (Vercel)

- **Produzione (`main`):** Vercel esegue `npm run build` e pubblica **`dist/`** (`outputDirectory: "dist"` in `vercel.json`).
- **Preview:** ogni push su branch diverso da `main` genera una preview URL Vercel automatica.
- **`.vercelignore`:** esclude segreti, backup, test, Android, patch e docs, ma **mantiene** `package.json`, `vite.config.js`, `build-config.js`, `sync-dist.js` (necessari nel container di build e non pubblicati perché `outputDirectory` è `dist`).
- **Header sicurezza:** CSP con `frame-ancestors 'self'`, `form-action 'self'`, HSTS (`max-age=31536000; includeSubDomains`), `Cache-Control: no-store` su `/api/*`, `must-revalidate` su `/config.js`.

## 2. Firestore: Regole, Indici & Protezione Quota Gratuita (50k letture/g)

- **Regole:** `firestore.rules` (default deny, `isVerifiedNonAnon()`, RBAC `isStaff()` / `isAdmin()` / `isLinkedScout()`, `configuration` write solo admin, `auditLogs` append-only).
- **Indici compositi principali:**
  - `activities`: `data` ASC
  - `presences`: `(esploratoreId ASC, attivitaId ASC)`, `(attivitaId ASC, stato ASC)`, `(attivitaId ASC, pagato ASC)`
  - `scouts`: `(nome ASC, cognome ASC)`
  - `auditLogs`: `timestamp` DESC, `(userId ASC, timestamp DESC)`
  - `activity-templates`: `(userId ASC, name ASC)`
- **Ottimizzazioni quota attiva:**
  - `api/_security.js`: `ADMIN_EMAILS`/`STAFF_EMAILS` bypassano Firestore; cache ruoli in memoria `5 min`; `429` restituisce `503 FIRESTORE_QUOTA_EXCEEDED`.
  - `js/ui/ui.js`: `loadInAppNotifications` usa `limit(50)`, cache `sessionStorage` `3 min` e backoff `15 min` su `resource-exhausted`.
  - `js/data/data-facade.js`: `loadAll` cache in `sessionStorage` `5 min` (invalidata sulle scritture) → navigazione tra pagine a **0 letture Firestore**.
- **Reset quota gratuita:** mezzanotte Pacific Time (**09:00 CET**).
- **Ambienti separati (opzionale):** crea progetto Firebase `maori-app-test`, carica le stesse regole e imposta le `VITE_FIREBASE_*` di test nell'ambiente **Preview** di Vercel.

## 3. Notifiche Push (FCM HTTP v1 + Vercel Cron)

- Cron in `vercel.json`: `/api/cron-deadlines` ogni giorno alle `07:30 UTC` con `Authorization: Bearer <CRON_SECRET>`.
- Richiede `FIREBASE_SERVICE_ACCOUNT_JSON` (o le 3 variabili `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`) e `CRON_SECRET`.
- `POST /api/cron-deadlines` accetta `CRON_SECRET` oppure Firebase ID token di uno staff verificato.
- Service worker: `firebase-messaging-sw.js` (accetta solo URL same-origin su `notificationclick`).

## 4. App Android (`MaoriApp.apk`) & Firma Persistente

- Workflow: `.github/workflows/build-android-apk.yml` (trigger su push `main` che toccano `android/**` o il workflow, oppure `workflow_dispatch`).
- **4 GitHub Secrets obbligatori** (il workflow fallisce esplicitamente se mancano, nessun fallback su keystore debug usa-e-getta):
  - `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`
- **Backup locale chiave:** `C:\Users\Term01\.android\maori-upload.p12` + `maori-upload.pass.txt` (SHA-256 cert: `0D:10:81:5F:F9:49:0C:4A:8D:01:15:7C:3D:A0:4D:69:52:64:A5:63:81:82:A5:12:78:89:8A:3E:A8:D9:9B:8E`).
- **Aggiornamenti:** 1-tap via Obtainium da GitHub Releases (`Latest`).
- **WebView Android (`MainActivity.kt`):**
  - Pull-to-refresh esegue `wv.clearCache(true)`, aggiorna i Service Worker (`r.update()`) e ricarica (mantiene il login Firebase).
  - I drawer `#mainSidebar` e `#maoriAiDrawer` vengono portalati sotto `document.body` e attivati con classe `hidden` senza `transform`/`backdrop-blur` per evitare un bug di compositing di Android WebView `159.0`.

## 5. Checklist Rapida Troubleshooting

| Sintomo | Causa probabile | Azione |
| :--- | :--- | :--- |
| `failureConflict` / firma non corrisponde su Obtainium | APK installato firmato con chiave diversa | Verifica i 4 secrets Android su GitHub; se migri da vecchia firma debug, disinstalla una sola volta |
| `Maori AI` bloccata su `"Sto consultando i dati..."` | Quota Firestore giornaliera esaurita durante i tool client | Attendi reset `09:00 CET` (verifica anche `GEMINI_API_KEY`, `STAFF_EMAILS` ed `emailVerified: true`) |
| `503 FIRESTORE_QUOTA_EXCEEDED` su API | Auth API in fallback su Firestore a quota piena | Imposta `STAFF_EMAILS` su Vercel + Redeploy |
| `403 EMAIL_NOT_VERIFIED` su `/api/ai-chat` | Utente staff senza `emailVerified` | Imposta `emailVerified: true` in Firebase Auth |
| Pagina vecchia in Android WebView | Cache precedente a `sw.js v22` | Pull-to-refresh (da `v3.2.6`) oppure *Cancella dati* app |
