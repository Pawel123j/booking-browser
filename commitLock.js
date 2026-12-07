// Every tab of this browser profile shares one localStorage record. A change
// reads the record, checks it and writes the whole record back, so two tabs
// that do this at the same moment (they run in separate processes) both see
// the slot as free and the later write silently drops the earlier booking.
// An exclusive Web Lock, shared by all tabs of the origin, makes each
// read-check-write run alone. Without the Web Locks API (old browsers,
// insecure origins) the change runs at once, as it did before.
export const COMMIT_LOCK_NAME = "bookingflow-studio-commit";

export function withCommitLock(work, { locks = globalThis.navigator?.locks, name = COMMIT_LOCK_NAME } = {}) {
  if (typeof locks?.request !== "function") {
    try { return Promise.resolve(work()); } catch (error) { return Promise.reject(error); }
  }
  return locks.request(name, { mode: "exclusive" }, () => work());
}
