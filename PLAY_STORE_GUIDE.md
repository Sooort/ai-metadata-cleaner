# Google Play Store Publishing Guide (AI Metadata Cleaner)

Ye guide aapko is project se signed **Android App Bundle (`.aab`)** banakar **Google Play Console** par upload karne ke complete steps batati hai.

---

## Step 1: Release Keystore Banayein (Signing ke liye zaroori)
Google Play Store sirf **signed `.aab`** file accept karta hai. Apne PC (ya kisi Linux/Mac terminal jahan JDK installed ho) par ek upload keystore banayein:

```bash
keytool -genkeypair -v -storetype PKCS12 \
  -keystore upload-keystore.jks \
  -alias upload \
  -keyalg RSA -keysize 2048 -validity 10000
```

Phir keystore ko Base64 string me convert karein:

```bash
# Linux / macOS:
base64 -w 0 upload-keystore.jks > keystore.b64.txt

# Windows PowerShell:
[Convert]::ToBase64String([IO.File]::ReadAllBytes("upload-keystore.jks")) | Out-File -Encoding ascii keystore.b64.txt
```

> **Important:** `upload-keystore.jks` aur passwords ko safe backup rakhein. Agar ye kho gaya to future app updates upload karne me dikkat hogi.

---

## Step 2: GitHub Repository & Cloud Build Setup
1. GitHub par ek naya repository banayein (public ya private).
2. Is folder (`/data/user/0/ai.antigem/files/home/projects/ai-metadata-cleaner`) ko GitHub par push karein:
   ```bash
   git init
   git add .
   git commit -m "Initial Capacitor Android app"
   git branch -M main
   git remote add origin https://github.com/<USERNAME>/<REPO>.git
   git push -u origin main
   ```
3. GitHub Repository **Settings → Secrets and variables → Actions → New repository secret** me ye 4 secrets add karein:
   - `KEYSTORE_BASE64`: `keystore.b64.txt` ka poora content
   - `KEYSTORE_PASSWORD`: Keystore password
   - `KEY_ALIAS`: `upload` (ya jo alias aapne Step 1 me diya)
   - `KEY_PASSWORD`: Key password
4. GitHub **Actions** tab me **Build Android App (AAB & APK)** workflow open karein aur **Run workflow** dabayein (ya `main` par push karne par ye automatic chalega).
5. Build complete hone par **Artifacts** section se download karein:
   - `ai-metadata-cleaner-playstore-aab` → `app-release.aab` (Play Store upload ke liye)
   - `ai-metadata-cleaner-debug-apk` → `app-debug.apk` (apne phone par test karne ke liye)

---

## Step 3: Privacy Policy Host Karein
1. [privacy-policy.html](privacy-policy.html) file me `[REPLACE_WITH_YOUR_SUPPORT_EMAIL]` ko apni support email se replace karein.
2. Is file ko GitHub Pages, Cloudflare Pages, ya Vercel par host karein aur uska public HTTPS URL copy kar lein.

---

## Step 4: AdMob Production IDs Set Karein (Play Store Launch Se Pehle)
Abhi build me **Google Test AdMob IDs** (`isTesting: true`) lage hain. Real earnings ke liye `https://admob.google.com/` par app banakar GitHub Repository Secrets me ye 3 secrets add karein (aur workflow dobara chalayein):
- `ADMOB_APP_ID` (`ca-app-pub-...~...`)
- `ADMOB_BANNER_ID` (`ca-app-pub-.../...`)
- `ADMOB_INTERSTITIAL_ID` (`ca-app-pub-.../...`)

---

## Step 5: Google Play Console Checklist
- **App Name:** AI Metadata Cleaner
- **Package ID:** `com.aimetadatacleaner.app` (defined in `capacitor.config.json`)
- **App Icon (512×512 PNG):** [play-store-assets/icon-512.png](play-store-assets/icon-512.png) ready hai.
- **Feature Graphic (1024×500 PNG/JPG):** [play-store-assets/feature-graphic-1024x500.png](play-store-assets/feature-graphic-1024x500.png) ready hai.
- **Screenshots:** Phone par `app-debug.apk` install karke 2–4 clean screenshots lein (upload screen + cleaned metadata report).
- **Ads Declaration:** **Yes, my app contains ads** (Google AdMob).
- **Advertising ID:** Declare **Yes** (used for Advertising / Marketing via Google AdMob).
- **Data Safety:** Images 100% locally process hoti hain (no user image uploads); Google AdMob SDK ke liye Device or other IDs (Advertising) declare karein.
- **App Access:** All functionality is available without login/account.
- **Target API Level:** Capacitor 7 targets **Android 15 (API 35)** by default.
- **Release:** Testing / Production track me `app-release.aab` upload karein (Note: naye personal Google Play Developer accounts ke liye production se pehle 12–20 testers ke sath Closed Testing mandatory hoti hai).
