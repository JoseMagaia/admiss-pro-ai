import { describe, expect, it } from "vitest";
import { effectiveRole } from "@/lib/view-as";
import { recordQueueOrder, sortAppointmentQueue } from "@/lib/space/config";

describe("super admin role preview", () => {
  it("lets a super admin view as admin, agent and client", () => {
    expect(effectiveRole("super_admin", "admin")).toBe("admin");
    expect(effectiveRole("super_admin", "agent")).toBe("agent");
    expect(effectiveRole("super_admin", "client")).toBe("client");
  });
  it("keeps the super admin role without a valid preview", () => {
    expect(effectiveRole("super_admin", null)).toBe("super_admin");
    expect(effectiveRole("super_admin", "owner")).toBe("super_admin");
    expect(effectiveRole("super_admin", "super_admin")).toBe("super_admin");
  });
  it("never changes the role of anyone who is not a super admin", () => {
    expect(effectiveRole("agent", "admin")).toBe("agent");
    expect(effectiveRole("admin", "client")).toBe("admin");
    expect(effectiveRole("client", "admin")).toBe("client");
    expect(effectiveRole(null, "admin")).toBeNull();
  });
});

describe("Today sorting", () => {
  it("keeps each queue's own urgency order by default", () => {
    expect(recordQueueOrder({ sort: "next_action" }, "recommended")).toEqual({ column: "next_action_at", ascending: true });
    expect(recordQueueOrder({ sort: "stage_age" }, "recommended")).toEqual({ column: "stage_entered_at", ascending: true });
  });
  it("orders records by newest, oldest and name", () => {
    expect(recordQueueOrder({ sort: "stage_age" }, "newest")).toEqual({ column: "created_at", ascending: false });
    expect(recordQueueOrder({ sort: "stage_age" }, "oldest")).toEqual({ column: "created_at", ascending: true });
    expect(recordQueueOrder({ sort: "next_action" }, "name")).toEqual({ column: "lead_name", ascending: true });
  });
  it("orders appointments by time or name, unnamed last", () => {
    const rows = [
      { id: "b", appointment_date: "2027-01-02T10:00:00Z", lead_name: "Bea" },
      { id: "c", appointment_date: "2027-01-03T10:00:00Z", lead_name: null },
      { id: "a", appointment_date: "2027-01-01T10:00:00Z", lead_name: "Ana" },
    ];
    expect(sortAppointmentQueue(rows, "recommended").map((r) => r.id)).toEqual(["b", "c", "a"]);
    expect(sortAppointmentQueue(rows, "newest").map((r) => r.id)).toEqual(["c", "b", "a"]);
    expect(sortAppointmentQueue(rows, "oldest").map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(sortAppointmentQueue(rows, "name").map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
});
