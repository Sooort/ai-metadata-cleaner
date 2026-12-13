import { ADMOB_CONFIG } from './ads-config.js';

let initialized = false;
let interstitialReady = false;
let lastInterstitialAt = 0;

function getAdMobPlugin() {
  return window.Capacitor?.Plugins?.AdMob ?? null;
}

async function preloadInterstitial(adMob) {
  try {
    interstitialReady = false;
    await adMob.prepareInterstitial({
      adId: ADMOB_CONFIG.interstitialAdId,
      isTesting: ADMOB_CONFIG.isTesting,
    });
    interstitialReady = true;
  } catch {
    interstitialReady = false;
  }
}

export async function initAds() {
  const adMob = getAdMobPlugin();
  if (!adMob || initialized) return;
  initialized = true;

  try {
    await adMob.initialize({
      initializeForTesting: ADMOB_CONFIG.isTesting,
    });

    await adMob.showBanner({
      adId: ADMOB_CONFIG.bannerAdId,
      adSize: 'ADAPTIVE_BANNER',
      position: 'BOTTOM_CENTER',
      margin: 0,
      isTesting: ADMOB_CONFIG.isTesting,
    });

    document.body.style.paddingBottom = '76px';
    preloadInterstitial(adMob);
  } catch {
    // Keep app usable even if AdMob fails to load (e.g., offline)
  }
}

export async function maybeShowInterstitialAfterDownload() {
  const adMob = getAdMobPlugin();
  if (!adMob || !interstitialReady) return;

  const now = Date.now();
  if (now - lastInterstitialAt < ADMOB_CONFIG.interstitialCooldownMs) {
    return;
  }

  try {
    interstitialReady = false;
    lastInterstitialAt = now;
    await adMob.showInterstitial();
  } catch {
    // Ignore ad display errors so file saving UX is never disrupted
  } finally {
    preloadInterstitial(adMob);
  }
}
