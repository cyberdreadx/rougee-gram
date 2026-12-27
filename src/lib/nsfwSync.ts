/**
 * The "NSFW in the iPhone app" switch. It's set on rougee.app and read by the
 * app, which never turns it on itself.
 *
 * Kept as a NIP-78 app-data event (kind 30078) encrypted to the account's own
 * Nostr key, like prefsBackup, so nobody else can read the choice. The tag is
 * deliberately vague for the same reason.
 */
import { getProfile, invalidateProfile } from "./profile";
import { getExtension, getSigner, type NostrSigner } from "./nostrAuth";
import { NOSTR_RELAYS, getPool } from "./nostrFeed";
import { getMirrorPref } from "./nostrMirror";
import { rememberIphoneNsfw } from "./contentPrefs";

const D_TAG = "rougee/view";

async function localSigner(owner: string): Promise<NostrSigner | null> {
  if (getExtension()) return null;
  const s = await getSigner(owner);
  return s.viaExtension || !s.selfCrypt ? null : s;
}

async function newest(signer: NostrSigner): Promise<{ at: number; on: boolean } | null> {
  const evs = await getPool().querySync(
    NOSTR_RELAYS,
    { kinds: [30078], authors: [signer.pubkey], "#d": [D_TAG] },
    { maxWait: 4000 },
  );
  const ev = evs.sort((a, b) => b.created_at - a.created_at)[0];
  if (!ev) return null;
  const v = JSON.parse(await signer.selfCrypt!.decrypt(ev.content)) as { v?: number; iphone?: unknown };
  return { at: ev.created_at, on: v?.v === 1 && v.iphone === true };
}

/** Read the switch. Undefined = couldn't tell (offline, or never set): the last known value stays. */
export async function readIphoneNsfw(owner: string): Promise<boolean | undefined> {
  try {
    const signer = await localSigner(owner);
    const found = signer && (await newest(signer));
    if (!found) return undefined;
    rememberIphoneNsfw(owner, found.on);
    return found.on;
  } catch {
    return undefined;
  }
}

/** Save the switch (website only). Throws with a message to show. */
export async function saveIphoneNsfw(owner: string, publicKey: string, on: boolean): Promise<void> {
  const signer = await localSigner(owner);
  if (!signer?.selfCrypt) throw new Error("This doesn't work while a Nostr extension is signing for you.");
  // The phone reads it with the Nostr key saved in the profile.
  invalidateProfile(publicKey);
  if ((await getProfile(publicKey)).nostrPubkey !== signer.pubkey)
    throw new Error(getMirrorPref()
        ? "Your phone can't read this yet. Tap \"Back up to my profile\" under Your Nostr identity on this page, then try again."
        : "This needs Nostr sharing, which you've turned off. Turn it back on when you make a post, then try again.");
  const last = await newest(signer).catch(() => null);
  const ev = await signer.sign({
    kind: 30078,
    created_at: Math.max(Math.floor(Date.now() / 1000), (last?.at ?? 0) + 1),
    tags: [["d", D_TAG]],
    content: await signer.selfCrypt.encrypt(JSON.stringify({ v: 1, iphone: on })),
  });
  const res = await Promise.allSettled(getPool().publish(NOSTR_RELAYS, ev));
  if (!res.some((r) => r.status === "fulfilled")) throw new Error("Couldn't save. Check your connection and try again.");
  rememberIphoneNsfw(owner, on);
}
