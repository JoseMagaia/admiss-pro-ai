# Project rules

- Official WhatsApp template sends (chat, workflows, campaigns) go through `sendLeadTemplate` in `src/lib/admissions.server.ts`, with placeholder logic in `src/lib/waba-template-vars.ts`. Why: one path keeps language, variables, sender inbox and timeline logging identical everywhere.
- Tests run with vitest and live in `src/test/`. Why: route folders treat every file as a route.
