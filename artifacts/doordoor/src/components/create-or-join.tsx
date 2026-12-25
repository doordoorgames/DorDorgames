import { Link } from "wouter";
import { CreateWords, JoinWords, JOIN_HREF, useCreateHref } from "@/components/words";

/** The only two ways to start. */
export function CreateOrJoin({ gameId, className }: { gameId?: string; className: string }) {
  const create = useCreateHref(gameId);
  return (
    <>
      <Link href={create} className={className}>
        <span><CreateWords /></span>
      </Link>
      <Link href={JOIN_HREF} className={className}>
        <span><JoinWords /></span>
      </Link>
    </>
  );
}
