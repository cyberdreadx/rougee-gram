/**
 * Native app shell glue (Capacitor iOS / Android). Everything here is a no-op
 * on the website, and plugins are imported lazily so web visitors never load
 * them.
 */
import { Capacitor } from "@capacitor/core";

export const isNative = Capacitor.isNativePlatform();
export const nativePlatform = Capacitor.getPlatform(); // "ios" | "android" | "web"
export const isNativeIOS = isNative && nativePlatform === "ios";

/** Public origin for links people share (the app itself runs on capacitor://). */
export const PUBLIC_ORIGIN = "https://rougee.app";
export function shareOrigin(): string {
  return isNative ? PUBLIC_ORIGIN : location.origin;
}

/** Light tap feedback (likes, toggles). */
export function haptic(): void {
  if (!isNative) return;
  import("@capacitor/haptics")
    .then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: ImpactStyle.Light }))
    .catch(() => {});
}

/**
 * Share a link with the OS share sheet. Returns false when nothing could share
 * it, so the caller can fall back to copying the link.
 */
export async function shareLink(url: string, title = "RouGee", text?: string): Promise<boolean> {
  if (isNative) {
    try {
      const { Share } = await import("@capacitor/share");
      await Share.share({ url, title, text, dialogTitle: title });
      return true;
    } catch {
      return true; // user dismissed the sheet
    }
  }
  if (navigator.share) {
    navigator.share({ url, title, text }).catch(() => {});
    return true;
  }
  return false;
}

/**
 * One-time native setup: dark status bar, hide the splash once React has
 * painted, open rougee.app links inside the app, Android back button.
 */
export async function initNative(navigate: (path: string) => void): Promise<void> {
  if (!isNative) return;
  const [{ StatusBar, Style }, { SplashScreen }, { App }] = await Promise.all([
    import("@capacitor/status-bar"),
    import("@capacitor/splash-screen"),
    import("@capacitor/app"),
  ]);
  StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
  requestAnimationFrame(() => SplashScreen.hide({ fadeOutDuration: 250 }).catch(() => {}));

  // Universal / app links (https://rougee.app/p/…, /@handle, /u/…).
  App.addListener("appUrlOpen", ({ url }) => {
    try {
      const u = new URL(url);
      if (u.hostname.endsWith("rougee.app")) navigate(u.pathname + u.search + u.hash);
    } catch {
      /* ignore malformed links */
    }
  });

  if (nativePlatform === "android") {
    App.addListener("backButton", ({ canGoBack }) => {
      if (canGoBack) history.back();
      else App.exitApp();
    });
  }
}
