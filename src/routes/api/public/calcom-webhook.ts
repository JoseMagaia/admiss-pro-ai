import { createFileRoute } from "@tanstack/react-router";

// Cal.com calls this address when a booking is created, rescheduled or cancelled, so bookings made
// directly on Cal.com appear in the app straight away. The address carries the Space id
// (?space=<id>) and every call must be signed with that Space's webhook secret.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const Route = createFileRoute("/api/public/calcom-webhook")({
  server: {
    handlers: {
      GET: async () => new Response("Cal.com webhook endpoint. Send signed POST requests only.", { status: 200 }),
      POST: async ({ request }) => {
        const spaceId = new URL(request.url).searchParams.get("space") ?? "";
        if (!UUID.test(spaceId)) return json({ error: "Unknown space" }, 404);
        const raw = await request.text();
        if (raw.length > 500_000) return json({ error: "Payload too large" }, 413);

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { makeScopedClient } = await import("@/lib/space-context.server");
        const { verifyCalcomSignature, normalizeCalcomBooking, upsertCalcomAppointment, advanceLeadForBooking } = await import("@/lib/calcom.server");
        const db = makeScopedClient(supabaseAdmin, spaceId);

        const { data: settings } = await db
          .from("education_settings")
          .select("calcom_enabled, calcom_webhook_secret, calcom_notify_queue_id")
          .limit(1)
          .maybeSingle();
        const cfg = settings as { calcom_enabled?: boolean; calcom_webhook_secret?: string | null } | null;
        const secret = cfg?.calcom_webhook_secret ?? "";
        // Same answer for "no such space", "no secret" and "bad signature": nothing to learn from probing.
        if (!secret || !(await verifyCalcomSignature(secret, raw, request.headers.get("x-cal-signature-256")))) {
          return json({ error: "Invalid signature" }, 401);
        }
        if (!cfg?.calcom_enabled) return json({ ok: true, ignored: "disabled" });

        let body: { triggerEvent?: string; payload?: unknown };
        try {
          body = JSON.parse(raw) as { triggerEvent?: string; payload?: unknown };
        } catch {
          return json({ error: "Invalid JSON" }, 400);
        }
        const event = String(body.triggerEvent ?? "").toUpperCase();
        if (event === "PING") return json({ ok: true });
        const handled = ["BOOKING_CREATED", "BOOKING_RESCHEDULED", "BOOKING_CANCELLED", "BOOKING_REQUESTED", "BOOKING_REJECTED"];
        if (!handled.includes(event)) return json({ ok: true, ignored: event });

        const booking = normalizeCalcomBooking(body.payload, { cancelled: event === "BOOKING_CANCELLED" || event === "BOOKING_REJECTED" });
        if (!booking) return json({ error: "No booking in payload" }, 400);
        if (event === "BOOKING_REQUESTED") booking.status = "pending";

        const result = await upsertCalcomAppointment(db, booking);
        if (result === "created") {
          // A booking made directly on Cal.com: tell the team.
          await db.from("notifications").insert({
            title: "New booking from Cal.com",
            body: [booking.name, booking.start ? new Date(booking.start).toUTCString() : null].filter(Boolean).join(" · "),
            kind: "booking",
            link_phone: booking.phone,
          });
        }
        // A new or moved booking puts its record in the scheduled-meeting stage.
        let recordId: string | null = null;
        if (result !== "skipped" && (event === "BOOKING_CREATED" || event === "BOOKING_RESCHEDULED")) {
          try {
            recordId = await advanceLeadForBooking(db, booking);
          } catch (e) {
            console.error("Cal.com webhook: could not link the booking to a record", e);
          }
        }
        return json({ ok: true, result, linked: Boolean(recordId) });
      },
    },
  },
});
