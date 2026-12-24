import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "wouter";
import { useGetAuthMe } from "@workspace/api-client-react";
import { useSiteLanguage } from "@/components/site-language";
import { useLiveGames } from "@/hooks/use-live-games";
import { tokenLabel, tokenPricing, HOSTING_PACKAGES, HOURS_PER_BLOCK } from "@/hosting-packages";
import { saveScene } from "@/time-of-day";
import "./rooftop-home.css";
import "@/indigo.css";
import { IndigoBackdrop } from "@/components/indigo-backdrop";
import { TokenPosters } from "@/components/token-posters";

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
/* Game synopses shown when a card is tapped                           */
/* ------------------------------------------------------------------ */

const synopses: Record<
  string,
  { title: string; titleAr: string; text: string; textAr: string }
> = {
  tfadhloon: {
    title: "Would You Rather",
    titleAr: "لعبة تفضلون",
    text: "One player makes a choice, everyone else guesses what they picked. Know your friends best and score the most points.",
    textAr: "لاعب واحد يختار، والباقي يخمنون شنو اختار. اللي يعرف ربعه أكثر، يجمع نقاط أكثر.",
  },
  forehead: {
    title: "What's Your Word?",
    titleAr: "شنو كلمتك؟",
    text: "Everyone can see your word except you. Ask yes or no questions across tons of fun categories and work out what it is.",
    textAr: "الكل يشوف كلمتك إلا أنت. اسأل أسئلة جوابها نعم أو لا من فئات وايد ممتعة، واكتشف شنو كلمتك.",
  },
  guessthecharacter: {
    title: "One Character. Who Is It?",
    titleAr: "شخصية وحدة… منو هي؟",
    text: "The hints start vague and get easier along the way. Can you name the character before everyone else?",
    textAr: "التلميحات تبدأ غامضة وتسهل شوي شوي. تقدر تعرف الشخصية قبل الكل؟",
  },
  spy: {
    title: "The Secret Spy",
    titleAr: "الجاسوس السري",
    text: "You all get the same secret word, except one of you: the spy. Find the spy before they work out the word.",
    textAr: "كلكم تعرفون الكلمة السرية إلا واحد… الجاسوس. اكشفوه قبل لا يعرف الكلمة.",
  },
  charades: {
    title: "Classic Charades",
    titleAr: "لعبة بدون كلام التقليدية",
    text: "Act it out, no talking allowed. Get your friends to guess the word and score points.",
    textAr: "مثّل الكلمة بدون ولا كلمة، وخلّ ربعك يخمنونها وتجمعون النقاط.",
  },
};

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function RooftopHome() {
  const account = useGetAuthMe();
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

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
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
  const openInfo = open ? synopses[open] : undefined;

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
        <Link className="rh-slant" href="/join" style={{ "--i": 1 } as CSSProperties}>
          <span>{t("Join a room", "انضم إلى غرفة")}</span>
        </Link>
        <Link className="rh-slant" href="/host" style={{ "--i": 2 } as CSSProperties}>
          <span>{t("Open a room", "افتح غرفة")}</span>
        </Link>
        <button type="button" className="rh-slant" onClick={() => setBuy(true)} style={{ "--i": 3 } as CSSProperties}>
          <span>{t("Buy tokens", "اشترِ رموز")}</span>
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
                  href={game.externalUrl || game.route}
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
            <span>{t("Buy tokens", "اشترِ رموز")}</span>
          </button>
          <Link className="rh-join" href="/join">
            <span>{t("Join a room", "انضم إلى غرفة")}</span>
          </Link>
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

      {openGame && openInfo ? (
        <div
          className="rh-sheet"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rh-sheet-title"
          onClick={() => setOpen(null)}
        >
          <div className="rh-sheet-body" onClick={(event) => event.stopPropagation()}>
            <img
              className="rh-sheet-poster"
              src={
                openGame.imageUrl
                  ? (posterThumbs[openGame.imageUrl] ?? openGame.imageUrl)
                  : ""
              }
              alt=""
              width={480}
              height={720}
            />
            <div className="rh-sheet-copy" lang={ar ? "ar" : "en"} dir={ar ? "rtl" : "ltr"}>
              <h2 id="rh-sheet-title">{ar ? openInfo.titleAr : openInfo.title}</h2>
              <p>{ar ? openInfo.textAr : openInfo.text}</p>
              <a
                className="rh-slant rh-pink rh-sheet-play"
                href={openGame.externalUrl || openGame.route}
              >
                <span>{t("Play", "العب")}</span>
              </a>
            </div>
            <button
              type="button"
              className="rh-sheet-close"
              aria-label={t("Close", "إغلاق")}
              onClick={() => setOpen(null)}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
        </div>
      ) : null}

      <nav
        className="rh-dock"
        aria-label={t("Play", "اللعب")}
        inert={!docked}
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
