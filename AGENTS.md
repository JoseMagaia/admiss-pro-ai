# Project rules

- Official WhatsApp template sends (chat, workflows, campaigns) go through `sendLeadTemplate` in `src/lib/admissions.server.ts`, with placeholder logic in `src/lib/waba-template-vars.ts`. Why: one path keeps language, variables, sender inbox and timeline logging identical everywhere.
- Tests run with vitest and live in `src/test/`. Why: route folders treat every file as a route.
- Per-Space configuration (language, terminology, stages, custom fields, picklists, queues, funnel) lives in `src/lib/space/`: pure rules in `config.ts`, translations in `i18n.ts`, seed blueprints in `blueprints.ts`, loaders in `config.server.ts`. Shared screens read it through `useSpace()`; never import company- or industry-specific constants into them. Why: one codebase must serve any Space without code changes.
- User-facing text on the new workspace screens goes through `t()` from `useSpace()` (i18n + Space terminology tokens such as `{record}`), never literal strings. Why: language and business vocabulary are per Space.
- Every table holding Space data is listed in `TENANT_TABLES` (`src/lib/space-context.server.ts`) and read through `scopedDb()`. Why: that proxy is the tenant-isolation boundary.
- The record timeline (`activities`) is append-only and written by database triggers on `leads`, `appointments`, `lead_notes` and `meeting_outcomes`; app code passes `change_actor` on lead updates instead of inserting stage/owner events itself. Why: every path (AI, bulk, manual, webhooks) logs the same way.
- Cal.com bookings are matched by `appointments.external_booking_uid` via `upsertCalcomAppointment` in `src/lib/calcom.server.ts`, for both the webhook and manual sync. Why: one path keeps syncing idempotent.
- Every AI agent prompt gets the lead's history from `loadLeadContext` (`src/lib/admissions.server.ts`), with the pure rules (one upcoming meeting, no stage regression) in `src/lib/lead-history.ts`. Why: all agents must see the same facts and obey the same booking rule.
