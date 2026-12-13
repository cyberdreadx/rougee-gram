import { isNative, isNativeIOS } from "./native";

/**
 * Keep bottom-anchored UI (composers, sheets, sign-up buttons) above the
 * on-screen keyboard. Publishes the keyboard's height as the CSS variable
 * `--kb` (0px when closed) and `data-kb-open` on <html>; the CSS lifts
 * floating bars, sheets and modals by that much and pads the page so the
 * focused field can scroll into view.
 *
 * - iOS app: the Keyboard plugin reports the exact height as it animates in
 *   (the web view itself is NOT resized — resize mode "none" — so nothing
 *   jumps twice).
 * - Browsers / in-app browsers / Android (which resizes the view itself):
 *   the visual viewport tells how much of the screen the keyboard covers.
 */
export function initKeyboardInset(): void {
  const root = document.documentElement;
  let last = -1;
  const set = (px: number) => {
    const v = Math.max(0, Math.round(px));
    if (v === last) return;
    last = v;
    root.style.setProperty("--kb", `${v}px`);
    root.toggleAttribute("data-kb-open", v > 0);
    if (v > 0) window.setTimeout(revealFocused, 60);
  };

  // Moving between fields while the keyboard is up: keep the new one visible.
  document.addEventListener("focusin", () => {
    if (root.hasAttribute("data-kb-open")) window.setTimeout(revealFocused, 50);
  });

  if (isNativeIOS) {
    void import("@capacitor/keyboard").then(({ Keyboard, KeyboardResize }) => {
      Keyboard.setResizeMode({ mode: KeyboardResize.None }).catch(() => {});
      Keyboard.addListener("keyboardWillShow", (info) => set(info.keyboardHeight));
      Keyboard.addListener("keyboardWillHide", () => set(0));
    });
    return;
  }
  if (isNative) return; // Android resizes the web view itself

  const vv = window.visualViewport;
  if (!vv) return;
  const update = () => {
    const covered = window.innerHeight - vv.height - vv.offsetTop;
    set(covered > 80 ? covered : 0);
  };
  vv.addEventListener("resize", update);
  vv.addEventListener("scroll", update);
}

/** Scroll the focused field into the visible area above the keyboard. */
function revealFocused(): void {
  const el = document.activeElement as HTMLElement | null;
  if (!el || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !el.isContentEditable) return;
  const r = el.getBoundingClientRect();
  const kb = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--kb")) || 0;
  const visibleBottom = window.innerHeight - kb - 12;
  if (r.bottom > visibleBottom || r.top < 0) el.scrollIntoView({ block: "center", behavior: "smooth" });
}
