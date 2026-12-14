import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link, useLocation } from "wouter";
import { useGetAuthMe } from "@workspace/api-client-react";
import { useSiteLanguage } from "@/components/site-language";
import { useLiveGames } from "@/hooks/use-live-games";
import { HOSTING_PACKAGES, HOURS_PER_BLOCK } from "@/hosting-packages";
import { saveScene } from "@/time-of-day";
import "./rooftop-home.css";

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
    textAr: "لاعب واحد يختار بين سيناريوهين، والباقي يخمنون شنو اختار. اللي يعرف ربعه أكثر، يجمع نقاط أكثر.",
  },
  forehead: {
    title: "What's Your Word?",
    titleAr: "شنو كلمتك؟",
    text: "Everyone can see your word except you. Ask yes or no questions across tons of fun categories and work out what it is.",
    textAr: "الكل يشوف كلمتك إلا أنت. اسأل أسئلة جوابها نعم أو لا من فئات وايد ممتعة، واعرف شنو كلمتك قبل الكل.",
  },
  guessthecharacter: {
    title: "One Character. Who Is It?",
    titleAr: "منو هالشخصية؟",
    text: "The hints start vague and get easier along the way. Can you name the character before everyone else?",
    textAr: "التلميحات تبدأ غامضة وتصير أسهل شوي شوي. منو أول واحد يقدر يعرف الشخصية؟",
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
    textAr: "مثّل الكلمة بدون ولا كلمة، وخلّ ربعك يخمنونها وجمّعوا النقاط.",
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
  const scene = 0;
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [, navigate] = useLocation();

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

  const familyOrder = ["tfadhloon", "charades", "guessthecharacter", "forehead", "spy"];
  const deck = games.filter(
    (game) =>
      game.status === "active" &&
      !game.hidden &&
      !game.privateTest &&
      Boolean(game.imageUrl),
  ).sort((a, b) => {
    const rank = (id: string) => {
      const index = familyOrder.indexOf(id);
      return index === -1 ? familyOrder.length : index;
    };
    return rank(a.id) - rank(b.id);
  });

  const openGame = deck.find((game) => game.id === open);
  const openInfo = open ? synopses[open] : undefined;

  const className = ["rh", docked ? "rh-docked" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={className} data-scene={scene} lang={ar ? "ar" : "en"} dir={ar ? "rtl" : "ltr"}>
      <div className="rh-backdrop" aria-hidden="true">
        <div className="rh-photo" />
      </div>

      <header className="rh-top">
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
          <img className="rh-logo" src="/images/logo-day.webp" width={900} height={844} alt="دور دور" fetchPriority="high" />
          <p className="rh-tagline">
            {t("For the whole family and friends · all ages", "لكل العائلة والربع · لكل الأعمار")}
          </p>
        </div>

        <section className="rh-deck" aria-labelledby="rh-games">
          <h2 id="rh-games" className="sr-only">
            {t("Games", "الألعاب")}
          </h2>
          <p className="rh-tap-hint">
            {t("Tap a game to see how it's played", "اضغط على أي لعبة وتعرف شلون تنلعب")}
          </p>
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

        <section className="rh-how" aria-label={t("How it works", "شلون تشتغل")}>
          <ol>
            <li>
              <b>1</b>
              <span>{t("The host buys a package and opens a room", "المضيف يشتري باقة ويفتح غرفة")}</span>
            </li>
            <li>
              <b>2</b>
              <span>{t("Friends join with the code on their own phones", "الربع يدخلون بالكود من جوالاتهم")}</span>
            </li>
            <li>
              <b>3</b>
              <span>{t("Only the host pays. Guests play free", "بس المضيف يدفع، والضيوف يلعبون مجاناً")}</span>
            </li>
          </ol>
        </section>

        <section className="rh-passes" aria-labelledby="rh-passes-title">
          <h2 id="rh-passes-title">
            <span className="rh-slant rh-gold">
              <span>{t("Hosting packages", "باقات الاستضافة")}</span>
            </span>
          </h2>
          <div className="rh-packs">
            {HOSTING_PACKAGES.map((pack, index) => {
              const hours = (pack.paid + pack.bonus) * HOURS_PER_BLOCK;
              const tone = index % 2 === 0 ? "rh-violet" : "rh-pink";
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
                      {pack.bonus > 0 ? (
                        <span className="rh-pack-bonus">
                          {t(
                            `includes ${hoursLabel(pack.bonus * HOURS_PER_BLOCK, false)} free`,
                            `منها ${hoursLabel(pack.bonus * HOURS_PER_BLOCK, true)} هدية`,
                          )}
                        </span>
                      ) : null}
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
          <form
            className="rh-joinform"
            onSubmit={(event) => {
              event.preventDefault();
              const code = joinCode.trim();
              navigate(code ? `/join/${code}` : "/join");
            }}
          >
            <label htmlFor="rh-code">{t("Got a room code?", "عندك كود غرفة؟")}</label>
            <div className="rh-joinrow">
              <input
                id="rh-code"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                placeholder={t("Room code", "كود الغرفة")}
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value.replace(/\D/g, ""))}
              />
              <button type="submit" className="rh-slant rh-pink">
                <span>{t("Join", "ادخل")}</span>
              </button>
            </div>
          </form>
        </section>
      </main>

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
          <span>{t("Open a room", "افتح غرفة")}</span>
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
