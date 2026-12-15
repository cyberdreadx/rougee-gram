import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { disableBiometric, updateBiometricPassword } from "@/lib/biometric";
import { Wallet, type WalletKeys, pubkeyToAddress } from "@rougechain/sdk";
import {
  saveWallet,
  unlockWallet,
  listWallets,
  deleteWallet,
  requestPersistentStorage,
  type StoredWalletMeta,
} from "@/lib/keystore";
import { requestFaucet, getXrgeBalance } from "@/lib/rouge";
import { stopPush } from "@/lib/push";
import { invalidateProfile, clearProfileCache } from "@/lib/profile";
import { getConfig, updateConfig, NETWORKS } from "@/lib/config";
import * as extSigner from "@/lib/extensionSigner";
import type { Host } from "@/lib/extensionSigner";

type Status = "loading" | "onboarding" | "locked" | "ready";

const LAST_ADDR_KEY = "rougee-gram:last-address";

// Keep an unlocked wallet across page refreshes without re-entering the password,
// but only for the browser *session* — sessionStorage is cleared when the tab or
// browser closes, so the decrypted key never persists at rest on disk (unlike
// localStorage). This is the convenience/security balance a web wallet wants.
const SESSION_KEY = "rougee-gram:session";

function readSession(): { addr: string; keys: WalletKeys } | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { addr?: string; keys?: WalletKeys };
    if (v?.addr && v.keys?.publicKey && typeof v.keys.privateKey === "string") {
      return { addr: v.addr, keys: v.keys };
    }
    return null;
  } catch {
    return null;
  }
}

function writeSession(addr: string, keys: WalletKeys): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ addr, keys }));
  } catch {
    /* sessionStorage may be unavailable; unlock just won't persist */
  }
}

function clearSession(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

// A provider (Qwalla / extension) connection holds no secret — the key stays in
// the wallet and only the public key is ever exposed here. So unlike a local
// wallet's decrypted keys (sessionStorage, cleared with the tab), we remember it
// in localStorage: inside Qwalla's dApp browser every navigation destroys the
// page context, and without this the user is thrown back to "Continue with
// Qwalla" on every single page load.
const EXT_SESSION_KEY = "rougee-gram:ext-session";

function readExtSession(): { addr: string; publicKey: string } | null {
  try {
    const raw = localStorage.getItem(EXT_SESSION_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { addr?: string; publicKey?: string };
    return v?.addr && v?.publicKey ? { addr: v.addr, publicKey: v.publicKey } : null;
  } catch {
    return null;
  }
}

function writeExtSession(addr: string, publicKey: string): void {
  try {
    localStorage.setItem(EXT_SESSION_KEY, JSON.stringify({ addr, publicKey }));
  } catch {
    /* ignore */
  }
}

function clearExtSession(): void {
  try {
    localStorage.removeItem(EXT_SESSION_KEY);
  } catch {
    /* ignore */
  }
}

/** The injected provider can appear a tick after the page loads (Qwalla injects
 *  it before content, an extension may not). Give it a moment before deciding
 *  the user has no wallet. */
function waitForProvider(timeoutMs = 1500): Promise<boolean> {
  if (extSigner.extensionAvailable()) return Promise.resolve(true);
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      window.removeEventListener("rougechain#initialized", onInit);
      clearInterval(poll);
      clearTimeout(timer);
      resolve(ok);
    };
    const onInit = () => finish(true);
    window.addEventListener("rougechain#initialized", onInit);
    const poll = setInterval(() => {
      if (extSigner.extensionAvailable()) finish(true);
    }, 100);
    const timer = setTimeout(() => finish(extSigner.extensionAvailable()), timeoutMs);
  });
}

/** Point RouGee's apiUrl at whatever network the host wallet is currently on, so
 *  reads/writes land on the same chain the wallet signs for. A no-op in a plain
 *  browser or when the wallet exposes no (or an unknown, non-URL) network. */
