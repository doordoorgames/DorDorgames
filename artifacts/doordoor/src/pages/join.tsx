import { useEffect, useState } from "react";
import { useLocation, useParams } from "wouter";
import { Layout } from "@/components/layout";
import {
  getGetAuthMeQueryKey,
  useGetAuthMe,
  useJoinRoom,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { motion } from "framer-motion";
import { useSiteLanguage } from "@/components/site-language";
import {
  ROOM_CODE_LENGTH,
  isValidRoomCode,
  normalizeRoomCode,
} from "@/components/room-code";

export default function Join() {
  const [, setLocation] = useLocation();
  const params = useParams();
  const { ar } = useSiteLanguage();
  const t = (en: string, arabic: string) => (ar ? arabic : en);

  const [code, setCode] = useState(() => normalizeRoomCode(params.code));
  const [nickname, setNickname] = useState("");

  const joinRoom = useJoinRoom();
  const { data: account } = useGetAuthMe({
    query: { queryKey: getGetAuthMeQueryKey(), retry: false },
  });
  const { toast } = useToast();

  useEffect(() => {
    if (!nickname && account?.fullName) {
      setNickname(account.fullName.slice(0, 15));
    }
  }, [account?.fullName, nickname]);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidRoomCode(code)) {
      toast({
        title: t("CHECK THE CODE", "تأكد من الرمز"),
        description: t("The room code is 5 digits.", "رمز الغرفة ٥ أرقام."),
        variant: "destructive",
      });
      return;
    }
    if (!nickname.trim()) {
      toast({
        title: t("ENTER A NICKNAME", "اكتب اسمك المستعار"),
        variant: "destructive",
      });
      return;
    }

    joinRoom.mutate({ code, data: { nickname } }, {
      onSuccess: () => {
        setLocation(`/room/${code}`);
      },
      onError: (err: any) => {
        const notFound = err?.status === 404;
        toast({
          title: t("ACCESS DENIED", "تعذّر الدخول"),
          description: notFound
            ? t("No open room with this code.", "ما في غرفة مفتوحة بهذا الرمز.")
            : err?.data?.error || err?.message || t("Failed to join room", "تعذّر الانضمام إلى الغرفة"),
          variant: "destructive",
        });
      }
    });
  };

  return (
    <Layout>
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -20 }}
        className="flex flex-col items-center justify-center min-h-[70vh]"
      >
        <div className="w-full max-w-sm space-y-8">
          <div className="text-center space-y-4">
            <h1 className="font-mono text-3xl text-primary animate-glow-pulse">JOIN ROOM</h1>
            <p className="arabic-text text-muted-foreground text-sm">انضم إلى الغرفة</p>
          </div>

          <form onSubmit={handleJoin} className="space-y-6" noValidate>
            {account && (
              <p className="text-center font-mono text-xs text-muted-foreground">
                {t(`Signed in as ${account.fullName}`, `مسجّل باسم ${account.fullName}`)}
              </p>
            )}
            <div className="space-y-4">
              <div>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="off"
                  dir="ltr"
                  placeholder="ROOM CODE / رمز الغرفة"
                  aria-label={t("Room code, 5 digits", "رمز الغرفة، ٥ أرقام")}
                  value={code}
                  onChange={(e) => setCode(normalizeRoomCode(e.target.value))}
                  className="nt-field nt-code-field"
                  size={ROOM_CODE_LENGTH}
                />
              </div>

              <div>
                <input
                  type="text"
                  placeholder="NICKNAME / الاسم المستعار"
                  aria-label={t("Nickname", "الاسم المستعار")}
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  className="nt-field"
                  maxLength={15}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={joinRoom.isPending}
              className="nt-btn nt-pink w-full"
            >
              {joinRoom.isPending ? t("CONNECTING...", "جارٍ الاتصال…") : "ENTER / دخول"}
            </button>
          </form>
        </div>
      </motion.div>
    </Layout>
  );
}
