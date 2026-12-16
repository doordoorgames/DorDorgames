import { tokenLabel, tokenPricing } from "@/hosting-packages";
import { useState, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { PublicLayout } from "@/pages/public-site";
import { useSiteLanguage } from "@/components/site-language";
import { Gamepad2 } from "lucide-react";
import {
  useListGames,
  useCreateRoom,
  useListRooms,
  useCloseRoom,
  useSwitchRoomGame,
  getGetRoomQueryKey,
  useGetRoom,
  useGetAuthMe,
  getGetAuthMeQueryKey,
  useAuthLogout,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { QRCodeSVG } from "qrcode.react";
import { motion } from "framer-motion";
import { getGameByRoute } from "@/games-config";

function BuyTimeLink() {
  const { ar } = useSiteLanguage();
  return (
    <Link href="/pricing" className="dd-button dd-secondary w-full">
      {tokenPricing ? (ar ? "شراء رموز" : "Buy tokens") : (ar ? "شراء وقت إضافي" : "Buy more time")}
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

  const activeRoom = rooms?.find((r) => r.hostPhone === host?.phone && r.open);
  const activeGameRoute = games?.find((game) => game.id === activeRoom?.activeGameId)?.route;
  const activeGame = activeGameRoute ? getGameByRoute(activeGameRoute) : undefined;

  const { data: roomData } = useGetRoom(activeRoom?.code || "", {
    query: {
      enabled: !!activeRoom?.code,
      refetchInterval: 5000,
      queryKey: getGetRoomQueryKey(activeRoom?.code || ""),
    },
  });

  const [selectedGameId, setSelectedGameId] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // While a room is active, remaining time is the room's real expiry (wall-clock
  // truth). A host's credit balance is fully spent the moment a room is created
  // (see POST /rooms), so it must never be used to gate access to an active room.
  const sessionEndsAt =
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
  const isCriticalTime = displayMinutes <= 10 && displayMinutes > 0;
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
              {tokenPricing ? t("Buy tokens and start playing. You can still join with a room code for free.", "اشترِ رموزًا وابدأ اللعب. يمكنك الانضمام مجاناً برمز الغرفة.") : t("Your hosting time has run out. Purchase more to continue.", "انتهى وقت الاستضافة. اشترِ وقتاً إضافياً للمتابعة.")}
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

  const handleStartRoom = () => {
    if (!selectedGameId) {
      toast({ title: t("SELECT A GAME", "اختر لعبة"), variant: "destructive" });
      return;
    }
    if (isNoTime) {
      toast({
        title: tokenPricing ? t("Tokens needed", "تحتاج إلى رموز") : t("NO TIME REMAINING", "لا يوجد وقت استضافة"),
        description: tokenPricing ? t("Buy tokens and start playing.", "اشترِ رموزًا وابدأ اللعب.") : t("Purchase more hosting time to start a session.", "اشترِ وقت استضافة إضافياً لبدء الجلسة."),
        variant: "destructive",
      });
      return;
    }
    const selectedGame = games?.find((game) => game.id === selectedGameId);
    const playableGame = selectedGame?.route ? getGameByRoute(selectedGame.route) : undefined;
    if (!playableGame || playableGame.status !== "active" || playableGame.launchMode === "coming_soon") {
      toast({ title: t("GAME UNAVAILABLE", "اللعبة غير متاحة"), description: t("Please choose an available game.", "اختر لعبة متاحة."), variant: "destructive" });
      return;
    }
    if (useWallet) {
      const mode = playableGame.id === "guessthecharacter" ? "character" : playableGame.id;
      if (!["forehead","character","spy","charades","tfadhloon"].includes(mode) || (!host.tokenBalance && !host.tokenGames?.includes(mode))) {
        toast({title:t("Buy tokens to host this game.", "اشترِ رموزًا لاستضافة هذه اللعبة."), variant:"destructive"});
        return;
      }
      window.location.assign(playableGame.externalUrl);
      return;
    }
    createRoom.mutate(
      { data: { gameId: selectedGameId } },
      {
        onSuccess: () => {
          window.location.assign(playableGame.externalUrl);
        },
        onError: (err: any) => {
          const msg =
            err?.data?.error || err?.message || t("Failed to create room", "تعذّر إنشاء الغرفة");
          toast({ title: t("ERROR", "حدث خطأ"), description: msg, variant: "destructive" });
        },
      },
    );
  };

  const handleCloseRoom = () => {
    if (activeRoom) {
      closeRoom.mutate({ code: activeRoom.code });
    }
  };

  const handleSwitchGame = (gameId: string) => {
    if (activeRoom) {
      switchGame.mutate({ code: activeRoom.code, data: { gameId } });
    }
  };

  return (
    <PublicLayout>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="dd-dashboard dd-panel space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
          <div>
            <h1 className="text-xl text-secondary">{t("DASHBOARD", "لوحة تحكم المضيف")}</h1>
            <p className="text-xs text-foreground/70 mt-1">
              {host.fullName}
              {tokenPricing && !useWallet && host.tokenBalance != null && !permanentTestAccess && <span className="block">{tokenLabel(host.tokenBalance, ar)}</span>}
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <motion.div
              key={displayMinutes}
              animate={
                isCriticalTime
                  ? { scale: [1, 1.06, 1], opacity: [1, 0.7, 1] }
                  : {}
              }
              transition={
                isCriticalTime
                  ? { duration: 1.2, repeat: Infinity, ease: "easeInOut" }
                  : {}
              }
              className={`text-xs px-2 py-1 border ${
                isNoTime
                  ? "border-destructive text-destructive"
                  : isCriticalTime
                    ? "border-destructive text-destructive"
                    : displayMinutes > 30
                      ? "border-accent text-accent"
                      : "border-yellow-500 text-amber-800"
              }`}
            >
              {permanentTestAccess ? t("UNLIMITED TEST ACCESS", "وصول تجريبي غير محدود") : sessionIsActive && sessionEndsAt
                ? t(`Session ends at ${formatSessionEnd(sessionEndsAt)}`, `تنتهي الجلسة عند ${formatSessionEnd(sessionEndsAt)}`)
                : useWallet ? t(`Token balance: ${minutesDisplay}`, `رصيد الرموز: ${minutesDisplay}`) : t(`${minutesDisplay} available`, `الوقت المتاح: ${minutesDisplay}`)}
            </motion.div>
            <button
              onClick={handleLogout}
              className="dd-button dd-secondary dd-danger"
            >
              {t("LOGOUT", "تسجيل الخروج")}
            </button>
          </div>
        </div>

        {isLowTime && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
          >
            {isNoTime && (
              <div className="border-2 border-destructive p-3 text-center mb-3">
                <p className="text-destructive text-sm">
                  {tokenPricing ? t("Tokens needed", "تحتاج إلى رموز") : t("NO HOSTING TIME REMAINING", "لا يوجد وقت استضافة متبقٍ")}
                </p>
              </div>
            )}
            {isCriticalTime && (
              <motion.div
                animate={{ opacity: [1, 0.5, 1] }}
                transition={{
                  duration: 1.5,
                  repeat: Infinity,
                  ease: "easeInOut",
                }}
                className="border border-destructive/70 bg-destructive/5 p-3 text-center mb-3"
              >
                <p className="text-destructive text-xs">
                  {t(`Almost out of hosting time · ${minutesDisplay} remaining`, `أوشك وقت الاستضافة على الانتهاء · المتبقي ${minutesDisplay}`)}
                </p>
              </motion.div>
            )}
            {!isNoTime && !isCriticalTime && (
              <div className="border border-yellow-500/50 bg-yellow-500/5 p-3 text-center mb-3">
                <p className="text-amber-800 text-xs">
                  {t(`Low hosting time · ${minutesDisplay} remaining`, `وقت الاستضافة منخفض · المتبقي ${minutesDisplay}`)}
                </p>
              </div>
            )}
          </motion.div>
        )}

        {!permanentTestAccess && <BuyTimeLink />}

        {activeRoom ? (
          <div className="space-y-8">
            <div className="dd-panel p-4 sm:p-6">

              <div className="flex flex-col items-center justify-center space-y-6">
                <div className="text-center">
                  <p className="text-muted-foreground text-xs mb-2">
                    {t("ROOM CODE", "رمز الغرفة")}
                  </p>
                  <h2 dir="ltr" className="text-5xl text-primary tracking-widest dd-room-code">
                    {activeRoom.code}
                  </h2>
                </div>

                <div className="p-4 bg-white">
                  <QRCodeSVG
                    value={`${window.location.origin}/join/${activeRoom.code}`}
                    size={200}
                    level="M"
                    includeMargin={false}
                  />
                </div>

                <div className="w-full space-y-2">
                  <p className="text-sm text-center text-muted-foreground">
                    {t("Connected players", "اللاعبون المتصلون")}: {roomData?.guests?.length || 0}
                  </p>
                  <div className="flex flex-wrap gap-2 justify-center">
                    {roomData?.guests?.map((g, i) => (
                      <span
                        key={i}
                        className="px-2 py-1 bg-secondary/20 text-secondary border border-secondary/50 text-xs"
                      >
                        {g}
                      </span>
                    ))}
                  </div>
                </div>

                {activeGame?.status === "active" && activeGame.launchMode !== "coming_soon" && (
                  <a
                    href={activeGame.externalUrl}
                    className="dd-button w-full"
                  >
                    {t("OPEN GAME / افتح اللعبة", "افتح اللعبة")}
                  </a>
                )}
                <button
                  onClick={handleCloseRoom}
                  disabled={closeRoom.isPending}
                  className="dd-button dd-secondary dd-danger w-full"
                >
                  {t("CLOSE ROOM / إغلاق الغرفة", "إغلاق الغرفة")}
                </button>
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-secondary">
                {t("SWITCH GAME / تغيير اللعبة", "تغيير اللعبة")}
              </h3>
              <div className="grid grid-cols-2 gap-4">
                {games
                  ?.filter((g) => g.status === "active")
                  .map((game) => (
                    <button
                      key={game.id}
                      onClick={() => handleSwitchGame(game.id)}
                      type="button"
                      aria-pressed={activeRoom.activeGameId === game.id}
                      className="dd-dashboard-choice p-3 text-start"
                    >
                      {ar ? game.titleAr || game.title : game.title}
                    </button>
                  ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="space-y-4">
              <h2 className="font-bold text-primary text-xl">{t("Select a game", "اختر لعبة")}</h2>
              <div className="grid grid-cols-1 gap-2">
                {games
                  ?.filter((g) => g.status === "active")
                  .map((game) => (
                    <button
                      type="button"
                      key={game.id}
                      onClick={() => setSelectedGameId(game.id)}
                      aria-pressed={selectedGameId === game.id}
                      className="dd-dashboard-choice w-full text-start p-3 flex items-center gap-3"
                    >
                      <div className="w-10 h-10 shrink-0 bg-muted border border-border flex items-center justify-center">
                        {game.logoUrl ? (
                          <img
                            src={game.logoUrl}
                            alt=""
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Gamepad2 aria-hidden="true" size={20} />
                        )}
                      </div>
                      <span className="font-semibold">{ar ? game.titleAr || game.title : game.title}</span>
                    </button>
                  ))}
              </div>
            </div>

            <button
              onClick={handleStartRoom}
              disabled={
                createRoom.isPending || !selectedGameId || isNoTime
              }
              className="dd-button w-full"
            >
              {createRoom.isPending ? t("STARTING...", "جارٍ البدء…") : t("START FUN / ابدأ المرح", "ابدأ اللعب")}
            </button>
          </div>
        )}
      </motion.div>
    </PublicLayout>
  );
}
