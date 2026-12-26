// Keeps overlays above the on-screen keyboard on mobile webviews.
//
// Android WebView (edge-to-edge) draws the soft keyboard over the page without
// resizing either the layout or the visual viewport. The Virtual Keyboard API
// exposes the keyboard rectangle; we opt into `overlaysContent` and mirror the
// occluded area into CSS custom properties (`--keyboard-top` /
// `--keyboard-bottom`). Webviews without the API fall back to `visualViewport`,
// which shrinks when the keyboard opens (e.g. iOS Safari).

interface VirtualKeyboardLike {
  overlaysContent: boolean;
  boundingRect: DOMRectReadOnly;
  addEventListener(type: "geometrychange", listener: () => void): void;
}

export function installViewportSync(): void {
  const root = document.documentElement;

  const apply = (top: number, bottom: number) => {
    root.style.setProperty("--keyboard-top", `${Math.round(top)}px`);
    root.style.setProperty("--keyboard-bottom", `${Math.round(bottom)}px`);
    root.classList.toggle("keyboard-open", bottom > 100);
  };

  const vk = (navigator as Navigator & { virtualKeyboard?: VirtualKeyboardLike }).virtualKeyboard;
  if (vk) {
    try {
      vk.overlaysContent = true;
    } catch {
      // Some engines expose the object but do not allow enabling it; the
      // geometrychange listener simply never reports a keyboard.
    }
    const syncKeyboard = () => {
      const rect = vk.boundingRect;
      apply(0, Math.max(0, rect ? rect.height : 0));
    };
    vk.addEventListener("geometrychange", syncKeyboard);
    syncKeyboard();
    return;
  }

  const vv = window.visualViewport;
  if (!vv) return;

  const syncViewport = () => {
    const bottom = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    apply(vv.offsetTop, bottom);
  };
  vv.addEventListener("resize", syncViewport);
  vv.addEventListener("scroll", syncViewport);
  window.addEventListener("resize", syncViewport);
  window.addEventListener("orientationchange", syncViewport);
  syncViewport();
}
