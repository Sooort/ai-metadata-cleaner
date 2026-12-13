/**
 * Google AdMob configuration.
 * Currently configured with Google's official Test Ad Unit IDs so test ads
 * display safely during testing. Replace with your real AdMob IDs and set
 * isTesting: false (or set GitHub Secrets ADMOB_APP_ID, ADMOB_BANNER_ID,
 * ADMOB_INTERSTITIAL_ID) before releasing to Google Play.
 */
export const ADMOB_CONFIG = {
  isTesting: true,
  bannerAdId: 'ca-app-pub-3940256099942544/6300978111',
  interstitialAdId: 'ca-app-pub-3940256099942544/1033173712',
  interstitialCooldownMs: 60000,
};
