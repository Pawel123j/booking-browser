import { describe, expect, it } from "vitest";
import { COMMIT_LOCK_NAME, withCommitLock } from "../commitLock.js";

// Minimal stand-in for navigator.locks: one exclusive queue per name.
function fakeLocks() {
  const queues = new Map();
  const requests = [];
  return {
    requests,
    request(name, options, callback) {
      requests.push({ name, options });
      const previous = queues.get(name) ?? Promise.resolve();
      const run = previous.then(() => callback());
      queues.set(name, run.catch(() => {}));
      return run;
    },
  };
}

describe("withCommitLock", () => {
  it("asks for the shared exclusive lock and runs changes one at a time", async () => {
    const locks = fakeLocks();
    const order = [];
    const slow = withCommitLock(async () => { order.push("a:start"); await new Promise((r) => setTimeout(r, 10)); order.push("a:end"); }, { locks });
    const fast = withCommitLock(() => { order.push("b"); }, { locks });
    await Promise.all([slow, fast]);
    expect(order).toEqual(["a:start", "a:end", "b"]);
    expect(locks.requests).toEqual([
      { name: COMMIT_LOCK_NAME, options: { mode: "exclusive" } },
      { name: COMMIT_LOCK_NAME, options: { mode: "exclusive" } },
    ]);
  });

  it("runs the change synchronously when the Web Locks API is missing", async () => {
    let ran = false;
    const result = withCommitLock(() => { ran = true; return 7; }, { locks: undefined });
    expect(ran).toBe(true);
    await expect(result).resolves.toBe(7);
    await expect(withCommitLock(() => { throw new Error("boom"); }, { locks: null })).rejects.toThrow("boom");
  });

  it("releases the lock after a failed change", async () => {
    const locks = fakeLocks();
    await expect(withCommitLock(() => { throw new Error("boom"); }, { locks })).rejects.toThrow("boom");
    await expect(withCommitLock(() => "next", { locks })).resolves.toBe("next");
  });
});
