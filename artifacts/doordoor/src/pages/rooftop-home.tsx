import { useEffect, useState, type CSSProperties } from "react";
import { Link } from "wouter";
import { useGetAuthMe } from "@workspace/api-client-react";
import { useSiteLanguage } from "@/components/site-language";
import { useLiveGames } from "@/hooks/use-live-games";
import { HOSTING_PACKAGES, HOURS_PER_BLOCK } from "@/hosting-packages";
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
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function RooftopHome() {
  const account = useGetAuthMe();
  const { ar, toggleLanguage } = useSiteLanguage();
  const { games } = useLiveGames();
  const [docked, setDocked] = useState(false);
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

  const className = ["rh", docked ? "rh-docked" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={className} lang={ar ? "ar" : "en"} dir={ar ? "rtl" : "ltr"}>
      <div className="rh-backdrop" aria-hidden="true">
        <div className="rh-photo" />
        <img className="rh-bg-logo rh-bg-top" src="/images/logo-neon.webp" width={400} height={376} alt="" fetchPriority="high" />
        <img className="rh-bg-logo rh-bg-bottom" src="/images/logo-neon.webp" width={400} height={376} alt="" />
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
