import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useSiteLanguage } from "@/components/site-language";
import { useLiveGames } from "@/hooks/use-live-games";
import "./rooftop-home.css";

const featuredGames = [
  "spy",
  "tfadhloon",
  "forehead",
  "guessthecharacter",
  "charades",
];
const motionPreference = "(prefers-reduced-motion: reduce)";

interface Drop {
  x: number;
  y: number;
  depth: number;
  sparkleAt: number | null;
}

function startRain(canvas: HTMLCanvasElement, opening: HTMLElement) {
  const context = canvas.getContext("2d");
  if (!context) return;

  let frame = 0;
  let width = 0;
  let height = 0;
  let previousTime = 0;
  let cameraX = 0;
  let cameraY = 0;
  let targetX = 0;
  let targetY = 0;

  const nextSparkleGap = () => 10 + Math.floor(Math.random() * 6);
  let dropsUntilSparkle = nextSparkleGap();
  const drops: Drop[] = Array.from({ length: 170 }, () => ({
    x: Math.random(),
    y: Math.random(),
    depth: 0.15 + Math.random() * 0.85,
    sparkleAt: null,
  }));

  function resize() {
    const scale = Math.min(window.devicePixelRatio, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = width * scale;
    canvas.height = height * scale;
    context!.setTransform(scale, 0, 0, scale, 0, 0);
  }

  function draw(time: number) {
    const delta = previousTime
      ? Math.min((time - previousTime) / 1000, 0.04)
      : 0;
    previousTime = time;
    cameraX += (targetX - cameraX) * 0.07;
    cameraY += (targetY - cameraY) * 0.07;
    opening.style.setProperty("--camera-x", `${cameraX}px`);
    opening.style.setProperty("--camera-y", `${cameraY}px`);
    context!.clearRect(0, 0, width, height);
    const artwork = opening.getBoundingClientRect();
    const logoHalfWidth = Math.min(artwork.width, 650) * 0.34;

    for (const drop of drops) {
      drop.y += delta * (0.46 + drop.depth * 0.95);
      drop.x -= delta * 0.085 * drop.depth;
      if (drop.y > 1.08) {
        drop.y = -0.08;
        drop.x = Math.random();
        drop.sparkleAt = null;
        if (--dropsUntilSparkle === 0) {
          drop.sparkleAt = 0.18 + Math.random() * 0.55;
          dropsUntilSparkle = nextSparkleGap();
        }
      }
      if (drop.x < -0.04) drop.x = 1.04;

      const x = drop.x * width + cameraX * drop.depth;
      const y = drop.y * height + cameraY * drop.depth;
      const crossesLogo =
        y > artwork.top + artwork.height * 0.1 &&
        y < artwork.bottom - artwork.height * 0.09 &&
        Math.abs(x - width / 2) < logoHalfWidth;
      const opacity = crossesLogo ? 0.2 : 1;
      const length = 5 + drop.depth * 25;

      context!.beginPath();
      context!.moveTo(x, y);
      context!.lineTo(x + length * 0.23, y - length);
      context!.lineWidth = 0.45 + drop.depth * 1.45;
      context!.strokeStyle = `rgba(214,183,250,${opacity * (0.15 + drop.depth * 0.5)})`;
      context!.stroke();

      if (drop.sparkleAt === null) continue;
      const phase = 1 - Math.abs(drop.y - drop.sparkleAt) / 0.075;
      if (phase <= 0) continue;
      const radius = (2 + drop.depth * 4.5) * phase;
      context!.beginPath();
      context!.moveTo(x - radius, y);
      context!.lineTo(x + radius, y);
      context!.moveTo(x, y - radius * 1.5);
      context!.lineTo(x, y + radius * 1.5);
      context!.lineWidth = 0.7 + phase * 0.55;
      context!.strokeStyle = `rgba(248,223,255,${phase * phase * opacity * 0.86})`;
      context!.stroke();
    }

    frame = requestAnimationFrame(draw);
  }

  function move(event: PointerEvent) {
    const bounds = opening.getBoundingClientRect();
    targetX = ((event.clientX - bounds.left) / bounds.width - 0.5) * 32;
    targetY = ((event.clientY - bounds.top) / bounds.height - 0.5) * 20;
  }

  function leave() {
    targetX = 0;
    targetY = 0;
  }

  window.addEventListener("resize", resize);
  opening.addEventListener("pointermove", move);
  opening.addEventListener("pointerleave", leave);
  resize();
  frame = requestAnimationFrame(draw);

  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", resize);
    opening.removeEventListener("pointermove", move);
    opening.removeEventListener("pointerleave", leave);
    opening.style.removeProperty("--camera-x");
    opening.style.removeProperty("--camera-y");
    context.clearRect(0, 0, width, height);
  };
}

