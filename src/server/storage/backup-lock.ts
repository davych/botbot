import type { PoolClient } from "pg";
import { pool } from "../db";

export const storageBackupLock = 17400003;

export async function withStorageLock<T>(mode: "shared" | "exclusive", action: (client: PoolClient, signal: AbortSignal) => Promise<T>) {
  const client = await pool.connect();
  const lost = new AbortController();
  const onError = (error: Error) => lost.abort(error);
  client.on("error", onError);
  try {
    const statement = mode === "shared"
      ? "select pg_try_advisory_lock_shared($1::bigint) as locked"
      : "select pg_try_advisory_lock($1::bigint) as locked";
    const result = await client.query<{ locked: boolean }>(statement, [storageBackupLock]);
    if (!result.rows[0].locked) return undefined;
    const output = await action(client, lost.signal);
    lost.signal.throwIfAborted();
    return output;
  } finally {
    client.removeListener("error", onError);
    // Closing the dedicated session also releases its advisory lock on every exit.
    client.release(true);
  }
}
