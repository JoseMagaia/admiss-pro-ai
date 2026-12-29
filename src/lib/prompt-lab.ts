// Prompt Lab: client-safe rules for the sandbox conversation. Nothing here
// touches the database or WhatsApp — the simulated lead lives in the browser.

export type LabLead = Record<string, string | boolean | null>;

export interface LabMessage {
  sender: "lead" | "ai";
  text: string;
}

/** Details the agents can read and fill in during a simulated conversation. */
export const LAB_LEAD_FIELDS = [
  "lead_name",
  "student_or_parent",
  "course_interest",
  "country_interest",
  "passport_status",
  "academic_status",
  "parent_phone",
  "financial_alignment",
  "parent_confirmation",
  "document_received",
  "notes",
  "email",
] as const;

export const LAB_START_STAGE = "NEW_LEAD";

export function emptyLabLead(): LabLead {
  return { qualification_status: LAB_START_STAGE };
}

/**
 * Applies what the agent learned in one turn to the simulated lead, the same
 * way a real conversation would: empty answers never erase what is known.
 */
export function mergeLabLead(lead: LabLead, updates: Record<string, unknown>, stage?: string | null): LabLead {
  const next: LabLead = { ...lead };
  for (const key of LAB_LEAD_FIELDS) {
    const v = updates[key];
    if (v === null || v === undefined || v === "") continue;
    next[key] = typeof v === "boolean" ? v : String(v);
  }
  if (stage) next["qualification_status"] = stage;
  return next;
}
