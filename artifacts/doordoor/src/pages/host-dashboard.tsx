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
import { BuyWords, CreateWords, NewRoomWords, PlayWords } from "@/components/words";
import { GameReel } from "@/components/game-reel";
import { GameSheet, TokenQuestion } from "@/components/game-sheet";
import { previousPage } from "@/previous-page";
import { posterThumbs } from "@/poster-thumbs";
import { kickFromRoom, partyUrl, type PartyRoom } from "@/party";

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
  return game || params.has("new") ? { game, fresh: params.has("fresh") } : null;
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
      refetchInterval: 2000,
      queryKey: getGetRoomQueryKey(activeRoom?.code || ""),
    },
  });

  const [selectedGameId, setSelectedGameId] = useState("");
  const [asking, setAsking] = useState(false);
  const [going, setGoing] = useState(false);
  const [about, setAbout] = useState<GameConfig | null>(null);
  const [request, setRequest] = useState(readRequest);
  const [kicking, setKicking] = useState<string | null>(null);
  const [renewing, setRenewing] = useState(false);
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

  /** The room opens here first: code, QR and names. The game comes later. */
  const openRoom = async (gameId?: string) => {
    const add = (room: unknown) => queryClient.setQueryData<PartyRoom[]>(getListRoomsQueryKey(), (list) => [...(list ?? []), room as PartyRoom]);
    const create = (id?: string) => createRoom.mutateAsync({ data: { gameId: id } as { gameId: string } });
    try {
      add(await create(gameId).catch((error: { status?: number }) => {
        // The server from before this version still wants a game.
        if (error?.status === 400 && !gameId) return create(games?.find((game) => game.status === "active")?.id);
        throw error;
      }));
    } catch (error) {
      const noTime = (error as { status?: number })?.status === 403;
      toast({
        title: noTime ? t("Tokens needed", "تحتاج إلى رموز") : t("The room did not open", "الغرفة ما فتحت"),
        description: noTime ? t("Buy tokens to play.", "اشترِ رموزًا للعب.") : t("Try again.", "حاول مرة ثانية."),
        variant: "destructive",
      });
    }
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
    const stale = !!activeRoom && (request.fresh || Date.now() - new Date(activeRoom.createdAt).getTime() > SAME_NIGHT_MS);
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
    if (!activeRoom || stale) await openRoom(chosen?.id);
    else if (chosen) chooseGame(chosen.id);
    if (chosen) setSelectedGameId(chosen.id);
    setRequest(null);
  };

  const kick = async (name: string) => {
    if (!activeRoom) return;
    try {
      await kickFromRoom(activeRoom, name);
      await queryClient.invalidateQueries({ queryKey: getGetRoomQueryKey(activeRoom.code) });
      setKicking(null);
    } catch {
      toast({ title: t("Something went wrong. Try again.", "صار خطأ. حاول مرة ثانية."), variant: "destructive" });
    }
  };

  /** Everyone in the room goes into the chosen game together. */
  const play = async (agreed: boolean) => {
    setAsking(false);
    const route = games?.find((game) => game.id === selectedGameId)?.route;
    const config = route ? getGameByRoute(route) : undefined;
    if (!config || !activeRoom) return;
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

  // The same posters as the homepage, in one moving row. The chosen one stands out.
  const reel = (
    <GameReel
      ar={ar}
      chosen={selectedGameId}
      items={(games ?? []).filter((g) => g.status === "active").map((game) => {
        const config = game.route ? getGameByRoute(game.route) : undefined;
        const image = config?.imageUrl || game.logoUrl;
        const name = ar ? game.titleAr || game.title : game.title;
        return {
          id: game.id,
          node: (copy: boolean) => (
            <>
              <button
                type="button"
                onClick={() => chooseGame(game.id)}
                aria-pressed={selectedGameId === game.id}
                aria-label={name}
                tabIndex={copy ? -1 : undefined}
                className="hd-card"
              >
                {image ? <img src={posterThumbs[image] ?? image} alt="" width={480} height={720} draggable={false} /> : name}
              </button>
              {selectedGameId === game.id && config && (
                <button type="button" className="hd-ask" tabIndex={copy ? -1 : undefined} onClick={() => setAbout(config)} aria-label={t(`About ${name}`, `عن ${name}`)}>
                  {t("?", "؟")}
                </button>
              )}
            </>
          ),
        };
      })}
    />
  );

  if (request || going || createRoom.isPending) {
    return (
      <PublicLayout>
        <div className="flex items-center justify-center min-h-[60vh]">
          <p>{going ? t("Getting the game ready…", "نجهز اللعبة…") : t("Opening your room…", "نجهز الغرفة…")}</p>
        </div>
        {request && games && rooms && <RunOnce run={handleRequest} />}
      </PublicLayout>
    );
  }

  return (
    <PublicLayout>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="hd">
        {activeRoom ? (
          <div className="hd-screen">
            <section className="dd-panel hd-room">
              <div>
                <p>{t("Room code", "رمز الغرفة")}</p>
                <h1 dir="ltr">{activeRoom.code}</h1>
                <p>{t("Players", "اللاعبون")}: {(roomData?.guests?.length || 0) + 1}</p>
              </div>
              <div className="hd-qr">
                <QRCodeSVG value={`${window.location.origin}/join/${activeRoom.code}`} size={72} level="M" includeMargin={false} bgColor="#e6e0ff" fgColor="#1d1560" />
              </div>
            </section>

            <div className="hd-guests">
              <span className="nt-player is-host"><bdi>{activeRoom.hostName || t("Admin", "المضيف")}</bdi></span>
              {roomData?.guests?.map((g) => (
                <button key={g} type="button" className="nt-player hd-kick" aria-label={t(`Kick out ${g}`, `طرد ${g}`)} onClick={() => setKicking(g)}>
                  <bdi>{g}</bdi>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4l16 16M20 4L4 20" stroke="currentColor" strokeWidth="5" fill="none" /></svg>
                </button>
              ))}
            </div>
            {kicking && (
              <div className="hd-sure" role="alert">
                <p>{t("Kick out ", "طرد ")}<bdi>{kicking}</bdi>{t("?", "؟")}</p>
                <div className="hd-actions">
                  <button type="button" className="dd-button is-stop" onClick={() => void kick(kicking)}><span>{t("Yes", "نعم")}</span></button>
                  <button type="button" className="dd-button dd-secondary" onClick={() => setKicking(null)}><span>{t("No", "لا")}</span></button>
                </div>
              </div>
            )}

            <div className="hd-choose">
              <h2>{t("Pick a game", "اختر لعبة")}</h2>
              <svg viewBox="0 0 28 18" aria-hidden="true"><path d="M3 3l11 11L25 3" fill="none" stroke="#fff" strokeWidth="5" /></svg>
            </div>
            {reel}
            {!renewing && <div className="hd-actions">
              <button type="button" onClick={pressMain} aria-disabled={!selectedGameId} className="dd-button is-go hd-play">
                <span><PlayWords /></span>
              </button>
              {goBack}
              <button type="button" className="dd-button dd-secondary" onClick={() => setRenewing(true)}><span><NewRoomWords /></span></button>
            </div>}
            {renewing && (
              <div className="hd-sure" role="alert">
                <p>{t("This room ends for everyone. Are you sure?", "هذه الغرفة تنتهي عند الكل. متأكد؟")}</p>
                <div className="hd-actions">
                  <button type="button" className="dd-button is-stop" onClick={() => { setRenewing(false); setSelectedGameId(""); setRequest({ game: null, fresh: true }); }}><span>{t("Yes", "نعم")}</span></button>
                  <button type="button" className="dd-button dd-secondary" onClick={() => setRenewing(false)}><span>{t("No", "لا")}</span></button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="hd-actions hd-none">
            <button type="button" onClick={() => setRequest({ game: null, fresh: false })} className="dd-button is-go">
              <span><CreateWords /></span>
            </button>
            {goBack}
          </div>
        )}
        <p className={isLowTime ? "hd-status is-low" : "hd-status"}>{status}</p>
        {!permanentTestAccess && <BuyTimeLink />}
        {asking && chosenConfig && <TokenQuestion game={chosenConfig} onYes={() => void play(true)} onNo={() => setAsking(false)} />}
        {about && <GameSheet game={about} onClose={() => setAbout(null)} />}
      </motion.div>
    </PublicLayout>
  );
}
