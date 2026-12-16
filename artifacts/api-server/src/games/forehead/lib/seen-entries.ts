// Remembers which words, characters and charades each host account has already
// had, so the same host never gets the same entry twice across games.
// History lives in Supabase (public.seen_entries); rooms map to their host here.

const SUPABASE_URL = process.env.SUPABASE_URL?.replace(/\/+$/, "");
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

const roomOwners = new Map<string, string>();

export function setRoomOwner(roomCode: string, accountId: string | number) {
  roomOwners.set(roomCode, String(accountId));
}

async function rpc(name: string, body: Record<string, unknown>) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** Entries this room's host has already had in this game. */
export async function seenFor(roomCode: string, game: string): Promise<Set<string>> {
  const account = roomOwners.get(roomCode);
  if (!account) return new Set();
  try {
    const ids = await rpc("seen_entry_ids", { p_account: account, p_game: game });
    return new Set(Array.isArray(ids) ? ids.map(String) : []);
  } catch {
    return new Set();
  }
}

/** Puts never-seen items first (shuffled), then already-seen ones as a last resort. */
export async function unseenFirst<T>(roomCode: string, game: string, items: T[], key: (item: T) => string): Promise<T[]> {
  const seen = await seenFor(roomCode, game);
  const shuffle = (list: T[]) => [...list].sort(() => Math.random() - 0.5);
  const fresh = items.filter((item) => !seen.has(key(item)));
  const old = items.filter((item) => seen.has(key(item)));
  return [...shuffle(fresh), ...shuffle(old)];
}

export function markSeen(roomCode: string, game: string, ids: string[]) {
  const account = roomOwners.get(roomCode);
  if (!account || ids.length === 0) return;
  rpc("mark_entries_seen", { p_account: account, p_game: game, p_ids: ids }).catch(() => {});
}
