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

/**
 * The button that submits what's being typed: the first primary or submit
 * button after the field, inside a nearby container (form, card, step).
 */
function actionAfter(el: HTMLElement): HTMLElement | null {
  let box: HTMLElement | null = el.parentElement;
  for (let depth = 0; box && depth < 5; depth++, box = box.parentElement) {
    const btns = box.querySelectorAll<HTMLElement>("button.btn-primary, button[type=submit]");
    for (const b of btns) {
      const after = el.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
      if (after && b.offsetParent !== null) return b;
    }
  }
  return null;
}

/**
 * Scroll the focused field into the visible area above the keyboard, together
 * with its Continue / Unlock button when both fit, so you can tap it without
 * closing the keyboard first.
 */
function revealFocused(): void {
  const el = document.activeElement as HTMLElement | null;
  if (!el || (!/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !el.isContentEditable)) return;
  const r = el.getBoundingClientRect();
  const kb = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--kb")) || 0;
  const topLimit = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-top")) || 0) + 12;
  const visibleBottom = window.innerHeight - kb - 12;
  const btn = actionAfter(el);
  const bottom = Math.max(r.bottom, btn?.getBoundingClientRect().bottom ?? 0);
  if (bottom <= visibleBottom && r.top >= topLimit) return;

  // Inside a scrolling sheet or modal: let the browser find the scroller.
  const page = document.scrollingElement ?? document.documentElement;
  const inSheet = !!el.closest(".kb-lift, [role=dialog]");
  if (inSheet || page.scrollHeight <= window.innerHeight) {
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    return;
  }
  // Bring the button's bottom just above the keyboard, but never push the
  // field itself off the top.
  let delta = bottom - visibleBottom;
  if (r.top - delta < topLimit) delta = r.top - topLimit;
  window.scrollBy({ top: delta, behavior: "smooth" });
}
