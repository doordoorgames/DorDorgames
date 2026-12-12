import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "wouter";
import { useGetAuthMe } from "@workspace/api-client-react";
import { useSiteLanguage } from "@/components/site-language";
import { useLiveGames } from "@/hooks/use-live-games";
import { HOSTING_PACKAGES, HOURS_PER_BLOCK } from "@/hosting-packages";
import "./rooftop-home.css";

const motionPreference = "(prefers-reduced-motion: reduce)";

// Light, phone-sized copies of the posters. Unknown posters fall back to the original file.
const posterThumbs: Record<string, string> = {
  "/images/game-spy-v5.png": "/images/home/game-spy-v5.webp",
  "/images/game-tfadhloon-v4.png": "/images/home/game-tfadhloon-v4.webp",
  "/images/game-forehead-v2.jpg": "/images/home/game-forehead-v2.webp",
  "/images/game-guess-v5.jpg": "/images/home/game-guess-v5.webp",
  "/images/game-charades-v3.png": "/images/home/game-charades-v3.webp",
};

const tilts = [-4, 2.5, -1.5, 3, -3, 1.5, -2.5, 2];

function hoursLabel(hours: number, ar: boolean) {
  if (!ar) return `${hours} hours`;
  if (hours === 2) return "ساعتين";
  if (hours <= 10) return `${hours} ساعات`;
  return `${hours} ساعة`;
}

/* ------------------------------------------------------------------ */
/* Rain                                                                */
/* ------------------------------------------------------------------ */

interface Drop {
  x: number;
  y: number;
  depth: number;
  glintAt: number | null;
}

interface Glint {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  spin: number;
  trail: number;
}

interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  tint: number;
  fall: number;
}

interface Ripple {
  x: number;
  y: number;
  age: number;
}

const RIPPLE_LAGS = [0];

function makeSprite(
  size: number,
  paint: (c: CanvasRenderingContext2D, half: number) => void,
) {
  const sprite = document.createElement("canvas");
  sprite.width = size;
  sprite.height = size;
  const c = sprite.getContext("2d");
  if (c) paint(c, size / 2);
  return sprite;
}

function glowSprite(stops: [string, string, string, string]) {
  return makeSprite(64, (c, h) => {
    const g = c.createRadialGradient(h, h, 0, h, h, h);
    g.addColorStop(0, stops[0]);
    g.addColorStop(0.22, stops[1]);
    g.addColorStop(0.55, stops[2]);
    g.addColorStop(1, stops[3]);
    c.fillStyle = g;
    c.fillRect(0, 0, h * 2, h * 2);
  });
}

function starSprite() {
  return makeSprite(128, (c, h) => {
    c.globalCompositeOperation = "lighter";
    const ray = (angle: number, length: number, width: number) => {
      c.save();
      c.translate(h, h);
      c.rotate(angle);
      const g = c.createLinearGradient(0, 0, length, 0);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.3, "rgba(255,200,246,0.75)");
      g.addColorStop(1, "rgba(190,110,255,0)");
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(0, -width);
      c.lineTo(length, 0);
      c.lineTo(0, width);
      c.closePath();
      c.fill();
      c.restore();
    };
    for (let k = 0; k < 4; k++) ray((k * Math.PI) / 2, h * 0.98, 2.4);
    for (let k = 0; k < 4; k++) {
      ray(Math.PI / 4 + (k * Math.PI) / 2, h * 0.46, 1.5);
    }
    const core = c.createRadialGradient(h, h, 0, h, h, h * 0.24);
    core.addColorStop(0, "rgba(255,255,255,1)");
    core.addColorStop(0.5, "rgba(255,214,250,0.65)");
    core.addColorStop(1, "rgba(255,150,240,0)");
    c.fillStyle = core;
    c.fillRect(0, 0, h * 2, h * 2);
  });
}

function backOut(p: number) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
}

