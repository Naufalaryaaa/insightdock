"use client";

import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Code2,
  Download,
  AlertTriangle,
  Check,
  Pin,
  Play,
  Loader2,
  BarChart3,
  LineChart as LineChartIcon,
  PieChart as PieChartIcon,
  Table2,
} from "lucide-react";
import { api, type SqlArtifact } from "@/lib/api";

const COLORS = ["#3b82f6", "#22c55e", "#a1a1aa", "#f59e0b", "#f43f5e"];

type ChartViewMode = "bar" | "line" | "pie" | "table";

function exportCsv(
  columns: string[],
  rows: Record<string, unknown>[],
  title: string
) {
  const header = columns.join(",");
  const body = rows
    .map((r) =>
      columns
        .map((c) => `"${String(r[c] ?? "").replace(/"/g, '""')}"`)
        .join(",")
    )
    .join("\n");
  const blob = new Blob([`${header}\n${body}`], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "_") || "query_result"}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function SqlArtifactCard({
  artifact,
  onPin,
  isPinned = false,
  token,
  workspaceId,
  onArtifactChange,
}: {
  artifact: SqlArtifact;
  onPin?: () => void;
  isPinned?: boolean;
  token?: string | null;
  workspaceId?: string | null;
  onArtifactChange?: (updated: SqlArtifact) => void;
}) {
  const [localArtifact, setLocalArtifact] = useState<SqlArtifact>(artifact);
  const [showSql, setShowSql] = useState(false);
  const [sqlDraft, setSqlDraft] = useState(artifact.sql);
  const [runningSql, setRunningSql] = useState(false);
  const [sandboxError, setSandboxError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [chartMode, setChartMode] = useState<ChartViewMode>(
    artifact.chart.chart_type === "bar" ||
      artifact.chart.chart_type === "line" ||
      artifact.chart.chart_type === "pie"
      ? artifact.chart.chart_type
      : "table"
  );

  useEffect(() => {
    setLocalArtifact(artifact);
    setSqlDraft(artifact.sql);
    setSandboxError(null);
    setChartMode(
      artifact.chart.chart_type === "bar" ||
        artifact.chart.chart_type === "line" ||
        artifact.chart.chart_type === "pie"
        ? artifact.chart.chart_type
        : "table"
    );
  }, [artifact]);

  const handleCopy = () => {
    navigator.clipboard.writeText(sqlDraft);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleRunSandboxSql = async () => {
    if (!token || !workspaceId || !sqlDraft.trim() || runningSql) return;
    setRunningSql(true);
    setSandboxError(null);
    try {
      const updated = await api.executeSandboxSql(token, workspaceId, {
        sql: sqlDraft,
        chart_type: chartMode,
        title: localArtifact.chart.title || "Custom SQL Result",
        x_key: localArtifact.chart.x_key,
        y_keys: localArtifact.chart.y_keys,
      });
      if (updated.error) {
        setSandboxError(updated.error);
      } else {
        setLocalArtifact(updated);
        setSqlDraft(updated.sql);
        onArtifactChange?.(updated);
      }
    } catch (err) {
      setSandboxError(
        err instanceof Error ? err.message : "Failed to execute SQL"
      );
    } finally {
      setRunningSql(false);
    }
  };

  if (localArtifact.error) {
    return (
      <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-950/20 p-4 text-sm text-rose-200">
        <div className="flex items-center gap-2 font-medium">
          <AlertTriangle className="h-4 w-4 text-rose-400" />
          SQL Guardrail / Execution Error
        </div>
        <p className="mt-1 text-xs text-rose-300 font-mono">
          {localArtifact.error}
        </p>
      </div>
    );
  }

  const { chart, rows, columns } = localArtifact;
  const xKey = chart.x_key && columns.includes(chart.x_key) ? chart.x_key : columns[0];
  const yKeys =
    chart.y_keys && chart.y_keys.some((k) => columns.includes(k))
      ? chart.y_keys.filter((k) => columns.includes(k))
      : columns.filter((c) => c !== xKey).slice(0, 2);

  // Coerce numeric strings so Recharts renders bars/lines/pies reliably even after custom SQL edits
  const chartData = rows.map((row) => {
    const out: Record<string, unknown> = { ...row };
    for (const k of yKeys) {
      const num = Number(row[k]);
      if (!Number.isNaN(num) && row[k] !== null && row[k] !== "") {
        out[k] = num;
      }
    }
    return out;
  });

  const canPlot = rows.length > 0 && Boolean(xKey) && yKeys.length > 0;
  const canEditSandbox = Boolean(token && workspaceId);

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#0b0b0e] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
        <div>
          <h4 className="text-sm font-medium text-white">{chart.title}</h4>
          <p className="text-xs text-zinc-500 tabular-nums">
            {localArtifact.row_count} rows
            {localArtifact.retries > 0
              ? ` · self-corrected (${localArtifact.retries}×)`
              : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Chart Type Switcher */}
          {rows.length > 0 && (
            <div className="inline-flex items-center rounded-lg bg-white/[0.04] p-0.5">
              {(
                [
                  { id: "bar", icon: BarChart3, label: "Bar", disabled: !canPlot },
                  { id: "line", icon: LineChartIcon, label: "Line", disabled: !canPlot },
                  { id: "pie", icon: PieChartIcon, label: "Pie", disabled: !canPlot },
                  { id: "table", icon: Table2, label: "Table", disabled: false },
                ] as const
              ).map(({ id, icon: Icon, label, disabled }) => (
                <button
                  key={id}
                  type="button"
                  disabled={disabled}
                  onClick={() => setChartMode(id)}
                  title={`${label} view`}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] transition-colors disabled:opacity-30 ${
                    chartMode === id
                      ? "bg-white/[0.11] text-white font-medium"
                      : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </div>
          )}

          {onPin && (
            <button
              type="button"
              onClick={onPin}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs transition-colors ${
                isPinned
                  ? "bg-blue-500/15 text-blue-300"
                  : "text-zinc-400 hover:bg-white/[0.06] hover:text-white"
              }`}
            >
              <Pin className="h-3.5 w-3.5" />
              {isPinned ? "Pinned" : "Pin"}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowSql((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs transition-colors ${
              showSql
                ? "bg-white/[0.08] text-white"
                : "text-zinc-400 hover:bg-white/[0.06] hover:text-white"
            }`}
          >
            <Code2 className="h-3.5 w-3.5 text-blue-400" />
            {showSql ? "Hide SQL" : "SQL"}
          </button>

          {rows.length > 0 && (
            <button
              type="button"
              onClick={() => exportCsv(columns, rows, chart.title)}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs text-zinc-400 hover:bg-white/[0.06] hover:text-white transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
          )}
        </div>
      </div>

      {/* Live Editable SQL Sandbox Drawer */}
      {showSql && (
        <div className="mt-3 rounded-md bg-black p-3 border border-[#1d1d1d] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-mono text-emerald-400">
              AST Read-Only SQL Sandbox (sqlglot guardrail active)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="text-xs text-zinc-400 hover:text-white inline-flex items-center gap-1 transition-colors"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : null}
                {copied ? "Copied" : "Copy"}
              </button>
              {canEditSandbox && (
                <button
                  type="button"
                  onClick={handleRunSandboxSql}
                  disabled={runningSql || !sqlDraft.trim()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#3b82f6] hover:bg-[#2563eb] px-2.5 py-1 text-[11px] font-medium text-white transition-colors disabled:opacity-50"
                >
                  {runningSql ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Play className="h-3 w-3" />
                  )}
                  Run SQL
                </button>
              )}
            </div>
          </div>

          {canEditSandbox ? (
            <textarea
              value={sqlDraft}
              onChange={(e) => setSqlDraft(e.target.value)}
              rows={Math.min(8, Math.max(3, sqlDraft.split("\n").length + 1))}
              spellCheck={false}
              className="w-full rounded-md border border-[#222222] bg-[#070707] p-2.5 font-mono text-xs text-zinc-200 focus:border-[#3b82f6] focus:outline-none resize-y"
            />
          ) : (
            <pre className="overflow-x-auto text-xs text-zinc-300 font-mono whitespace-pre-wrap">
              {localArtifact.sql}
            </pre>
          )}

          {sandboxError && (
            <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-950/30 px-2.5 py-2 text-xs text-rose-300 font-mono">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-400" />
              <span>{sandboxError}</span>
            </div>
          )}
        </div>
      )}

      {/* Charts */}
      {canPlot && chartMode === "bar" && (
        <div className="mt-4 h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1c1c1c" />
              <XAxis dataKey={xKey} stroke="#71717a" fontSize={11} />
              <YAxis stroke="#71717a" fontSize={11} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#0a0a0a",
                  borderColor: "#262626",
                  borderRadius: "8px",
                  fontSize: "12px",
                }}
              />
              <Legend wrapperStyle={{ fontSize: "12px" }} />
              {yKeys.map((key, idx) => (
                <Bar
                  key={key}
                  dataKey={key}
                  fill={COLORS[idx % COLORS.length]}
                  radius={[3, 3, 0, 0]}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {canPlot && chartMode === "line" && (
        <div className="mt-4 h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1c1c1c" />
              <XAxis dataKey={xKey} stroke="#71717a" fontSize={11} />
              <YAxis stroke="#71717a" fontSize={11} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#0a0a0a",
                  borderColor: "#262626",
                  borderRadius: "8px",
                  fontSize: "12px",
                }}
              />
              <Legend wrapperStyle={{ fontSize: "12px" }} />
              {yKeys.map((key, idx) => (
                <Line
                  key={key}
                  type="monotone"
                  dataKey={key}
                  stroke={COLORS[idx % COLORS.length]}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {canPlot && chartMode === "pie" && yKeys[0] && (
        <div className="mt-4 h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={chartData}
                dataKey={yKeys[0]}
                nameKey={xKey}
                cx="50%"
                cy="50%"
                outerRadius={85}
                label
              >
                {chartData.map((_, idx) => (
                  <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{
                  backgroundColor: "#0a0a0a",
                  borderColor: "#262626",
                  borderRadius: "8px",
                  fontSize: "12px",
                }}
              />
              <Legend wrapperStyle={{ fontSize: "12px" }} />
            </PieChart>
          </ResponsiveContainer>
        </div>
      )}

      {rows.length > 0 && (
        <div className="mt-4 overflow-x-auto max-h-56 rounded-md border border-[#1d1d1d]">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="bg-black text-zinc-500 sticky top-0 border-b border-[#1d1d1d]">
              <tr>
                {columns.map((col) => (
                  <th key={col} className="px-3 py-2 font-medium font-mono">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#181818]">
              {rows.slice(0, 20).map((row, idx) => (
                <tr key={idx} className="hover:bg-[#131313] transition-colors">
                  {columns.map((col) => (
                    <td
                      key={col}
                      className="px-3 py-1.5 text-zinc-200 whitespace-nowrap"
                    >
                      {String(row[col] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
