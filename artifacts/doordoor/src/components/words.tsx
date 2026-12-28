import { useGetAuthMe, getGetAuthMeQueryKey } from "@workspace/api-client-react";
import { useSiteLanguage } from "@/components/site-language";

/**
 * The words for the three things people do here. Every button, menu and title uses these,
 * so the same action never has two names.
 */
function Words({ text, note, kind = "" }: { text: string; note: string; kind?: string }) {
  return (
    <>
      {text} <small className={`bk ${kind}`}>({note})</small>
    </>
  );
}

export function CreateWords() {
  const { ar } = useSiteLanguage();
  return <Words text={ar ? "أنشئ غرفة" : "Create a room"} note={ar ? "كمضيف" : "as admin"} kind="bk-create" />;
}
/** The admin leaves this room behind and starts again with a new code. */
export function NewRoomWords() {
  const { ar } = useSiteLanguage();
  return <Words text={ar ? "أنشئ غرفة جديدة" : "Create a new room"} note={ar ? "كمضيف" : "as admin"} kind="bk-create" />;
}
/** Inside a room: everyone goes into the chosen game together. */
export function PlayWords() {
  const { ar } = useSiteLanguage();
  return <>{ar ? "العب" : "Play"}</>;
}
export function JoinWords() {
  const { ar } = useSiteLanguage();
  return <Words text={ar ? "انضم إلى غرفة" : "Join a room"} note={ar ? "كضيف" : "as guest"} kind="bk-join" />;
}
export function BuyWords() {
  const { ar } = useSiteLanguage();
  return <Words text={ar ? "اشترِ رموز" : "Buy tokens"} note={ar ? "للعب" : "to play"} kind="bk-buy" />;
}

export const JOIN_HREF = "/join";
/** Creating needs an account; everyone else signs in first and lands in the same place. */
export function useCreateHref(gameId?: string) {
  const account = useGetAuthMe({ query: { queryKey: getGetAuthMeQueryKey(), retry: false } });
  const create = gameId ? `/host/dashboard?game=${gameId}` : "/host/dashboard?new=1";
  return account.data ? create : `/account?returnTo=${encodeURIComponent(create)}`;
}
