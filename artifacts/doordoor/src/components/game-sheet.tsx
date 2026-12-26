import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useSiteLanguage } from "@/components/site-language";
import { CreateOrJoin } from "@/components/create-or-join";
import { TOKEN_VALUE, tokenPricing } from "@/hosting-packages";
import { posterThumbs } from "@/poster-thumbs";
import type { GameConfig } from "@/games-config";
import "@/pages/rooftop-home.css";
import "@/indigo.css";

/* ------------------------------------------------------------------ */
/* Game synopses shown when a card is tapped                           */
/* ------------------------------------------------------------------ */

export const synopses: Record<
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

/** "1 token", raised, breathing and catching the light like the buttons around it. */
function TokenPlate() {
  const { ar } = useSiteLanguage();
  return <b className="tk"><span>{ar ? "رمز واحد" : "1 token"}</span></b>;
}

/** What the game is and what a token buys. With `actions`, also the two ways to start. */
export function GameSheet({ game, onClose, actions = false }: { game: GameConfig; onClose: () => void; actions?: boolean }) {
  const { ar } = useSiteLanguage();
  const info = synopses[game.id];
  const value = TOKEN_VALUE[game.id];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!info) return null;
  return createPortal(
    <div className="rh rh-over" lang={ar ? "ar" : "en"} dir={ar ? "rtl" : "ltr"}>
      <div className="rh-sheet" role="dialog" aria-modal="true" aria-labelledby="rh-sheet-title" onClick={onClose}>
        <div className="rh-sheet-body" onClick={(event) => event.stopPropagation()}>
          <img
            className="rh-sheet-poster"
            src={game.imageUrl ? (posterThumbs[game.imageUrl] ?? game.imageUrl) : ""}
            alt=""
            width={480}
            height={720}
          />
          <div className="rh-sheet-copy" lang={ar ? "ar" : "en"} dir={ar ? "rtl" : "ltr"}>
            <h2 id="rh-sheet-title">{ar ? info.titleAr : info.title}</h2>
            <p>{ar ? info.textAr : info.text}</p>
            {tokenPricing && value ? (
              <p className="tv">
                <TokenPlate /> = {ar ? value.ar : value.en}
              </p>
            ) : null}
            {actions && (
              <div className="rh-sheet-two">
                <CreateOrJoin gameId={game.id} className="rh-slant rh-pink rh-sheet-play" />
              </div>
            )}
          </div>
          <button type="button" className="rh-sheet-close" aria-label={ar ? "إغلاق" : "Close"} onClick={onClose}>
            <span aria-hidden="true">×</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Before the game opens: what one token buys. Yes goes in, no stays in the room. */
export function TokenQuestion({ game, onYes, onNo }: { game: GameConfig; onYes: () => void; onNo: () => void }) {
  const { ar } = useSiteLanguage();
  const value = TOKEN_VALUE[game.id];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onNo(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onNo]);

  return createPortal(
    <div className="rh rh-over" lang={ar ? "ar" : "en"} dir={ar ? "rtl" : "ltr"}>
      <div className="rh-sheet" role="dialog" aria-modal="true" aria-labelledby="tq-title" onClick={onNo}>
        <div className="tq" onClick={(event) => event.stopPropagation()}>
          <img src={game.imageUrl ? (posterThumbs[game.imageUrl] ?? game.imageUrl) : ""} alt="" width={480} height={720} />
          <h2 id="tq-title">
            <TokenPlate /> = {value ? (ar ? value.ar.replace(" من أي فئة مواضيع", "") : value.en.replace(" of any category", "")) : ""}
          </h2>
          <div className="tq-two">
            <button type="button" className="rh-slant rh-pink tq-yes" onClick={onYes}><span>{ar ? "نعم" : "Yes"}</span></button>
            <button type="button" className="rh-slant rh-pink tq-no" onClick={onNo}><span>{ar ? "لا" : "No"}</span></button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
