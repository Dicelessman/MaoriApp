# MaoriApp — App Android (Kotlin + Jetpack Compose Shell)

L'app Android usa lo **stesso backend e la stessa UI web su Vercel** (`https://maoriapp.vercel.app/`), così:
- ogni aggiornamento web push su `main` si riflette subito anche nell'app;
- la versione browser Desktop/Mobile resta invariata e sincronizzata su Firestore;
- hai una vera app Android installabile con icona adattiva, shortcut launcher (*Presenze*, *Calendario*, *Esploratori*, *Gara*), gestione tasto Indietro, pull-to-refresh, download file e apertura nativa di `tel:`, `mailto:`, WhatsApp e Google Maps.

## Come ottenere l'APK (zero installazioni sul PC)

1. Apri il repository su GitHub → scheda **Actions**.
2. Seleziona **Build MaoriApp Android APK** (parte automaticamente ad ogni push in `android/**`, oppure avvialo con *Run workflow*).
3. Scarica `MaoriApp.apk` da **Releases** (oppure dagli *Artifacts* del run).
4. Per aggiornamenti 1-Tap su Android puoi aggiungere il repository GitHub su **Obtainium**.

## Firma persistente (opzionale, consigliata)

Per evitare di dover disinstallare/reinstallare ad ogni aggiornamento, aggiungi in **GitHub → Settings → Secrets and variables → Actions** i 4 secrets:
- `ANDROID_KEYSTORE_BASE64` (file `.p12` codificato in Base64)
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

Se i secrets non sono configurati, il workflow compila comunque l'APK con chiave di debug.