export default function RooftopHome() {
  const { ar, toggleLanguage } = useSiteLanguage();
  const { games } = useLiveGames();
  const canvas = useRef<HTMLCanvasElement>(null);
  const opening = useRef<HTMLDivElement>(null);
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
    if (paused || !canvas.current || !opening.current) return undefined;
    return startRain(canvas.current, opening.current);
  }, [paused]);

  const motionLabel = paused
    ? t("Resume motion", "تشغيل الحركة")
    : t("Pause motion", "إيقاف الحركة");

  return (
    <div
      className={paused ? "rooftop-home motion-paused" : "rooftop-home"}
      lang={ar ? "ar" : "en"}
      dir={ar ? "rtl" : "ltr"}
    >
      <canvas ref={canvas} className="rain" aria-hidden="true" />
      <header className="top">
        <button
          className="motion"
          type="button"
          aria-label={motionLabel}
          aria-pressed={paused}
          onClick={() => setPaused(!paused)}
        >
          <i className="motion-mark" aria-hidden="true" />
        </button>
        <button
          className="language"
          type="button"
          lang={ar ? "en" : "ar"}
          onClick={toggleLanguage}
        >
          {ar ? "English" : "العربية"}
        </button>
      </header>

      <main>
        <div className="opening" ref={opening}>
          <div className="city">
            <div className="photo">
              <img
                src="/images/hero-city.jpg"
                width={1080}
                height={974}
                fetchPriority="high"
                alt={t(
                  "Dor Dor logo above the city rooftops at night",
                  "شعار دور دور فوق أسطح مدينة ليلاً",
                )}
              />
            </div>
            <div className="mist" aria-hidden="true" />
          </div>
        </div>

        <div className="scenes">
          <section className="ledge" aria-labelledby="rooftop-title">
            <div className="landing-backdrop" aria-hidden="true" />
            <div className="steam" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
            <div className="porch">
              <h1 id="rooftop-title" className="sr-only">
                دور دور
              </h1>
              <div className="actions">
                <Link className="action" href="/host">
                  {t("Start playing", "ابدأ اللعب")}
                </Link>
                <a className="action" href="#games">
                  {t("Browse games", "تصفّح الألعاب")}
                </a>
              </div>
            </div>
          </section>

          <section id="games" className="games" aria-labelledby="rooftop-games">
            <h2 id="rooftop-games" className="sr-only">
              {t("Tonight’s games", "ألعاب الليلة")}
            </h2>
            <div className="posters">
              {featuredGames.map((id) => {
                const game = games.find((item) => item.id === id);
                if (!game?.imageUrl) return null;
                return (
                  <a
                    href={game.externalUrl}
                    key={id}
                    aria-label={ar ? game.titleAr : game.title}
                  >
                    <div className="photo">
                      <img
                        src={game.imageUrl}
                        alt=""
                        width={240}
                        height={360}
                        loading="lazy"
                      />
                    </div>
                  </a>
                );
              })}
            </div>
            <nav
              className="utility"
              aria-label={t(
                "Dor Dor account and hosting",
                "حساب دور دور والاستضافة",
              )}
            >
              <Link href="/join">{t("Join a room", "انضم إلى غرفة")}</Link>
              <Link href="/account">{t("Dor Dor ID", "معرّف دور دور")}</Link>
              <Link href="/pricing">
                {t("Hosting packages", "باقات الاستضافة")}
              </Link>
            </nav>
            <details id="how-it-works" className="how-to-play">
              <summary>{t("How to play", "كيف تلعب")}</summary>
              <p>
                {t(
                  "Choose a game, open a room, then share the room code. Your friends can join for free.",
                  "اختر لعبة وافتح غرفة، ثم شارك رمز الغرفة. ينضم أصدقاؤك مجاناً.",
                )}
              </p>
            </details>
          </section>
          <div className="moon-roofs" aria-hidden="true" />
        </div>
      </main>
    </div>
  );
}
