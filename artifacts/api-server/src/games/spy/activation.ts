import { randomInt, randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { MAX_PAID_SESSION_MINUTES } from "../../lib/host-access.js";

export type SpyActivation = {
  request_id: string;
  host_id: string;
  nickname: string;
  language: "ar" | "en";
  code: string;
  player_id: string;
  state: "pending" | "complete" | "denied" | "collision";
  session_ends_at: Date | null;
};

export type SpyRoomStore = {
  create(intent: SpyActivation, syntheticBotsAllowed: boolean): Promise<"ready" | "collision">;
  cancel(intent: SpyActivation): Promise<void>;
};

export async function activateSpyRoom(hostId: string, requestId: string, nickname: string, language: SpyActivation["language"], rooms: SpyRoomStore) {
  await pool.query(`
    INSERT INTO public.spy_room_activations (request_id, host_id, nickname, language, code, player_id)
    SELECT $1::uuid, id, $3, $4, $5, $6 FROM public.hosts WHERE id = $2
      AND (permanent_test_access OR active_session_ends_at > clock_timestamp() OR remaining_minutes > 0)
    ON CONFLICT (request_id) DO NOTHING
  `, [requestId, hostId, nickname, language, String(randomInt(10000, 100000)), "p_" + randomUUID().replace(/-/g, "")]);

  const client = await pool.connect();
  let discard: Error | undefined;
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '10s'");
    const { rows: [intent] } = await client.query<SpyActivation>(
      "SELECT * FROM public.spy_room_activations WHERE request_id = $1 FOR UPDATE", [requestId],
    );
    const finish = async <T>(result: T): Promise<T> => {
      await client.query("COMMIT");
      return result;
    };
    if (!intent) return await finish("denied" as const);
    if (intent.host_id !== hostId || intent.nickname !== nickname || intent.language !== language) {
      return await finish("conflict" as const);
    }
    const result = (sessionEndsAt: Date | null) => ({
      code: intent.code, playerId: intent.player_id, nickname, sessionEndsAt,
    });
    if (intent.state === "complete") return await finish(result(intent.session_ends_at));
    if (intent.state !== "pending") return await finish(intent.state);

    await client.query("SELECT id FROM public.hosts WHERE id = $1 FOR UPDATE", [hostId]);
    const { rows: [eligibleHost] } = await client.query<{ spy_test_bots_allowed: boolean }>(`
      SELECT spy_test_bots_allowed FROM public.hosts WHERE id = $1
      AND (permanent_test_access OR active_session_ends_at > clock_timestamp() OR remaining_minutes > 0)
    `, [hostId]);
    const deny = async () => {
      await rooms.cancel(intent);
      await client.query("UPDATE public.spy_room_activations SET state = 'denied' WHERE request_id = $1", [requestId]);
      return finish("denied" as const);
    };
    if (!eligibleHost) return await deny();
    if (await rooms.create(intent, eligibleHost.spy_test_bots_allowed === true) === "collision") {
      await client.query("UPDATE public.spy_room_activations SET state = 'collision' WHERE request_id = $1", [requestId]);
      return await finish("collision" as const);
    }

    await client.query(`
      UPDATE public.hosts SET
        active_session_ends_at = clock_timestamp() + LEAST(remaining_minutes, $2) * INTERVAL '1 minute',
        remaining_minutes = remaining_minutes - LEAST(remaining_minutes, $2),
        full_access = TRUE, updated_at = NOW()
      WHERE id = $1 AND NOT permanent_test_access AND remaining_minutes > 0
        AND (active_session_ends_at IS NULL OR active_session_ends_at <= clock_timestamp())
    `, [hostId, MAX_PAID_SESSION_MINUTES]);
    const { rows: [access] } = await client.query<{ ends_at: Date | null }>(`
      SELECT CASE WHEN permanent_test_access THEN NULL ELSE active_session_ends_at END AS ends_at
      FROM public.hosts WHERE id = $1 AND (permanent_test_access OR active_session_ends_at > clock_timestamp())
    `, [hostId]);
    if (!access) return await deny();
    await client.query(`
      UPDATE public.spy_room_activations SET state = 'complete', session_ends_at = $2 WHERE request_id = $1
    `, [requestId, access.ends_at]);
    return await finish(result(access.ends_at));
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = new Error("Spy activation connection lost");
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
