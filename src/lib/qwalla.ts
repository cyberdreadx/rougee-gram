import { nativePlatform } from "./native";

/** Qwalla: the RougeChain wallet app. It holds the same accounts as RouGee and has the mail inbox. */

const ua = navigator.userAgent;
const phone =
  nativePlatform !== "web" ? nativePlatform : /iPhone|iPad|iPod/.test(ua) ? "ios" : /Android/.test(ua) ? "android" : null;

/** Where to get it on this device (its website offers the desktop versions). */
export const QWALLA_GET_URL =
  phone === "ios"
    ? "https://apps.apple.com/app/qwalla/id6794071016"
    : phone === "android"
      ? "https://play.google.com/store/apps/details?id=io.qwalla.app"
      : "https://qwalla.io";

/** Opens the installed app; null where there's no phone app to open. */
export const QWALLA_OPEN_URL = phone ? "qwalla://" : null;

/** RouGee is running inside Qwalla's own browser. */
export const insideQwalla = () => !!(window as { ReactNativeWebView?: unknown }).ReactNativeWebView;
