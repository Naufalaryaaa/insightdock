"use client";

import { useState } from "react";
import { BookOpen, X } from "lucide-react";
import type { CitationItem } from "@/lib/api";
import { MarkdownContent } from "@/components/MarkdownContent";

function stripMarkdownToPlain(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/[*#_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const UPPERCASE_WORDS = new Set(["ai", "hr", "sla", "sql", "mrr", "q1", "q2", "q3", "q4", "pdf", "csv", "url", "id", "roas", "kpi", "b2b", "saas", "anc", "ops"]);

export function formatFriendlyFilename(raw: string): {
  title: string;
  ext: string;
} {
  const parts = raw.split(".");
  const ext = parts.length > 1 ? (parts.pop() || "").toUpperCase() : "";
  const stem = parts.join(".") || raw;
  const words = stem
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((w) => {
      const lower = w.toLowerCase();
      if (UPPERCASE_WORDS.has(lower)) {
        if (lower === "saas") return "SaaS";
        return lower.toUpperCase();
      }
      if (lower === "and") return "&";
      return w.charAt(0).toUpperCase() + w.slice(1);
    });
  return { title: words.join(" "), ext };
}

export function CitationPanel({ citations }: { citations: CitationItem[] }) {
  const [expandedIndex, setExpandedIndex] = useState<number | null>(null);

  if (!citations || citations.length === 0) return null;

  const active =
    expandedIndex !== null
      ? citations.find((c) => c.index === expandedIndex) || null
      : null;

  return (
    <div className="pt-1 space-y-2.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-zinc-300">
          <BookOpen className="h-3.5 w-3.5 text-zinc-500" />
          <span>Sources</span>
          <span className="text-zinc-500 tabular-nums">{citations.length}</span>
        </span>
        <span className="text-[11px] text-zinc-500">
          · Original excerpts from your documents used for this answer
        </span>
      </div>

      {/* Horizontal Scannable Source Cards (Perplexity-style, zero nested boxes) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {citations.map((c) => {
          const isOpen = expandedIndex === c.index;
          const { title, ext } = formatFriendlyFilename(c.filename);
          const cleanSnippet = stripMarkdownToPlain(c.excerpt);

          return (
            <button
              key={`${c.document_id}-${c.index}`}
              type="button"
              title={`${c.filename} (Page ${c.page_number})`}
              onClick={() => setExpandedIndex(isOpen ? null : c.index)}
              className={`group text-left rounded-xl p-3 transition-all duration-150 border ${
                isOpen
                  ? "bg-[#121622] border-blue-500/40"
                  : "bg-[#0d0d10] border-white/[0.06] hover:bg-[#141418] hover:border-white/[0.14]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-medium tabular-nums ${
                      isOpen
                        ? "bg-blue-500 text-white"
                        : "bg-white/[0.08] text-zinc-300 group-hover:bg-blue-500/20 group-hover:text-blue-300"
                    }`}
                  >
                    {c.index}
                  </span>
                  <span className="truncate text-xs font-medium text-zinc-200 group-hover:text-white">
                    {title}
                  </span>
                </div>
                <span className="shrink-0 text-[10px] text-zinc-500 tabular-nums">
                  {ext ? `${ext} · ` : ""}p.{c.page_number}
                </span>
              </div>

              <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500 group-hover:text-zinc-400 line-clamp-2">
                {cleanSnippet}
              </p>
            </button>
          );
        })}
      </div>

      {/* Expanded Reading Excerpt */}
      {active && (
        <div className="rounded-xl border border-white/[0.08] bg-[#0c0c0f] p-4 space-y-3">
          <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-200">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-blue-500/20 text-[10px] font-medium text-blue-300 tabular-nums">
                  {active.index}
                </span>
                <span className="font-medium">
                  {formatFriendlyFilename(active.filename).title}
                </span>
                <span className="text-zinc-500">· Page {active.page_number}</span>
              </div>
              <p className="text-[11px] text-zinc-500">
                Quoted passage from your document matching citation [{active.index}] in the answer above
              </p>
            </div>
            <button
              type="button"
              onClick={() => setExpandedIndex(null)}
              aria-label="Close excerpt"
              className="rounded-md p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200 transition-colors shrink-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <MarkdownContent content={active.excerpt} compact />
        </div>
      )}
    </div>
  );
}
