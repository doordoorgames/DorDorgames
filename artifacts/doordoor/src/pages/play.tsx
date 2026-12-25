import { useSearch } from "wouter";
import { Layout } from "@/components/layout";
import { CreateOrJoin } from "@/components/create-or-join";
import { useSiteLanguage } from "@/components/site-language";
import { GAMES_CONFIG } from "@/games-config";
import { posterThumbs } from "@/poster-thumbs";

/** The one place to start: create a room as admin, or join one as a guest. */
export default function Play() {
  const { ar } = useSiteLanguage();
  const id = new URLSearchParams(useSearch()).get("game");
  const game = GAMES_CONFIG.find((g) => g.id === id && g.status === "active");

  return (
    <Layout>
      <div className="nt-join pl">
        {game?.imageUrl && (
          <img
            className="pl-poster"
            src={posterThumbs[game.imageUrl] ?? game.imageUrl}
            alt={ar ? game.titleAr : game.title}
            width={480}
            height={720}
          />
        )}
        <CreateOrJoin gameId={game?.id} className="nt-btn w-full" />
      </div>
    </Layout>
  );
}
