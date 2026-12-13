// The homepage background moves through morning (0), sunset (1) and night (2).
// The scene showing when the visitor leaves the homepage sets the button colours
// on every other page.

const KEY = "dd-scene";

export function saveScene(scene: number) {
  try {
    window.localStorage.setItem(KEY, String(scene));
  } catch {
    /* storage unavailable: other pages fall back to morning */
  }
}

export function readScene(): number {
  try {
    const value = Number(window.localStorage.getItem(KEY));
    return value === 1 || value === 2 ? value : 0;
  } catch {
    return 0;
  }
}

export function applyStoredScene() {
  document.documentElement.dataset.scene = String(readScene());
}
