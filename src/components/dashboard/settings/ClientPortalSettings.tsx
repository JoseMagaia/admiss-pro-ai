import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Loader2, Plus, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SettingsCard } from "./SettingsForms";
import { cn } from "@/lib/utils";
import {
  addPortalOutcome,
  getPortalAdmin,
  resolvePortalOutcome,
  savePortalSettings,
} from "@/lib/client-portal-admin.functions";
import { UPGRADE_FEATURES } from "@/lib/client-portal";

/* eslint-disable @typescript-eslint/no-explicit-any */

const UPGRADE_LABELS: Record<string, string> = {
  growth_insights: "Growth insights",
  revenue_view: "Revenue view",
  crm_lite: "Delivered client list (CRM-lite)",
  team_access: "Team access",
  custom_reports: "Custom reports",
  priority_capacity: "Priority capacity",
  reactivation: "Reactivation",
  reviews_referrals: "Reviews & referrals",
};

const STATUS_LABELS: Record<string, string> = {
  delivered: "Delivered",
  confirmed: "Confirmed",
  invoiced: "Invoiced",
  paid: "Paid",
  disputed: "In dispute",
  no_show: "No-show",
};

/** Admin: configure the Space's client portal, manage the outcomes ledger and resolve disputes. */
export function ClientPortalSettings() {
  const qc = useQueryClient();
  const getFn = useServerFn(getPortalAdmin);
  const saveFn = useServerFn(savePortalSettings);
  const addFn = useServerFn(addPortalOutcome);
  const resolveFn = useServerFn(resolvePortalOutcome);

  const { data } = useQuery({ queryKey: ["portal-admin"], queryFn: () => getFn() });
  const settings = (data?.settings ?? null) as Record<string, any> | null;

  const [goal, setGoal] = useState("0");
  const [window, setWindow] = useState("7");
  const [brandName, setBrandName] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [color, setColor] = useState("");
  const [flags, setFlags] = useState<Record<string, boolean>>({});

  const [newName, setNewName] = useState("");
  const [newService, setNewService] = useState("");
  const [newAmount, setNewAmount] = useState("");

  useEffect(() => {
    if (!settings) return;
    setGoal(String(settings.monthly_goal ?? 0));
    setWindow(String(settings.dispute_window_days ?? 7));
    setBrandName(settings.branding?.name ?? "");
    setLogoUrl(settings.branding?.logo_url ?? "");
    setColor(settings.branding?.primary_color ?? "");
    setFlags(settings.plan_flags ?? {});
  }, [settings]);

  const save = useMutation({
    mutationFn: () =>
      saveFn({
        data: {
          monthly_goal: Number(goal) || 0,
          dispute_window_days: Number(window) || 0,
          branding: {
            name: brandName.trim() || null,
            logo_url: logoUrl.trim() || null,
            primary_color: /^#[0-9a-fA-F]{6}$/.test(color.trim()) ? color.trim() : null,
          },
          plan_flags: flags,
        },
      }),
    onSuccess: (r) => {
      if (!r.ok) return toast.error(r.error ?? "Failed to save");
      toast.success("Client portal settings saved");
      void qc.invalidateQueries({ queryKey: ["portal-admin"] });
    },
  });

  const add = useMutation({
    mutationFn: () =>
      addFn({
        data: {
          client_name: newName.trim(),
          service_label: newService.trim() || null,
          amount: Number(newAmount) || 0,
          status: "delivered",
        },
      }),
    onSuccess: (r) => {
      if (!r.ok) return toast.error(r.error ?? "Failed to add");
      setNewName("");
      setNewService("");
      setNewAmount("");
      toast.success("Outcome added to the client ledger");
      void qc.invalidateQueries({ queryKey: ["portal-admin"] });
    },
  });

  const resolve = useMutation({
    mutationFn: (vars: { outcomeId: string; status: string }) =>
      resolveFn({ data: { outcomeId: vars.outcomeId, status: vars.status as any } }),
    onSuccess: (r) => {
      if (!r.ok) return toast.error(r.error ?? "Failed to update");
      void qc.invalidateQueries({ queryKey: ["portal-admin"] });
    },
  });

  if (data && !data.ok) {
    return <p className="text-sm text-muted-foreground">{data.error}</p>;
  }

  const outcomes = (data?.outcomes ?? []) as Array<Record<string, any>>;

  return (
    <div className="space-y-4">
      <SettingsCard
        title="Client portal"
        description="Configure the results area your client sees: monthly goal, dispute window, their branding and the commercial upgrades that are active for this Space."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="cp-goal">Monthly goal ({settings?.monthly_goal ?? 0})</Label>
            <Input id="cp-goal" type="number" min={0} value={goal} onChange={(e) => setGoal(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cp-window">Dispute window (days)</Label>
            <Input id="cp-window" type="number" min={0} max={90} value={window} onChange={(e) => setWindow(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cp-brand">Client brand name (header)</Label>
            <Input id="cp-brand" value={brandName} onChange={(e) => setBrandName(e.target.value)} placeholder="Their business name" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cp-logo">Client logo URL (https)</Label>
            <Input id="cp-logo" value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} placeholder="https://…" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cp-color">Brand color (#rrggbb)</Label>
            <Input id="cp-color" value={color} onChange={(e) => setColor(e.target.value)} placeholder="#0ea5e9" />
          </div>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {UPGRADE_FEATURES.map((f) => (
            <label key={f} className="flex items-center justify-between gap-2 rounded-xl border p-3 text-sm">
              <span>{UPGRADE_LABELS[f]}</span>
              <Switch checked={flags[f] === true} onCheckedChange={(v) => setFlags((cur) => ({ ...cur, [f]: v }))} />
            </label>
          ))}
        </div>
        <div className="mt-4 flex justify-end">
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />} Save
          </Button>
        </div>
      </SettingsCard>

      <SettingsCard
        title="Delivered outcomes"
        description="The ledger your client sees. Add a row when you deliver a result; resolve disputes here (the client never sees internal notes)."
      >
        <div className="grid gap-2 sm:grid-cols-4">
          <Input placeholder="Client name" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <Input placeholder="Service" value={newService} onChange={(e) => setNewService(e.target.value)} />
          <Input placeholder="Amount" type="number" min={0} value={newAmount} onChange={(e) => setNewAmount(e.target.value)} />
          <Button
            onClick={() => add.mutate()}
            disabled={add.isPending || !newName.trim()}
            className="gap-1"
          >
            {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add
          </Button>
        </div>
        <div className="mt-4 divide-y rounded-xl border">
          {outcomes.length === 0 && <p className="p-4 text-sm text-muted-foreground">No outcomes registered yet.</p>}
          {outcomes.map((o) => (
            <div key={String(o.id)} className="flex flex-wrap items-center gap-2 p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {String(o.client_name)}
                  {o.service_label ? <span className="text-muted-foreground"> · {String(o.service_label)}</span> : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  {o.delivered_at ? new Date(String(o.delivered_at)).toLocaleString() : ""}
                  {o.disputed_at ? ` · disputed: ${String(o.dispute_reason ?? "")}` : ""}
                </p>
              </div>
              <span className="text-sm font-semibold">
                {String(o.currency ?? "")} {Number(o.amount ?? 0).toFixed(2)}
              </span>
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-medium",
                  o.status === "paid"
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                    : o.status === "disputed"
                      ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {STATUS_LABELS[String(o.status)] ?? String(o.status)}
              </span>
              <div className="flex gap-1">
                {(["confirmed", "invoiced", "paid", "no_show"] as const).map((st) => (
                  <Button
                    key={st}
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    disabled={resolve.isPending || o.status === st}
                    onClick={() => resolve.mutate({ outcomeId: String(o.id), status: st })}
                  >
                    {st === "paid" ? <Check className="mr-0.5 h-3 w-3" /> : null}
                    {st.replace("_", " ")}
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </SettingsCard>
    </div>
  );
}
