import { describe, expect, it } from "vitest";
import {
  bookingReplyWithMeetingLink,
  bookingResultText,
  candidateStarts,
  cleanEmail,
  formatInZone,
  resolveRequestedStart,
  spreadSlots,
  stageAfterBooking,
  type FreeSlot,
  type StageRow,
} from "@/lib/chat-booking";

const TZ = "Africa/Maputo"; // UTC+2, no daylight saving

describe("reading the time the lead agreed to", () => {
  it("reads a time without an offset as calendar-local time", () => {
    expect(candidateStarts("2026-06-20T15:00", TZ)).toEqual(["2026-06-20T13:00:00.000Z"]);
  });

  it("keeps an explicit offset and adds the local reading as a second guess", () => {
    expect(candidateStarts("2026-06-20T15:00:00Z", TZ)).toEqual(["2026-06-20T15:00:00.000Z", "2026-06-20T13:00:00.000Z"]);
  });

  it("books 15:00 Maputo when the assistant wrongly wrote 15:00Z and only 15:00 Maputo is free", () => {
    const r = resolveRequestedStart("2026-06-20T15:00:00Z", TZ, ["2026-06-20T13:00:00.000Z"]);
    expect(r).toEqual({ iso: "2026-06-20T13:00:00.000Z", free: true });
  });

  it("reports a taken time as not free", () => {
    const r = resolveRequestedStart("2026-06-20T15:00", TZ, ["2026-06-20T08:00:00.000Z"]);
    expect(r).toEqual({ iso: "2026-06-20T13:00:00.000Z", free: false });
  });

  it("shows the booked time in the calendar's time zone", () => {
    expect(formatInZone("2026-06-20T13:00:00.000Z", TZ)).toBe("Saturday 2026-06-20 at 15:00");
  });
});

describe("offering times", () => {
  it("spreads the offer over several days instead of one morning", () => {
    const slots: FreeSlot[] = [];
    for (const day of ["2026-06-20", "2026-06-21"])
      for (let h = 8; h < 16; h++) slots.push({ start: `${day}T${String(h).padStart(2, "0")}:00:00.000Z`, date: day, label: `${h + 2}:00` });
    const picked = spreadSlots(slots, 3, 5);
    expect(picked).toHaveLength(6);
    expect(picked.map((s) => s.label)).toEqual(["10:00", "14:00", "17:00", "10:00", "14:00", "17:00"]);
  });
});

describe("stage after a booking", () => {
  const rows: StageRow[] = [
    { stage_keys: ["QUALIFIED"], funnel_step: "qualified", stage_type: "open", position: 2, pipeline_id: "a" },
    { stage_keys: ["BOOKING_REQUEST_CREATED"], funnel_step: "appointment_pending", stage_type: "open", position: 3, pipeline_id: "a" },
    { stage_keys: ["BOOKING_CONFIRMATION_CALL", "SPECIALIST_CONSULTATION"], funnel_step: "appointment_scheduled", stage_type: "open", position: 4, pipeline_id: "a" },
    { stage_keys: ["PAYMENT_ACTIVATION"], funnel_step: "payment_pending", stage_type: "open", position: 6, pipeline_id: "a" },
    { stage_keys: ["DISQUALIFIED"], funnel_step: null, stage_type: "lost", position: 8, pipeline_id: "a" },
    { stage_keys: ["stg_visa"], funnel_step: null, stage_type: "open", position: 1, pipeline_id: "b" },
  ];

  it("moves a lead waiting for a booking to the scheduled-meeting stage", () => {
    expect(stageAfterBooking(rows, "BOOKING_REQUEST_CREATED")).toBe("BOOKING_CONFIRMATION_CALL");
    expect(stageAfterBooking(rows, "QUALIFIED")).toBe("BOOKING_CONFIRMATION_CALL");
  });

  it("never moves a lead backwards, out of a closed stage or across pipelines", () => {
    expect(stageAfterBooking(rows, "PAYMENT_ACTIVATION")).toBeNull();
    expect(stageAfterBooking(rows, "SPECIALIST_CONSULTATION")).toBeNull();
    expect(stageAfterBooking(rows, "DISQUALIFIED")).toBeNull();
    expect(stageAfterBooking(rows, "stg_visa")).toBeNull();
  });
});

describe("what the assistant is told after booking", () => {
  const base = { provider: "calcom" as const, whenIso: "2026-06-20T13:00:00.000Z", timezone: TZ, meetingUrl: null, alternatives: [] };

  it("states the booked time in calendar time and where the details go", () => {
    const text = bookingResultText({ ...base, kind: "booked", email: "ana@example.com" })!;
    expect(text).toContain("BOOKED");
    expect(text).toContain("Saturday 2026-06-20 at 15:00 (Africa/Maputo time)");
    expect(text).toContain("ana@example.com");
  });

  it("puts the real Google Meet link in the lead's confirmation", () => {
    const outcome = { ...base, kind: "booked" as const, email: "ana@example.com", meetingUrl: "https://meet.google.com/abc-defg-hij" };
    expect(bookingReplyWithMeetingLink("Your meeting is booked.", outcome)).toBe("Your meeting is booked.\n\nGoogle Meet: https://meet.google.com/abc-defg-hij");
    expect(bookingReplyWithMeetingLink("Booked: https://meet.google.com/abc-defg-hij", outcome)).toBe("Booked: https://meet.google.com/abc-defg-hij");
    expect(bookingReplyWithMeetingLink("Booked", { ...base, kind: "booked", email: null })).toBe("Booked");
  });

  it("never lets a failed or taken time be presented as booked", () => {
    expect(bookingResultText({ ...base, kind: "unavailable", email: null })).toContain("NOT BOOKED");
    expect(bookingResultText({ ...base, kind: "failed", email: null })).toContain("NOT BOOKED");
    expect(bookingResultText({ ...base, kind: "requested", email: null })).toBeNull();
  });
});

describe("email for the invitation", () => {
  it("accepts a real address and rejects anything else", () => {
    expect(cleanEmail(" Ana@Example.com ")).toBe("ana@example.com");
    expect(cleanEmail("ana at example")).toBeNull();
    expect(cleanEmail(null)).toBeNull();
  });
});
