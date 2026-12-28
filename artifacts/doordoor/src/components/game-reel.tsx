import { useEffect, useRef, type ReactNode } from "react";

const PX_PER_SECOND = 26;
const RESUME_MS = 2200;

/**
 * One endless row of posters, always in the same order. It drifts slowly so people see there is
 * more, follows the finger at any time, and stands still on the chosen game.
 */
export function GameReel({ items, ar, chosen }: {
  items: { id: string; node: (copy: boolean) => ReactNode }[];
  ar: boolean;
  chosen: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const started = useRef("");
  // The row is laid out left to right; Arabic starts from the right and drifts the other way.
  const order = ar ? [...items].reverse() : items;
  const count = items.length;

  useEffect(() => {
    const el = box.current;
    if (!el || !count) return;
    const lap = () => (el.children[count] as HTMLElement).offsetLeft - (el.children[0] as HTMLElement).offsetLeft;
    const start = () => { el.scrollLeft = ar ? lap() * 2 - el.clientWidth : lap(); };
    if (started.current !== `${ar}:${count}`) { start(); started.current = `${ar}:${count}`; }

    const centre = (cell: HTMLElement) => el.scrollTo({ left: cell.offsetLeft + cell.offsetWidth / 2 - el.clientWidth / 2, behavior: "smooth" });
    if (chosen) {
      // Of the three copies, the one nearest to the middle of the screen comes to the centre.
      const middle = el.getBoundingClientRect().left + el.clientWidth / 2;
      const away = (cell: HTMLElement) => { const r = cell.getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - middle); };
      const cells = [...el.querySelectorAll<HTMLElement>(`[data-game="${CSS.escape(chosen)}"]`)];
      centre(cells.sort((a, b) => away(a) - away(b))[0]);
      return;
    }

    let frame = 0, last = 0, at = el.scrollLeft, held = false, quietUntil = 0;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rest = () => { quietUntil = performance.now() + RESUME_MS; };
    const hold = () => { held = true; };
    const release = () => { held = false; rest(); };
    // Our own steps never move more than a pixel or two; anything bigger is the person.
    const onScroll = () => { if (Math.abs(el.scrollLeft - at) > 3) { at = el.scrollLeft; rest(); } };
    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      const seconds = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (held || now < quietUntil) { at = el.scrollLeft; return; }
      const size = lap();
      if (!still) at += (ar ? -1 : 1) * PX_PER_SECOND * seconds;
      if (at >= size * 2 - el.clientWidth / 2) at -= size;
      else if (at < size - el.clientWidth / 2) at += size;
      el.scrollLeft = at;
    };
    frame = requestAnimationFrame(step);
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("pointerdown", hold);
    el.addEventListener("wheel", rest, { passive: true });
    for (const name of ["pointerup", "pointercancel"]) window.addEventListener(name, release);
    el.addEventListener("focusin", rest);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("pointerdown", hold);
      el.removeEventListener("wheel", rest);
      for (const name of ["pointerup", "pointercancel"]) window.removeEventListener(name, release);
      el.removeEventListener("focusin", rest);
    };
  }, [ar, count, chosen]);

  return (
    <div ref={box} className={chosen ? "hd-reel has-pick" : "hd-reel"}>
      {[0, 1, 2].flatMap((lap) => order.map((item) => (
        <div key={`${lap}:${item.id}`} data-game={item.id} className={chosen === item.id ? "hd-cell is-chosen" : "hd-cell"} aria-hidden={lap !== 1 || undefined}>
          {item.node(lap !== 1)}
        </div>
      )))}
    </div>
  );
}
