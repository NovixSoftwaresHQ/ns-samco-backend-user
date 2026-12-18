"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/admin/AdminShell";
import { Card, Empty, Spinner } from "@/components/ui/Empty";
import { api } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";

interface AuditRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  before: unknown;
  after: unknown;
  reason: string | null;
  requestId: string | null;
  actor: { name: string; email: string; role: string } | null;
  createdAt: string;
}

const FILTERS = ["", "auth.", "user.", "order.", "funds.", "instrument.", "settings.", "alert."];

export default function AdminAuditPage() {
  const [action, setAction] = useState("");
  const [data, setData] = useState<{ items: AuditRow[]; next: string | null } | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(
    async (cursor?: string) => {
      const params = new URLSearchParams({ limit: "50" });
      if (action) params.set("action", action);
      if (cursor) params.set("cursor", cursor);
      const r = await api<{ items: AuditRow[]; nextCursor: string | null }>(`/admin/audit?${params}`);
      setData((d) => ({ items: cursor && d ? [...d.items, ...r.items] : r.items, next: r.nextCursor }));
    },
    [action],
  );
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto max-w-[1200px] p-4 lg:p-6">
      <PageHeader title="Audit log" subtitle="Append-only record of security-relevant and administrative events. Entries cannot be edited or deleted." />
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter by action">
        {FILTERS.map((f) => (
          <button key={f || "all"} aria-pressed={action === f} onClick={() => setAction(f)} className={`rounded-full border px-3 py-1 text-xs font-medium ${action === f ? "border-buy bg-buy-soft text-brand-2" : "border-line text-muted hover:bg-hover"}`}>
            {f ? f.replace(".", "") : "All"}
          </button>
        ))}
      </div>
      <Card>
        {data === null ? (
          <Spinner />
        ) : data.items.length === 0 ? (
          <Empty title="No events" />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px]">
                <thead className="text-left text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2 font-medium">Time</th>
                    <th className="px-2 py-2 font-medium">Action</th>
                    <th className="px-2 py-2 font-medium">Actor</th>
                    <th className="px-2 py-2 font-medium">Entity</th>
                    <th className="px-4 py-2 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((a) => (
                    <Fragment key={a.id}>
                      <tr className="cursor-pointer border-b border-line hover:bg-hover" onClick={() => setExpanded(expanded === a.id ? null : a.id)} aria-expanded={expanded === a.id}>
                        <td className="num px-4 py-2 whitespace-nowrap text-muted">{fmtDateTime(a.createdAt)}</td>
                        <td className="px-2 py-2">
                          <code className="text-xs font-semibold text-brand-2">{a.action}</code>
                        </td>
                        <td className="px-2 py-2">{a.actor ? `${a.actor.name} (${a.actor.role.toLowerCase()})` : <span className="text-muted">system</span>}</td>
                        <td className="px-2 py-2 text-xs text-muted">
                          {a.entityType} <span className="num">{a.entityId.slice(0, 8)}</span>
                        </td>
                        <td className="px-4 py-2 text-muted">{a.reason ?? "—"}</td>
                      </tr>
                      {expanded === a.id && (
                        <tr className="border-b border-line bg-panel-2">
                          <td colSpan={5} className="px-4 py-3">
                            <div className="grid gap-3 md:grid-cols-2">
                              <div>
                                <p className="mb-1 text-xs font-semibold text-muted">Before</p>
                                <pre className="scroll-thin max-h-48 overflow-auto rounded bg-panel p-2 text-[11px]">{JSON.stringify(a.before, null, 2) ?? "—"}</pre>
                              </div>
                              <div>
                                <p className="mb-1 text-xs font-semibold text-muted">After</p>
                                <pre className="scroll-thin max-h-48 overflow-auto rounded bg-panel p-2 text-[11px]">{JSON.stringify(a.after, null, 2) ?? "—"}</pre>
                              </div>
                            </div>
                            <p className="num mt-2 text-[11px] text-faint">
                              Entity {a.entityType}:{a.entityId} · request {a.requestId ?? "—"}
                            </p>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            {data.next && (
              <div className="border-t border-line p-3 text-center">
                <button className="rounded-md border border-line-strong px-4 py-1.5 font-medium hover:bg-hover" onClick={() => void load(data.next!)}>
                  Load more
                </button>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
