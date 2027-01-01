-- Client portal role. A "Cliente" user sees only their Space's delivered
-- results area; every internal surface stays team-only (guarded server-side).
-- Add the enum value in its own migration because a new enum value cannot be
-- used in the same transaction that creates it.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'client';