async function followProviderNetwork(): Promise<void> {
  try {
    const net = await extSigner.getProviderNetwork();
    if (!net) return;
    const known = NETWORKS[net.network as keyof typeof NETWORKS];
    const apiUrl = known?.apiUrl ?? (/^https?:\/\//.test(net.api) ? net.api : "");
    if (apiUrl && apiUrl !== getConfig().apiUrl) {
      updateConfig({ apiUrl, network: net.network });
      clearProfileCache();
    }
  } catch {
    /* keep RouGee's configured network */
  }
}

interface AuthState {
  status: Status;
  wallet: WalletKeys | null;
  publicKey: string;
  address: string;
  wallets: StoredWalletMeta[];
  balance: number;
  /** True when signed in via the RougeChain browser extension (key stays in it). */
  isExtensionWallet: boolean;
  /** True when a RougeChain extension is present (desktop). */
  extensionDetected: boolean;
  /** Runtime host: inside the Qwalla app, a desktop extension, or a plain browser. */
  host: Host;
}

interface AuthActions {
  createWallet: (password: string) => Promise<{ mnemonic: string; address: string }>;
  finalizeOnboarding: () => Promise<void>;
  connectExtension: () => Promise<void>;
  importMnemonic: (mnemonic: string, password: string) => Promise<string>;
  importKeys: (publicKey: string, privateKey: string, password: string) => Promise<string>;
  unlock: (address: string, password: string) => Promise<void>;
  lock: () => void;
  logout: (address: string) => Promise<void>;
  refreshBalance: () => Promise<void>;
  refreshWallets: () => Promise<void>;
}

const Ctx = createContext<(AuthState & AuthActions) | null>(null);

export function useAuth() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [wallet, setWallet] = useState<WalletKeys | null>(null);
  const [address, setAddress] = useState("");
  const [wallets, setWallets] = useState<StoredWalletMeta[]>([]);
  const [balance, setBalance] = useState(0);
  const [isExtensionWallet, setIsExtensionWallet] = useState(false);
  const [extensionDetected, setExtensionDetected] = useState(false);
  const [host, setHost] = useState<Host>("browser");

  // Detect a RougeChain provider (desktop extension or the Qwalla in-app browser).
  useEffect(() => {
    const check = () => {
      setExtensionDetected(extSigner.extensionAvailable());
      setHost(extSigner.detectHost());
    };
    check();
    window.addEventListener("rougechain#initialized", check);
    return () => window.removeEventListener("rougechain#initialized", check);
  }, []);

  // While connected to a provider wallet, follow it if the user switches networks
  // inside the wallet (Qwalla emits `networkChanged`). Everything downstream —
  // feeds, balances, profiles, resolved addresses — is per-network, so once the
  // config is retargeted we reload to rebuild all of it from the new node.
  useEffect(() => {
    if (!isExtensionWallet) return;
    return extSigner.onProviderNetworkChange((net) => {
      const known = NETWORKS[net.network as keyof typeof NETWORKS];
      const apiUrl = known?.apiUrl ?? (/^https?:\/\//.test(net.api) ? net.api : "");
      if (apiUrl && apiUrl !== getConfig().apiUrl) {
        updateConfig({ apiUrl, network: net.network });
        clearProfileCache();
        window.location.reload();
      }
    });
  }, [isExtensionWallet]);

  const refreshWallets = useCallback(async () => {
    const list = await listWallets();
    setWallets(list);
    return;
  }, []);

  // Initial boot: restore an unlocked session if one survived the refresh,
  // otherwise decide onboarding vs locked.
  useEffect(() => {
    (async () => {
      const list = await listWallets();
      setWallets(list);
      // If a wallet is already stored, ask the browser to keep it (avoid the
      // "onboarding again" problem from storage eviction on mobile).
      if (list.length > 0) void requestPersistentStorage();
      const sess = readSession();
      if (sess && list.some((w) => w.address === sess.addr)) {
        await activate(sess.keys);
        return;
      }
      // Previously connected through a provider (Qwalla / extension)? Re-establish
      // it silently. The site is already approved in the wallet, so connect()
      // returns without prompting — this is what stops the constant re-login
      // when navigating inside Qwalla's dApp browser.
      const ext = readExtSession();
      // Inside the Qwalla app (a React Native WebView) the wallet IS the host:
      // reconnect even with no saved session, since Qwalla's browser can lose
      // site storage between launches. Once RouGee is approved there, connect()
      // answers silently. Give the provider longer to appear on a cold start.
      const inQwalla = !!(window as { ReactNativeWebView?: unknown }).ReactNativeWebView;
      if ((ext || inQwalla) && (await waitForProvider(5000))) {
        try {
          const pk = await extSigner.connect();
          if (!ext || pk === ext.publicKey) {
            const addr = ext?.addr ?? (await pubkeyToAddress(pk));
            writeExtSession(addr, pk);
            // Re-follow the wallet's network: inside Qwalla the page reloads on
            // every navigation, and the user may have switched networks since
            // the last connect. Without this the persisted apiUrl sticks (e.g.
            // still mainnet after switching Qwalla to testnet).
            await followProviderNetwork();
            setWallet({ publicKey: pk, privateKey: "" });
            setAddress(addr);
            setIsExtensionWallet(true);
            setStatus("ready");
            getXrgeBalance(pk).then(setBalance).catch(() => {});
            return;
          }
          // Different account selected in the wallet — drop the stale session.
          clearExtSession();
        } catch {
          // Declined or a transient hiccup (wallet still starting up): keep the
          // saved session so the next load retries silently instead of making
          // the user reconnect by hand. Fall through to the normal screens.
        }
      }
      setStatus(list.length > 0 ? "locked" : "onboarding");
    })();
    // activate is stable (useCallback []), so this runs once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activate = useCallback(async (keys: WalletKeys) => {
    const addr = await pubkeyToAddress(keys.publicKey);
    setWallet(keys);
    setAddress(addr);
    setIsExtensionWallet(false);
    setStatus("ready");
    try {
      localStorage.setItem(LAST_ADDR_KEY, addr);
    } catch {
      /* ignore */
    }
    // Persist the unlock for this browser session so a refresh doesn't re-prompt.
    writeSession(addr, keys);
    // Fetch balance in the background.
    getXrgeBalance(keys.publicKey).then(setBalance).catch(() => {});
    return addr;
  }, []);

  // Connect the RougeChain browser extension: the private key stays in the
  // extension (wallet.privateKey stays ""), so writes route through it.
  const connectExtension = useCallback(async () => {
    const pk = await extSigner.connect();
    // Follow the wallet's active network so RouGee signs/reads on the same chain
    // as the host wallet (e.g. Qwalla on mainnet) instead of its own default.
    await followProviderNetwork();
    const addr = await pubkeyToAddress(pk);
    setWallet({ publicKey: pk, privateKey: "" });
    setAddress(addr);
    setIsExtensionWallet(true);
    setStatus("ready");
    // Remember the connection so a page load (every navigation inside Qwalla's
    // dApp browser) restores it instead of showing onboarding again.
    writeExtSession(addr, pk);
    try {
      localStorage.setItem(LAST_ADDR_KEY, addr);
    } catch {
      /* ignore */
    }
    getXrgeBalance(pk).then(setBalance).catch(() => {});
  }, []);

  const persistAndActivate = useCallback(
    async (w: Wallet, password: string, fundIfEmpty: boolean) => {
      const keys = w.toJSON();
      const addr = await pubkeyToAddress(keys.publicKey);
      await saveWallet(addr, keys, password);
      // Re-importing an account already on this phone re-encrypts it under the
      // new password; keep its Face ID unlock working with that password.
      await updateBiometricPassword(addr, password);
      await refreshWallets();
      await activate(keys);

      if (fundIfEmpty) {
        // New accounts need XRGE to pay the tiny per-post fee. Fund via faucet.
        const bal = await getXrgeBalance(keys.publicKey);
        if (bal <= 0) {
          const ok = await requestFaucet(keys);
          if (ok) {
            getXrgeBalance(keys.publicKey).then(setBalance).catch(() => {});
          }
        }
      }
      return addr;
    },
    [activate, refreshWallets],
  );

  // Fresh-account creation is a two-step flow: create + persist (but stay on the
  // onboarding screen so the recovery phrase can be shown), then finalize once
  // the user confirms they've saved it. Funding runs in the background meanwhile.
  const pendingRef = useRef<WalletKeys | null>(null);

  const createWallet = useCallback(
    async (password: string) => {
      const w = Wallet.generate();
      const mnemonic = w.mnemonic ?? "";
      const keys = w.toJSON();
      const addr = await pubkeyToAddress(keys.publicKey);
      await saveWallet(addr, keys, password);
      await refreshWallets();
      pendingRef.current = keys;
      // Fund the new account in the background so it can post immediately.
      getXrgeBalance(keys.publicKey)
        .then((bal) => (bal <= 0 ? requestFaucet(keys) : false))
        .catch(() => {});
      return { mnemonic, address: addr };
    },
    [refreshWallets],
  );

  const finalizeOnboarding = useCallback(async () => {
    if (!pendingRef.current) return;
    const keys = pendingRef.current;
    pendingRef.current = null;
    await activate(keys);
  }, [activate]);

  const importMnemonic = useCallback(
    async (mnemonic: string, password: string) => {
      // Same normalization as Qwalla: pasted phrases often carry capitals,
      // newlines or double spaces, which the SDK otherwise rejects.
      const phrase = mnemonic.trim().toLowerCase().split(/\s+/).join(" ");
      const w = Wallet.fromMnemonic(phrase);
      return persistAndActivate(w, password, true);
    },
    [persistAndActivate],
  );

  const importKeys = useCallback(
    async (publicKey: string, privateKey: string, password: string) => {
      const w = Wallet.fromKeys(publicKey.trim(), privateKey.trim());
      if (!w.verify()) throw new Error("Public and private keys do not match.");
      return persistAndActivate(w, password, true);
    },
    [persistAndActivate],
  );

  const unlock = useCallback(
    async (addr: string, password: string) => {
      const keys = await unlockWallet(addr, password);
      await activate(keys);
    },
    [activate],
  );

  const lock = useCallback(() => {
    clearSession();
    clearExtSession();
    setWallet(null);
    setAddress("");
    setBalance(0);
    setIsExtensionWallet(false);
    // Extension sessions aren't in the keystore, so fall back to onboarding
    // when there are no stored wallets to unlock.
    setStatus(wallets.length > 0 ? "locked" : "onboarding");
  }, [wallets.length]);

  const logout = useCallback(
    async (addr: string) => {
      // Stop this device's pushes for the account being removed.
      if (wallet && !isExtensionWallet) await stopPush(wallet);
      clearSession();
      clearExtSession();
      if (addr) await deleteWallet(addr);
      if (addr) await disableBiometric(addr);
      if (wallet) invalidateProfile(wallet.publicKey);
      const list = await listWallets();
      setWallets(list);
      setWallet(null);
      setAddress("");
      setBalance(0);
      setIsExtensionWallet(false);
      setStatus(list.length > 0 ? "locked" : "onboarding");
    },
    [wallet, isExtensionWallet],
  );

  const refreshBalance = useCallback(async () => {
    if (!wallet) return;
    const bal = await getXrgeBalance(wallet.publicKey);
    setBalance(bal);
  }, [wallet]);

  const value = useMemo<AuthState & AuthActions>(
    () => ({
      status,
      wallet,
      publicKey: wallet?.publicKey ?? "",
      address,
      wallets,
      balance,
      isExtensionWallet,
      extensionDetected,
      host,
      createWallet,
      finalizeOnboarding,
      connectExtension,
      importMnemonic,
      importKeys,
      unlock,
      lock,
      logout,
      refreshBalance,
      refreshWallets,
    }),
    [
      status,
      wallet,
      address,
      wallets,
      balance,
      isExtensionWallet,
      extensionDetected,
      host,
      connectExtension,
      createWallet,
      finalizeOnboarding,
      importMnemonic,
      importKeys,
      unlock,
      lock,
      logout,
      refreshBalance,
      refreshWallets,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function getLastAddress(): string {
  try {
    return localStorage.getItem(LAST_ADDR_KEY) ?? "";
  } catch {
    return "";
  }
}
