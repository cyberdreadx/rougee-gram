import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Native iOS / Android shell (Capacitor). The app bundles the same Vite build
 * as rougee.app (`npm run build:app` → dist/), so it opens instantly and works
 * offline-first; all data still comes from RougeChain + the Workers.
 */
const config: CapacitorConfig = {
  appId: "com.rougee.io",
  appName: "RouGee",
  webDir: "dist",
  backgroundColor: "#000000",
  ios: {
    // Our CSS handles the notch / home indicator via env(safe-area-inset-*).
    contentInset: "never",
    scheme: "RouGee",
    limitsNavigationsToAppBoundDomains: false,
  },
  android: {
    backgroundColor: "#000000",
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: false, // hidden from JS once the first screen has painted
      backgroundColor: "#000000",
      showSpinner: false,
    },
    Keyboard: {
      // The app lifts its own bars/sheets above the keyboard (src/lib/keyboard.ts
      // publishes the height as --kb), so the web view is not resized.
      resize: "none",
    },
    CapacitorUpdater: {
      // Updates come from rougee.app and are driven by src/lib/appUpdate.ts, so
      // the plugin's own checks and its reports to Capgo's servers are off.
      autoUpdate: false,
      updateUrl: "",
      statsUrl: "",
      channelUrl: "",
      // The plugin refuses updates "older" than the store version. We compare
      // commit times instead, so keep its floor out of the way.
      version: "0.0.1",
      // Back to the previous version if a new one hasn't started by then.
      appReadyTimeout: 20000,
    },
    PushNotifications: {
      // Show banners while the app is open too.
      presentationOptions: ["badge", "sound", "alert"],
    },
    StatusBar: {
      style: "DARK",
      overlaysWebView: true,
    },
  },
};

export default config;
