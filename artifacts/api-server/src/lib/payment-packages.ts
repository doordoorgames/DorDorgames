export const PAYMENT_PACKAGES = {
  starter: {
    id: "starter",
    name: "Starter",
    amountFils: 2_000,
    minutes: 120,
  },
  "game-night": {
    id: "game-night",
    name: "Game Night",
    amountFils: 6_000,
    minutes: 480,
  },
  ultimate: {
    id: "ultimate",
    name: "Ultimate Party",
    amountFils: 10_000,
    minutes: 960,
  },
} as const;

export type PaymentPackage =
  (typeof PAYMENT_PACKAGES)[keyof typeof PAYMENT_PACKAGES];

export function getPaymentPackage(id: string): PaymentPackage | undefined {
  return PAYMENT_PACKAGES[id as keyof typeof PAYMENT_PACKAGES];
}

export const TOKEN_PACKS = [
  { id: "tokens-5-v1", amountFils: 2000, tokens: 5 },
  { id: "tokens-15-v1", amountFils: 5000, tokens: 15 },
  { id: "tokens-35-v1", amountFils: 10000, tokens: 35 },
] as const;

export function tokenPack(id: string) {
  return TOKEN_PACKS.find(pack => pack.id === id);
}
