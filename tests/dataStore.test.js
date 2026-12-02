import { describe, expect, it } from "vitest";
import { validateData } from "../dataStore.js";

const validData = {
  services: [{ id: 1, name: "Consultation", category: "Health", durationMinutes: 30, slotStepMinutes: 15, bufferAfterMinutes: 0, price: 50 }],
  resources: [{ id: 2, name: "Anna", role: "Specialist", locationName: "Warsaw", notes: "", timeZone: "Europe/Warsaw", weeklyHours: { 1: [["09:00", "12:00"]] }, breakHours: {}, blackoutDates: [] }],
  appointments: [],
  waitlist: [],
  mailbox: [],
};

describe("validateData", () => {
  it("returns a detached versioned snapshot and accepts legacy exports", () => {
    const result = validateData(validData);
    expect(result.schemaVersion).toBe(1);
    expect(result.services).toEqual(validData.services);
    expect(result.services).not.toBe(validData.services);
  });

  it("preserves schedules ending at midnight from legacy backups", () => {
    const data = structuredClone(validData);
    data.resources[0].weeklyHours = { 1: [["23:00", "24:00"]] };
    expect(validateData(data).resources[0].weeklyHours).toEqual(data.resources[0].weeklyHours);
    data.resources[0].weeklyHours = { 1: [["24:00", "24:30"]] };
    expect(() => validateData(data)).toThrow();
  });

  it.each([
    [{ ...validData, services: [null] }],
    [{ ...validData, schemaVersion: 9 }],
    [{ ...validData, resources: [{ ...validData.resources[0], timeZone: "Mars/Olympus" }] }],
    [{ ...validData, resources: [{ ...validData.resources[0], blackoutDates: ["2026-02-31"] }] }],
    [{ ...validData, appointments: [{ id: "orphan", serviceId: 99, resourceId: 2, customerName: "", customerEmail: "", phone: "", notesCustomer: "", priority: "normal", createdAt: "2026-10-29T10:00:00Z" }] }],
  ])("rejects malformed or orphaned imported state", (data) => {
    expect(() => validateData(data)).toThrow();
  });

  describe("one booking saved twice", () => {
    const booking = {
      id: "booking-1", resourceId: 2, serviceId: 1, status: "CONFIRMED",
      customerName: "Synthetic", customerEmail: "synthetic@example.test", phone: "", notesCustomer: "", priority: "normal",
      createdAt: "2026-11-20T10:00:00Z", startsAt: "2026-11-30T08:00:00.000Z", endsAt: "2026-11-30T08:30:00.000Z",
      occupancyEndsAt: "2026-11-30T08:30:00.000Z", referenceCode: "BK-TEST", resourceName: "Anna", serviceName: "Consultation",
      clientTimeZone: "Europe/Warsaw",
    };

    it("rejects the same record stored twice instead of counting two visits", () => {
      expect(() => validateData({ ...validData, appointments: [booking, booking] })).toThrow(/rezerwacje: rekord lub ID/);
    });

    it("keeps exactly one visit when a snapshot is validated and saved again", () => {
      const once = validateData({ ...validData, appointments: [booking] });
      expect(validateData(once).appointments).toEqual([booking]);
    });

    it("checks records, not schedules: a second ID for the same slot is accepted", () => {
      // Conflicts are prevented where bookings are written (app.js createBooking),
      // so backups made by earlier versions keep importing unchanged.
      expect(validateData({ ...validData, appointments: [booking, { ...booking, id: "booking-2" }] }).appointments).toHaveLength(2);
    });
  });
});
