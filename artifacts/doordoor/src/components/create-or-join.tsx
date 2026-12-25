import { Link } from "wouter";
import { useGetAuthMe, getGetAuthMeQueryKey } from "@workspace/api-client-react";
import { useSiteLanguage } from "@/components/site-language";

/** The only two ways to start, worded the same everywhere. */
export function CreateOrJoin({ gameId, className }: { gameId?: string; className: string }) {
  const { ar } = useSiteLanguage();
  const account = useGetAuthMe({ query: { queryKey: getGetAuthMeQueryKey(), retry: false } });
  const create = gameId ? `/host/dashboard?game=${gameId}` : "/host/dashboard?new=1";
  return (
    <>
      <Link href={account.data ? create : `/account?returnTo=${encodeURIComponent(create)}`} className={className}>
        <span>{ar ? "أنشئ غرفة" : "Create a room"} <small>{ar ? "(كمضيف)" : "(as admin)"}</small></span>
      </Link>
      <Link href="/join" className={className}>
        <span>{ar ? "انضم إلى غرفة" : "Join a room"} <small>{ar ? "(كضيف)" : "(as guest)"}</small></span>
      </Link>
    </>
  );
}
