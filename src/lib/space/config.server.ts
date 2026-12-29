// Server-only: load a Space's configuration and clone blueprints into it.
// Every query goes through the Space-scoped client, so one Space can never read another's setup.
import { asLocale } from "./i18n";
import { GENERIC_TAX, type Blueprint } from "./blueprints";
import { DEFAULT_TIMEZONE, type FieldDef, type SpaceConfig, type SpaceRules, type StageDef, type StageType, type TaxValue, type TeamMember } from "./config";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = any;

const asObj = (v: unknown): Record<string, any> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {});

export async function loadStages(db: Db): Promise<StageDef[]> {
  const [{ data: pipes }, { data: stages }] = await Promise.all([
    db.from("pipelines").select("id, name, position").order("position", { ascending: true }),
    db.from("pipeline_stages").select("*").order("position", { ascending: true }),
  ]);
  const pipeList = (pipes ?? []) as Array<{ id: string; name: string; position: number }>;
  const pipeIdx = new Map(pipeList.map((p, i) => [p.id, { name: p.name, i }]));
  return ((stages ?? []) as any[]).map((s) => ({
    id: s.id,
    pipelineId: s.pipeline_id,
    pipelineName: pipeIdx.get(s.pipeline_id)?.name ?? "",
    label: s.label,
    labels: asObj(s.labels),
    keys: (s.stage_keys ?? []) as string[],
    type: (["open", "won", "lost", "paused"].includes(s.stage_type) ? s.stage_type : "open") as StageType,
    slaHours: typeof s.sla_hours === "number" ? s.sla_hours : null,
    funnelStep: s.funnel_step ?? null,
    position: (pipeIdx.get(s.pipeline_id)?.i ?? 0) * 1000 + (s.position ?? 0),
  }));
}

