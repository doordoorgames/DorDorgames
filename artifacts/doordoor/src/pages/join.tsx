import { useEffect, useState } from "react";
import { useLocation, useParams } from "wouter";
import { Layout } from "@/components/layout";
import { useSiteLanguage } from "@/components/site-language";
import {
  getGetAuthMeQueryKey,
  useGetAuthMe,
  useJoinRoom,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { clearSent, readName, readSeat, saveName, saveSeat } from "@/party";
import { JoinWords } from "@/components/words";
import { motion } from "framer-motion";

// Five digits; Arabic keyboards type ٠-٩, so those count too.
const toDigits = (value: string) =>
  value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/\D/g, "")
    .slice(0, 5);

export default function Join() {
  const [, setLocation] = useLocation();
  const params = useParams();
  const initialCode = params.code || "";
  const { ar } = useSiteLanguage();
  const t = (en: string, arabic: string) => (ar ? arabic : en);

  const [code, setCode] = useState(initialCode);
  const [nickname, setNickname] = useState(() => readSeat(initialCode)?.name ?? readName());
  const removed = new URLSearchParams(window.location.search).has("removed");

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
    if (!code || !nickname) {
      toast({
        title: t("Missing details", "بيانات ناقصة"),
        description: t("Enter the room code and your name.", "أدخل رمز الغرفة واسمك."),
        variant: "destructive",
      });
      return;
    }

    // The key proves it is the same phone when a player comes back with the same name.
    const seat = readSeat(code);
    const body = { nickname, ...(seat ? { key: seat.key } : {}) };
    joinRoom.mutate({ code, data: body }, {
      onSuccess: (room) => {
        const { guestName, guestKey } = room as typeof room & { guestName: string; guestKey: string };
        saveSeat(code, { name: guestName, key: guestKey });
        clearSent(code);
        saveName(guestName);
        setLocation(`/room/${code}`);
      },
      onError: (err: any) => {
        toast({
          title: t("Could not join", "تعذّر الدخول"),
          description: err?.status === 409
            ? t("Someone in the room already has this name. Choose another.", "فيه أحد بالغرفة بنفس الاسم. اختر اسمًا ثانيًا.")
            : t("Check the room code and try again.", "تأكد من رمز الغرفة وحاول مرة ثانية."),
          variant: "destructive",
        });
      },
    });
  };

  return (
    <Layout>
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="nt-join"
      >
        <h1 className="nt-heading"><JoinWords /></h1>

        {removed && <p className="nt-note nt-center">{t("The admin removed you from the room.", "المضيف طلّعك من الغرفة.")}</p>}

        <form onSubmit={handleJoin} className="nt-form">
          {account && (
            <p className="nt-note">
              {t("Signed in as", "مسجّل باسم")} <bdi>{account.fullName}</bdi>
            </p>
          )}
          <input
            type="text"
            aria-label={t("Room code", "رمز الغرفة")}
            placeholder={t("Enter room code", "أدخل رمز الغرفة")}
            value={code}
            onChange={(e) => setCode(toDigits(e.target.value))}
            className="nt-field"
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
          />
          <input
            type="text"
            aria-label={t("Your name", "اسمك")}
            placeholder={t("Enter your name", "أدخل اسمك")}
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            className="nt-field"
            maxLength={15}
          />
          <button
            type="submit"
            disabled={joinRoom.isPending}
            className="nt-btn w-full"
          >
            {joinRoom.isPending ? t("Joining…", "جارٍ الدخول…") : t("Enter", "دخول")}
          </button>
        </form>
      </motion.div>
    </Layout>
  );
}
