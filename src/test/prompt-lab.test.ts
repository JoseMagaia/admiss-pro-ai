import { describe, expect, it } from "vitest";
import { emptyLabLead, mergeLabLead } from "@/lib/prompt-lab";

describe("Prompt Lab simulated lead", () => {
  it("starts as a new lead with nothing known", () => {
    expect(emptyLabLead()).toEqual({ qualification_status: "NEW_LEAD" });
  });

  it("keeps what the agent learned and moves the stage", () => {
    const lead = mergeLabLead(emptyLabLead(), { lead_name: "Ana", document_received: true }, "QUALIFIED");
    expect(lead).toEqual({ qualification_status: "QUALIFIED", lead_name: "Ana", document_received: true });
  });

  it("never erases known details with empty answers", () => {
    const known = mergeLabLead(emptyLabLead(), { lead_name: "Ana", course_interest: "Nursing" });
    const next = mergeLabLead(known, { lead_name: null, course_interest: "" }, null);
    expect(next["lead_name"]).toBe("Ana");
    expect(next["course_interest"]).toBe("Nursing");
    expect(next["qualification_status"]).toBe("NEW_LEAD");
  });

  it("ignores fields the lead record does not have", () => {
    const next = mergeLabLead(emptyLabLead(), { id: "x", phone_number: "+1" });
    expect(next).toEqual({ qualification_status: "NEW_LEAD" });
  });
});
