import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { guard, isAuthed, scopedDb } from "@/lib/dashboard-helpers";

const rangeSchema = z.object({
  from: z.string().nullable().optional(),
  to: z.string().nullable().optional(),
});

/** First-touch conversion report for the active Space and date range. Read-only. */
export const getConversionReportData = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => rangeSchema.parse(d ?? {}))
  .handler(async ({ data }) => {
    if (!(await isAuthed())) return { report: null, error: "Unauthorized" };
    try {
      const db = await scopedDb();
      const { getConversionReport } = await import("./conversion-tracking.server");
      const report = await getConversionReport(db, {
        from: data.from ?? null,
        to: data.to ?? null,
      });
      return { report, error: null };
    } catch (e) {
      return { report: null, error: (e as Error).message };
    }
  });

/** Settings/status surface. Never returns the access token. */
export const getConversionAdmin = createServerFn({ method: "GET" }).handler(async () => {
  try {
    await guard(["super_admin", "admin"]);
  } catch (e) {
    return { ok: false, error: (e as Error).message, status: null, preview: null };
  }
  try {
    const db = await scopedDb();
    const { getConversionStatus, previewConversionDryRun } =
      await import("./conversion-tracking.server");
    const [status, preview] = await Promise.all([
      getConversionStatus(db),
      previewConversionDryRun(db),
    ]);
    return { ok: true, error: null, status, preview };
  } catch (e) {
    return { ok: false, error: (e as Error).message, status: null, preview: null };
  }
});

const keywordValueSchema = z.union([
  z.string().max(200),
  z.object({
    segment_label: z.string().max(200).nullable().optional(),
    campaign_label: z.string().max(200).nullable().optional(),
  }),
]);

const saveSchema = z.object({
  capture_enabled: z.boolean().optional(),
  send_enabled: z.boolean().optional(),
  dry_run: z.boolean().optional(),
  dataset_id: z.string().max(120).nullable().optional(),
  whatsapp_business_account_id: z.string().max(120).nullable().optional(),
  page_id: z.string().max(120).nullable().optional(),
  test_event_code: z.string().max(120).nullable().optional(),
  access_token: z.string().max(4000).nullable().optional(),
  keyword_mapping: z.record(z.string().max(120), keywordValueSchema).optional(),
  event_mapping: z.record(z.string().max(60), z.string().max(60)).optional(),
  hashed_fallback_enabled: z.boolean().optional(),
  hashed_fallback_consent: z.boolean().optional(),
  max_attempts: z.number().int().min(1).max(20).optional(),
});

/** Save per-Space conversion settings. Super admin only. Token is write-only. */
export const saveConversionSettingsData = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => saveSchema.parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message, status: null };
    }
    try {
      const db = await scopedDb();
      const { saveConversionSettings, getConversionStatus } =
        await import("./conversion-tracking.server");
      const res = await saveConversionSettings(db, data);
      if (!res.ok) return { ok: false, error: res.error ?? "Could not save", status: null };
      const status = await getConversionStatus(db);
      return { ok: true, error: null, status };
    } catch (e) {
      return { ok: false, error: (e as Error).message, status: null };
    }
  });

/** Dry-run preview: counts what would send or skip. Never calls Meta and never changes events. */
export const runConversionDryRun = createServerFn({ method: "POST" }).handler(async () => {
  try {
    await guard(["super_admin", "admin"]);
  } catch (e) {
    return { ok: false, error: (e as Error).message, preview: null };
  }
  try {
    const db = await scopedDb();
    const { previewConversionDryRun } = await import("./conversion-tracking.server");
    const preview = await previewConversionDryRun(db);
    return { ok: true, error: null, preview };
  } catch (e) {
    return { ok: false, error: (e as Error).message, preview: null };
  }
});
