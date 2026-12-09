"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Database,
  FileText,
  Loader2,
  Sparkles,
  Table2,
  Wand2,
  X,
} from "lucide-react";
import {
  api,
  type DatasetItem,
  type DocumentChunkPreview,
  type DocumentItem,
} from "@/lib/api";
import { MarkdownContent } from "@/components/MarkdownContent";

export type InspectedAsset =
  | { kind: "dataset"; item: DatasetItem }
  | { kind: "document"; item: DocumentItem };

interface AssetInspectorModalProps {
  asset: InspectedAsset | null;
  token: string;
  workspaceId: string;
  onClose: () => void;
  onQuickPrompt: (prompt: string) => void;
}

export function AssetInspectorModal({
  asset,
  token,
  workspaceId,
  onClose,
  onQuickPrompt,
}: AssetInspectorModalProps) {
  const [chunks, setChunks] = useState<DocumentChunkPreview[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);

  useEffect(() => {
    if (!asset || asset.kind !== "document") {
      setChunks([]);
      return;
    }
    if (asset.item.status !== "ready") {
      setChunks([]);
      return;
    }
    let active = true;
    setLoadingChunks(true);
    api
      .getDocumentChunks(token, workspaceId, asset.item.id)
      .then((data) => {
        if (active) setChunks(data);
      })
      .catch(() => {
        if (active) setChunks([]);
      })
      .finally(() => {
        if (active) setLoadingChunks(false);
      });
    return () => {
      active = false;
    };
  }, [asset, token, workspaceId]);

  useEffect(() => {
    if (!asset) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [asset, onClose]);

  if (!asset) return null;

  const totalCells =
    asset.kind === "dataset"
      ? Math.max(1, asset.item.row_count * asset.item.schema_json.length)
      : 1;
  const totalNulls =
    asset.kind === "dataset"
      ? asset.item.schema_json.reduce((acc, c) => acc + (c.null_count ?? 0), 0)
      : 0;
  const completenessPct = Math.round(((totalCells - totalNulls) / totalCells) * 1000) / 10;
  const autoCleanedCount =
    asset.kind === "dataset"
      ? asset.item.schema_json.filter((c) => Boolean(c.cleaned_note)).length
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[85vh] flex flex-col rounded-2xl border border-[#262626] bg-[#0a0a0a] shadow-[0_32px_90px_rgba(0,0,0,0.95)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-[#1c1c1c] px-5 py-3.5 bg-[#070707]">
          <div className="flex items-center gap-2.5 min-w-0">
            {asset.kind === "dataset" ? (
              <Database className="h-4 w-4 text-blue-400 shrink-0" />
            ) : (
              <FileText className="h-4 w-4 text-zinc-300 shrink-0" />
            )}
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-white truncate">
                {asset.kind === "dataset"
                  ? asset.item.name
                  : asset.item.filename}
              </h3>
              <p className="text-[11px] font-mono text-zinc-500 truncate tabular-nums">
                {asset.kind === "dataset"
                  ? `${asset.item.physical_table_name} · ${asset.item.row_count} rows · ${asset.item.schema_json.length} columns`
                  : `${asset.item.status} · ${asset.item.page_count} page(s) · ${asset.item.chunk_count} indexed chunks`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (asset.kind === "dataset") {
                  onQuickPrompt(
                    `Berikan ringkasan analitik utama dan visualisasi chart terbaik dari dataset ${asset.item.name}.`
                  );
                } else {
                  onQuickPrompt(
                    `Ringkas poin-poin terpenting dari dokumen ${asset.item.filename} lengkap dengan sitasinya.`
                  );
                }
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#3b82f6] hover:bg-[#2563eb] px-3 py-1.5 text-xs font-medium text-white transition-colors"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {asset.kind === "dataset" ? "Quick Analyze" : "Summarize"}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close inspector"
              className="rounded-md p-1.5 text-zinc-500 hover:bg-[#161616] hover:text-white transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {asset.kind === "dataset" ? (
            <>
              {/* Data Health Summary Bar */}
              <div className="grid grid-cols-3 divide-x divide-[#1b1b1b] rounded-xl border border-[#1f1f1f] bg-black text-xs tabular-nums">
                <div className="p-3">
                  <div className="text-[11px] text-zinc-500">Data Completeness</div>
                  <div className="mt-1 flex items-center gap-1.5 font-mono text-sm font-semibold text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {completenessPct}%
                  </div>
                </div>
                <div className="p-3">
                  <div className="text-[11px] text-zinc-500">Missing Values</div>
                  <div className="mt-1 font-mono text-sm font-semibold text-zinc-200">
                    {totalNulls} cells
                  </div>
                </div>
                <div className="p-3">
                  <div className="text-[11px] text-zinc-500">Auto-Cleaned Columns</div>
                  <div className="mt-1 flex items-center gap-1.5 font-mono text-sm font-semibold text-blue-400">
                    <Wand2 className="h-3.5 w-3.5" />
                    {autoCleanedCount} col{autoCleanedCount === 1 ? "" : "s"}
                  </div>
                </div>
              </div>

              {/* Column Schema & Statistical Profiling Table */}
              <div>
                <div className="text-xs font-medium text-zinc-400 mb-2.5 flex items-center gap-1.5">
                  <Table2 className="h-3.5 w-3.5 text-zinc-500" />
                  Schema &amp; Data Health Profiling ({asset.item.schema_json.length} columns)
                </div>
                <div className="overflow-x-auto rounded-lg border border-[#1e1e1e]">
                  <table className="w-full text-left text-xs tabular-nums">
                    <thead className="bg-black text-zinc-500 border-b border-[#1e1e1e] font-mono">
                      <tr>
                        <th className="px-3 py-2 font-medium">Column</th>
                        <th className="px-3 py-2 font-medium">PG Type</th>
                        <th className="px-3 py-2 font-medium">Unique</th>
                        <th className="px-3 py-2 font-medium">Nulls</th>
                        <th className="px-3 py-2 font-medium">Min / Avg / Max</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#161616]">
                      {asset.item.schema_json.map((col) => (
                        <tr key={col.name} className="hover:bg-[#121212]">
                          <td className="px-3 py-2 font-mono text-zinc-200">
                            <div>{col.name}</div>
                            {col.cleaned_note && (
                              <span className="mt-0.5 inline-block rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.2 text-[10px] text-emerald-300">
                                {col.cleaned_note}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <span className="rounded bg-[#141414] border border-[#242424] px-1.5 py-0.5 font-mono text-[10px] text-blue-400">
                              {col.type}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-mono text-zinc-300">
                            {col.unique_count ?? "—"}
                          </td>
                          <td className="px-3 py-2 font-mono text-zinc-400">
                            {col.null_count ?? 0}
                          </td>
                          <td className="px-3 py-2 font-mono text-zinc-400 whitespace-nowrap">
                            {col.min !== undefined
                              ? `${col.min.toLocaleString()} / ${col.mean?.toLocaleString()} / ${col.max?.toLocaleString()}`
                              : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Sample Rows Preview */}
              <div>
                <div className="text-xs font-medium text-zinc-400 mb-2.5">
                  Sample Rows ({asset.item.sample_rows_json.length} shown of{" "}
                  {asset.item.row_count})
                </div>
                {asset.item.sample_rows_json.length === 0 ? (
                  <p className="text-xs text-zinc-500">No sample rows stored.</p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-[#1e1e1e]">
                    <table className="w-full text-left text-xs tabular-nums">
                      <thead className="bg-black text-zinc-500 border-b border-[#1e1e1e] font-mono">
                        <tr>
                          {asset.item.schema_json.map((col) => (
                            <th
                              key={col.name}
                              className="px-3 py-2 font-medium whitespace-nowrap"
                            >
                              {col.name}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#161616]">
                        {asset.item.sample_rows_json.map((row, idx) => (
                          <tr key={idx} className="hover:bg-[#121212]">
                            {asset.item.schema_json.map((col) => (
                              <td
                                key={col.name}
                                className="px-3 py-2 text-zinc-200 whitespace-nowrap"
                              >
                                {String(row[col.name] ?? "—")}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div>
              <div className="text-xs font-medium text-zinc-400 mb-2.5">
                Indexed Document Chunks (Hybrid RAG Source)
              </div>
              {asset.item.status !== "ready" ? (
                <div className="rounded-lg border border-[#1f1f1f] bg-black p-4 text-xs text-zinc-400">
                  Document status is{" "}
                  <span className="font-mono text-zinc-200">
                    {asset.item.status}
                  </span>
                  {asset.item.error_message
                    ? `: ${asset.item.error_message}`
                    : ". Wait for indexing to complete."}
                </div>
              ) : loadingChunks ? (
                <div className="flex items-center gap-2 py-8 justify-center text-xs text-zinc-500">
                  <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
                  Loading extracted text chunks...
                </div>
              ) : chunks.length === 0 ? (
                <p className="text-xs text-zinc-500">No indexed chunks found.</p>
              ) : (
                <div className="space-y-2.5">
                  {chunks.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-lg border border-[#1e1e1e] bg-black p-3.5"
                    >
                      <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] text-zinc-500">
                        <span>Page {c.page_number}</span>
                        <span>Chunk #{c.chunk_index + 1}</span>
                      </div>
                      <MarkdownContent content={c.content} compact />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
