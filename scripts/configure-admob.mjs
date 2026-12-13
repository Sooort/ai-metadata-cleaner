import fs from 'node:fs';
import path from 'node:path';

const TEST_APP_ID = 'ca-app-pub-3940256099942544~3347511713';
const TEST_BANNER_ID = 'ca-app-pub-3940256099942544/6300978111';
const TEST_INTERSTITIAL_ID = 'ca-app-pub-3940256099942544/1033173712';

const admobAppId = process.env.ADMOB_APP_ID?.trim() || TEST_APP_ID;
const bannerId = process.env.ADMOB_BANNER_ID?.trim() || '';
const interstitialId = process.env.ADMOB_INTERSTITIAL_ID?.trim() || '';

// 1. Update www/src/ads-config.js if production Ad Unit IDs are provided via env
if (bannerId && interstitialId) {
  const configPath = path.resolve('www/src/ads-config.js');
  const content = `export const ADMOB_CONFIG = {
  isTesting: false,
  bannerAdId: ${JSON.stringify(bannerId)},
  interstitialAdId: ${JSON.stringify(interstitialId)},
  interstitialCooldownMs: 60000,
};
`;
  fs.writeFileSync(configPath, content, 'utf8');
  console.log('Configured production AdMob unit IDs in www/src/ads-config.js');
} else {
  console.log('Using Google Test AdMob unit IDs in www/src/ads-config.js');
}

// 2. Update android/app/src/main/res/values/strings.xml
const stringsPath = path.resolve('android/app/src/main/res/values/strings.xml');
let stringsXml = fs.readFileSync(stringsPath, 'utf8');
if (stringsXml.includes('name="admob_app_id"')) {
  stringsXml = stringsXml.replace(
    /<string name="admob_app_id">[^<]*<\/string>/,
    `<string name="admob_app_id">${admobAppId}</string>`
  );
} else {
  stringsXml = stringsXml.replace(
    '</resources>',
    `    <string name="admob_app_id">${admobAppId}</string>\n</resources>`
  );
}
fs.writeFileSync(stringsPath, stringsXml, 'utf8');
console.log(`Set admob_app_id in strings.xml (${admobAppId === TEST_APP_ID ? 'test ID' : 'production ID'})`);

// 3. Inject APPLICATION_ID meta-data into AndroidManifest.xml
const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
let manifestXml = fs.readFileSync(manifestPath, 'utf8');
if (!manifestXml.includes('com.google.android.gms.ads.APPLICATION_ID')) {
  manifestXml = manifestXml.replace(
    '</application>',
    `        <meta-data\n            android:name="com.google.android.gms.ads.APPLICATION_ID"\n            android:value="@string/admob_app_id" />\n    </application>`
  );
  fs.writeFileSync(manifestPath, manifestXml, 'utf8');
  console.log('Added AdMob APPLICATION_ID meta-data to AndroidManifest.xml');
}
