import { useGetAuthMe, getGetAuthMeQueryKey } from "@workspace/api-client-react";
import { useSiteLanguage } from "@/components/site-language";

/**
 * The words for the three things people do here. Every button, menu and title uses these,
 * so the same action never has two names.
 */
function Words({ text, note }: { text: string; note: string }) {
  return (
    <>
      {text} <small className="bk">({note})</small>
    </>
  );
}

export function CreateWords() {
  const { ar } = useSiteLanguage();
  return <Words text={ar ? "أنشئ غرفة" : "Create a room"} note={ar ? "كمضيف" : "as admin"} />;
}
export function JoinWords() {
  const { ar } = useSiteLanguage();
  return <Words text={ar ? "انضم إلى غرفة" : "Join a room"} note={ar ? "كضيف" : "as guest"} />;
}
export function BuyWords() {
  const { ar } = useSiteLanguage();
  return <Words text={ar ? "اشترِ رموز" : "Buy tokens"} note={ar ? "للعب" : "to play"} />;
}

export const JOIN_HREF = "/join";
/** Creating needs an account; everyone else signs in first and lands in the same place. */
export function useCreateHref(gameId?: string) {
  const account = useGetAuthMe({ query: { queryKey: getGetAuthMeQueryKey(), retry: false } });
  const create = gameId ? `/host/dashboard?game=${gameId}` : "/host/dashboard?new=1";
  return account.data ? create : `/account?returnTo=${encodeURIComponent(create)}`;
}
