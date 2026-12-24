/**
 * Push notifications for the phone apps.
 *
 * The RougeChain node already sends pushes for likes, comments, reposts,
 * follows, new messages and tips (core/daemon/src/push.rs + social_push.rs),
 * through Expo's push service. It only needs each device's Expo push token,
 * registered under the account's key. So here we:
 *   1. ask iOS for permission and get the device's APNs token,
 *   2. trade it for an Expo push token (Expo's public token endpoint, scoped to
 *      the RouGee Expo project that holds the APNs key),
 *   3. register that token with the node, signed by the account key.
 *
 * Web: no-op. Android works the same way through Firebase (FCM), but only in
 * builds that include it (VITE_ANDROID_PUSH_BUILD and later): registering
 * without it crashes the app, and older installs get this code over the air.
 */
import type { WalletKeys } from "@rougechain/sdk";
import { alertsSupported, startAlerts, stopAlerts } from "./alerts";
import { isNativeIOS, nativePlatform } from "./native";
import { rc } from "./rouge";

/** The RouGee project on expo.dev (holds the APNs key for com.rougee.io). */
const EXPO_PROJECT_ID: string = import.meta.env.VITE_EXPO_PROJECT_ID || "";
const APP_ID = "com.rougee.io";
const DEVICE_ID_KEY = "rougee:push-device-id";
const REGISTERED_KEY = "rougee:push-registered"; // `${pubkey}|${expoToken}`
const ASKED_KEY = "rougee:push-asked";

export type PushState = "unsupported" | "prompt" | "granted" | "denied";

const ANDROID_FROM = Number(import.meta.env.VITE_ANDROID_PUSH_BUILD) || 0;

export function pushSupported(): boolean {
  if (!EXPO_PROJECT_ID) return false;
  return isNativeIOS || (nativePlatform === "android" && ANDROID_FROM > 0);
}

/** False on an Android install from before Firebase was added. */
async function buildHasPush(): Promise<boolean> {
  if (isNativeIOS) return true;
  const { App } = await import("@capacitor/app");
  return Number((await App.getInfo()).build) >= ANDROID_FROM;
}

function lsGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function lsSet(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
}

function deviceId(): string {
  let id = lsGet(DEVICE_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    lsSet(DEVICE_ID_KEY, id);
  }
  return id;
}

export async function getPushState(): Promise<PushState> {
  if (!pushSupported() || !(await buildHasPush())) return "unsupported";
  const { PushNotifications } = await import("@capacitor/push-notifications");
  const p = await PushNotifications.checkPermissions();
  if (p.receive === "granted") return "granted";
  if (p.receive === "denied") return "denied";
  return "prompt";
}

/** Has the one-time automatic permission ask already happened on this device? */
export function pushAsked(): boolean {
  return lsGet(ASKED_KEY) === "1";
}

async function expoTokenFor(deviceToken: string): Promise<string> {
  const res = await fetch("https://exp.host/--/api/v2/push/getExpoPushToken", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      type: isNativeIOS ? "apns" : "fcm",
      deviceId: deviceId(),
      development: import.meta.env.DEV,
      appId: APP_ID,
      deviceToken,
      projectId: EXPO_PROJECT_ID,
    }),
  });
  const json = (await res.json().catch(() => null)) as
    | { data?: { expoPushToken?: string }; errors?: { message?: string }[] }
    | null;
  const token = json?.data?.expoPushToken;
  if (!token) throw new Error(json?.errors?.[0]?.message || "Expo token request failed");
  return token;
}

let listenersReady = false;
let currentWallet: WalletKeys | null = null;

/**
 * Wire up listeners once: token → Expo → node, and notification taps → the
 * right screen.
 */
async function ensureListeners(navigate: (path: string) => void) {
  if (listenersReady) return;
  listenersReady = true;
  const { PushNotifications } = await import("@capacitor/push-notifications");

  await PushNotifications.addListener("registration", async ({ value }) => {
    const wallet = currentWallet;
    if (!wallet) return;
    try {
      const expoToken = await expoTokenFor(value);
      if (alertsSupported()) startAlerts(expoToken);
      const mark = `${wallet.publicKey}|${expoToken}`;
      if (lsGet(REGISTERED_KEY) === mark) return; // already registered with the node
      const res = await rc().registerPushToken(wallet, expoToken, isNativeIOS ? "ios" : "android");
      if (res.success) lsSet(REGISTERED_KEY, mark);
      else console.warn("[push] node rejected token:", res.error);
    } catch (e) {
      console.warn("[push] registration failed:", e);
    }
  });

  await PushNotifications.addListener("registrationError", (e) =>
    console.warn("[push] APNs registration error:", e.error),
  );

  // Tapping a notification opens what it's about.
  await PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
    const path = pathForNotification(notification.data as Record<string, unknown>);
    if (path) navigate(path);
  });
}

/** Map the node's notification data to an in-app path. */
export function pathForNotification(data: Record<string, unknown> | undefined): string | null {
  if (!data) return null;
  const type = String(data.type ?? "");
  if (type === "message" && data.conversationId) return `/messages/${String(data.conversationId)}`;
  if (typeof data.url === "string") {
    try {
      const u = new URL(data.url);
      if (u.hostname.endsWith("rougee.app")) return u.pathname + u.search;
    } catch {
      /* fall through */
    }
  }
  if (typeof data.postId === "string" && data.postId) return `/p/${data.postId}`;
  if (type === "social" || type === "transfer") return "/activity";
  return null;
}

/**
 * Start push for the signed-in account. Registers silently when permission is
 * already granted; with `ask`, shows the iOS permission prompt if it hasn't
 * been answered yet.
 */
export async function startPush(
  wallet: WalletKeys,
  navigate: (path: string) => void,
  { ask = false }: { ask?: boolean } = {},
): Promise<PushState> {
  if (!pushSupported() || !(await buildHasPush())) return "unsupported";
  currentWallet = wallet;
  await ensureListeners(navigate);
  const { PushNotifications } = await import("@capacitor/push-notifications");
  let perm = await PushNotifications.checkPermissions();
  if (perm.receive !== "granted" && ask && perm.receive !== "denied") {
    lsSet(ASKED_KEY, "1");
    perm = await PushNotifications.requestPermissions();
  }
  if (perm.receive !== "granted") return perm.receive === "denied" ? "denied" : "prompt";
  if (!isNativeIOS)
    await PushNotifications.createChannel({ id: "default", name: "RouGee", importance: 4, visibility: 0 }).catch(() => {});
  await PushNotifications.register(); // → "registration" listener above
  return "granted";
}

/** Stop pushes for this account on this device (sign-out / remove account). */
export async function stopPush(wallet: WalletKeys | null): Promise<void> {
  if (!pushSupported() || !wallet) return;
  currentWallet = null;
  await stopAlerts();
  try {
    lsSet(REGISTERED_KEY, "");
    await rc().unregisterPushToken(wallet);
  } catch {
    /* best effort */
  }
}
