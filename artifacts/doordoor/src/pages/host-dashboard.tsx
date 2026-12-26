import { tokenLabel, tokenPricing } from "@/hosting-packages";
import { useState, useEffect, useRef } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { PublicLayout } from "@/pages/public-site";
import { useSiteLanguage } from "@/components/site-language";
import {
  useListGames,
  useCreateRoom,
  useListRooms,
  useCloseRoom,
  useSwitchRoomGame,
  getGetRoomQueryKey,
  getListRoomsQueryKey,
  useGetRoom,
  useGetAuthMe,
  getGetAuthMeQueryKey,
  useAuthLogout,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { QRCodeSVG } from "qrcode.react";
import { motion } from "framer-motion";
import { getGameByRoute, type GameConfig } from "@/games-config";
import { BuyWords, CreateWords, PlayWords } from "@/components/words";
import { GameSheet, TokenQuestion } from "@/components/game-sheet";
import { previousPage } from "@/previous-page";
import { posterThumbs } from "@/poster-thumbs";
import { partyUrl, type PartyRoom } from "@/party";

function BuyTimeLink() {
  const { ar } = useSiteLanguage();
  return (
    <Link href="/pricing" className="dd-button dd-secondary w-full">
      {tokenPricing ? <span><BuyWords /></span> : (ar ? "شراء وقت إضافي" : "Buy more time")}
    </Link>
  );
}

function formatCountdown(minutes: number, ar: boolean): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  const unit = ar ? "د" : "m";
  return hours > 0 ? `${hours}${ar ? "س" : "h"} ${remainder}${unit}` : `${remainder}${unit}`;
}

function formatSessionEnd(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

/** Runs once, as soon as the dashboard has everything it needs. */
function RunOnce({ run }: { run: () => void }) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    run();
  }, [run]);
  return null;
}

// A room from today keeps its friends and simply changes game; an older one is replaced.
const SAME_NIGHT_MS = 6 * 60 * 60 * 1000;

/** "Create a room" arrives here, usually with the game already chosen. */
function readRequest() {
  const params = new URLSearchParams(window.location.search);
  const game = params.get("game");
  return game || params.has("new") ? { game } : null;
}
/** A game that could not open sends the host back here with the reason. */
function readFailure() {
  const failed = new URLSearchParams(window.location.search).get("failed");
  if (failed !== null) window.history.replaceState(window.history.state, "", "/host/dashboard");
  return failed;
}