function startRain(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const ctx = context;

  const glows = [
    glowSprite([
      "rgba(255,255,255,1)",
      "rgba(255,170,236,0.8)",
      "rgba(255,62,165,0.25)",
      "rgba(255,62,165,0)",
    ]),
    glowSprite([
      "rgba(250,240,255,1)",
      "rgba(196,150,255,0.75)",
      "rgba(140,80,255,0.22)",
      "rgba(140,80,255,0)",
    ]),
    glowSprite([
      "rgba(255,255,255,1)",
      "rgba(170,236,255,0.75)",
      "rgba(80,200,255,0.2)",
      "rgba(80,200,255,0)",
    ]),
  ];
  const star = starSprite();

  let width = 0;
  let height = 0;
  let frame = 0;
  let previous = 0;

  // Every 45 to 60 raindrops, one of them catches the light.
  const nextGap = () => 90 + Math.floor(Math.random() * 30);
  let untilGlint = nextGap();

  const count = Math.round(
    Math.min(
      45,
      Math.max(22, (window.innerWidth * window.innerHeight) / 9000),
    ),
  );
  const drops: Drop[] = Array.from({ length: count }, () => ({
    x: Math.random(),
    y: Math.random() * 1.16 - 0.08,
    depth: 0.15 + Math.random() * 0.85,
    glintAt: null,
  }));
  const glints: Glint[] = [];
  const bits: Bit[] = [];
  const ripples: Ripple[] = [];
  const finger = { x: -999, y: -999, on: false, touch: false, power: 0 };

  function resize() {
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
  }

  function addBit(bit: Bit) {
    if (bits.length > 520) bits.shift();
    bits.push(bit);
  }

  function recycle(drop: Drop) {
    drop.y = -0.08;
    drop.x = Math.random() * 1.08;
    drop.glintAt = null;
    untilGlint -= 1;
    if (untilGlint <= 0) {
      drop.glintAt = 0.16 + Math.random() * 0.6;
      untilGlint = nextGap();
    }
  }

  function spawnGlint(x: number, y: number, depth: number) {
    if (glints.length > 28) glints.shift();
    const fall = (0.46 + depth * 0.95) * height;
    glints.push({
      x,
      y,
      vx: -0.085 * depth * width * 0.3,
      vy: fall * 0.22,
      age: 0,
      life: 0.75 + depth * 0.5,
      size: 8 + depth * 22,
      spin: Math.random() * Math.PI,
      trail: 0,
    });
    const pieces = 8 + Math.round(depth * 10);
    for (let k = 0; k < pieces; k++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (40 + Math.random() * 110) * (0.5 + depth);
      addBit({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 30,
        age: 0,
        life: 0.45 + Math.random() * 0.6,
        size: 0.8 + Math.random() * 1.6 * (0.5 + depth),
        tint: k % 3,
        fall: 150,
      });
    }
  }

  function splash(x: number, y: number, nx: number, ny: number, depth: number) {
    const pieces = 3 + Math.round(depth * 4);
    for (let k = 0; k < pieces; k++) {
      addBit({
        x,
        y,
        vx: nx * (30 + Math.random() * 80) + (Math.random() - 0.5) * 50,
        vy: Math.min(ny, 0) * (30 + Math.random() * 60) - (50 + Math.random() * 110),
        age: 0,
        life: 0.3 + Math.random() * 0.35,
        size: 0.9 + depth * 1.5,
        tint: k % 2,
        fall: 560,
      });
    }
  }

  function draw(time: number) {
    const dt = previous ? Math.min((time - previous) / 1000, 0.04) : 0;
    previous = time;

    finger.power += ((finger.on ? 1 : 0) - finger.power) * Math.min(1, dt * 9);
    const shielding = finger.power > 0.25;
    const radius = (finger.touch ? 66 : 54) * finger.power;

    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = "round";

    for (const drop of drops) {
      drop.y += dt * (0.46 + drop.depth * 0.95);
      drop.x -= dt * 0.085 * drop.depth;
      if (drop.y > 1.08) recycle(drop);
      if (drop.x < -0.04) drop.x = 1.04;

      const x = drop.x * width;
      const y = drop.y * height;

      if (shielding) {
        const dx = x - finger.x;
        const dy = y - finger.y;
        const distance = Math.hypot(dx, dy);
        if (distance < radius) {
          const nx = dx / (distance || 1);
          const ny = dy / (distance || 1);
          splash(
            finger.x + nx * radius,
            finger.y + ny * radius,
            nx,
            ny,
            drop.depth,
          );
          recycle(drop);
          continue;
        }
      }

      if (drop.glintAt !== null && drop.y >= drop.glintAt) {
        spawnGlint(x, y, drop.depth);
        drop.glintAt = null;
      }

      const length = 5 + drop.depth * 25;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + length * 0.23, y - length);
      ctx.lineWidth = 0.45 + drop.depth * 1.45;
      ctx.strokeStyle =
        drop.glintAt !== null
          ? `rgba(255,214,250,${0.2 + drop.depth * 0.35})`
          : `rgba(190,150,255,${0.06 + drop.depth * 0.22})`;
      ctx.stroke();
    }

    ctx.globalCompositeOperation = "lighter";

    for (let k = glints.length - 1; k >= 0; k--) {
      const g = glints[k];
      g.age += dt;
      if (g.age >= g.life) {
        glints.splice(k, 1);
        continue;
      }
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      g.trail += dt;
      while (g.trail > 0.028) {
        g.trail -= 0.028;
        addBit({
          x: g.x + (Math.random() - 0.5) * 4,
          y: g.y + (Math.random() - 0.5) * 4,
          vx: (Math.random() - 0.5) * 26,
          vy: 10 + Math.random() * 30,
          age: 0,
          life: 0.35 + Math.random() * 0.45,
          size: 0.6 + Math.random() * 1.2 * (g.size / 14),
          tint: Math.random() < 0.5 ? 0 : 2,
          fall: 60,
        });
      }
      const t = g.age / g.life;
      const swell = t < 0.2 ? backOut(t / 0.2) : 1 - Math.pow((t - 0.2) / 0.8, 1.5);
      const twinkle = 0.8 + 0.2 * Math.sin(g.age * 40 + g.spin * 7);
      const s = g.size * swell * twinkle;
      if (s <= 0.2) continue;
      ctx.globalAlpha = Math.min(1, swell) * 0.6;
      ctx.drawImage(glows[0], g.x - s * 1.4, g.y - s * 1.4, s * 2.8, s * 2.8);
      ctx.globalAlpha = Math.min(1, swell);
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate(g.spin + g.age * 1.8);
      ctx.drawImage(star, -s, -s, s * 2, s * 2);
      ctx.restore();
    }

    for (let k = bits.length - 1; k >= 0; k--) {
      const b = bits[k];
      b.age += dt;
      if (b.age >= b.life) {
        bits.splice(k, 1);
        continue;
      }
      b.vy += b.fall * dt;
      b.vx *= 1 - dt * 1.5;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      const fade = 1 - b.age / b.life;
      const s = b.size * 3.2 * (0.6 + 0.4 * fade);
      ctx.globalAlpha = fade;
      ctx.drawImage(glows[b.tint], b.x - s, b.y - s, s * 2, s * 2);
    }

    ctx.strokeStyle = "rgba(255,120,220,1)";
    if (finger.power > 0.05) {
      ctx.globalAlpha = 0.1 * finger.power;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(finger.x, finger.y, radius, Math.PI * 1.08, Math.PI * 1.92);
      ctx.stroke();
    }
    for (let k = ripples.length - 1; k >= 0; k--) {
      const r = ripples[k];
      r.age += dt;
      if (r.age > 0.9) {
        ripples.splice(k, 1);
        continue;
      }
      for (const lag of RIPPLE_LAGS) {
        const t = (r.age - lag) / 0.6;
        if (t <= 0 || t >= 1) continue;
        const ease = 1 - Math.pow(1 - t, 3);
        ctx.globalAlpha = (1 - t) * 0.22;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.arc(r.x, r.y, 4 + ease * 38, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    frame = requestAnimationFrame(draw);
  }

  function onMouse(event: PointerEvent) {
    if (event.pointerType !== "mouse") return;
    finger.x = event.clientX;
    finger.y = event.clientY;
    finger.on = true;
    finger.touch = false;
  }

  function onDown(event: PointerEvent) {
    ripples.push({ x: event.clientX, y: event.clientY, age: 0 });
    if (ripples.length > 6) ripples.shift();
    for (let k = 0; k < 4; k++) {
      const angle = (k / 4) * Math.PI * 2 + Math.random() * 0.6;
      const speed = 40 + Math.random() * 40;
      addBit({
        x: event.clientX,
        y: event.clientY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        age: 0,
        life: 0.25 + Math.random() * 0.15,
        size: 0.7 + Math.random() * 0.5,
        tint: k % 2,
        fall: 220,
      });
    }
  }

  function onTouch(event: TouchEvent) {
    const point = event.touches[0];
    if (!point) return;
    finger.x = point.clientX;
    finger.y = point.clientY;
    finger.on = true;
    finger.touch = true;
  }

  function onTouchEnd(event: TouchEvent) {
    if (event.touches.length === 0) finger.on = false;
  }

  function onOut(event: MouseEvent) {
    if (!event.relatedTarget) finger.on = false;
  }

  window.addEventListener("resize", resize);
  window.addEventListener("pointermove", onMouse, { passive: true });
  window.addEventListener("pointerdown", onDown, { passive: true });
  window.addEventListener("touchstart", onTouch, { passive: true });
  window.addEventListener("touchmove", onTouch, { passive: true });
  window.addEventListener("touchend", onTouchEnd, { passive: true });
  window.addEventListener("touchcancel", onTouchEnd, { passive: true });
  document.addEventListener("mouseout", onOut);
  resize();
  frame = requestAnimationFrame(draw);

  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", resize);
    window.removeEventListener("pointermove", onMouse);
    window.removeEventListener("pointerdown", onDown);
    window.removeEventListener("touchstart", onTouch);
    window.removeEventListener("touchmove", onTouch);
    window.removeEventListener("touchend", onTouchEnd);
    window.removeEventListener("touchcancel", onTouchEnd);
    document.removeEventListener("mouseout", onOut);
    ctx.clearRect(0, 0, width, height);
  };
}

/* ------------------------------------------------------------------ */
/* Neon story: one phone opens a room, everyone joins from their own  */
/* ------------------------------------------------------------------ */

function Phone({ x, y, w, h, tilt = 0 }: { x: number; y: number; w: number; h: number; tilt?: number }) {
  return (
    <g transform={`rotate(${tilt} ${x + w / 2} ${y + h / 2})`}>
      <rect x={x} y={y} width={w} height={h} rx={w * 0.16} />
      <line x1={x + w * 0.38} y1={y + h * 0.07} x2={x + w * 0.62} y2={y + h * 0.07} />
    </g>
  );
}

function OneShapes() {
  return (
    <>
      <Phone x={38} y={14} w={44} h={86} />
      <rect x={41} y={50} width={38} height={15} rx={2} />
      <text x={60} y={61} textAnchor="middle">48213</text>
      <path d="M51 80 h18 M60 71 v18" />
    </>
  );
}

function AllShapes() {
  return (
    <>
      <Phone x={8} y={30} w={30} h={58} tilt={-14} />
      <Phone x={45} y={20} w={30} h={58} />
      <Phone x={82} y={30} w={30} h={58} tilt={14} />
      <path d="M23 52 l3 3 l6 -7 M56 44 l3 3 l6 -7 M95 52 l3 3 l6 -7" />
    </>
  );
}

/* Like a ramen-shop sign: one half lights while the other goes dark,
   but the dark tubes stay visible, then they swap. */
function NeonStory({ ar }: { ar: boolean }) {
  return (
    <div className="rh-story" dir={ar ? "rtl" : "ltr"}>
      <figure className="rh-panel rh-panel-one">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <g className="rh-tube rh-off"><OneShapes /></g>
          <g className="rh-tube rh-on"><OneShapes /></g>
        </svg>
        <figcaption>{ar ? "واحد يفتح غرفة" : "One opens a room"}</figcaption>
      </figure>

      <svg className="rh-arrow" viewBox="0 0 40 20" aria-hidden="true">
        <path className="rh-tube" d={ar ? "M36 10 H6 M14 3 L5 10 L14 17" : "M4 10 H34 M26 3 L35 10 L26 17"} />
      </svg>

      <figure className="rh-panel rh-panel-all">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <g className="rh-tube rh-off"><AllShapes /></g>
          <g className="rh-tube rh-on"><AllShapes /></g>
        </svg>
        <figcaption>{ar ? "والباقي يدخلون ببلاش" : "Everyone else joins free"}</figcaption>
      </figure>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function RooftopHome() {
  const account = useGetAuthMe();
  const { ar, toggleLanguage } = useSiteLanguage();
  const { games } = useLiveGames();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [paused, setPaused] = useState(
    () => window.matchMedia(motionPreference).matches,
  );
  const t = (en: string, arabic: string) => (ar ? arabic : en);

  useEffect(() => {
    const preference = window.matchMedia(motionPreference);
    const update = (event: MediaQueryListEvent) => setPaused(event.matches);
    preference.addEventListener("change", update);
    if (!window.location.hash) window.scrollTo(0, 0);
    return () => preference.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (paused || !canvas.current) return undefined;
    return startRain(canvas.current);
  }, [paused]);

  const deck = games.filter(
    (game) =>
      game.status === "active" &&
      !game.hidden &&
      !game.privateTest &&
      Boolean(game.imageUrl),
  );

  const motionLabel = paused
    ? t("Resume rain", "تشغيل المطر")
    : t("Pause rain", "إيقاف المطر");

  const className = ["rh", "rh-docked", paused ? "rh-still" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={className} lang={ar ? "ar" : "en"} dir={ar ? "rtl" : "ltr"}>
      <canvas ref={canvas} className="rh-rain" aria-hidden="true" />

      <header className="rh-top">
        <button
          className="rh-slant rh-violet rh-motion"
          type="button"
          aria-label={motionLabel}
          aria-pressed={paused}
          onClick={() => setPaused(!paused)}
        >
          <span>
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
              <path
                className="rh-cloud"
                d="M6.5 16a3.5 3.5 0 0 1-.4-6.98 5 5 0 0 1 9.6-1.6A3.75 3.75 0 1 1 17.25 16z"
              />
              <g className="rh-drops">
                <line x1="8.5" y1="18.5" x2="8" y2="20.5" />
                <line x1="12.5" y1="18.5" x2="12" y2="20.5" />
                <line x1="16.5" y1="18.5" x2="16" y2="20.5" />
              </g>
            </svg>
          </span>
        </button>
        <button
          className="rh-slant rh-violet rh-lang"
          type="button"
          aria-label={ar ? "Switch to English" : "التبديل إلى العربية"}
          onClick={toggleLanguage}
        >
          <span lang={ar ? "en" : "ar"}>{ar ? "EN" : "ع"}</span>
        </button>
      </header>

      <main>
        <h1 className="sr-only">دور دور</h1>

        <div className="rh-stage">
          <div className="rh-wall" aria-hidden="true">
            <span className="rh-spill rh-spill-logo" />
            <span className="rh-spill rh-spill-one" />
            <span className="rh-spill rh-spill-all" />
          </div>
          <img
            className="rh-logo"
            src="/images/logo-neon.webp"
            width={400}
            height={376}
            fetchPriority="high"
            alt={t("Dor Dor", "دور دور")}
          />
          <NeonStory ar={ar} />
        </div>

        <section className="rh-deck" aria-labelledby="rh-games">
          <h2 id="rh-games" className="sr-only">
            {t("Games", "الألعاب")}
          </h2>
          <div className="rh-cards">
            {deck.map((game, index) => {
              const poster = game.imageUrl
                ? (posterThumbs[game.imageUrl] ?? game.imageUrl)
                : "";
              const style = {
                "--i": index,
                "--r": `${tilts[index % tilts.length]}deg`,
              } as CSSProperties;
              return (
                <a
                  key={game.id}
                  className="rh-card"
                  href={game.externalUrl || game.route}
                  aria-label={ar ? game.titleAr : game.title}
                  style={style}
                >
                  <span className="rh-card-face">
                    <img
                      src={poster}
                      alt=""
                      width={480}
                      height={720}
                      decoding="async"
                    />
                  </span>
                </a>
              );
            })}
          </div>
        </section>

        <section className="rh-passes" aria-labelledby="rh-passes-title">
          <h2 id="rh-passes-title">
            <span className="rh-slant rh-gold">
              <span>{t("Hosting packages", "باقات الاستضافة")}</span>
            </span>
          </h2>
          <div className="rh-packs">
            {HOSTING_PACKAGES.map((pack) => {
              const hours = (pack.paid + pack.bonus) * HOURS_PER_BLOCK;
              const tone = pack.id === "game-night" ? "rh-pink" : "rh-violet";
              return (
                <Link
                  key={pack.id}
                  href={`/checkout?package=${pack.id}`}
                  className={`rh-slant rh-pack ${tone}`}
                >
                  <span className="rh-pack-body">
                    <span className="rh-pack-info">
                      <span className="rh-pack-name">
                        {ar ? pack.nameAr : pack.name}
                      </span>
                      <strong className="rh-pack-hours">
                        {hoursLabel(hours, ar)}
                      </strong>
                    </span>
                    <span className="rh-slant rh-gold rh-price">
                      <span>
                        <b>{pack.price}</b>
                        <small>{ar ? "د.ك" : "KD"}</small>
                      </span>
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
          <Link className="rh-join" href="/join">
            <span>{t("Join a room", "انضم إلى غرفة")}</span>
          </Link>
        </section>
      </main>

      <nav
        className="rh-dock"
        aria-label={t("Play", "اللعب")}
      >
        <Link className="rh-slant rh-pink rh-play" href="/host">
          <span>{t("Start playing", "ابدأ اللعب")}</span>
        </Link>
        <Link className="rh-slant rh-violet rh-login" href="/account">
          {account.data ? (
            <span className="inline-flex items-center gap-2">
              <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-white/20">
                {account.data.fullName.trim().charAt(0).toUpperCase()}
              </span>
              {t("My account", "حسابي")}
            </span>
          ) : <span>{account.isPending ? t("Account", "الحساب") : t("Log in", "تسجيل الدخول")}</span>}
        </Link>
      </nav>
    </div>
  );
}
