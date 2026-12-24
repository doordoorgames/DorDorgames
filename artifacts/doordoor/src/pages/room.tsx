import { useState, useEffect } from "react";
import { useLocation, useParams } from "wouter";
import { Layout } from "@/components/layout";
import { useSiteLanguage } from "@/components/site-language";
import { useGetRoom, getGetRoomQueryKey } from "@workspace/api-client-react";
import { getGameByRoute } from "@/games-config";
import { motion } from "framer-motion";

export default function RoomView() {
  const [, setLocation] = useLocation();
  const params = useParams();
  const code = params.code || "";
  const [sessionEnded, setSessionEnded] = useState(false);
  const { ar } = useSiteLanguage();
  const t = (en: string, arabic: string) => (ar ? arabic : en);

  const { data: room, isLoading, error } = useGetRoom(code, {
    query: {
      enabled: !!code && !sessionEnded,
      refetchInterval: 3000,
      queryKey: getGetRoomQueryKey(code),
      retry: false,
    },
  });

  useEffect(() => {
    if (!error) return;
    const status = (error as { status?: number }).status;
    if (status === 404) {
      setSessionEnded(true);
    } else {
      setLocation("/");
    }
  }, [error, setLocation]);

  if (isLoading && !room) {
    return (
      <Layout>
        <p className="nt-note nt-center">{t("Connecting…", "جارٍ الاتصال…")}</p>
      </Layout>
    );
  }

  if (sessionEnded) {
    return (
      <Layout>
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="nt-join"
        >
          <h1 className="nt-heading">{t("Session ended", "انتهت الجلسة")}</h1>
          <p className="nt-note nt-center">
            {t(
              "The host's time ran out and this room has been closed.",
              "انتهى وقت المضيف وأُغلقت هذه الغرفة.",
            )}
          </p>
          <button onClick={() => setLocation("/")} className="nt-btn">
            {t("Back to home", "العودة للرئيسية")}
          </button>
        </motion.div>
      </Layout>
    );
  }

  if (!room) {
    return null;
  }

  const playableGame = room.activeGame?.route
    ? getGameByRoute(room.activeGame.route)
    : undefined;
  const gameUrl = playableGame?.status === "active" && playableGame.launchMode !== "coming_soon"
    ? playableGame.externalUrl
    : undefined;

  return (
    <Layout>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="nt-join">
        <div className="nt-center">
          <p className="nt-note">{t("Room", "الغرفة")}</p>
          <h1 className="nt-heading" dir="ltr">{room.code}</h1>
        </div>

        <div className="nt-card nt-game">
          <p className="nt-note">{t("Current game", "اللعبة الحالية")}</p>
          {room.activeGame?.logoUrl ? (
            <img src={room.activeGame.logoUrl} alt="" className="nt-game-art" />
          ) : null}
          <h2>{ar ? room.activeGame?.titleAr || room.activeGame?.title : room.activeGame?.title}</h2>
        </div>

        {gameUrl && (
          <a href={gameUrl} target="_blank" rel="noopener noreferrer" className="nt-btn w-full">
            {t("Play now", "العب الآن")}
          </a>
        )}

        <div>
          <p className="nt-note">
            {t("Players", "اللاعبون")} ({room.guests?.length ?? 0})
          </p>
          <div className="nt-players">
            {room.guests?.map((guest, i) => (
              <span key={i} className="nt-player">
                <bdi>{guest}</bdi>
              </span>
            ))}
          </div>
        </div>
      </motion.div>
    </Layout>
  );
}
