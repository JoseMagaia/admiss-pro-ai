import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Play, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  getConversionAdmin,
  runConversionDryRun,
  saveConversionSettingsData,
} from "@/lib/conversions.functions";

const META_OPTIONS = ["QualifiedLead", "OrderCreated", "LeadSubmitted"];

/** Super-admin: per-Space conversion tracking settings and status. The token is write-only. */
export function ConversionsSettings() {
  const qc = useQueryClient();
  const getFn = useServerFn(getConversionAdmin);
  const saveFn = useServerFn(saveConversionSettingsData);
  const previewFn = useServerFn(runConversionDryRun);

  const { data } = useQuery({ queryKey: ["conversion-admin"], queryFn: () => getFn() });
  const s = data?.status?.settings ?? null;

  const [capture, setCapture] = useState(true);
  const [sendEnabled, setSendEnabled] = useState(false);
  const [dryRun, setDryRun] = useState(true);
  const [datasetId, setDatasetId] = useState("");
  const [wabaId, setWabaId] = useState("");
  const [pageId, setPageId] = useState("");
  const [testCode, setTestCode] = useState("");
  const [token, setToken] = useState("");
  const [hashedEnabled, setHashedEnabled] = useState(false);
  const [hashedConsent, setHashedConsent] = useState(false);
  const [conversationEvent, setConversationEvent] = useState("LeadSubmitted");
  const [qualifiedEvent, setQualifiedEvent] = useState("QualifiedLead");
  const [bookedEvent, setBookedEvent] = useState("OrderCreated");
  const [keywords, setKeywords] = useState("{}");

  useEffect(() => {
    if (!s) return;
    setCapture(s.capture_enabled);
    setSendEnabled(s.send_enabled);
    setDryRun(s.dry_run);
    setDatasetId(s.dataset_id ?? "");
    setWabaId(s.whatsapp_business_account_id ?? "");
    setPageId(s.page_id ?? "");
    setTestCode(s.test_event_code ?? "");
    setHashedEnabled(s.hashed_fallback_enabled);
    setHashedConsent(s.hashed_fallback_consent);
    setConversationEvent(s.event_mapping?.["conversation_started"] ?? "LeadSubmitted");
    setQualifiedEvent(s.event_mapping?.["lead_qualified"] ?? "QualifiedLead");
    setBookedEvent(s.event_mapping?.["meeting_booked"] ?? "OrderCreated");
    setKeywords(JSON.stringify(s.keyword_mapping ?? {}, null, 2));
  }, [s]);

  const save = useMutation({
    mutationFn: () => {
      let parsedKeywords: Record<string, unknown> = {};
      try {
        parsedKeywords = keywords.trim() ? JSON.parse(keywords) : {};
      } catch {
        throw new Error(
          "Keyword mapping must be valid JSON (keyword -> label or { segment_label, campaign_label }).",
        );
      }
      return saveFn({
        data: {
          capture_enabled: capture,
          send_enabled: sendEnabled,
          dry_run: dryRun,
          dataset_id: datasetId.trim() || null,
          whatsapp_business_account_id: wabaId.trim() || null,
          page_id: pageId.trim() || null,
          test_event_code: testCode.trim() || null,
          hashed_fallback_enabled: hashedEnabled,
          hashed_fallback_consent: hashedConsent,
          event_mapping: {
            conversation_started: conversationEvent,
            lead_qualified: qualifiedEvent,
            meeting_booked: bookedEvent,
          },
          keyword_mapping: parsedKeywords,
          ...(token.trim() ? { access_token: token.trim() } : {}),
        },
      });
    },
    onSuccess: (r) => {
      if (!r.ok) return toast.error(r.error ?? "Failed to save");
      setToken("");
      void qc.invalidateQueries({ queryKey: ["conversion-admin"] });
      toast.success("Conversion settings saved");
    },
    onError: (e) => toast.error((e as Error).message || "Failed to save"),
  });

  const preview = useMutation({
    mutationFn: () => previewFn(),
    onSuccess: (r) => {
      if (!r.ok) return toast.error(r.error ?? "Dry run failed");
      const p = r.preview;
      if (!p) return;
      toast.success(
        `Dry run: ${p.pending} pending, ${p.would_send} would send, ${p.would_skip.expired_too_old} too old, ${p.would_skip.skipped_no_ctwa_clid} without ctwa_clid, ${p.would_skip.missing_config} missing config. No events were sent.`,
      );
      void qc.invalidateQueries({ queryKey: ["conversion-admin"] });
    },
    onError: () => toast.error("Dry run failed"),
  });

  if (data && !data.ok) {
    return <p className="text-sm text-muted-foreground">{data.error ?? "No access."}</p>;
  }

  const status = data?.status;
  const counts = status?.counts ?? {};

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border bg-card p-6 shadow-card">
        <h2 className="font-display text-lg font-semibold">Conversion tracking</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Track click-to-WhatsApp ads up to booking and send events to Meta. Sending stays in
          dry-run until you turn it on here. The access token is stored server-side and never shown
          again.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-xl border p-3">
            <div>
              <Label>Capture attribution</Label>
              <p className="text-xs text-muted-foreground">
                Parse referrals and keyword fallback on inbound messages.
              </p>
            </div>
            <Switch checked={capture} onCheckedChange={setCapture} />
          </div>
          <div className="flex items-center justify-between rounded-xl border p-3">
            <div>
              <Label>Meta sending (live)</Label>
              <p className="text-xs text-muted-foreground">
                Off by default. Turn on only after Events Manager verification.
              </p>
            </div>
            <Switch checked={sendEnabled} onCheckedChange={setSendEnabled} />
          </div>
          <div className="flex items-center justify-between rounded-xl border p-3">
            <div>
              <Label>Dry run</Label>
              <p className="text-xs text-muted-foreground">
                Record events without calling Meta. Keep on for testing.
              </p>
            </div>
            <Switch checked={dryRun} onCheckedChange={setDryRun} />
          </div>
          <div className="flex items-center justify-between rounded-xl border p-3">
            <div>
              <Label>Hashed phone/email fallback</Label>
              <p className="text-xs text-muted-foreground">
                Only when ctwa_clid is missing and a consent basis is recorded.
              </p>
            </div>
            <Switch checked={hashedEnabled} onCheckedChange={setHashedEnabled} />
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2 rounded-xl border p-3">
          <Switch checked={hashedConsent} onCheckedChange={setHashedConsent} />
          <div>
            <Label>Consent / legal basis confirmed for hashed fallback</Label>
            <p className="text-xs text-muted-foreground">
              Required before hashed identifiers can be sent.
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="conv-dataset">Dataset ID</Label>
            <Input
              id="conv-dataset"
              value={datasetId}
              onChange={(e) => setDatasetId(e.target.value)}
              placeholder="Meta dataset ID"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="conv-waba">WhatsApp Business Account ID</Label>
            <Input
              id="conv-waba"
              value={wabaId}
              onChange={(e) => setWabaId(e.target.value)}
              placeholder="WABA ID"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="conv-page">Page ID (optional, hashed fallback only)</Label>
            <Input id="conv-page" value={pageId} onChange={(e) => setPageId(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="conv-test">Test event code (optional)</Label>
            <Input
              id="conv-test"
              value={testCode}
              onChange={(e) => setTestCode(e.target.value)}
              placeholder="TEST12345"
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="conv-token">Access token</Label>
            <Input
              id="conv-token"
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={
                s?.token_configured ? "•••••••• (saved — type to replace)" : "Server-side token"
              }
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">
              Token: {s?.token_configured ? "configured" : "not configured"} · Dataset:{" "}
              {s?.dataset_configured ? "configured" : "missing"} · WABA:{" "}
              {s?.waba_configured ? "configured" : "missing"}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="conv-c">First conversation event name</Label>
            <select
              id="conv-c"
              value={conversationEvent}
              onChange={(e) => setConversationEvent(e.target.value)}
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            >
              {META_OPTIONS.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="conv-q">Qualified event name</Label>
            <select
              id="conv-q"
              value={qualifiedEvent}
              onChange={(e) => setQualifiedEvent(e.target.value)}
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            >
              {META_OPTIONS.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="conv-b">Booked event name</Label>
            <select
              id="conv-b"
              value={bookedEvent}
              onChange={(e) => setBookedEvent(e.target.value)}
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            >
              {META_OPTIONS.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="conv-keywords">Keyword mapping (JSON)</Label>
            <textarea
              id="conv-keywords"
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              rows={5}
              className="w-full rounded-md border bg-background p-3 font-mono text-xs"
              placeholder='{ "KEYWORD-ONE": "Segment label", "KEYWORD-TWO": { "segment_label": "Seg", "campaign_label": "Camp" } }'
            />
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <Save className="mr-1 h-4 w-4" />
            )}{" "}
            Save
          </Button>
          <Button variant="outline" onClick={() => preview.mutate()} disabled={preview.isPending}>
            {preview.isPending ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <Play className="mr-1 h-4 w-4" />
            )}{" "}
            Dry-run preview
          </Button>
        </div>
      </div>

      <div className="rounded-2xl border bg-card p-6 shadow-card">
        <h3 className="font-medium">Status</h3>
        <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <p>
            Pending: <span className="font-semibold">{counts.pending ?? 0}</span>
          </p>
          <p>
            Sent: <span className="font-semibold">{counts.sent ?? 0}</span>
          </p>
          <p>
            Dry run: <span className="font-semibold">{counts.dry_run ?? 0}</span>
          </p>
          <p>
            Failed: <span className="font-semibold">{counts.failed ?? 0}</span>
          </p>
          <p>
            Dead letter: <span className="font-semibold">{counts.dead_letter ?? 0}</span>
          </p>
          <p>
            Skipped (no ctwa_clid):{" "}
            <span className="font-semibold">{counts.skipped_no_ctwa_clid ?? 0}</span>
          </p>
          <p>
            Skipped (too old): <span className="font-semibold">{counts.skipped_expired ?? 0}</span>
          </p>
          <p>
            Skipped (cancelled):{" "}
            <span className="font-semibold">{counts.skipped_cancelled ?? 0}</span>
          </p>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Last event:{" "}
          {status?.last_event_at ? new Date(status.last_event_at).toLocaleString() : "—"} · Last
          sent: {status?.last_sent_at ? new Date(status.last_sent_at).toLocaleString() : "—"}
        </p>
        {status?.last_error && (
          <p className="mt-2 text-xs text-destructive">Last error: {status.last_error}</p>
        )}
      </div>
    </div>
  );
}
