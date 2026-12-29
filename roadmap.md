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

## Cal.com full integration (requested during the redesign)
- [ ] Two-way sync: pull Cal.com bookings, live webhook (created / rescheduled / cancelled), cancel in app cancels on Cal.com
- [ ] Settings: public booking link, webhook address + signing secret, "Sync bookings" button
- [ ] Bookings tab keeps its name; gains Day / Week / Month / List views, source filter, meeting link
