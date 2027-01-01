import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getConversionReportData } from "@/lib/conversions.functions";
import { conversionReportCsv } from "@/lib/conversion-tracking";

/** First-touch conversion report up to booking. Works for any Space; labels come from its own config. */
export function ConversionsTab() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const reportFn = useServerFn(getConversionReportData);
  const { data, isFetching } = useQuery({
    queryKey: ["conversion-report", from, to],
    queryFn: () =>
      reportFn({
        data: {
          from: from ? `${from}T00:00:00.000Z` : null,
          to: to ? `${to}T23:59:59.999Z` : null,
        },
      }),
  });
  const report = data?.report ?? null;

  const csv = useMemo(() => (report ? conversionReportCsv(report) : ""), [report]);
  const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 1000) / 10}%`);

  const download = () => {
    if (!csv) return;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `conversions-${from || "all"}-${to || "all"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border bg-card p-6 shadow-card">
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="conv-from">From (lead created)</Label>
            <Input
              id="conv-from"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="conv-to">To</Label>
            <Input id="conv-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <Button variant="outline" onClick={download} disabled={!csv}>
            <Download className="mr-1 h-4 w-4" /> Export CSV
          </Button>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          First-touch cohort: leads created in the range are grouped by their first known touch.
          Cancelled and archived bookings do not count as booked. Leads with no attribution are
          shown separately.
        </p>
      </div>

      {data?.error && <p className="text-sm text-destructive">{data.error}</p>}

      {report && (
        <>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-7">
            {[
              ["Leads", String(report.totals.leads)],
              ["Conversations (tracked)", String(report.totals.conversations)],
              ["With attribution", String(report.totals.attributed)],
              ["Unknown", String(report.totals.unknown)],
              ["Qualified", String(report.totals.qualified)],
              ["Booked", String(report.totals.booked)],
              [
                "Qualified / booked rate",
                `${pct(report.totals.qualified_rate)} / ${pct(report.totals.booked_rate)}`,
              ],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border bg-card p-4">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="mt-1 text-xl font-semibold">{value}</p>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto rounded-2xl border bg-card shadow-card">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Ad / keyword</th>
                  <th className="px-4 py-3">Segment</th>
                  <th className="px-4 py-3 text-right">Leads</th>
                  <th className="px-4 py-3 text-right">Qualified</th>
                  <th className="px-4 py-3 text-right">Booked</th>
                  <th className="px-4 py-3 text-right">Qualified rate</th>
                  <th className="px-4 py-3 text-right">Booked rate</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-4 py-6 text-center text-muted-foreground">
                      {isFetching ? "Loading…" : "No attributed leads in this range."}
                    </td>
                  </tr>
                )}
                {report.rows.map((r) => (
                  <tr key={r.key} className="border-b last:border-0">
                    <td className="px-4 py-3 font-mono text-xs">
                      {r.ad_id ?? r.keyword ?? r.source_method}
                    </td>
                    <td className="px-4 py-3">{r.source_method}</td>
                    <td className="px-4 py-3">{r.ad_id ? `Ad ${r.ad_id}` : (r.keyword ?? "—")}</td>
                    <td className="px-4 py-3">{r.segment_label ?? r.campaign_label ?? "—"}</td>
                    <td className="px-4 py-3 text-right">{r.leads}</td>
                    <td className="px-4 py-3 text-right">{r.qualified}</td>
                    <td className="px-4 py-3 text-right">{r.booked}</td>
                    <td className="px-4 py-3 text-right">{pct(r.qualified_rate)}</td>
                    <td className="px-4 py-3 text-right">{pct(r.booked_rate)}</td>
                  </tr>
                ))}
                <tr className="bg-muted/20">
                  <td className="px-4 py-3 font-mono text-xs">unknown</td>
                  <td className="px-4 py-3">unknown</td>
                  <td className="px-4 py-3">—</td>
                  <td className="px-4 py-3">—</td>
                  <td className="px-4 py-3 text-right">{report.unknown.leads}</td>
                  <td className="px-4 py-3 text-right">{report.unknown.qualified}</td>
                  <td className="px-4 py-3 text-right">{report.unknown.booked}</td>
                  <td className="px-4 py-3 text-right">—</td>
                  <td className="px-4 py-3 text-right">—</td>
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
