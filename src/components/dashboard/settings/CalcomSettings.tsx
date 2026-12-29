import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CalendarClock, Copy, Loader2, PlugZap, RefreshCw, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { getCalcomSettings, saveCalcomSettings, testCalcomConnection, listCalcomSlots, syncCalcomBookings, runCalcomLiveTest } from "@/lib/calcom.functions";
import { listQueues } from "@/lib/tickets.functions";
import { DEFAULT_TIMEZONE } from "@/lib/space/config";

/** Super-admin only: connect Cal.com so the AI can book and confirm meetings. */
export function CalcomSettings() {
  const qc = useQueryClient();
  const getFn = useServerFn(getCalcomSettings);
  const saveFn = useServerFn(saveCalcomSettings);
  const testFn = useServerFn(testCalcomConnection);
  const slotsFn = useServerFn(listCalcomSlots);
  const queuesFn = useServerFn(listQueues);

  const { data } = useQuery({ queryKey: ["calcom-settings"], queryFn: () => getFn() });
  const { data: queueData } = useQuery({ queryKey: ["ticket-queues"], queryFn: () => queuesFn() });
  const queues = (queueData?.queues ?? []) as Array<{ id: string; name: string }>;

  const [enabled, setEnabled] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [eventTypeId, setEventTypeId] = useState("");
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [queueId, setQueueId] = useState("");
  const [bookingUrl, setBookingUrl] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const syncFn = useServerFn(syncCalcomBookings);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [slots, setSlots] = useState<Array<{ start: string; date: string; label: string }>>([]);

  const s = data?.settings ?? null;
  useEffect(() => {
    if (!s) return;
    setEnabled(s.enabled);
    setEventTypeId(s.event_type_id ?? "");
    setTimezone(s.timezone || DEFAULT_TIMEZONE);
    setQueueId(s.notify_queue_id ?? "");
    setBookingUrl(s.booking_url ?? "");
  }, [s]);

  const save = useMutation({
    mutationFn: () =>
      saveFn({
        data: {
          enabled,
          api_key: apiKey || undefined,
          event_type_id: eventTypeId || null,
          timezone: timezone || DEFAULT_TIMEZONE,
          notify_queue_id: queueId || null,
          booking_url: bookingUrl.trim() || null,
          ...(webhookSecret.trim() ? { webhook_secret: webhookSecret.trim() } : {}),
        },
      }),
    onSuccess: (r) => {
      if (!r.ok) return toast.error(r.error ?? "Failed to save");
      setApiKey("");
      setWebhookSecret("");
      qc.invalidateQueries({ queryKey: ["calcom-settings"] });
      qc.invalidateQueries({ queryKey: ["calcom-booking-link"] });
      toast.success("Cal.com settings saved");
    },
    onError: () => toast.error("Failed to save"),
  });

  const test = useMutation({
    mutationFn: () => testFn({ data: { api_key: apiKey || undefined, event_type_id: eventTypeId, timezone } }),
    onSuccess: (r) => {
      setTestResult(r.message);
      r.ok ? toast.success("Cal.com reachable") : toast.error("Cal.com check failed");
    },
    onError: (e) => setTestResult((e as Error).message),
  });

  const sync = useMutation({
    mutationFn: () => syncFn(),
    onSuccess: (r) => {
      if (!r.ok && r.error) return toast.error(r.error);
      toast.success(`Synced ${r.total} Cal.com bookings: ${r.created} new, ${r.updated} refreshed`);
      qc.invalidateQueries({ queryKey: ["appointments"] });
    },
    onError: () => toast.error("Could not reach Cal.com"),
  });
  const liveFn = useServerFn(runCalcomLiveTest);
  const [liveSteps, setLiveSteps] = useState<Array<{ label: string; ok: boolean; detail: string }>>([]);
  const live = useMutation({
    mutationFn: () => liveFn(),
    onSuccess: (r) => {
      setLiveSteps(r.steps);
      r.ok ? toast.success("Test booking created and cancelled") : toast.error("The test booking did not complete");
    },
    onError: () => toast.error("Could not reach Cal.com"),
  });
  const webhookUrl =
    typeof window !== "undefined" && s?.space_id ? `${window.location.origin}/api/public/calcom-webhook?space=${s.space_id}` : "";

  const preview = useMutation({
    mutationFn: () => slotsFn({ data: { days: 14 } }),
    onSuccess: (r) => {
      setSlots(r.slots ?? []);
      if (r.error) toast.error(r.error);
    },
  });

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border bg-card p-6 shadow-card">
        <div className="flex items-center gap-2">
          <CalendarClock className="h-5 w-5 text-primary" />
          <h2 className="font-display text-lg font-semibold">Cal.com scheduling</h2>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          When this is on, the assistant offers only times that are genuinely free on Cal.com, books the meeting itself
          and then hands the conversation to your team with a notification. The chat confirmation includes the meeting link.
          For a Google Meet link, set the event type's location to Google Meet in Cal.com.
        </p>

        <div className="mt-5 flex items-center justify-between rounded-xl border p-4">
          <div>
            <p className="text-sm font-medium">Use Cal.com for meeting booking</p>
            <p className="text-xs text-muted-foreground">Off means the app keeps using its own in-app calendars.</p>
          </div>
          <Switch checked={enabled} onCheckedChange={setEnabled} />
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="cal-key">API key</Label>
            <Input
              id="cal-key"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={s?.has_api_key ? "•••••••• (saved — type to replace)" : "cal_live_..."}
              autoComplete="off"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cal-event">Event type ID</Label>
            <Input
              id="cal-event"
              value={eventTypeId}
              onChange={(e) => setEventTypeId(e.target.value)}
              placeholder="e.g. 1234567"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cal-tz">Time zone (from Space setup)</Label>
            <Input id="cal-tz" value={timezone} readOnly />
            <p className="text-xs text-muted-foreground">Default is GMT+2 (Africa/Maputo). Change it in Settings → Space setup.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cal-queue">Notify this team queue</Label>
            <select
              id="cal-queue"
              value={queueId}
              onChange={(e) => setQueueId(e.target.value)}
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            >
              <option value="">Use the stage / default handoff queue</option>
              {queues.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-5 space-y-4 rounded-xl border p-4">
          <div>
            <p className="text-sm font-medium">Bookings made directly on Cal.com</p>
            <p className="text-xs text-muted-foreground">
              Share the booking link with leads who prefer to choose a time themselves. Add the webhook address in
              Cal.com (Settings → Developer → Webhooks) with the events Booking created, rescheduled and cancelled, and
              use the same secret here, so those bookings appear in Bookings straight away.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cal-link">Public booking link</Label>
              <Input id="cal-link" value={bookingUrl} onChange={(e) => setBookingUrl(e.target.value)} placeholder="https://cal.com/your-team/consultation" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cal-secret">Webhook secret</Label>
              <Input
                id="cal-secret"
                type="password"
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
                placeholder={s?.has_webhook_secret ? "•••••••• (saved — type to replace)" : "Choose a long random phrase"}
                autoComplete="off"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cal-hook">Webhook address for Cal.com</Label>
            <div className="flex gap-2">
              <Input id="cal-hook" readOnly value={webhookUrl} className="font-mono text-xs" />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Copy webhook address"
                disabled={!webhookUrl}
                onClick={() => {
                  void navigator.clipboard?.writeText(webhookUrl);
                  toast.success("Webhook address copied");
                }}
              >
                <Copy className="h-4 w-4" />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Use the address of your published app, not the preview.</p>
          </div>
          <Button variant="outline" onClick={() => sync.mutate()} disabled={sync.isPending || !s?.enabled}>
            <RefreshCw className={sync.isPending ? "mr-1 h-4 w-4 animate-spin" : "mr-1 h-4 w-4"} /> Sync bookings now
          </Button>
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            <Save className="mr-1 h-4 w-4" /> Save
          </Button>
          <Button variant="outline" onClick={() => test.mutate()} disabled={test.isPending}>
            {test.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <PlugZap className="mr-1 h-4 w-4" />}
            Test connection
          </Button>
          <Button variant="ghost" onClick={() => preview.mutate()} disabled={preview.isPending}>
            Preview open times
          </Button>
        </div>

        {testResult && <p className="mt-3 text-sm text-muted-foreground">{testResult}</p>}

        <div className="mt-5 rounded-xl border p-4">
          <h4 className="text-sm font-semibold">Real test booking</h4>
          <p className="mt-1 text-xs text-muted-foreground">
            Books the latest free time in the next two weeks in your name, checks it on Cal.com and cancels it straight
            away. Cal.com emails you the booking and the cancellation.
          </p>
          <Button
            variant="outline"
            className="mt-3"
            disabled={live.isPending || !s?.enabled}
            onClick={() => {
              if (window.confirm("Create a real booking on Cal.com and cancel it right after? Cal.com will send emails.")) live.mutate();
            }}
          >
            {live.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CalendarClock className="mr-1 h-4 w-4" />}
            Run test booking
          </Button>
          {liveSteps.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm" data-testid="calcom-live-steps">
              {liveSteps.map((st) => (
                <li key={st.label} className={st.ok ? "text-foreground" : "text-destructive"}>
                  <span className="font-semibold">{st.ok ? "Passed" : "Failed"} — {st.label}:</span> {st.detail}
                </li>
              ))}
            </ul>
          )}
        </div>

        {slots.length > 0 && (
          <div className="mt-4 rounded-xl border p-4">
            <p className="text-sm font-medium">Next open times</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {slots.map((sl) => (
                <span key={sl.start} className="rounded-full bg-muted px-3 py-1 text-xs">
                  {sl.date} · {sl.label}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
