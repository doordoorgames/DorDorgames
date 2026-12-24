import { useEffect, useRef, type CSSProperties } from "react";
import { Link } from "wouter";
import { HOSTING_PACKAGES, packagePrice } from "@/hosting-packages";

/* The three token packs as illustrated posters. The amount is part of the artwork; the price tag sits under it. */
export function TokenPosters({ ar, game }: { ar: boolean; game?: string | null }) {
  const deck = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer = 0;
    const shine = () => {
      const cards = deck.current?.children;
      if (cards?.length) {
        const card = cards[Math.floor(Math.random() * cards.length)];
        card.classList.remove("is-lit");
        void (card as HTMLElement).offsetWidth;
        card.classList.add("is-lit");
      }
      timer = window.setTimeout(shine, 3500 + Math.random() * 5000);
    };
    timer = window.setTimeout(shine, 2500);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="tp-deck" ref={deck}>
      {HOSTING_PACKAGES.map((pack, index) => (
        <Link
          key={pack.id}
          href={`/checkout?package=${pack.id}${game ? `&game=${encodeURIComponent(game)}` : ""}`}
          className="tp-card"
          style={{ "--i": index } as CSSProperties}
        >
          <img
            src={`/images/tokens/${ar ? "ar" : "en"}-${pack.tokens}.webp`}
            alt={ar ? `${pack.tokens} رموز` : `${pack.tokens} tokens`}
            width={600}
            height={800}
            draggable={false}
          />
          <span className="tp-price">{packagePrice(pack.price, ar)}</span>
        </Link>
      ))}
    </div>
  );
}
