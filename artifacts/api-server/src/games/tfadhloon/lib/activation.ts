import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { MAX_PAID_SESSION_MINUTES } from "../../../lib/host-access.js";

type Room = { code: string; name: string; language: "ar" | "en" };
type RoomStore = (action: "create" | "cancel", room: Room, token: string) => Promise<boolean>;
type Intent = { token: string; host_id: string; name: string; language: string; state: string; session_ends_at: Date | null };

export async function activateRoom(hostId: string, room: Room, writeRoom: RoomStore) {
  // Commit ownership before touching Supabase. The room code is the retry key.
  await pool.query(`
    INSERT INTO public.tfadhloon_room_activations (code, token, host_id, name, language)
    VALUES ($1, $2, $3, $4, $5) ON CONFLICT (code) DO NOTHING
  `, [room.code, randomUUID(), hostId, room.name, room.language]);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: [intent] } = await client.query<Intent>(
      "SELECT * FROM public.tfadhloon_room_activations WHERE code = $1 FOR UPDATE", [room.code],
    );
    const finish = async <T>(result: T) => {
      await client.query("COMMIT");
      return result;
    };
    if (intent.host_id !== hostId || intent.name !== room.name || intent.language !== room.language) {
      return await finish("conflict" as const);
    }
    if (intent.state === "complete") return await finish({ sessionEndsAt: intent.session_ends_at });
    if (intent.state === "cancelled") return await finish("denied" as const);
    if (intent.state === "conflict") return await finish("conflict" as const);

    // Other games and balance mutations use the same host row. Keep the lock
    // through the bounded RPC so a concurrent activation cannot spend twice.
    const eligible = await client.query(`
      SELECT id FROM public.hosts WHERE id = $1
        AND (permanent_test_access OR active_session_ends_at > clock_timestamp() OR remaining_minutes > 0)
      FOR UPDATE
    `, [hostId]);
    if (!eligible.rowCount) {
      // A previous request may have committed remotely before losing its response.
      await writeRoom("cancel", room, intent.token);
      await client.query("UPDATE public.tfadhloon_room_activations SET state = 'cancelled' WHERE code = $1", [room.code]);
      return await finish("denied" as const);
    }
    if (!await writeRoom("create", room, intent.token)) {
      await client.query("UPDATE public.tfadhloon_room_activations SET state = 'conflict' WHERE code = $1", [room.code]);
      return await finish("conflict" as const);
    }
    await client.query(`
      UPDATE public.hosts SET
        remaining_minutes = remaining_minutes - LEAST(remaining_minutes, $2),
        active_session_ends_at = clock_timestamp() + LEAST(remaining_minutes, $2) * INTERVAL '1 minute',
        full_access = TRUE, updated_at = NOW()
      WHERE id = $1 AND NOT permanent_test_access AND remaining_minutes > 0
        AND (active_session_ends_at IS NULL OR active_session_ends_at <= clock_timestamp())
    `, [hostId, MAX_PAID_SESSION_MINUTES]);
    const { rows: [access] } = await client.query<{ session_ends_at: Date | null }>(`
      SELECT CASE WHEN permanent_test_access THEN NULL ELSE active_session_ends_at END AS session_ends_at
      FROM public.hosts WHERE id = $1 AND (permanent_test_access OR active_session_ends_at > clock_timestamp())
    `, [hostId]);
    if (!access) {
      await writeRoom("cancel", room, intent.token);
      await client.query("UPDATE public.tfadhloon_room_activations SET state = 'cancelled' WHERE code = $1", [room.code]);
      return await finish("denied" as const);
    }
    await client.query(`
      UPDATE public.tfadhloon_room_activations SET state = 'complete', session_ends_at = $2 WHERE code = $1
    `, [room.code, access.session_ends_at]);
    return await finish({ sessionEndsAt: access.session_ends_at });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
