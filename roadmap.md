# FLIQ generic team UI — plan and status

Principle: core is generic; every label, stage, field, outcome, queue and KPI comes from Space configuration.
Hierarchy: Platform -> Space (tenant) -> Channel/Inbox (`chatwoot_workspaces`, shown as "Inboxes").

## Design
- Data model (additive only, old columns kept):
  - `space_settings`: blueprint, locale, timezone, currency, terminology, rules.
  - `custom_fields`: per-Space field definitions (stable code, localized labels, group, type, flags, optional `source_column` pointing at a legacy leads column, else `leads.custom_values`).
  - `taxonomy_values`: per-Space picklists (outcome, obstacle, readiness, next step, call disposition, loss reason, stage step) with stable codes, localized labels and meta (target stage, workflow).
  - `pipeline_stages` + `stage_type`, `sla_hours`, `funnel_step`, `labels`.
  - `leads` + owner, next action/date, stage_entered_at, score, source, custom_values.
  - `activities`: append-only timeline; DB triggers write stage, owner, appointment, note, call and outcome events from every path (AI, bulk, manual).
  - `appointments.lead_id`, `meeting_outcomes.appointment_id/values/override_reason`.
- Blueprints are seed data in `src/lib/blueprints.ts`, cloned into the tables above; after that the Space owns them.
- i18n (`src/lib/i18n.ts`) translates UI; Space terminology replaces `{record}`, `{appointment}`… tokens.
- Tenant isolation: every new table is in `TENANT_TABLES` and has space-member RLS.
- Rollback: new tabs sit behind the Space flag `workspace_v2`; old tabs and columns are untouched.

## Current request — Inbox polish and schema parity
- [x] Add the conversion attribution/outbox and client-portal schema from the existing feature migrations.
- [x] Add indexes for the new portal foreign-key lookups.
- [x] Enable the conversation-start conversion event and set the worker to four checks per day (user-selected cadence).
- [x] Compact Inbox rows, toolbar, conversation actions and lead summary without changing lead, booking, ticket or workflow behavior.
- [x] Verify desktop/mobile layouts with long synthetic text and save before/after screenshots; do not publish.

## Phase 1 — quick wins
- [x] Record details panel loads for every record (was limited to the first 1,000)
- [x] Log activity / Record outcome where work happens (queue, record, pipeline card, agenda row, chat)
- [x] Owner, stage age/SLA, next action on cards and rows
- [x] Outcomes Due and SLA queues
- [x] Summary cards default to the last 30 days and follow stage configuration
- [x] Contacts merged into the records list

## Phase 2 — core workspace
- [x] Record Workspace drawer, deep-linkable (`/dashboard?record=<id>`)
- [x] Unified activity timeline + backfill
- [x] Today queues by role
- [x] Structured custom fields and taxonomies (render + record)
- [ ] Saved views, bulk template send, tasks, payments and file uploads as own objects
- [ ] Awaiting-reply / first-contact queues (need per-record last-message state)

## Phase 3 — platform configuration
- [x] Locale, timezone, currency, terminology, blueprint clone (Settings -> Space setup)
- [x] Funnel dashboard with definitions and drill-down
- [ ] Editors for custom fields, taxonomies, queues/SLA, KPI definitions
- [ ] Role matrix beyond super admin / admin / agent
- [ ] Translate the older screens (Messages, Agenda, Pipeline, Orchestration, Settings) through i18n

## Cal.com full integration
- [x] Two-way sync: pull Cal.com bookings, live webhook (created / rescheduled / cancelled), cancel or move in app does the same on Cal.com
- [x] Settings: public booking link, webhook address + signing secret, "Sync bookings now"
- [x] Bookings tab keeps its name; Day / Week / Month / List views, source filter, meeting link
- [x] In-chat booking: the qualification agent offers live free times, books the agreed time on Cal.com through the API (no link), writes its message from the real result, and the lead moves to the scheduled-meeting stage; a booking made directly on Cal.com does the same through the webhook. Checked in Prompt Lab against the live calendar (read-only).
- [x] Booking confirmations include the real Google Meet/meeting link returned by Cal.com (including a short read-back when Cal.com generates it after creation); Space and booking timezone defaults to GMT+2 (`Africa/Maputo`) unless Space setup defines another.
- [x] Agents read the lead's in-app history (meetings, team calls, notes, outcomes, stage moves) and the latest messages; one upcoming meeting per lead (a new one only after cancellation or once the date has passed); stages never move backwards. Checked in Prompt Lab and with tests; not exercised on a live WhatsApp chat.
- [ ] Waiting on the user: one real booking from a WhatsApp chat (creates the Cal.com event and emails) and one booking on the Cal.com page (webhook) have not been exercised; confirm the webhook is registered in Cal.com with the published address.

## Known limitations
- Stage age before 2026-12-29 is estimated from each record's last update, so the SLA queue starts large.
- SLA targets in the blueprints (24h / 72h…) are starting values; edit them in Settings -> Space setup.
- Roles are still super admin / admin / agent; "caller", "specialist", "manager", "viewer" are not separate roles yet.
- Leads, Pipeline, Messages, Bookings, Orchestration and Settings screens are still English-only; only Today, Dashboard, the Record Workspace, Log activity, Record outcome and Space setup follow the Space language.
- The pipeline and leads list load the 1,000 most recently updated records (now stated on screen); queues, search, the workspace and the dashboard cover all records.
- Payments, tasks and file uploads are timeline entries / chat attachments, not own objects yet. Revenue and pipeline value KPIs are not on the dashboard.
- Messages are read live into the workspace's Conversation tab rather than copied into the timeline.
- The AI qualification engine still uses the admissions stage keys; a non-education Space works for the team screens, not yet for AI qualification.
- "Demo Clinic" is a test Space with 10 made-up patients; delete it from Settings -> Spaces when no longer needed.

## Manual QA checklist
1. Today: each queue count matches its list; SLA badge, owner, attempts, last result and next action show on rows.
2. Log call from a queue row: result chip -> when chip -> Save (3 clicks); the row's attempts and last result update.
3. Outcomes due: Record outcome opens pre-filled with the appointment; after saving the row leaves the queue and the record moves stage.
4. Record Workspace: open from Today, Pipeline card, Leads row, Bookings row/calendar, chat header and Dashboard drill-down; copy link and reopen it.
5. Change stage / owner in the workspace: Timeline shows who did it.
6. Switch Space (Default Space <-> Demo Clinic): language, terminology, stages, fields, picklists and currency all change; no records carry over.
7. Dashboard: click each KPI and funnel step; the list length equals the number.
8. Settings -> Space setup: change language/terminology/SLA and save; Today reflects it.
9. Bookings: List, Day, Week, Month; source filter; cancel a Cal.com booking and confirm it is cancelled on Cal.com.
- [x] Live Cal.com test: one real booking created, read back and cancelled on the real account (passed); reusable "Run test booking" button in Settings -> Cal.com

## Current request — Navigation, Today sorting, role preview, Inbox actions
- [x] Sidebar scrolls to its last item on short screens.
- [x] Today view can be sorted (most urgent, newest, oldest, name).
- [x] Client portal refreshes itself every 10 seconds and on return to the tab.
- [x] Super admin "View as" previews Admin, Agent and Client without signing in as anyone else.
- [x] Inbox actions: Call, Workflows, Ticket (assign/transfer), AI on/off; Book and Record outcome live in the "…" menu only.
