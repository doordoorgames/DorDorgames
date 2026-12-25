import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "wouter";
import { useGetAuthMe } from "@workspace/api-client-react";
import { useSiteLanguage } from "@/components/site-language";
import { useLiveGames } from "@/hooks/use-live-games";
import { tokenPricing, HOSTING_PACKAGES, HOURS_PER_BLOCK } from "@/hosting-packages";
import { saveScene } from "@/time-of-day";
import "./rooftop-home.css";
import "@/indigo.css";
import { IndigoBackdrop } from "@/components/indigo-backdrop";
import { posterThumbs } from "@/poster-thumbs";
import { CreateOrJoin } from "@/components/create-or-join";
import { BuyWords, CreateWords, JoinWords, JOIN_HREF, useCreateHref } from "@/components/words";
import { GameSheet, synopses } from "@/components/game-sheet";
import { TokenPosters } from "@/components/token-posters";

const tilts = [-4, 2.5, -1.5, 3, -3, 1.5, -2.5, 2];

function hoursLabel(hours: number, ar: boolean) {
  if (!ar) return `${hours} hours`;
  if (hours === 2) return "ساعتين";
  if (hours <= 10) return `${hours} ساعات`;
  return `${hours} ساعة`;
}

/* ------------------------------------------------------------------ */
/* Sliding background: pans left to right and back, and blends to the */
/* next time of day each time it reaches an end.                       */
/* ------------------------------------------------------------------ */

const scenes = [
  "/images/bg/scene-day.webp",
  "/images/bg/scene-sunset.webp",
  "/images/bg/scene-night.webp",
];

