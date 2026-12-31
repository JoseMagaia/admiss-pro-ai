import { createFileRoute } from "@tanstack/react-router";

// Called by pg_cron to send due conversion_events to Meta (Conversions API for Business
// Messaging). Each Space controls its own send_enabled / dry_run settings; dry_run is the
// default and records events without any network call. Authenticated with the anon key in
// the `apikey` header, like the other processor routes.
export const Route = createFileRoute("/api/public/process-conversions")({
  server: {
    handlers: {
      GET: async () =>
        new Response("Conversion processor. Send POST requests only.", {
          status: 200,
          headers: { "Content-Type": "text/plain" },
        }),
      POST: async ({ request }) => {
        const apiKey = request.headers.get("apikey");
        const expected = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
        if (expected && apiKey !== expected) {
          return new Response(JSON.stringify({ error: "Unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }

        try {
          const { processConversionEvents } = await import("@/lib/conversion-tracking.server");
          const result = await processConversionEvents();
          return new Response(JSON.stringify({ ok: true, ...result }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        } catch (e) {
          console.error("Conversion processing error:", (e as Error)?.message ?? e);
          return new Response(JSON.stringify({ ok: false, error: "processing_failed" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
      },
    },
  },
});
