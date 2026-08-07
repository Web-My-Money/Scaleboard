import { describe, it, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { withFileLock, writeJsonAtomic } from "../atomic-write";

async function tmpFile(name: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "scaleboard-lock-"));
  return path.join(dir, name);
}

describe("withFileLock", () => {
  it("serialises concurrent read-modify-write cycles", async () => {
    const file = await tmpFile("counter.json");
    await writeJsonAtomic(file, { n: 0 });

    // Without the lock every reader sees n=0 and the last writer wins,
    // leaving n=1 instead of 20 — the lost-update bug this guards against.
    const bump = () =>
      withFileLock(file, async () => {
        const current = JSON.parse(await fs.readFile(file, "utf8")) as { n: number };
        await new Promise((r) => setTimeout(r, 1)); // widen the race window
        await writeJsonAtomic(file, { n: current.n + 1 });
      });

    await Promise.all(Array.from({ length: 20 }, bump));

    const final = JSON.parse(await fs.readFile(file, "utf8")) as { n: number };
    expect(final.n).toBe(20);
  });

  it("runs the critical sections in call order", async () => {
    const file = await tmpFile("order.json");
    const order: number[] = [];
    await Promise.all(
      [0, 1, 2, 3].map((i) =>
        withFileLock(file, async () => {
          order.push(i);
          await new Promise((r) => setTimeout(r, 1));
        }),
      ),
    );
    expect(order).toEqual([0, 1, 2, 3]);
  });

  it("does not wedge the queue when a holder throws", async () => {
    const file = await tmpFile("throws.json");
    const failed = withFileLock(file, async () => {
      throw new Error("boom");
    });
    await expect(failed).rejects.toThrow("boom");
    await expect(withFileLock(file, async () => "recovered")).resolves.toBe("recovered");
  });

  it("does not serialise unrelated files", async () => {
    const a = await tmpFile("a.json");
    const b = await tmpFile("b.json");
    let bStarted = false;
    const slowA = withFileLock(a, async () => {
      await new Promise((r) => setTimeout(r, 25));
      return bStarted;
    });
    await withFileLock(b, async () => {
      bStarted = true;
    });
    // b finished while a was still holding its own lock.
    expect(await slowA).toBe(true);
  });

  it("propagates the return value", async () => {
    const file = await tmpFile("value.json");
    await expect(withFileLock(file, async () => 42)).resolves.toBe(42);
  });
});
