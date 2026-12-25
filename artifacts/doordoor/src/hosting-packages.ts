const passes = [
  {
    id: "starter",
    name: "Starter",
    nameAr: "البداية",
    price: 2,
    paid: 1,
    bonus: 0,
    provisional: false,
  },
  {
    id: "game-night",
    name: "Game Night",
    nameAr: "ليلة الألعاب",
    price: 6,
    paid: 3,
    bonus: 1,
    provisional: false,
  },
  {
    id: "ultimate",
    name: "Ultimate Party",
    nameAr: "الحفلة الكبرى",
    price: 10,
    paid: 5,
    bonus: 3,
    provisional: false,
  },
] as const;

export const tokenPricing = import.meta.env.VITE_TOKEN_PACKS_ENABLED === "true";
const offers = [
  { id: "tokens-5-v1", price: 2, tokens: 5 },
  { id: "tokens-15-v1", price: 5, tokens: 15 },
  { id: "tokens-35-v1", price: 10, tokens: 35 },
] as const;
export const HOSTING_PACKAGES = passes.map((pass, i) => ({
  ...pass, tier: pass.id,
  ...(tokenPricing ? offers[i] : {tokens:0}),
}));
export function tokenLabel(count: number, ar: boolean) {
  return ar ? `${count} ${count >= 3 && count <= 10 ? "رموز" : "رمز"}` : `${count} ${count === 1 ? "token" : "tokens"}`;
}
export const HOURS_PER_BLOCK = 2;
export function packagePrice(price: number, arabic: boolean) {
  return `${price} ${arabic ? "د.ك" : "KD"}`;
}

// What one token buys in each game, as shown to players.
export const TOKEN_VALUE: Record<string, { en: string; ar: string }> = {
  tfadhloon: { en: "2 rounds of any category", ar: "جولتين من أي فئة مواضيع" },
  forehead: { en: "2 rounds of any category", ar: "جولتين من أي فئة مواضيع" },
  spy: { en: "2 rounds", ar: "جولتين" },
  charades: { en: "3 words", ar: "3 كلمات" },
  guessthecharacter: { en: "3 characters", ar: "3 شخصيات" },
};
