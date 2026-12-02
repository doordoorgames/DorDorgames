// Light, phone-sized copies of the game posters. Unknown posters fall back to
// the original file, so new games still show their poster.
const POSTER_THUMBS: Record<string, string> = {
  "/images/game-spy-v5.png": "/images/home/game-spy-v5.webp",
  "/images/game-tfadhloon-v4.png": "/images/home/game-tfadhloon-v4.webp",
  "/images/game-forehead-v2.jpg": "/images/home/game-forehead-v2.webp",
  "/images/game-guess-v5.jpg": "/images/home/game-guess-v5.webp",
  "/images/game-charades-v3.png": "/images/home/game-charades-v3.webp",
};

export function posterSrc(imageUrl: string | null | undefined): string {
  if (!imageUrl) return "";
  return POSTER_THUMBS[imageUrl] ?? imageUrl;
}
