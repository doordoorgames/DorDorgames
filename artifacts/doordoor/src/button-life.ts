/*
  Every slanted button on the site:
  - one indigo, one saturation; the key button sits at 50% lightness and the rest are
    randomly 4 to 12 points lighter or darker (set once per button as --l)
  - a soft shine passes over one random visible button every few seconds
  - pressing squeezes the button in (the .is-press class, so it also works on iPhone)
*/

const BUTTONS = ".rh-slant, a.welcome-five, .dd-public .dd-button, .dd-public .dd-language, .dd-public .dd-menu, .nt .nt-btn";
const KEYS = ".rh-key, .rh-play, .dd-button:not(.dd-secondary):not(.dd-danger), .nt-btn:not(.nt-violet)";

function shade() {
  document.querySelectorAll<HTMLElement>(BUTTONS).forEach((el) => {
    if (el.dataset.shade) return;
    el.dataset.shade = "1";
    if (el.matches(KEYS)) {
      el.style.setProperty("--l", "50");
      return;
    }
    const step = 4 + Math.floor(Math.random() * 9);
    el.style.setProperty("--l", String(50 + (Math.random() < 0.5 ? -step : step)));
  });
}

function visibleButtons() {
  const h = window.innerHeight;
  const w = window.innerWidth;
  return Array.from(document.querySelectorAll<HTMLElement>(BUTTONS)).filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < h && r.right > 0 && r.left < w;
  });
}

function shineOnce() {
  const list = visibleButtons();
  if (list.length && !document.hidden) {
    const el = list[Math.floor(Math.random() * list.length)];
    el.classList.remove("is-shining");
    void el.offsetWidth;
    el.classList.add("is-shining");
    window.setTimeout(() => el.classList.remove("is-shining"), 2000);
  }
  window.setTimeout(shineOnce, 2500 + Math.random() * 4500);
}

function start() {
  shade();
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      shade();
    });
  }).observe(document.body, { childList: true, subtree: true });

  const release = () => {
    document.querySelectorAll(".is-press").forEach((el) => el.classList.remove("is-press"));
  };
  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target as Element | null;
      const button = target?.closest?.(BUTTONS);
      if (button) button.classList.add("is-press");
    },
    true,
  );
  for (const name of ["pointerup", "pointercancel", "dragstart"]) {
    document.addEventListener(name, release, true);
  }
  window.addEventListener("blur", release);

  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    window.setTimeout(shineOnce, 1500);
  }
}

if (typeof window !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
}

export {};