export async function loadTeam(spaceId: string): Promise<TeamMember[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const [{ data: members }, { data: supers }] = await Promise.all([
    supabaseAdmin.from("space_members").select("user_id, role").eq("space_id", spaceId),
    supabaseAdmin.from("user_roles").select("user_id, role").eq("role", "super_admin"),
  ]);
  const roleOf = new Map<string, string>();
  for (const m of (supers ?? []) as Array<{ user_id: string; role: string }>) roleOf.set(m.user_id, m.role);
  for (const m of (members ?? []) as Array<{ user_id: string; role: string }>) roleOf.set(m.user_id, m.role);
  const ids = [...roleOf.keys()];
  if (ids.length === 0) return [];
  const { data: profiles } = await supabaseAdmin.from("profiles").select("user_id, email, full_name").in("user_id", ids);
  const byId = new Map(((profiles ?? []) as Array<{ user_id: string; email: string | null; full_name: string | null }>).map((p) => [p.user_id, p]));
  return ids
    .map((id) => ({
      userId: id,
      name: (byId.get(id)?.full_name ?? "").trim() || byId.get(id)?.email || "—",
      role: roleOf.get(id) ?? "agent",
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadSpaceConfig(
  db: Db,
  ctx: { spaceId: string; role: string | null; isSuperAdmin: boolean },
  userId: string | null,
  opts: { team?: boolean } = {},
): Promise<SpaceConfig> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const [settingsRes, stages, fieldsRes, taxRes, spaceRes, team] = await Promise.all([
    db.from("space_settings").select("*").maybeSingle(),
    loadStages(db),
    db.from("custom_fields").select("*").eq("active", true).eq("object", "record").order("position", { ascending: true }),
    db.from("taxonomy_values").select("*").eq("active", true).order("position", { ascending: true }),
    supabaseAdmin.from("spaces").select("name").eq("id", ctx.spaceId).maybeSingle(),
    opts.team ? loadTeam(ctx.spaceId) : Promise.resolve([] as TeamMember[]),
  ]);
  const st = asObj(settingsRes.data);
  const fields: FieldDef[] = ((fieldsRes.data ?? []) as any[]).map((f) => ({
    code: f.code,
    labels: asObj(f.labels),
    type: f.field_type,
    group: f.group_code,
    groupLabels: asObj(f.group_labels),
    taxonomy: f.taxonomy ?? null,
    sourceColumn: f.source_column ?? null,
    required: !!f.required,
    showInList: !!f.show_in_list,
    showInCard: !!f.show_in_card,
    showInWorkspace: f.show_in_workspace !== false,
    reportable: !!f.reportable,
    position: f.position ?? 0,
  }));
  let taxonomies: TaxValue[] = ((taxRes.data ?? []) as any[]).map((t) => ({
    taxonomy: t.taxonomy, code: t.code, labels: asObj(t.labels), meta: asObj(t.meta), position: t.position ?? 0,
  }));
  if (taxonomies.length === 0) {
    taxonomies = GENERIC_TAX.map((t, i) => ({ taxonomy: t.taxonomy, code: t.code, labels: t.labels, meta: t.meta ?? {}, position: i }));
  }
  return {
    spaceId: ctx.spaceId,
    spaceName: (spaceRes.data as { name?: string } | null)?.name ?? "",
    blueprint: st["blueprint_code"] ?? null,
    locale: asLocale(st["locale"]),
    timezone: st["timezone"] || DEFAULT_TIMEZONE,
    currency: st["currency"] || "USD",
    terminology: asObj(st["terminology"]),
    rules: asObj(st["rules"]) as SpaceRules,
    stages,
    fields,
    taxonomies,
    team,
    role: ctx.role,
    isSuperAdmin: ctx.isSuperAdmin,
    userId,
  };
}

/**
 * Clone a blueprint into the active Space. Never overwrites what the Space already has:
 * existing settings, stages, fields and picklist values with the same code are kept.
 */
export async function applyBlueprint(db: Db, bp: Blueprint): Promise<{ fields: number; values: number; stages: number }> {
  const { data: existing } = await db.from("space_settings").select("*").maybeSingle();
  if (!existing) {
    await db.from("space_settings").insert({
      blueprint_code: bp.code, locale: bp.locale, timezone: bp.timezone, currency: bp.currency,
      terminology: bp.terminology, rules: bp.rules,
    });
  } else {
    const cur = asObj(existing);
    const terminology: Record<string, any> = { ...bp.terminology };
    for (const [loc, terms] of Object.entries(asObj(cur["terminology"]))) terminology[loc] = { ...(terminology[loc] ?? {}), ...asObj(terms) };
    await db.from("space_settings").update({
      blueprint_code: bp.code, terminology, rules: { ...bp.rules, ...asObj(cur["rules"]) }, updated_at: new Date().toISOString(),
    });
  }

  let stageCount = 0;
  const { data: stageRows } = await db.from("pipeline_stages").select("id, stage_keys, funnel_step");
  const current = (stageRows ?? []) as Array<{ id: string; stage_keys: string[] | null; funnel_step: string | null }>;
  if (current.length === 0) {
    const { data: pipe } = await db.from("pipelines").insert({ name: bp.pipelineName, is_default: true, position: 0 }).select("id").single();
    const pid = (pipe as { id?: string } | null)?.id;
    if (pid) {
      await db.from("pipeline_stages").insert(
        bp.stages.map((s, i) => ({
          pipeline_id: pid, label: s.label, labels: s.labels, stage_keys: s.keys, position: i,
          stage_type: s.type, sla_hours: s.slaHours, funnel_step: s.funnelStep,
        })),
      );
      stageCount = bp.stages.length;
    }
  } else {
    for (const s of bp.stages) {
      const match = current.find((c) => !c.funnel_step && (c.stage_keys ?? []).some((k) => s.keys.includes(k)));
      if (!match) continue;
      await db.from("pipeline_stages").update({
        stage_type: s.type, sla_hours: s.slaHours, funnel_step: s.funnelStep, labels: s.labels,
      }).eq("id", match.id);
      stageCount++;
    }
  }

  const fieldRows = bp.fields.map((f, i) => ({
    object: "record", code: f.code, labels: f.labels, field_type: f.type, group_code: f.group, group_labels: f.groupLabels,
    taxonomy: f.taxonomy ?? null, source_column: f.sourceColumn ?? null, required: !!f.required,
    show_in_list: !!f.showInList, show_in_card: !!f.showInCard, reportable: !!f.reportable, position: i,
  }));
  const taxRows = bp.taxonomies.map((t, i) => ({ taxonomy: t.taxonomy, code: t.code, labels: t.labels, meta: t.meta ?? {}, position: i }));
  await db.from("custom_fields").upsert(fieldRows, { onConflict: "space_id,object,code", ignoreDuplicates: true });
  await db.from("taxonomy_values").upsert(taxRows, { onConflict: "space_id,taxonomy,code", ignoreDuplicates: true });
  return { fields: fieldRows.length, values: taxRows.length, stages: stageCount };
}
