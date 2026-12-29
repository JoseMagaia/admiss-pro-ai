import { describe, expect, it } from "vitest";
import { bookingReplyWithMeetingLink, bookingResultText, type BookingOutcome, type StageRow } from "@/lib/chat-booking";
import { activeBooking, keepStageProgress, leadHistoryBrief, openBookingRequest, type LeadAppointment } from "@/lib/lead-history";

const TZ = "Africa/Maputo";
const NOW = new Date("2026-12-30T08:00:00Z");
const appt = (over: Partial<LeadAppointment>): LeadAppointment => ({ id: "a", status: "confirmed", appointment_date: null, ...over });

describe("one upcoming meeting per lead", () => {
  it("an upcoming pending or confirmed meeting blocks a new booking", () => {
    expect(activeBooking([appt({ appointment_date: "2027-01-05T08:00:00Z" })], NOW)?.id).toBe("a");
    expect(activeBooking([appt({ status: "pending", appointment_date: "2027-01-05T08:00:00Z" })], NOW)).not.toBeNull();
  });
  it("a cancelled meeting frees the lead to book again", () => {
    expect(activeBooking([appt({ status: "cancelled", appointment_date: "2027-01-05T08:00:00Z" })], NOW)).toBeNull();
  });
  it("a meeting whose date has passed frees the lead to book again", () => {
    expect(activeBooking([appt({ appointment_date: "2026-12-29T08:00:00Z" })], NOW)).toBeNull();
    expect(activeBooking([appt({ status: "completed", appointment_date: "2026-12-29T08:00:00Z" })], NOW)).toBeNull();
  });
  it("a request without a time does not block, and is the row a booking fills in", () => {
    const request = appt({ id: "req", status: "pending" });
    expect(activeBooking([request], NOW)).toBeNull();
    expect(openBookingRequest([appt({ id: "old", status: "cancelled" }), request])?.id).toBe("req");
    expect(openBookingRequest([appt({ status: "cancelled" }), appt({ status: "completed", appointment_date: "2026-01-01T08:00:00Z" })])).toBeNull();
  });
  it("tells the agent the booking was refused and keeps the existing meeting's link", () => {
    const refused: BookingOutcome = {
      kind: "already_booked", provider: "calcom", whenIso: "2027-01-05T08:00:00Z", timezone: TZ, email: null,
      meetingUrl: "https://meet.google.com/abc-defg-hij", alternatives: [],
    };
    const text = bookingResultText(refused)!;
    expect(text).toContain("NOT BOOKED");
    expect(text).toContain("2027-01-05 at 10:00");
    expect(bookingReplyWithMeetingLink("You are already booked.", refused)).toContain("https://meet.google.com/abc-defg-hij");
  });
});

describe("stages are not repeated", () => {
  const rows: StageRow[] = [
    { stage_keys: ["NEW"], funnel_step: null, stage_type: "open", position: 1, pipeline_id: "p" },
    { stage_keys: ["DOCS"], funnel_step: null, stage_type: "open", position: 2, pipeline_id: "p" },
    { stage_keys: ["QUALIFIED"], funnel_step: null, stage_type: "open", position: 3, pipeline_id: "p" },
    { stage_keys: ["LOST"], funnel_step: null, stage_type: "lost", position: 0, pipeline_id: "p" },
  ];
  it("keeps the current stage when the assistant proposes an earlier one", () => {
    expect(keepStageProgress(rows, "QUALIFIED", "NEW")).toBe("QUALIFIED");
    expect(keepStageProgress([], "FINANCIAL_ALIGNMENT", "NAME_CAPTURED")).toBe("FINANCIAL_ALIGNMENT");
  });
  it("still moves forward and into a closed stage", () => {
    expect(keepStageProgress(rows, "NEW", "DOCS")).toBe("DOCS");
    expect(keepStageProgress(rows, "QUALIFIED", "LOST")).toBe("LOST");
    expect(keepStageProgress([], "QUALIFIED", "DISQUALIFIED")).toBe("DISQUALIFIED");
  });
});

describe("what the agent reads about the lead", () => {
  it("lists the upcoming meeting, team activity and forbids a second booking", () => {
    const brief = leadHistoryBrief({
      timeZone: TZ, now: NOW, messageCount: 14,
      appointments: [appt({ appointment_date: "2027-01-05T08:00:00Z", meeting_url: "https://meet.google.com/abc-defg-hij" })],
      activities: [
        { event_type: "call_attempted", occurred_at: "2026-12-28T10:00:00Z", disposition_code: "no_answer", actor_label: "Ana" },
        { event_type: "stage_changed", occurred_at: "2026-12-27T10:00:00Z", metadata: { from: "NEW", to: "DOCS" } },
      ],
      stageLabel: (k) => (k === "DOCS" ? "Documents" : k),
    });
    expect(brief).toContain("UPCOMING, confirmed: Tuesday 2027-01-05 at 10:00");
    expect(brief).toContain("ALREADY HAS AN UPCOMING MEETING");
    expect(brief).toContain("https://meet.google.com/abc-defg-hij");
    expect(brief).toContain("result: no answer (Ana)");
    expect(brief).toContain("to Documents");
    expect(brief).toContain("Do not greet or introduce yourself again");
  });
  it("does not lock booking when the meeting was cancelled or has passed", () => {
    const brief = leadHistoryBrief({
      timeZone: TZ, now: NOW, activities: [],
      appointments: [appt({ status: "cancelled", appointment_date: "2027-01-05T08:00:00Z" }), appt({ appointment_date: "2026-12-01T08:00:00Z" })],
    });
    expect(brief).not.toContain("ALREADY HAS AN UPCOMING MEETING");
    expect(brief).toContain("CANCELLED");
    expect(brief).toContain("PAST, confirmed");
  });
});