function SlidingScene({
  scene,
  onNext,
}: {
  scene: number;
  onNext: () => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef(onNext);
  nextRef.current = onNext;

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const SPEED = 28; // px per second
    const ZOOM = 1.3; // extra width so wide screens still have room to pan
    const BLEND = 3500; // ms paused at each end while the time of day blends
    let travel = 0;
    let x = 0;
    let dir = 1;
    let holdUntil = 0;
    let last = performance.now();
    let frame = 0;

    const size = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const s = Math.max(vh / 1080, (vw * ZOOM) / 1920);
      track.style.width = `${1920 * s}px`;
      track.style.height = `${1080 * s}px`;
      track.style.top = `${(vh - 1080 * s) / 2}px`;
      travel = Math.max(0, 1920 * s - vw);
      x = Math.min(x, travel);
    };

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (now >= holdUntil) {
        x += dir * SPEED * dt;
        if (x >= travel || x <= 0) {
          x = Math.min(Math.max(x, 0), travel);
          dir = x >= travel ? -1 : 1;
          holdUntil = now + BLEND;
          nextRef.current();
        }
      }
      track.style.transform = `translate3d(${-x}px,0,0)`;
      frame = requestAnimationFrame(tick);
    };

    size();
    window.addEventListener("resize", size);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", size);
    };
  }, []);

  return (
    <div className="rh-photo">
      <div className="rh-scene-track" ref={trackRef}>
        {scenes.map((src, index) => (
          <img
            key={src}
            src={src}
            alt=""
            width={1920}
            height={1080}
            className={index === scene ? "rh-scene is-on" : "rh-scene"}
            fetchPriority={index === 0 ? "high" : "low"}
          />
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function RooftopHome() {
  const account = useGetAuthMe();
  const createHref = useCreateHref();
  const { ar, toggleLanguage } = useSiteLanguage();
  const { games } = useLiveGames();
  const [docked, setDocked] = useState(false);
  const [scene, setScene] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [buy, setBuy] = useState(false);

  useEffect(() => {
    if (!tokenPricing) return;
    for (const pack of HOSTING_PACKAGES) {
      new Image().src = `/images/tokens/${ar ? "ar" : "en"}-${pack.tokens}.webp`;
    }
  }, [ar]);

  useEffect(() => {
    if (!buy) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setBuy(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [buy]);

  useEffect(() => {
    if (!menu) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);

  useEffect(() => {
    saveScene(scene);
  }, [scene]);

  const t = (en: string, arabic: string) => (ar ? arabic : en);

  useEffect(() => {
    if (!window.location.hash) window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const update = () => {
      const root = document.documentElement;
      setDocked(
        window.scrollY > 24 || root.scrollHeight <= window.innerHeight + 40,
      );
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  const deck = games.filter(
    (game) =>
      game.status === "active" &&
      !game.hidden &&
      !game.privateTest &&
      Boolean(game.imageUrl),
  );

  const openGame = deck.find((game) => game.id === open);

  const className = ["rh", docked ? "rh-docked" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={className} data-scene={scene} lang={ar ? "ar" : "en"} dir={ar ? "rtl" : "ltr"}>
      <div className="rh-backdrop" aria-hidden="true">
        <IndigoBackdrop />
      </div>

      <header className="rh-top">
        <button
          className="rh-slant rh-violet rh-menu"
          type="button"
          aria-expanded={menu}
          aria-controls="rh-menu"
          aria-label={menu ? t("Close menu", "إغلاق القائمة") : t("Menu", "القائمة")}
          onClick={() => setMenu(!menu)}
        >
          <span className="rh-burger" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </button>
        <img
          className="rh-top-logo"
          src="/images/logo-neon.webp"
          width={400}
          height={376}
          alt=""
        />
        <button
          className="rh-slant rh-violet rh-lang"
          type="button"
          aria-label={ar ? "Switch to English" : "التبديل إلى العربية"}
          onClick={toggleLanguage}
        >
          <span lang={ar ? "en" : "ar"}>{ar ? "EN" : "ع"}</span>
        </button>
      </header>

      <div
        className={menu ? "rh-menu-veil is-open" : "rh-menu-veil"}
        aria-hidden="true"
        onClick={() => setMenu(false)}
      />
      <nav
        id="rh-menu"
        className={menu ? "rh-menu-list is-open" : "rh-menu-list"}
        aria-label={t("Menu", "القائمة")}
        inert={!menu}
        onClick={() => setMenu(false)}
      >
        <Link className="rh-slant rh-key" href="/account" style={{ "--i": 0 } as CSSProperties}>
          <span>
            {account.data
              ? t("My account", "حسابي")
              : t("Log in or sign up", "تسجيل الدخول أو إنشاء حساب")}
          </span>
        </Link>
        <Link className="rh-slant" href={createHref} style={{ "--i": 1 } as CSSProperties}>
          <span><CreateWords /></span>
        </Link>
        <Link className="rh-slant" href={JOIN_HREF} style={{ "--i": 2 } as CSSProperties}>
          <span><JoinWords /></span>
        </Link>
        <button type="button" className="rh-slant" onClick={() => setBuy(true)} style={{ "--i": 3 } as CSSProperties}>
          <span><BuyWords /></span>
        </button>
      </nav>

      <main>
        <h1 className="sr-only">دور دور</h1>

        <div className="rh-stage" />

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
                  className={picked === game.id ? "rh-card is-picked" : "rh-card"}
                  href={`/play?game=${game.id}`}
                  aria-label={ar ? game.titleAr : game.title}
                  aria-haspopup={synopses[game.id] ? "dialog" : undefined}
                  style={style}
                  onClick={(event) => {
                    if (!synopses[game.id]) return;
                    event.preventDefault();
                    setPicked(game.id);
                    window.setTimeout(() => {
                      setPicked(null);
                      setOpen(game.id);
                    }, 260);
                  }}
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

        <section className="ib-passes" aria-label={t("Buy tokens", "اشترِ رموز")}>
          <button type="button" className="rh-slant rh-key ib-buy" onClick={() => setBuy(true)}>
            <span><BuyWords /></span>
          </button>
        </section>
      </main>

      {buy ? (
        <div
          className={tokenPricing ? "ib-pop tp-pop" : "ib-pop"}
          role="dialog"
          aria-modal="true"
          aria-label={t("Buy tokens", "اشترِ رموز")}
          onClick={() => setBuy(false)}
        >
          <div className="ib-card" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              className="ib-x"
              aria-label={t("Close", "إغلاق")}
              onClick={() => setBuy(false)}
            >
              ×
            </button>
            {tokenPricing ? (
              <TokenPosters ar={ar} />
            ) : (
            <div className="ib-packs">
              {HOSTING_PACKAGES.map((pack, index) => {
                const count = pack.tokens ? pack.tokens : (pack.paid + pack.bonus) * HOURS_PER_BLOCK;
                const unit = pack.tokens ? t("tokens", "رموز") : t("hours", "ساعات");
                return (
                  <Link
                    key={pack.id}
                    href={`/checkout?package=${pack.id}`}
                    className={index === 1 ? "rh-slant rh-key ib-pack" : "rh-slant ib-pack"}
                  >
                    <span>
                      <b className="ib-n">{count}</b>
                      {unit}
                      <em>
                        <i>{pack.price} {ar ? "د.ك" : "KD"}</i>
                      </em>
                    </span>
                  </Link>
                );
              })}
            </div>
            )}
          </div>
        </div>
      ) : null}

      {openGame ? <GameSheet game={openGame} onClose={() => setOpen(null)} actions /> : null}

      <nav
        className="rh-dock"
        aria-label={t("Create or join a room", "أنشئ غرفة أو انضم إلى غرفة")}
        inert={!docked}
      >
        <CreateOrJoin className="rh-slant rh-violet rh-two" />
      </nav>
    </div>
  );
}
