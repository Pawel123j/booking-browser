import { describe, expect, it } from "vitest";
import { createBookingStore } from "../storage.js";

// Local in-memory adapter for the Storage interface; synthetic data only.
const memoryStorage = () => {
  const values = new Map();
  return { getItem: (key) => (values.has(key) ? values.get(key) : null), setItem: (key, value) => values.set(key, String(value)) };
};
const dataset = (messages) => ({
  schemaVersion: 1,
  services: [{ id: 1, name: "Consultation", category: "Health", durationMinutes: 30, slotStepMinutes: 15, bufferAfterMinutes: 0, price: 50 }],
  resources: [{ id: 2, name: "Anna", role: "Specialist", locationName: "Warsaw", notes: "", timeZone: "Europe/Warsaw", weeklyHours: {}, breakHours: {}, blackoutDates: [] }],
  appointments: [],
  waitlist: [],
  mailbox: Array.from({ length: messages }, (_, index) => ({ id: `m${index}`, to: "synthetic@example.test", subject: "s", body: "b", createdAt: "2026-11-20T10:00:00Z" })),
});
const open = (storage) => {
  const seen = { problem: null };
  const store = createBookingStore({ getStorage: () => storage, key: "k", makeDefault: () => dataset(0), onChange: ({ problem }) => { seen.problem = problem; }, recoveryId: () => "r1" });
  return { store, seen };
};
const withMessage = (data) => ({ ...data, mailbox: [...data.mailbox, { id: "session", to: "synthetic@example.test", subject: "s", body: "b", createdAt: "2026-11-21T10:00:00Z" }] });

describe("createBookingStore after an incomplete write", () => {
  it("keeps a truncated save untouched until explicit recovery, then becomes usable", () => {
    const storage = memoryStorage();
    const complete = JSON.stringify(dataset(2));
    const truncated = complete.slice(0, Math.floor(complete.length / 2));
    storage.setItem("k", truncated);

    const { store, seen } = open(storage);
    const loaded = store.load();
    expect(seen.problem).toBe("invalid");
    expect(loaded.mailbox).toHaveLength(0); // the session runs on default data
    expect(store.save(withMessage(loaded))).toBe(false); // ordinary edits never overwrite the source
    expect(storage.getItem("k")).toBe(truncated);

    expect(store.retry()).toBe(true);
    expect(storage.getItem("k:recovery:r1")).toBe(truncated); // byte-exact copy first
    expect(seen.problem).toBeNull();

    const reopened = open(storage);
    expect(reopened.store.load().mailbox.map((message) => message.id)).toEqual(["session"]);
    expect(reopened.seen.problem).toBeNull();
  });

  it("loads and saves a complete save normally", () => {
    const storage = memoryStorage();
    storage.setItem("k", JSON.stringify(dataset(2)));
    const { store, seen } = open(storage);
    const loaded = store.load();
    expect(seen.problem).toBeNull();
    expect(store.save(withMessage(loaded))).toBe(true);
    expect(open(storage).store.load().mailbox).toHaveLength(3);
    expect(storage.getItem("k:recovery:r1")).toBeNull();
  });
});
