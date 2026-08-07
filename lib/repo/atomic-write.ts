import fs from "node:fs/promises";
import path from "node:path";

/**
 * Serialises read-modify-write cycles against the same file.
 *
 * Atomic rename prevents a *torn* file but not a *lost update*: two concurrent
 * requests each read team.json, each mutate their own copy, and the second
 * rename silently discards the first one's change. Every such cycle in the app
 * (team roster, app settings, test-lab experiments) now runs inside
 * `withFileLock`, so they queue instead of racing.
 *
 * Process-local by design — it matches the single-node filesystem driver. A
 * multi-instance deployment needs the storage layer to provide real
 * transactions; see the Supabase migration.
 */
const locks = new Map<string, Promise<unknown>>();

export function withFileLock<T>(target: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(target);
  const previous = locks.get(key) ?? Promise.resolve();

  // Chain off the previous holder, ignoring whether it succeeded — a failed
  // write must not wedge the queue for every later writer.
  const run = previous.then(fn, fn);

  // Keep the queue tail alive but swallow rejections so an unhandled rejection
  // is never raised from the bookkeeping promise itself.
  locks.set(
    key,
    run.catch(() => undefined),
  );

  void run
    .catch(() => undefined)
    .finally(() => {
      // Drop the entry once we're the last writer, so the map can't grow
      // without bound across a long-running process.
      if (locks.get(key) === run || locks.size > 512) {
        for (const [k, v] of locks) if (v === run || k === key) locks.delete(k);
      }
    });

  return run;
}

/**
 * Atomic write: write to <target>.tmp then rename. Avoids partial-write
 * corruption if the process is interrupted mid-write.
 */
export async function writeTextAtomic(target: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}-${Math.floor(performance.now() * 1000)}`;
  try {
    await fs.writeFile(tmp, content, "utf8");
    await fs.rename(tmp, target);
  } catch (err) {
    try {
      await fs.unlink(tmp);
    } catch {
      // ignore — temp file may not exist
    }
    throw err;
  }
}

export async function writeJsonAtomic(target: string, value: unknown): Promise<void> {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  await writeTextAtomic(target, text);
}

export async function appendJsonLine(target: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const line = `${JSON.stringify(value)}\n`;
  await fs.appendFile(target, line, "utf8");
}
