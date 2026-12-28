import { customFetch, type Room } from "@workspace/api-client-react";
import type { GameConfig } from "@/games-config";

/** The party travels with its room: these fields come from the API next to the generated Room. */
export type PartyRoom = Room & {
  hostName?: string;
  hostKey?: string;
  launch?: { gameId: string; gameCode: string; at: number } | null;
};

// The page on each game site that takes a party straight into its lobby.
const ENTRY: Record<string, string> = {
  spy: "/spy-homepage.html",
  tfadhloon: "/tfadhloon-homepage.html",
  forehead: "/forehead",
  guessthecharacter: "/character",
  charades: "/charades",
};

/** The ticket sits after the #, so names and keys never reach a server log. Read by public/party.js. */
export function partyUrl(game: GameConfig, member: { code: string; name: string; key?: string; host?: boolean; gameId?: string; agreed?: boolean }) {
  if (!member.key || !ENTRY[game.id]) return `/play?game=${game.id}`;
  const json = JSON.stringify({ c: member.code, n: member.name || "Host", k: member.key, h: member.host ? 1 : 0, i: member.gameId, y: member.agreed ? 1 : 0 });
  const bytes = String.fromCharCode(...new TextEncoder().encode(json));
  const ticket = btoa(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${game.externalUrl}${ENTRY[game.id]}#party=${ticket}`;
}

/** The admin removes a friend from the room. */
export function kickFromRoom(room: PartyRoom, name: string) {
  return customFetch(`/api/rooms/${room.code}/kick`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: room.hostKey, name }),
  });
}

export type Seat = { name: string; key: string };
const seatKey = (code: string) => `dordor_seat:${code}`;

export function readSeat(code: string): Seat | null {
  try { return JSON.parse(localStorage.getItem(seatKey(code)) ?? "null"); } catch { return null; }
}
export function saveSeat(code: string, seat: Seat | null) {
  try {
    if (seat) localStorage.setItem(seatKey(code), JSON.stringify(seat));
    else localStorage.removeItem(seatKey(code));
  } catch { /* private browsing: the seat lasts for this visit only */ }
}

const sentKey = (code: string) => `dordor_sent:${code}`;
/** Each call from the host sends a phone once; coming back by hand shows a button instead. */
export function alreadySent(code: string, at: number) {
  try { return sessionStorage.getItem(sentKey(code)) === String(at); } catch { return true; }
}
export function markSent(code: string, at: number) {
  try { sessionStorage.setItem(sentKey(code), String(at)); } catch { /* shows the button */ }
}
/** Joining again is asking to go in again. */
export function clearSent(code: string) {
  try { sessionStorage.removeItem(sentKey(code)); } catch { /* nothing stored */ }
}

/** The name a guest used last time, so it is already filled in. */
export function readName() {
  try { return localStorage.getItem("dordor_name") ?? ""; } catch { return ""; }
}
export function saveName(name: string) {
  try { localStorage.setItem("dordor_name", name); } catch { /* typed again next time */ }
}
