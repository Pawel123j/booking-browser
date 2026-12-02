// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const html = readFileSync("index.html", "utf8");
const KEY = "bookingflow-studio-v1";
const localStorageDescriptor = Object.getOwnPropertyDescriptor(window, "localStorage");
const start = () => import("../app.js");
const warning = () => document.getElementById("retrySaveBtn");
const click = (id) => document.getElementById(id).click();
const loadSlots = () => click("loadSlotsBtn");
const importFile = (content) => {
  const input = document.getElementById("importFileInput");
  Object.defineProperty(input, "files", { configurable: true, value: [new window.File([content], "backup.json", { type: "application/json" })] });
  input.dispatchEvent(new window.Event("change", { bubbles: true }));
};

beforeEach(() => {
  vi.resetModules();
  window.localStorage.clear();
  document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
  vi.stubGlobal("confirm", vi.fn(() => true));
  // Each test models a fresh browser page. Node's BroadcastChannel would keep
  // old, re-imported app instances alive after replacing document.body.
  vi.stubGlobal("BroadcastChannel", class {
    postMessage() {}
    addEventListener() {}
    close() {}
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(window, "localStorage", localStorageDescriptor);
});

describe("actual application bootstrap and persistence", () => {
  it("persists a healthy new session and preserves a waitlist entry after reload", async () => {
    await start();
    expect(warning().hidden).toBe(true);
    const before = JSON.parse(localStorage.getItem(KEY));
    click("waitlistBtn");
    const saved = localStorage.getItem(KEY);
    expect(JSON.parse(saved).waitlist).toHaveLength(before.waitlist.length + 1);
    vi.resetModules();
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    await start();
    expect(warning().hidden).toBe(true);
    expect(localStorage.getItem(KEY)).toBe(saved);
    expect(document.getElementById("waitlistContainer").textContent).toContain("Paweł Kowalski");
  });

  it.each(["{invalid", "null", "{}", "[]", '"text"'])('preserves invalid source %s through bootstrap and user edits', async (raw) => {
    localStorage.setItem(KEY, raw);
    await start();
    expect(warning().hidden).toBe(false);
    expect(document.getElementById("storageStatus").textContent).toContain("Oryginał pozostał nienaruszony");
    click("waitlistBtn");
    loadSlots();
    expect(localStorage.getItem(KEY)).toBe(raw);
    expect(document.getElementById("waitlistContainer").textContent).toContain("Paweł Kowalski");
    expect(document.getElementById("bookingStatus").textContent).toContain("pamięci");
  });

  describe("saving one selected slot twice", () => {
    const saved = () => JSON.parse(localStorage.getItem(KEY));
    const status = () => document.getElementById("bookingStatus").textContent;
    const selectFirstFreeSlot = () => {
      loadSlots();
      document.querySelector("#availabilityBoard .slot-chip:not([disabled])").click();
      document.getElementById("nameInput").value = "Synthetic Customer";
      document.getElementById("emailInput").value = "synthetic@example.test";
    };
    const submit = () => document.getElementById("bookingForm").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    beforeEach(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));

    it("creates one visit and one confirmation when the form is submitted twice", async () => {
      await start();
      const before = saved();
      selectFirstFreeSlot();
      submit();
      const after = saved();
      expect(after.appointments).toHaveLength(before.appointments.length + 1);
      submit();
      expect(status()).toContain("Wybierz termin");
      expect(saved().appointments).toHaveLength(before.appointments.length + 1);
      expect(saved().mailbox).toHaveLength(after.mailbox.length);
    });

    it("does not add a second visit when another tab already saved that slot", async () => {
      await start();
      const withoutBooking = localStorage.getItem(KEY);
      selectFirstFreeSlot();
      submit();
      const withBooking = localStorage.getItem(KEY);
      const booked = saved().appointments.at(-1);
      localStorage.setItem(KEY, withoutBooking); // rewind: the slot is free again
      selectFirstFreeSlot(); // the same slot
      localStorage.setItem(KEY, withBooking); // the other tab saves it first
      submit();
      expect(status()).toContain("zgarnął");
      expect(localStorage.getItem(KEY)).toBe(withBooking);
      expect(saved().appointments.filter((item) => item.startsAt === booked.startsAt && item.status === "CONFIRMED")).toHaveLength(1);
    });
  });

  describe("selected slot after the day changes", () => {
    const saved = () => JSON.parse(localStorage.getItem(KEY));
    const label = () => document.getElementById("selectedSlotLabel").textContent;
    const setRange = (from, to) => {
      document.getElementById("fromInput").value = from;
      document.getElementById("toInput").value = to;
      document.getElementById("toInput").dispatchEvent(new window.Event("change"));
    };
    const pickFirstFree = (day) => {
      loadSlots();
      document.querySelector(`#availabilityBoard [data-day="${day}"] .slot-chip:not([disabled])`).click();
      document.getElementById("nameInput").value = "Synthetic Customer";
      document.getElementById("emailInput").value = "synthetic@example.test";
    };
    const submit = () => document.getElementById("bookingForm").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    beforeEach(() => {
      vi.stubGlobal("matchMedia", () => ({ matches: false }));
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-20T10:00:00Z") });
    });
    afterEach(() => vi.useRealTimers());

    it("keeps the selection when another day of the same range is shown", async () => {
      await start();
      setRange("2026-11-30", "2026-12-01");
      pickFirstFree("2026-11-30"); // Mon 09:00 Warsaw
      const before = saved().appointments.length;
      const daySelect = document.getElementById("daySelect");
      daySelect.value = "2026-12-01";
      daySelect.dispatchEvent(new window.Event("change"));
      expect(label()).toContain("30.11.2026, 09:00");
      submit();
      expect(saved().appointments).toHaveLength(before + 1);
      expect(saved().appointments.at(-1).startsAt).toBe("2026-11-30T08:00:00.000Z");
    });

    it("drops the selection when the range no longer contains its day", async () => {
      await start();
      setRange("2026-11-30", "2026-12-01");
      pickFirstFree("2026-11-30");
      const before = localStorage.getItem(KEY);
      setRange("2026-12-02", "2026-12-03");
      expect(label()).toBe("brak");
      submit();
      expect(localStorage.getItem(KEY)).toBe(before);
    });

    it("refuses a slot that has passed since it was selected", async () => {
      await start();
      setRange("2026-11-20", "2026-11-20");
      pickFirstFree("2026-11-20"); // Fri 11:00 Warsaw, one hour ahead
      const before = localStorage.getItem(KEY);
      vi.setSystemTime(new Date("2026-11-21T09:00:00Z")); // the next day
      submit();
      expect(localStorage.getItem(KEY)).toBe(before);
      expect(label()).toBe("brak");
      expect(document.getElementById("bookingStatus").textContent).toContain("nie jest już dostępny");
    });
  });

  describe("keyboard focus after choosing a slot", () => {
    const chooseFirstFreeWithKeyboard = () => {
      loadSlots();
      const chip = document.querySelector("#availabilityBoard .slot-chip:not([disabled])");
      chip.focus();
      chip.click(); // Enter/Space on a <button> dispatches click
      return chip.querySelector(".slot-time").textContent;
    };
    afterEach(() => { delete window.HTMLElement.prototype.scrollIntoView; });

    it.each([
      [390, true, (time) => {
        expect(document.activeElement.id).toBe("selectedSlotBox");
        expect(document.activeElement.textContent).toContain("Wybrany termin");
        expect(window.HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
      }],
      [1280, false, (time) => {
        expect(document.activeElement.matches(".slot-chip.selected")).toBe(true);
        expect(document.activeElement.getAttribute("aria-pressed")).toBe("true");
        expect(document.activeElement.textContent).toContain(time);
      }],
    ])("does not drop focus to <body> at %ipx", async (_width, narrow, check) => {
      vi.stubGlobal("matchMedia", (query) => ({ matches: narrow && query === "(max-width: 900px)" }));
      window.HTMLElement.prototype.scrollIntoView = vi.fn();
      await start();
      const time = chooseFirstFreeWithKeyboard();
      expect(document.activeElement).not.toBe(document.body);
      expect(document.getElementById("selectedSlotLabel").textContent).not.toBe("brak");
      check(time);
    });
  });

  describe("a cancelled slot returns to the pool", () => {
    // Synthetic dataset: one 60-minute slot on Mon 2026-11-23 09:00 Warsaw, held by one booking.
    const dataset = (waiting) => ({
      schemaVersion: 1,
      services: [{ id: 1, name: "Visit", category: "Test", durationMinutes: 60, slotStepMinutes: 60, bufferAfterMinutes: 0, price: 1 }],
      resources: [{ id: 1, name: "Resource", role: "Role", locationName: "Room", notes: "", timeZone: "Europe/Warsaw", weeklyHours: { 1: [["09:00", "10:00"]] }, breakHours: {}, blackoutDates: [] }],
      appointments: [{
        id: "held", resourceId: 1, serviceId: 1, status: "CONFIRMED", customerName: "Holder", customerEmail: "holder@example.test", phone: "", notesCustomer: "", priority: "normal",
        createdAt: "2026-11-19T10:00:00.000Z", startsAt: "2026-11-23T08:00:00.000Z", endsAt: "2026-11-23T09:00:00.000Z", occupancyEndsAt: "2026-11-23T09:00:00.000Z",
        referenceCode: "BK-HELD", resourceName: "Resource", serviceName: "Visit", clientTimeZone: "Europe/Warsaw",
      }],
      waitlist: waiting ? [{
        id: "waiting", resourceId: 1, serviceId: 1, status: "WAITING", customerName: "Waiting", customerEmail: "waiting@example.test", phone: "", notesCustomer: "", priority: "normal",
        createdAt: "2026-11-19T11:00:00.000Z", desiredFrom: "2026-11-23", desiredTo: "2026-11-23",
      }] : [],
      mailbox: [],
    });
    const saved = () => JSON.parse(localStorage.getItem(KEY));
    const chip = () => document.querySelector('#availabilityBoard [data-day="2026-11-23"] .slot-chip');
    const showDay = () => {
      document.getElementById("fromInput").value = "2026-11-23";
      document.getElementById("toInput").value = "2026-11-23";
      loadSlots();
    };
    const cancelHeld = () => {
      document.getElementById("lookupEmailInput").value = "holder@example.test";
      click("loadMyBookingsBtn");
      document.querySelector("#appointmentsContainer .cancel-btn:not([disabled])").click();
    };
    beforeEach(() => {
      vi.stubGlobal("matchMedia", () => ({ matches: false }));
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-20T10:00:00Z") });
    });
    afterEach(() => vi.useRealTimers());

    it("frees the slot for a new booking when nobody is waiting", async () => {
      localStorage.setItem(KEY, JSON.stringify(dataset(false)));
      await start();
      showDay();
      expect(chip().disabled).toBe(true);
      cancelHeld();
      expect(chip().disabled).toBe(false);
      expect(saved().appointments.map((item) => item.status)).toEqual(["CANCELLED"]);
      chip().click();
      document.getElementById("nameInput").value = "Next Customer";
      document.getElementById("emailInput").value = "next@example.test";
      document.getElementById("bookingForm").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      expect(saved().appointments.map((item) => `${item.customerName}:${item.status}:${item.startsAt}`))
        .toEqual(["Holder:CANCELLED:2026-11-23T08:00:00.000Z", "Next Customer:CONFIRMED:2026-11-23T08:00:00.000Z"]);
    });

    it("hands the slot to the oldest matching waiting entry", async () => {
      localStorage.setItem(KEY, JSON.stringify(dataset(true)));
      await start();
      showDay();
      cancelHeld();
      const data = saved();
      expect(data.appointments.map((item) => `${item.customerName}:${item.status}:${item.startsAt}`))
        .toEqual(["Holder:CANCELLED:2026-11-23T08:00:00.000Z", "Waiting:CONFIRMED:2026-11-23T08:00:00.000Z"]);
      expect(data.waitlist.map((item) => item.status)).toEqual(["PROMOTED"]);
      expect(data.mailbox.map((mail) => `${mail.to}:${mail.subject}`)).toEqual([
        "holder@example.test:Anulowanie rezerwacji",
        "waiting@example.test:Zwolnił się termin z listy oczekujących",
      ]);
      expect(chip().disabled).toBe(true);
    });
  });

  it("rejects invalid nested rows instead of crashing the renderer", async () => {
    await start();
    const data = JSON.parse(localStorage.getItem(KEY));
    data.services[0].slotStepMinutes = 0;
    data.mailbox[0].createdAt = "invalid-date";
    const raw = JSON.stringify(data);
    localStorage.setItem(KEY, raw);
    loadSlots();
    expect(warning().hidden).toBe(false);
    expect(localStorage.getItem(KEY)).toBe(raw);
  });

  it("handles denied storage getter and keeps session changes across rerenders", async () => {
    Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new DOMException("Denied", "SecurityError"); } });
    await start();
    click("waitlistBtn");
    loadSlots();
    expect(document.getElementById("storageStatus").textContent).toContain("Nie można odczytać");
    expect(document.getElementById("waitlistContainer").textContent).toContain("Paweł Kowalski");
    expect(document.getElementById("retrySaveBtn").disabled).toBe(true);
    click("themeToggleBtn");
    expect(document.getElementById("bookingStatus").textContent).toContain("zapis ustawień jest niedostępny");
  });

  it("handles quota failure and retries without losing the session", async () => {
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Quota", "QuotaExceededError"); });
    await start();
    click("waitlistBtn");
    loadSlots();
    expect(document.getElementById("storageStatus").textContent).toContain("Nie udało się zapisać");
    expect(document.getElementById("waitlistContainer").textContent).toContain("Paweł Kowalski");
    set.mockRestore();
    click("retrySaveBtn");
    expect(warning().hidden).toBe(true);
    expect(JSON.parse(localStorage.getItem(KEY)).waitlist.some((w) => w.customerName === "Paweł Kowalski")).toBe(true);
  });

  it("offers the original save for download only while it is damaged", async () => {
    const recover = () => document.getElementById("recoverDataBtn");
    await start();
    expect(recover().hidden).toBe(true); // healthy first visit
    vi.resetModules();
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    localStorage.setItem(KEY, "{ damaged");
    await start();
    expect(recover().hidden).toBe(false);
    click("retrySaveBtn"); // explicit recovery keeps a byte-exact copy first
    expect(warning().hidden).toBe(true);
    expect(recover().hidden).toBe(true);
  });

  it("retains a byte-exact recovery copy before explicit replacement of corrupt storage", async () => {
    const raw = "{ user data that must survive";
    localStorage.setItem(KEY, raw);
    await start();
    click("waitlistBtn");
    click("retrySaveBtn");
    expect(warning().hidden).toBe(true);
    const backupKey = Object.keys(localStorage).find((key) => key.startsWith(`${KEY}:recovery:`));
    expect(localStorage.getItem(backupKey)).toBe(raw);
    expect(JSON.parse(localStorage.getItem(KEY)).waitlist.some((w) => w.customerName === "Paweł Kowalski")).toBe(true);
  });

  it("does not overwrite corrupt storage when backing it up fails", async () => {
    const raw = "{invalid";
    localStorage.setItem(KEY, raw);
    await start();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Quota", "QuotaExceededError"); });
    click("retrySaveBtn");
    expect(localStorage.getItem(KEY)).toBe(raw);
    expect(warning().hidden).toBe(false);
  });

  it("refuses to overwrite another tab's changed source during recovery", async () => {
    localStorage.setItem(KEY, "{invalid");
    await start();
    localStorage.setItem(KEY, "different-source");
    click("retrySaveBtn");
    expect(localStorage.getItem(KEY)).toBe("different-source");
    expect(document.getElementById("storageStatus").textContent).toContain("Inna karta zmieniła zapis");
    expect(document.getElementById("retrySaveBtn").disabled).toBe(true);
  });

  it("preserves a previous successful save after a later quota failure", async () => {
    await start();
    const original = localStorage.getItem(KEY);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Quota", "QuotaExceededError"); });
    click("waitlistBtn");
    loadSlots();
    expect(localStorage.getItem(KEY)).toBe(original);
    expect(document.getElementById("storageStatus").textContent).toContain("Nie udało się zapisać");
    expect(document.getElementById("waitlistContainer").textContent).toContain("Paweł Kowalski");
  });

  it("validates imports before replacing a healthy saved dataset", async () => {
    await start();
    const original = localStorage.getItem(KEY);
    importFile('{"data":{"appointments":[null]}}');
    await vi.waitFor(() => expect(document.getElementById("bookingStatus").textContent).toContain("Import odrzucony"));
    expect(localStorage.getItem(KEY)).toBe(original);
    const valid = JSON.parse(original);
    valid.waitlist = [];
    importFile(JSON.stringify({ data: valid }));
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(KEY)).waitlist).toEqual([]));
    expect(warning().hidden).toBe(true);
  });

  it("imports into memory without overwriting the original corrupt source", async () => {
    await start();
    const valid = JSON.parse(localStorage.getItem(KEY));
    localStorage.setItem(KEY, "{invalid");
    loadSlots();
    valid.waitlist[0].customerName = "Recovered client";
    importFile(JSON.stringify({ data: valid }));
    await vi.waitFor(() => expect(document.getElementById("waitlistContainer").textContent).toContain("Recovered client"));
    expect(localStorage.getItem(KEY)).toBe("{invalid");
    expect(document.getElementById("bookingStatus").textContent).toContain("pamięci");
  });

  it("cancels a valid import without changing the saved or visible dataset", async () => {
    await start();
    const original = localStorage.getItem(KEY);
    const visible = document.getElementById("waitlistContainer").textContent;
    const replacement = JSON.parse(original);
    replacement.waitlist = [];
    vi.mocked(confirm).mockReturnValue(false);
    importFile(JSON.stringify(replacement));
    await vi.waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(localStorage.getItem(KEY)).toBe(original);
    expect(document.getElementById("waitlistContainer").textContent).toBe(visible);
  });

  it("keeps the previous import target after a quota failure and retry", async () => {
    await start();
    const original = localStorage.getItem(KEY);
    const visible = document.getElementById("waitlistContainer").textContent;
    const replacement = JSON.parse(original);
    replacement.waitlist = [];
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota", "QuotaExceededError");
    });
    importFile(JSON.stringify(replacement));
    await vi.waitFor(() => expect(document.getElementById("bookingStatus").textContent).toContain("Import nie został zapisany"));
    expect(localStorage.getItem(KEY)).toBe(original);
    expect(document.getElementById("waitlistContainer").textContent).toBe(visible);
    write.mockRestore();
    click("retrySaveBtn");
    expect(localStorage.getItem(KEY)).toBe(original);
    expect(warning().hidden).toBe(true);
  });

  it("does not replace an existing recovery backup", async () => {
    localStorage.setItem(KEY, "{invalid");
    await start();
    localStorage.setItem(`${KEY}:recovery:collision`, "previous backup");
    vi.spyOn(window.crypto, "randomUUID").mockReturnValue("collision");
    click("retrySaveBtn");
    expect(localStorage.getItem(KEY)).toBe("{invalid");
    expect(localStorage.getItem(`${KEY}:recovery:collision`)).toBe("previous backup");
    expect(warning().hidden).toBe(false);
  });

  it("requires confirmation before discarding session changes to reload another tab's data", async () => {
    await start();
    const valid = JSON.parse(localStorage.getItem(KEY));
    localStorage.setItem(KEY, "{invalid");
    loadSlots();
    click("waitlistBtn");
    valid.waitlist = [];
    localStorage.setItem(KEY, JSON.stringify(valid));
    vi.mocked(confirm).mockReturnValue(false);
    click("reloadStorageBtn");
    expect(document.getElementById("waitlistContainer").textContent).toContain("Paweł Kowalski");
    expect(warning().hidden).toBe(false);
    vi.mocked(confirm).mockReturnValue(true);
    click("reloadStorageBtn");
    expect(document.getElementById("waitlistContainer").textContent).not.toContain("Paweł Kowalski");
    expect(warning().hidden).toBe(true);
    expect(JSON.parse(localStorage.getItem(KEY)).waitlist).toEqual([]);
  });
});