export default function HostDashboard() {
  const { ar } = useSiteLanguage();
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [, setLocation] = useLocation();
  const { toast: showToast } = useToast();
  const toast: typeof showToast = (options) => showToast({
    ...options,
    className: "dd-site-toast",
    dir: ar ? "rtl" : "ltr",
    lang: ar ? "ar" : "en",
  });
  const queryClient = useQueryClient();

  const {
    data: host,
    isLoading: hostLoading,
    error: hostError,
  } = useGetAuthMe({
    query: {
      queryKey: getGetAuthMeQueryKey(),
      retry: false,
    },
  });

  const { data: games } = useListGames();
  const { data: rooms } = useListRooms();

  const createRoom = useCreateRoom();
  const closeRoom = useCloseRoom();
  const switchGame = useSwitchRoomGame();
  const logout = useAuthLogout();

  const activeRoom = rooms?.find((r) => r.hostPhone === host?.phone && r.open) as PartyRoom | undefined;

  const { data: roomData } = useGetRoom(activeRoom?.code || "", {
    query: {
      enabled: !!activeRoom?.code,
      refetchInterval: 5000,
      queryKey: getGetRoomQueryKey(activeRoom?.code || ""),
    },
  });

  const [selectedGameId, setSelectedGameId] = useState("");
  const [asking, setAsking] = useState(false);
  const [going, setGoing] = useState(false);
  const [about, setAbout] = useState<GameConfig | null>(null);
  const [request, setRequest] = useState(readRequest);
  const [failure] = useState(readFailure);
  const [now, setNow] = useState(() => Date.now());

  // Coming back with the browser's back button must not leave the loading screen up.
  useEffect(() => {
    const back = (event: PageTransitionEvent) => { if (event.persisted) setGoing(false); };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);

  useEffect(() => {
    if (failure === null) return;
    const tokens = failure === "402" || failure === "403";
    toast({
      title: tokens ? t("Tokens needed", "تحتاج إلى رموز") : t("The game did not open", "اللعبة ما فتحت"),
      description: tokens ? t("Buy tokens to play.", "اشترِ رموزًا للعب.") : t("Your room is still here. Press Play again.", "غرفتكم موجودة. اضغط العب مرة ثانية."),
      variant: "destructive",
    });
  }, [failure]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // While a room is active, remaining time is the room's real expiry (wall-clock
  // truth). A host's credit balance is fully spent the moment a room is created
  // (see POST /rooms), so it must never be used to gate access to an active room.
  // Hosts who play on tokens have no session clock; their room just closes itself later.
  const onTokens = tokenPricing && !!host && !host.permanentTestAccess && (host.remainingMinutes ?? 0) <= 0 &&
    !(host.activeSessionEndsAt && new Date(host.activeSessionEndsAt).getTime() > now);
  const sessionEndsAt = onTokens ? null :
    activeRoom?.expiresAt ?? host?.activeSessionEndsAt ?? null;
  const sessionIsActive =
    !!sessionEndsAt && new Date(sessionEndsAt).getTime() > now;
  const roomMinutesLeft = sessionIsActive
    ? Math.max(0, Math.ceil((new Date(sessionEndsAt!).getTime() - now) / 60000))
    : null;
  const permanentTestAccess = host?.permanentTestAccess === true;
  const displayMinutes = permanentTestAccess ? Infinity : sessionIsActive
    ? (roomMinutesLeft ?? 0)
    : (host?.remainingMinutes ?? 0);

  // The browser's tab list shows which room this is.
  const roomCode = activeRoom?.code;
  useEffect(() => {
    if (!roomCode) return;
    const before = document.title;
    document.title = ar ? `غرفة ${roomCode} · دور دور` : `Room ${roomCode} · Dordor`;
    return () => { document.title = before; };
  }, [roomCode, ar]);

  const handleLogout = () => {
    logout.mutate(undefined, {
      onSettled: () => {
        queryClient.clear();
        setLocation("/");
      },
    });
  };

  useEffect(() => {
    if (hostError || host === null) {
      setLocation("/host");
    } else if (host && host.role !== "host") {
      setLocation("/account");
    }
  }, [host, hostError, setLocation]);

  if (hostLoading) {
    return (
      <PublicLayout>
        <div className="flex items-center justify-center min-h-[60vh]">
          <p className="text-secondary animate-pulse">{t("LOADING...", "جارٍ التحميل…")}</p>
        </div>
      </PublicLayout>
    );
  }

  if (!host) return null;

  const useWallet = tokenPricing && displayMinutes <= 0 && ((host.tokenBalance ?? 0) > 0 || !!host.tokenGames?.length);
  const isLowTime = !useWallet && displayMinutes <= 30;
  const isNoTime = !useWallet && displayMinutes <= 0;
  const minutesDisplay = useWallet ? tokenLabel(host.tokenBalance ?? 0, ar) : permanentTestAccess ? "" : formatCountdown(displayMinutes, ar);

  if (!activeRoom && isNoTime) {
    return (
      <PublicLayout>
        <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-6 px-4">
          <div className="dd-panel p-6 text-center space-y-3 w-full max-w-sm">
            <p className="text-destructive text-xl">
              {tokenPricing ? t("NO TOKENS LEFT", "لا توجد رموز متبقية") : t("NO TIME REMAINING", "لا يوجد وقت استضافة")}
            </p>
            <p className="text-xs text-muted-foreground">
              {tokenPricing ? t("Buy tokens to play. You can still join with a room code for free.", "اشترِ رموزًا للعب. يمكنك الانضمام مجاناً برمز الغرفة.") : t("Your hosting time has run out. Purchase more to continue.", "انتهى وقت الاستضافة. اشترِ وقتاً إضافياً للمتابعة.")}
            </p>
          </div>
          <div className="w-full max-w-sm">
            {!permanentTestAccess && <BuyTimeLink />}
          </div>
          <button
            onClick={handleLogout}
            className="text-xs text-muted-foreground underline"
          >
            {t("Log out", "تسجيل الخروج")}
          </button>
        </div>
      </PublicLayout>
    );
  }

  const enterGame = (room: PartyRoom, game: GameConfig, agreed: boolean) => {
    setGoing(true);
    window.location.assign(partyUrl(game, { code: room.code, name: room.hostName ?? "", key: room.hostKey, host: true, gameId: room.activeGameId, agreed }));
  };

  const handleStartRoom = (gameId: string, agreed: boolean) => {
    if (!gameId) {
      toast({ title: t("SELECT A GAME", "اختر لعبة"), variant: "destructive" });
      return;
    }
    if (isNoTime) {
      toast({
        title: tokenPricing ? t("Tokens needed", "تحتاج إلى رموز") : t("NO TIME REMAINING", "لا يوجد وقت استضافة"),
        description: tokenPricing ? t("Buy tokens to play.", "اشترِ رموزًا للعب.") : t("Purchase more hosting time to start a session.", "اشترِ وقت استضافة إضافياً لبدء الجلسة."),
        variant: "destructive",
      });
      return;
    }
    const selectedGame = games?.find((game) => game.id === gameId);
    const playableGame = selectedGame?.route ? getGameByRoute(selectedGame.route) : undefined;
    if (!playableGame || playableGame.status !== "active" || playableGame.launchMode === "coming_soon") {
      toast({ title: t("GAME UNAVAILABLE", "اللعبة غير متاحة"), description: t("Please choose an available game.", "اختر لعبة متاحة."), variant: "destructive" });
      return;
    }
    if (useWallet) {
      const mode = playableGame.id === "guessthecharacter" ? "character" : playableGame.id;
      if (!["forehead","character","spy","charades","tfadhloon"].includes(mode) || (!host.tokenBalance && !host.tokenGames?.includes(mode))) {
        toast({title:t("Buy tokens to play this game.", "اشترِ رموزًا للعب هذه اللعبة."), variant:"destructive"});
        return;
      }
    }
    createRoom.mutate(
      { data: { gameId } },
      {
        onSuccess: (room) => {
          enterGame(room as PartyRoom, playableGame, agreed);
        },
        onError: (err: any) => {
          const msg =
            err?.data?.error || err?.message || t("Failed to create room", "تعذّر إنشاء الغرفة");
          toast({ title: t("ERROR", "حدث خطأ"), description: msg, variant: "destructive" });
        },
      },
    );
  };

  const chooseGame = (gameId: string) => {
    setSelectedGameId(gameId);
    if (!activeRoom || activeRoom.activeGameId === gameId) return;
    // Everyone waiting in the room sees the new choice.
    queryClient.setQueryData<PartyRoom[]>(getListRoomsQueryKey(), (list) =>
      list?.map((r) => (r.code === activeRoom.code ? { ...r, activeGameId: gameId } : r)));
    switchGame.mutate({ code: activeRoom.code, data: { gameId } }, {
      onSettled: () => queryClient.invalidateQueries({ queryKey: getListRoomsQueryKey() }),
    });
  };

  const handleRequest = async () => {
    if (!request) return;
    const chosen = games?.find((game) => game.route && getGameByRoute(game.route)?.id === request.game);
    // Coming back to this page later must not repeat the request.
    window.history.replaceState(window.history.state, "", "/host/dashboard");
    const stale = !!activeRoom && Date.now() - new Date(activeRoom.createdAt).getTime() > SAME_NIGHT_MS;
    try {
      if (activeRoom && stale) {
        await closeRoom.mutateAsync({ code: activeRoom.code });
        await queryClient.invalidateQueries({ queryKey: getListRoomsQueryKey() });
      }
    } catch {
      toast({ title: t("Something went wrong. Try again.", "صار خطأ. حاول مرة ثانية."), variant: "destructive" });
      setRequest(null);
      return;
    }
    // Arriving with a game already chosen: only the question is left.
    if (chosen) {
      if (stale) setSelectedGameId(chosen.id);
      else chooseGame(chosen.id);
      if (!isNoTime) setAsking(true);
    }
    setRequest(null);
  };

  /** Into the chosen game with everyone: the same room if there is one, otherwise a new one. */
  const play = async (agreed: boolean) => {
    setAsking(false);
    const route = games?.find((game) => game.id === selectedGameId)?.route;
    const config = route ? getGameByRoute(route) : undefined;
    if (!config) return;
    if (!activeRoom) return handleStartRoom(selectedGameId, agreed);
    setGoing(true);
    try {
      enterGame((await switchGame.mutateAsync({ code: activeRoom.code, data: { gameId: selectedGameId } })) as PartyRoom, config, agreed);
    } catch {
      setGoing(false);
      toast({ title: t("Something went wrong. Try again.", "صار خطأ. حاول مرة ثانية."), variant: "destructive" });
    }
  };

  const pressMain = () => {
    if (!selectedGameId) {
      toast({ title: t("Pick a game first", "اختر لعبة أول") });
      return;
    }
    if (isNoTime) {
      toast({ title: t("Tokens needed", "تحتاج إلى رموز"), description: t("Buy tokens to play.", "اشترِ رموزًا للعب."), variant: "destructive" });
      return;
    }
    // Hosts with paid time do not use tokens, so there is nothing to ask them.
    if (tokenPricing && (useWallet || permanentTestAccess)) setAsking(true);
    else void play(false);
  };

  const status = permanentTestAccess
    ? t("Unlimited test access", "وصول تجريبي غير محدود")
    : sessionIsActive && sessionEndsAt
      ? t(`Session ends at ${formatSessionEnd(sessionEndsAt)}`, `تنتهي الجلسة عند ${formatSessionEnd(sessionEndsAt)}`)
      : useWallet
        ? t(`Token balance: ${minutesDisplay}`, `رصيد الرموز: ${minutesDisplay}`)
        : t(`${minutesDisplay} available`, `الوقت المتاح: ${minutesDisplay}`);

  const goBack = (
    <button type="button" onClick={() => setLocation(previousPage())} className="dd-button dd-secondary is-stop">
      <span className="hd-back">
        <svg viewBox="0 0 24 16" aria-hidden="true"><path d="M9 1.5 2.5 8 9 14.5M3 8h20" fill="none" stroke="currentColor" strokeWidth="3" /></svg>
        {t("Back", "العودة")}
      </span>
    </button>
  );

  const chosenRoute = games?.find((game) => game.id === selectedGameId)?.route;
  const chosenConfig = chosenRoute ? getGameByRoute(chosenRoute) : undefined;

  // The same posters as the homepage. The chosen one stands out, the rest step back.
  const posters = (chosen: string, choose: (id: string) => void) => (
    <div className={chosen ? "hd-cards has-pick" : "hd-cards"}>
      {games
        ?.filter((g) => g.status === "active")
        .map((game) => {
          const config = game.route ? getGameByRoute(game.route) : undefined;
          const image = config?.imageUrl || game.logoUrl;
          const name = ar ? game.titleAr || game.title : game.title;
          return (
            <div key={game.id} className={chosen === game.id ? "hd-cell is-chosen" : "hd-cell"}>
              <button
                type="button"
                onClick={() => choose(game.id)}
                aria-pressed={chosen === game.id}
                aria-label={name}
                className="hd-card"
              >
                {image ? <img src={posterThumbs[image] ?? image} alt="" width={480} height={720} /> : name}
              </button>
              {chosen === game.id && config && (
                <button type="button" className="hd-ask" onClick={() => setAbout(config)} aria-label={t(`About ${name}`, `عن ${name}`)}>
                  {t("?", "؟")}
                </button>
              )}
            </div>
          );
        })}
    </div>
  );

  if (request || going || createRoom.isPending) {
    return (
      <PublicLayout>
        <div className="flex items-center justify-center min-h-[60vh]">
          <p>{request ? t("One moment…", "لحظة…") : t("Getting the game ready…", "نجهز اللعبة…")}</p>
        </div>
        {request && games && rooms && <RunOnce run={handleRequest} />}
      </PublicLayout>
    );
  }

  return (
    <PublicLayout>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="hd">
        {activeRoom ? (
          <>
            <section className="dd-panel hd-room">
              <div>
                <p>{t("Room code", "رمز الغرفة")}</p>
                <h1 dir="ltr">{activeRoom.code}</h1>
                <p>{t("Players", "اللاعبون")}: {(roomData?.guests?.length || 0) + 1}</p>
              </div>
              <div className="hd-qr">
                <QRCodeSVG value={`${window.location.origin}/join/${activeRoom.code}`} size={84} level="M" includeMargin={false} bgColor="#e6e0ff" fgColor="#1d1560" />
              </div>
            </section>

            <div className="hd-guests">
              <span className="nt-player is-host"><bdi>{activeRoom.hostName || t("Admin", "المضيف")}</bdi></span>
              {roomData?.guests?.map((g) => <span key={g} className="nt-player"><bdi>{g}</bdi></span>)}
            </div>

          </>
        ) : null}
        <h2>{t("Pick a game", "اختر لعبة")}</h2>
        {posters(selectedGameId, chooseGame)}
        <div className="hd-actions">
          <button type="button" onClick={pressMain} aria-disabled={!selectedGameId} className={activeRoom ? "dd-button is-go hd-play" : "dd-button is-go hd-play is-new"}>
            <span>{activeRoom ? <PlayWords /> : <CreateWords />}</span>
          </button>
          {goBack}
        </div>
        <p className={isLowTime ? "hd-status is-low" : "hd-status"}>{status}</p>
        {!permanentTestAccess && <BuyTimeLink />}
        {asking && chosenConfig && <TokenQuestion game={chosenConfig} onYes={() => void play(true)} onNo={() => setAsking(false)} />}
        {about && <GameSheet game={about} onClose={() => setAbout(null)} />}
      </motion.div>
    </PublicLayout>
  );
}
