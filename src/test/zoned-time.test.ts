import { describe, expect, it } from "vitest";
import { toZonedDate, zonedInputToIso, zonedInputValue, zoneOffsetLabel } from "@/lib/zoned-time";
import { DEFAULT_TIMEZONE } from "@/lib/space/config";

describe("booking times in the Space time zone", () => {
  it("shows a stored time in GMT+2 by default", () => {
    expect(zonedInputValue("2026-12-30T07:00:00Z", DEFAULT_TIMEZONE)).toBe("2026-12-30T09:00");
    expect(zoneOffsetLabel(DEFAULT_TIMEZONE)).toBe("GMT+2");
  });
  it("moves to the next day when GMT+2 is past midnight", () => {
    expect(zonedInputValue("2026-12-30T23:30:00Z", DEFAULT_TIMEZONE)).toBe("2026-12-31T01:30");
    const d = toZonedDate("2026-12-30T23:30:00Z", DEFAULT_TIMEZONE);
    expect([d.getDate(), d.getHours(), d.getMinutes()]).toEqual([31, 1, 30]);
  });
  it("reads a typed time as GMT+2", () => {
    expect(zonedInputToIso("2026-12-30T09:00", DEFAULT_TIMEZONE)).toBe("2026-12-30T07:00:00.000Z");
  });
});
