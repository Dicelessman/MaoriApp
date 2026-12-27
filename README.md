# MaoriApp (`v3.2.x`)

Web App PWA + shell Android (Kotlin/Compose WebView) per la gestione operativa del **Reparto Scout Maori (CNGEI)**: presenze, esploratori, progressione, calendario, pagamenti, documenti, scadenze, scorte, preventivi, menù/cambusa, gara di reparto e assistente **Maori AI**.

- **Produzione:** https://maoriapp.vercel.app/
- **Android APK (Obtainium 1-tap):** GitHub Releases (`Dicelessman/MaoriApp`) — keystore persistente PKCS12

## Stack & Architettura

| Layer | Tecnologia |
| :--- | :--- |
| Frontend | HTML/JS modulare (ES modules), Tailwind CDN (`darkMode: 'class'`), `style.css` (design system Stitch dual-theme Dark/Light) |
| Build & Test | Vite 7 (`outputDirectory: "dist"`), Vitest (`jsdom`), `sync-dist.js` + `build-config.js` |
| Backend Serverless | Vercel Functions in `api/` (`_security.js` condiviso, `cngei.js`, `ai-chat.js`, `cron-deadlines.js`, `ricetta-import.js`) |
| Dati & Auth | Firebase Auth + Firestore (`presenziariomaori`), FCM HTTP v1, cache client `sessionStorage` + fallback Demo Locale |
| PWA | `sw.js` (`presenziario-cache-v22`, `presenziario-runtime-v6`, Network-First HTML, bypass `/api/` e `/config.js`) + `firebase-messaging-sw.js` |
| Android | `android/` — Kotlin + Compose + `SwipeRefreshLayout` WebView (`clearCache(true)` + `sw.update()` su pull-to-refresh) |

## Mappa Struttura

- **Pagine principali (root `*.html` + `*.js`):** `index`, `presenze`, `storico-presenze`, `esploratori`, `scout2`, `liste`, `staff`, `archivio`, `calendario`, `attivita`, `pagamenti`, `documenti`, `dashboard` (`statistiche.html` redirect), `scadenze`, `preventivo`, `scorte`, `menu`, `gara`, `preferenze`.
- **Componenti condivisi:** `shared.html` (Top App Bar, drawer `#mainSidebar`, bottom nav mobile `#stitchBottomNav`), `modals.html` (auth, modali, `#maoriAiFab`, `#maoriAiDrawer`), `style.css`.
- **Core JS (`js/`):**
  - `js/core/firebase.js` — unica istanza Firebase app/auth/db/messaging (CDN `11.0.1`)
  - `js/data/data-facade.js` — facade + `CacheManager` (TTL `5 min` persistito in `sessionStorage`)
  - `js/data/adapters/` — `firestore-adapter.js` e `local-adapter.js` (Demo Locale `CR`)
  - `js/ui/ui.js` — shell, sidebar, dual-theme sincrono, notifiche (`limit(50)` + cache `3 min`), offline, RBAC
  - `js/ui/ai-chat-ui.js` — UI globale **Maori AI**
  - `js/services/` — `ai-data-tools.js`, `cngei-*.js`, `nutrition-service.js`
  - `js/utils/` — `utils.js`, `constants.js`, `validation.js`, `menu-utils.js`
- **API (`api/`):**
  - `_security.js` — CORS allowlist, timing-safe `CRON_SECRET`, `verifyStaffFromRequest` (custom claim → `ADMIN_EMAILS`/`STAFF_EMAILS` → cache `5 min` → `staff/{uid}`), validazione URL/IP
  - `cngei.js` — proxy autenticato allowlist verso `api.cngei.it`
  - `ai-chat.js` — proxy Gemini autenticato (`emailVerified` + ruolo staff)
  - `cron-deadlines.js` — cron giornaliero (`07:30 UTC`) e push manuali fail-closed
  - `ricetta-import.js` — import ricette HTTPS con protezione anti-SSRF (DNS pin, cap 2 MB)
- **TypeScript:** `tsconfig.json` ha `checkJs: false` e copre solo 7 file `.ts` storici; il runtime effettivo è in `*.js`.

## Comandi Principali

```bash
npm run dev         # Avvio Vite dev server + proxy /api/cngei (legge CNGEI_API_TOKEN da .env.local)
npm test            # Suite Vitest (50 file, 432 test)
npm run build       # node build-config.js && vite build && node sync-dist.js -> dist/
npm run preview     # Preview locale di dist/
npm run type-check  # Check legacy TS (non copre i .js runtime)
```

## Environment Variables (Vercel & `.env.local`)

| Variabile | Obbligatoria | Uso |
| :--- | :--- | :--- |
| `CNGEI_API_TOKEN` | Sì (per sync CNGEI) | Token server-side verso `api.cngei.it` (mai committare) |
| `STAFF_EMAILS` | Consigliata | Email staff separate da virgola — auth API **senza letture Firestore** |
| `ADMIN_EMAILS` | Opzionale | Email admin separate da virgola |
| `GEMINI_API_KEY` | Sì (per Maori AI) | Chiamate server-side `/api/ai-chat` |
| `CRON_SECRET` | Sì (per cron) | Auth `GET /api/cron-deadlines` (fail-closed se assente) |
| `FIREBASE_SERVICE_ACCOUNT_JSON` *(o `PROJECT_ID` + `CLIENT_EMAIL` + `PRIVATE_KEY`)* | Sì (per cron/FCM) | Invio notifiche push server-side FCM HTTP v1 |
| `VITE_FIREBASE_*` | Opzionale | Override progetto Firebase (default `presenziariomaori`) |

> Documentazione operativa e troubleshooting: [docs/OPERATIONS.md](docs/OPERATIONS.md) · Dominio CNGEI: [docs/TERMINOLOGIA_CNGEI.md](docs/TERMINOLOGIA_CNGEI.md) · Storico: [CHANGELOG.md](CHANGELOG.md).
