# Changelog — MaoriApp

## 2026-12-27 — `v3.2.6` (Stitch Mobile, Hardening, Android & Quota)
- **Redesign Stitch Mobile:** Design system dual-theme (`#000000`/`#111827` dark, `#f8fafc`/`#ffffff` light), Top App Bar `#15803d`, drawer compatto `280px`, bottom nav mobile `flex` su tutte le 19 pagine attive (`tailwind.config = { darkMode: 'class' }`, `viewport-fit=cover`, pre-paint tema).
- **Hardening Sicurezza & Deploy (Fasi 0–4):** Helper `api/_security.js`, rimossi token CNGEI hardcoded (`CNGEI_API_TOKEN` solo da env), auth Firebase + RBAC + anti-SSRF su tutte le API, fail-closed `CRON_SECRET`, deploy Vercel migrato a `dist/` con `.vercelignore`, HSTS/CSP hardening, `firestore.rules` irrigidite, `sw.js v22`/`v6` (bypass `/api/` e `/config.js`, Network-First HTML).
- **Fix Runtime & Mobile WebView:** Fix `#notificationsBell`, Demo Login `CR`, `preferenze.js` `updatePassword`, Rollup tree-shake `updatePassword`, `#toast-container` `position: fixed`, portal su `document.body` e toggle `hidden` per `#mainSidebar` e `#maoriAiDrawer` (bug compositor Android WebView `159.0`), fix `attivita.html` e `calendario.html`.
- **Android CI Persistente (`v3.2.5` → `v3.2.6`):** Keystore PKCS12 persistente su GitHub Secrets (bloccato fallback debug), `clearCache(true)` + `sw.update()` su pull-to-refresh.
- **Protezione Quota Firestore:** `STAFF_EMAILS`/`ADMIN_EMAILS` + cache ruoli `5 min` in `api/_security.js`, `limit(50)` + cache `3 min` + backoff `15 min` sulle notifiche, cache `sessionStorage` `5 min` su `DATA.loadAll`.
- **Test & Pulizia:** Nuove suite reali `tests/stitch-shell.test.js`, `tests/html-smoke.test.js`, `tests/api-security.test.js`; rimossi `pencils-and-powers/`, patch/file morti, `core/` duplicato, `dist/`/`.vercel/` detrackati da git; 19 `.md` consolidati in `README.md`, `docs/OPERATIONS.md`, `docs/TERMINOLOGIA_CNGEI.md`, `CHANGELOG.md`.

## 2026-09 — Fasi 4–5 (Roadmap)
- Widget "Prossima Attività" e alert sanitari in Home/Dashboard, scadenze anno scout, scorte/materiali e collegamento con preventivi, gestione progressione/specialità, shell Android Kotlin/Compose + workflow APK, modulo Maori AI e sync CNGEI.

## 2025-11 / 2025-12 — Fasi 1–3 & Migrazione Vercel
- Migrazione hosting su Vercel con `build-config.js` e `vercel.json`, sicurezza base Firestore rules, batch operations, FCM HTTP v1 + Vercel Cron, ottimizzazioni performance e setup iniziale Vitest/TypeScript incrementale.
