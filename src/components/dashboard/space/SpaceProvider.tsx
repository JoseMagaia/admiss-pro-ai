import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getSpaceConfig } from "@/lib/space/workspace.functions";
import { translate, type Terms } from "@/lib/space/i18n";
import {
  DEFAULT_TIMEZONE, formatDate, formatMoney, formatRelative, humanize, stageForKey, stageLabel, taxLabel,
  type SpaceConfig, type StageDef,
} from "@/lib/space/config";
import { ACTIVE_SPACE_KEY } from "@/lib/space-attacher";

const FALLBACK: SpaceConfig = {
  spaceId: "", spaceName: "", blueprint: null, locale: "en", timezone: DEFAULT_TIMEZONE, currency: "USD", terminology: {}, rules: {},
  stages: [], fields: [], taxonomies: [], team: [], role: null, isSuperAdmin: false, userId: null,
};

export interface SpaceApi {
  cfg: SpaceConfig;
  ready: boolean;
  isManager: boolean;
  /** Translate through i18n + this Space's terminology. */
  t: (key: string, vars?: Record<string, string | number>) => string;
  stageOf: (key: string | null | undefined) => StageDef | null;
  stageName: (key: string | null | undefined) => string;
  /** Label of the granular step inside a stage, when the Space defines one. */
  stepName: (key: string | null | undefined) => string;
  ownerName: (id: string | null | undefined) => string;
  date: (iso: string | null | undefined, withTime?: boolean) => string;
  rel: (iso: string | null | undefined) => string;
  money: (n: number) => string;
  tax: (taxonomy: string, code: string | null | undefined) => string;
}

function build(cfg: SpaceConfig, ready: boolean): SpaceApi {
  const terms: Terms | undefined = cfg.terminology[cfg.locale];
  const t = (key: string, vars?: Record<string, string | number>) => translate(cfg.locale, terms, key, vars);
  const stageOf = (key: string | null | undefined) => stageForKey(cfg.stages, key);
  return {
    cfg, ready, t, stageOf,
    isManager: cfg.role === "super_admin" || cfg.role === "admin",
    stageName: (key) => stageLabel(cfg, stageOf(key)) || humanize(key),
    stepName: (key) => taxLabel(cfg, "stage_step", key),
    ownerName: (id) => (id ? cfg.team.find((m) => m.userId === id)?.name ?? "—" : t("f.unassigned")),
    date: (iso, withTime = true) => formatDate(cfg, iso, withTime),
    rel: (iso) => formatRelative(cfg, iso),
    money: (n) => formatMoney(cfg, n),
    tax: (taxonomy, code) => taxLabel(cfg, taxonomy, code),
  };
}

const Ctx = createContext<SpaceApi>(build(FALLBACK, false));

/** Loads the active Space's configuration once. The Space id is part of the cache key, and switching Space reloads the page, so labels never carry over. */
export function SpaceProvider({ children }: { children: ReactNode }) {
  const fn = useServerFn(getSpaceConfig);
  const activeId = typeof window === "undefined" ? "" : window.localStorage.getItem(ACTIVE_SPACE_KEY) ?? "";
  const { data } = useQuery({ queryKey: ["space-config", activeId], queryFn: () => fn(), staleTime: 60_000 });
  const api = useMemo(() => build(data ?? FALLBACK, !!data), [data]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export const useSpace = () => useContext(Ctx);
