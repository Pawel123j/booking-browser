import { describe, it, expect } from "vitest";
import {
  addDays,
  addMinutesIso,
  toDateInputValue,
  toMinutes,
  overlaps,
  weekdayMap,
  localDatePartsInZone,
  zonedDateToUtcIso,
  calendarDaysBetween,
} from "../dateUtils.js";

describe("toDateInputValue", () => {
  it("uses local calendar fields (no UTC off-by-one)", () => {
    // Local midnight in a positive UTC offset zone used to roll back a day
    // when going through toISOString(). Build a local date explicitly.
    const date = new Date(2026, 5, 27, 0, 0, 0); // 27 June 2026, local time
    expect(toDateInputValue(date)).toBe("2026-06-27");
  });

  it("pads month and day", () => {
    expect(toDateInputValue(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

describe("addDays", () => {
  it("adds days without mutating the input", () => {
    const base = new Date("2026-06-27T12:00:00Z");
    const next = addDays(base, 3);
    expect(toDateInputValue(next)).toBe(toDateInputValue(new Date("2026-06-30T12:00:00Z")));
    expect(base.toISOString()).toBe("2026-06-27T12:00:00.000Z");
  });
});

describe("addMinutesIso", () => {
  it("adds minutes and returns ISO", () => {
    expect(addMinutesIso("2026-06-27T10:00:00.000Z", 75)).toBe("2026-06-27T11:15:00.000Z");
  });
});

describe("toMinutes", () => {
  it("converts HH:MM into minutes since midnight", () => {
    expect(toMinutes("09:30")).toBe(570);
    expect(toMinutes("00:00")).toBe(0);
    expect(toMinutes("23:59")).toBe(1439);
  });
});

describe("overlaps", () => {
  it("detects overlapping ranges", () => {
    expect(overlaps(0, 10, 5, 15)).toBe(true);
  });
  it("treats touching edges as non-overlapping", () => {
    expect(overlaps(0, 10, 10, 20)).toBe(false);
  });
  it("detects disjoint ranges", () => {
    expect(overlaps(0, 10, 20, 30)).toBe(false);
  });
});

describe("weekdayMap", () => {
  it("maps short names to JS weekday numbers", () => {
    expect(weekdayMap("Sun")).toBe(0);
    expect(weekdayMap("Mon")).toBe(1);
    expect(weekdayMap("Sat")).toBe(6);
  });
  it("falls back to 0 for unknown input", () => {
    expect(weekdayMap("???")).toBe(0);
  });
});

describe("zonedDateToUtcIso", () => {
  it.each([
    ["Europe/Warsaw", 2],
    ["Europe/London", 1],
  ])("rejects a nonexistent spring wall time in %s", (zone, hour) => {
    expect(zonedDateToUtcIso({ year: 2026, month: 3, day: 29, hour, minute: 30 }, zone)).toBeNull();
  });

  it.each([
    ["Europe/Warsaw", 2],
    ["Europe/London", 1],
  ])("chooses the first occurrence of a repeated autumn time in %s", (zone, hour) => {
    const result = zonedDateToUtcIso({ year: 2026, month: 10, day: 25, hour, minute: 30 }, zone);
    expect(result).toBe("2026-10-25T00:30:00.000Z");
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(result));
    expect(parts).toBe(`${String(hour).padStart(2, "0")}:30`);
  });

  it("handles midnight without interpreting hour 24 as the following day", () => {
    expect(zonedDateToUtcIso({ year: 2026, month: 1, day: 15, hour: 0, minute: 0 }, "Europe/London"))
      .toBe("2026-01-15T00:00:00.000Z");
  });

  it("converts a wall-clock time in a zone to the correct UTC instant", () => {
    // 27 June 2026, 10:00 in Warsaw is CEST (UTC+2) => 08:00 UTC.
    const iso = zonedDateToUtcIso(
      { year: 2026, month: 6, day: 27, hour: 10, minute: 0 },
      "Europe/Warsaw",
    );
    expect(iso).toBe("2026-06-27T08:00:00.000Z");
  });

  it("round-trips through localDatePartsInZone", () => {
    const iso = zonedDateToUtcIso(
      { year: 2026, month: 1, day: 15, hour: 9, minute: 0 },
      "Europe/London",
    );
    // 15 Jan 2026 is GMT (UTC+0) in London => same wall clock in UTC.
    expect(iso).toBe("2026-01-15T09:00:00.000Z");
    const parts = localDatePartsInZone(new Date(iso), "Europe/London");
    expect(parts).toMatchObject({ year: 2026, month: 1, day: 15 });
  });
});

describe("calendarDaysBetween", () => {
  it("steps across month and year ends without skipping or repeating a day", () => {
    expect(calendarDaysBetween("2026-11-30", "2026-12-01").map((day) => [day.dateString, day.weekday]))
      .toEqual([["2026-11-30", 1], ["2026-12-01", 2]]);
    expect(calendarDaysBetween("2026-12-31", "2027-01-01").map((day) => day.dateString))
      .toEqual(["2026-12-31", "2027-01-01"]);
    expect(calendarDaysBetween("2026-03-28", "2026-03-30")).toHaveLength(3); // spring DST weekend
  });

  it("names the same days in any host time zone", () => {
    const originalTz = process.env.TZ;
    try {
      for (const hostZone of ["UTC", "Pacific/Kiritimati", "Pacific/Honolulu"]) {
        process.env.TZ = hostZone;
        expect(calendarDaysBetween("2026-12-01", "2026-12-01")[0]).toEqual({ year: 2026, month: 12, day: 1, weekday: 2, dateString: "2026-12-01" });
      }
    } finally {
      if (originalTz === undefined) delete process.env.TZ; else process.env.TZ = originalTz;
    }
  });

  it("returns [] for invalid or reversed ranges", () => {
    expect(calendarDaysBetween("", "")).toEqual([]);
    expect(calendarDaysBetween("2026-12-02", "2026-12-01")).toEqual([]);
  });
});
