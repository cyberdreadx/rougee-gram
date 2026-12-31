/**
 * Spelling fixes for artist names on qRougee tracks. A minted track can't be
 * edited on-chain, so a typo made at mint is corrected where it's shown. Keyed
 * by the exact collection. qRougee has the same list (src/utils/nameFixes.ts).
 */
const FIXES: Record<string, { from: string; to: string }> = {
  // "AI Slop", minted Dec 2026.
  "col:df255dbddd5a257e:AISLONFT": { from: "Cuberdreadx", to: "Cyberdreadx" },
};

/** A name belonging to a sound (`<collectionId>_<tokenId>`), with any known typo corrected. */
export function fixSoundName(soundId: string, name: string): string {
  const f = FIXES[soundId.slice(0, soundId.lastIndexOf("_"))];
  return f ? name.split(f.from).join(f.to) : name;
}
