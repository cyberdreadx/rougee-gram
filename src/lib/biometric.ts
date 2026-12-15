/**
 * Face ID / Touch ID / fingerprint unlock (native apps only).
 *
 * The account password is saved in the iOS Keychain (Android Keystore) with
 * biometric access control: "current enrollment only, this device only,
 * passcode required". The OS releases it only after a successful Face ID /
 * fingerprint check, never syncs it to iCloud, and wipes it if someone adds a
 * new face or finger. RouGee never sees or stores any biometric data.
 */
import { isNative } from "./native";

// Return the module, not the plugin proxy (a proxy looks "thenable" to await).
const mod = () => import("@capgo/capacitor-native-biometric");

const server = (address: string) => `app.rougee.unlock.${address}`;
const FLAG = (address: string) => `rougee:bio-unlock:${address}`;
const ASKED = (address: string) => `rougee:bio-offered:${address}`;

export interface BiometricInfo {
  available: boolean;
  /** "Face ID", "Touch ID", "Fingerprint", or "Biometrics". */
  label: string;
}

let cached: Promise<BiometricInfo> | null = null;

export function biometricInfo(): Promise<BiometricInfo> {
  if (!isNative) return Promise.resolve({ available: false, label: "Biometrics" });
  cached ??= (async () => {
    try {
      const { NativeBiometric, BiometryType } = await mod();
      const r = await NativeBiometric.isAvailable({ useFallback: false });
      const label =
        r.biometryType === BiometryType.FACE_ID
          ? "Face ID"
          : r.biometryType === BiometryType.TOUCH_ID
            ? "Touch ID"
            : r.biometryType === BiometryType.FINGERPRINT
              ? "Fingerprint"
              : r.biometryType === BiometryType.FACE_AUTHENTICATION
                ? "Face unlock"
                : "Biometrics";
      return { available: !!r.isAvailable, label };
    } catch {
      return { available: false, label: "Biometrics" };
    }
  })();
  return cached;
}

function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

/** Whether biometric unlock is turned on for this account on this device. */
export function biometricEnabled(address: string): boolean {
  try {
    return !!address && localStorage.getItem(FLAG(address)) === "1";
  } catch {
    return false;
  }
}

/** Save the (already verified) password behind biometrics. */
export async function enableBiometric(address: string, password: string): Promise<void> {
  const { NativeBiometric, AccessControl } = await mod();
  await NativeBiometric.setCredentials({
    username: address,
    password,
    server: server(address),
    accessControl: AccessControl.BIOMETRY_CURRENT_SET,
  });
  store(FLAG(address), "1");
  store(ASKED(address), "1");
}

export async function disableBiometric(address: string): Promise<void> {
  store(FLAG(address), null);
  if (!isNative) return;
  try {
    const { NativeBiometric } = await mod();
    await NativeBiometric.deleteCredentials({ server: server(address) });
  } catch {
    /* nothing saved */
  }
}

/** After a password change: keep biometric unlock working with the new one. */
export async function updateBiometricPassword(address: string, password: string): Promise<void> {
  if (!biometricEnabled(address)) return;
  try {
    await enableBiometric(address, password);
  } catch {
    await disableBiometric(address);
  }
}

export class BiometricResetError extends Error {}

/**
 * Ask for Face ID / fingerprint and return the saved password, or null if
 * the person cancelled. Throws BiometricResetError when the saved password
 * is gone (biometrics changed on the phone) — biometric unlock is then
 * turned off and they use their password once more.
 */
export async function biometricPassword(address: string, reason: string): Promise<string | null> {
  const { NativeBiometric } = await mod();
  try {
    const c = await NativeBiometric.getSecureCredentials({
      server: server(address),
      reason,
      title: "Unlock RouGee",
      negativeButtonText: "Use password",
    });
    return c.password;
  } catch (e) {
    const code = String((e as { code?: unknown })?.code ?? "");
    const msg = e instanceof Error ? e.message : String(e);
    if (code === "21" || /not found|no protected/i.test(msg)) {
      await disableBiometric(address);
      throw new BiometricResetError("Your Face ID or fingerprints changed. Unlock with your password, then turn it back on in Settings › Security.");
    }
    // Cancelled, "use password", lockout, failed: fall back to the password field.
    return null;
  }
}

/** Offer biometric unlock once per account after a password unlock. */
export function shouldOfferBiometric(address: string): boolean {
  try {
    return !biometricEnabled(address) && localStorage.getItem(ASKED(address)) !== "1";
  } catch {
    return false;
  }
}

export function markBiometricOffered(address: string) {
  store(ASKED(address), "1");
}
