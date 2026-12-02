// Short synopses shown when a game poster is tapped in the host flow.
// Keyed by the game id in games-config.ts. Game names and ids are unchanged.

type Bilingual = { ar: string; en: string };

export interface GameSynopsis {
  /** Large, bold opening line (e.g. "ممنوع تتكلم!"). */
  lead?: Bilingual;
  body: Bilingual;
  warning?: { label: Bilingual; text: Bilingual };
}

export const GAME_SYNOPSES: Record<string, GameSynopsis> = {
  spy: {
    body: {
      ar: "كلكم تعرفون الكلمة السرية إلا واحد فيكم! اسألوا بعض، اكشفوا الجاسوس، وحاولوا لا تفضحون الكلمة.",
      en: "Everyone knows the secret word except one of you! Question each other and expose the spy without revealing the word.",
    },
    warning: {
      label: { ar: "تحذير:", en: "Warning:" },
      text: {
        ar: "إذا الجاسوس عرف الكلمة، راح يفوز عليكم!",
        en: "If the spy guesses the word, they win!",
      },
    },
  },
  tfadhloon: {
    body: {
      ar: "خيارات مستحيلة، قرارات محرجة واختيارات تضحك! اكتشفوا أحلى وأسوأ ما في ربعكم.",
      en: "Impossible choices, awkward decisions and hilarious dilemmas! Discover the best and worst in your friends.",
    },
  },
  forehead: {
    body: {
      ar: "الكل يعرف كلمتك إلا أنت! اسأل ربعك وحاول تعرفها قبل لا يخلص الوقت.",
      en: "Everyone knows your word except you! Ask your friends questions and figure it out before time runs out.",
    },
  },
  guessthecharacter: {
    body: {
      ar: "شخصيات مشهورة، تخمينات وأسئلة ذكية. تقدر تعرف منو الشخصية قبل الباقي؟",
      en: "Famous faces, clever questions and wild guesses. Can you identify the character before everyone else?",
    },
  },
  charades: {
    lead: { ar: "ممنوع تتكلم!", en: "No talking!" },
    body: {
      ar: "هذي اللعبة الكل يعرفها. مثّل الكلمة بكل الطرق الممكنة وخل فريقك يخمنها قبل لا يخلص الوقت.",
      en: "Everyone knows this classic. Act out the word in every way possible and get your team to guess it before time runs out.",
    },
  },
};
