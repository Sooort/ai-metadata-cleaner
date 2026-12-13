# AI Metadata Cleaner (Web + Android App)

100% client-side, lossless binary metadata cleaner for **PNG**, **JPEG**, and **WebP** images — packaged for both Web and **Google Play Store (Capacitor 7 Android)**.

## Project Structure

- `www/` — Web app UI & lossless binary cleaner (`index.html`, `styles.css`, `src/cleaner.js`, `src/app.js`)
- `capacitor.config.json` — Capacitor app configuration (`com.aimetadatacleaner.app`)
- `android-template/` — Native Android `MainActivity.java` (`MediaStore` Downloads bridge) & adaptive launcher icons
- `.github/workflows/build-android.yml` — GitHub Actions workflow to build `.aab` (Play Store) and `.apk` (testing)
- `play-store-assets/icon-512.png` — 512×512 PNG Play Store icon
- `privacy-policy.html` — Privacy Policy template
- `PLAY_STORE_GUIDE.md` — Step-by-step Play Store upload instructions
- `tests/cleaner.test.mjs` — Binary cleaner & ZIP unit tests

## Run Web Version Locally

```bash
python3 -m http.server 8080 --directory www
```

Open `http://localhost:8080` in your browser.

## Run Unit Tests

```bash
node --test tests/cleaner.test.mjs
```
