import { useState, useEffect, useCallback } from "react";
import { useLocation, useParams } from "wouter";
import { Layout } from "@/components/layout";
import { useSiteLanguage } from "@/components/site-language";
import { useGetRoom, getGetRoomQueryKey } from "@workspace/api-client-react";
import { getGameByRoute } from "@/games-config";
import { alreadySent, markSent, partyUrl, readSeat, saveSeat, type PartyRoom } from "@/party";
import { JoinWords } from "@/components/words";
import { motion } from "framer-motion";

export default function RoomView() {
  const [, setLocation] = useLocation();
  const params = useParams();
  const code = params.code || "";
  const [sessionEnded, setSessionEnded] = useState(false);
  const { ar } = useSiteLanguage();
  const t = (en: string, arabic: string) => (ar ? arabic : en);

  const { data, isLoading, error } = useGetRoom(code, {
    query: {
      enabled: !!code && !sessionEnded,
      refetchInterval: 2000,
      queryKey: getGetRoomQueryKey(code),
      retry: false,
    },
  });

  const room = data as PartyRoom | undefined;
  const [seat] = useState(() => readSeat(code));
  const [going, setGoing] = useState(false);
  const busy = new URLSearchParams(window.location.search).has("busy");

  const playableGame = room?.activeGame?.route ? getGameByRoute(room.activeGame.route) : undefined;
  const game = playableGame?.status === "active" && playableGame.launchMode !== "coming_soon" ? playableGame : undefined;
  const launchAt = room?.launch?.at;

  const enter = useCallback(() => {
    if (!game || !seat || !launchAt) return;
    markSent(code, launchAt);
    setGoing(true);
    window.location.assign(partyUrl(game, { code, name: seat.name, key: seat.key }));
  }, [game, seat, launchAt, code]);

  // The host opened a game: everyone goes in together.
  useEffect(() => {
    if (launchAt && !alreadySent(code, launchAt)) enter();
  }, [launchAt, code, enter]);

  // Coming back with the browser's back button must not leave the loading screen up.
  useEffect(() => {
    const back = (event: PageTransitionEvent) => { if (event.persisted) setGoing(false); };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);

  // No seat here, or the host removed this player.
  const removed = !!room && !!seat && !room.guests.includes(seat.name);
  useEffect(() => {
    if (seat && !removed) return;
    if (removed) saveSeat(code, null);
    setLocation(removed ? `/join/${code}?removed=1` : `/join/${code}`);
  }, [seat, removed, code, setLocation]);

  useEffect(() => {
    if (!error) return;
    const status = (error as { status?: number }).status;
    if (status === 404) {
      setSessionEnded(true);
    } else {
      setLocation("/");
    }
  }, [error, setLocation]);

  if (going || (isLoading && !room)) {
    return (
      <Layout>
        <p className="nt-note nt-center">{going ? t("Taking you in…", "ندخلكم اللعبة…") : t("Connecting…", "جارٍ الاتصال…")}</p>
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
              "The admin's time ran out and this room has been closed.",
              "انتهى وقت المضيف وأُغلقت هذه الغرفة.",
            )}
          </p>
          <button onClick={() => setLocation("/")} className="nt-btn">
            {t("Back", "العودة")}
          </button>
        </motion.div>
      </Layout>
    );
  }

  if (!room) {
    return null;
  }

  return (
    <Layout>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="nt-join">
        <div className="nt-center">
          <p className="nt-note">{t("Room code", "رمز الغرفة")}</p>
          <h1 className="nt-heading" dir="ltr">{room.code}</h1>
        </div>

        <div className="nt-card nt-game">
          <p className="nt-note">{t("Current game", "اللعبة الحالية")}</p>
          {room.activeGame?.logoUrl ? (
            <img src={room.activeGame.logoUrl} alt="" className="nt-game-art" />
          ) : null}
          <h2>{ar ? room.activeGame?.titleAr || room.activeGame?.title : room.activeGame?.title}</h2>
        </div>

        {launchAt && game ? (
          <>
            {busy && (
              <p className="nt-note nt-center">
                {t("The game already started. You go in as soon as this one ends.", "اللعبة بدأت. تدخل معهم أول ما تخلص.")}
              </p>
            )}
            <button type="button" onClick={enter} className="nt-btn w-full">
              <span><JoinWords /></span>
            </button>
          </>
        ) : (
          <p className="nt-note nt-center">
            {t("Stay here. You go in together when the admin starts.", "خلك هني. تدخلون مع بعض أول ما يبدأ المضيف.")}
          </p>
        )}

        <div>
          <p className="nt-note">
            {t("Players", "اللاعبون")} ({room.guests.length + (room.hostName ? 1 : 0)})
          </p>
          <div className="nt-players">
            {room.hostName && <span className="nt-player"><bdi>{room.hostName}</bdi></span>}
            {room.guests.map((guest, i) => (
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
