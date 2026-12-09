"use client";

import { Download, LayoutDashboard, PinOff } from "lucide-react";
import type { PinnedWidget } from "@/lib/api";
import { SqlArtifactCard } from "@/components/SqlArtifactCard";

interface DashboardTabProps {
  widgets: PinnedWidget[];
  workspaceName: string;
  onUnpin: (id: string) => void;
}

function downloadMarkdown(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function DashboardTab({
  widgets,
  workspaceName,
  onUnpin,
}: DashboardTabProps) {
  const handleExportDashboard = () => {
    const sections = widgets.map((w, idx) => {
      const cols = w.artifact.columns;
      const previewRows = w.artifact.rows.slice(0, 15);
      const header = cols.length > 0 ? `| ${cols.join(" | ")} |` : "";
      const sep = cols.length > 0 ? `| ${cols.map(() => "---").join(" | ")} |` : "";
      const body = previewRows
        .map((r) => `| ${cols.map((c) => String(r[c] ?? "")).join(" | ")} |`)
        .join("\n");

      return [
        `## ${idx + 1}. ${w.artifact.chart.title}`,
        `> Prompt: ${w.question}`,
        "",
        "```sql",
        w.artifact.sql,
        "```",
        "",
        cols.length > 0 ? `${header}\n${sep}\n${body}` : "_No rows returned._",
      ].join("\n");
    });

    const md = [
      `# ${workspaceName} — Pinned Analytics Dashboard`,
      `_Exported on ${new Date().toLocaleString()}_`,
      "",
      ...sections,
    ].join("\n\n");

    downloadMarkdown(
      `${workspaceName.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_dashboard.md`,
      md
    );
  };

  if (widgets.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-8 bg-black">
        <div className="max-w-md text-center space-y-3 rounded-2xl border border-[#1f1f1f] bg-[#080808] p-8">
          <div className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#242424] bg-black text-zinc-400">
            <LayoutDashboard className="h-5 w-5" />
          </div>
          <h2 className="text-base font-semibold text-white">
            No pinned charts yet
          </h2>
          <p className="text-xs text-zinc-500 leading-relaxed">
            Run any SQL or Hybrid query in the Copilot tab, then click{" "}
            <span className="font-mono text-zinc-300">Pin</span> on the chart
            card to build your live mini BI dashboard here.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 bg-black">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-white">
              Pinned BI Dashboard
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5 tabular-nums">
              {widgets.length} pinned widget{widgets.length === 1 ? "" : "s"} in{" "}
              {workspaceName}
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportDashboard}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#262626] bg-[#111111] hover:bg-[#1a1a1a] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors"
          >
            <Download className="h-3.5 w-3.5 text-blue-400" />
            Export Dashboard (.md)
          </button>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {widgets.map((widget) => (
            <div
              key={widget.id}
              className="rounded-xl border border-[#1f1f1f] bg-[#080808] p-4 flex flex-col"
            >
              <div className="flex items-start justify-between gap-3 mb-1">
                <p className="text-xs text-zinc-400 line-clamp-2">
                  {widget.question}
                </p>
                <button
                  type="button"
                  onClick={() => onUnpin(widget.id)}
                  title="Unpin widget"
                  className="shrink-0 rounded-md p-1 text-zinc-500 hover:bg-[#161616] hover:text-rose-400 transition-colors"
                >
                  <PinOff className="h-3.5 w-3.5" />
                </button>
              </div>
              <SqlArtifactCard artifact={widget.artifact} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
