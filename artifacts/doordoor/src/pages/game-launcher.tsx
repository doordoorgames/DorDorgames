import { Redirect, useLocation } from "wouter";
import { Layout } from "@/components/layout";
import { getGameByRoute } from "@/games-config";
import { useSiteLanguage } from "@/components/site-language";

export default function GameLauncher() {
  const [location] = useLocation();
  const game = getGameByRoute(location);
  const { ar } = useSiteLanguage();

  if (!game) {
    return (
      <Layout>
        <div className="nt-join">
          <h1 className="nt-heading">{ar ? "اللعبة غير موجودة" : "Game not found"}</h1>
        </div>
      </Layout>
    );
  }

  return <Redirect to={`/pricing?game=${encodeURIComponent(game.id)}`} />;
}
