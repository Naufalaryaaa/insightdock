"use client";

import { useState } from "react";
import {
  Activity,
  Clock,
  Coins,
  Cpu,
  CheckCircle2,
  ShieldCheck,
  Play,
  Loader2,
  XCircle,
} from "lucide-react";
import {
  api,
  type EvalBenchmarkResult,
  type MetricsSummary,
} from "@/lib/api";

interface MetricsTabProps {
  metrics: MetricsSummary | null;
  token: string;
  workspaceId: string;
}

export function MetricsTab({ metrics, token, workspaceId }: MetricsTabProps) {
  const [runningEval, setRunningEval] = useState(false);
  const [evalResult, setEvalResult] = useState<EvalBenchmarkResult | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);

  const handleRunEval = async () => {
    if (runningEval) return;
    setRunningEval(true);
    setEvalError(null);
    try {
      const res = await api.runEvalBenchmark(token, workspaceId);
      setEvalResult(res);
    } catch (err) {
      setEvalError(
        err instanceof Error ? err.message : "Failed to run benchmark"
      );
    } finally {
      setRunningEval(false);
    }
  };

  if (!metrics) {
    return (
      <div className="p-8 text-center text-sm text-zinc-500">
        Loading AI telemetry metrics...
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6 overflow-y-auto h-full bg-black">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-white">
              AI Observability &amp; Cost Telemetry
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Live latency, token consumption, query routing distribution, and
              automated AI/security benchmark.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRunEval}
            disabled={runningEval}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#3b82f6] hover:bg-[#2563eb] px-3.5 py-2 text-xs font-medium text-white transition-colors disabled:opacity-60"
          >
            {runningEval ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {runningEval ? "Running Benchmark..." : "Run AI & Security Benchmark"}
          </button>
        </div>

        {/* Live AI Evaluation & Security Benchmark Panel */}
        {evalError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-4 text-xs text-rose-300 font-mono">
            {evalError}
          </div>
        )}

        {evalResult && (
          <div className="rounded-xl border border-[#222222] bg-[#080808] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1a1a1a] pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span className="text-sm font-semibold text-white">
                  Benchmark Suite Results
                </span>
                <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-xs text-emerald-300 tabular-nums">
                  {evalResult.passed}/{evalResult.total} Passed ({evalResult.score_pct}%)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-zinc-400 tabular-nums">
                {Object.entries(evalResult.categories).map(([cat, stats]) => (
                  <span
                    key={cat}
                    className="rounded border border-[#242424] bg-black px-2 py-0.5"
                  >
                    {cat}: {stats.passed}/{stats.total}
                  </span>
                ))}
                <span className="text-zinc-500">{evalResult.duration_ms} ms</span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="text-zinc-500 border-b border-[#1a1a1a] font-mono">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 font-medium">Category</th>
                    <th className="py-2 pr-3 font-medium">Test Case</th>
                    <th className="py-2 pr-3 font-medium">Detail</th>
                    <th className="py-2 font-medium text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#151515]">
                  {evalResult.cases.map((c) => (
                    <tr key={c.id} className="hover:bg-[#101010]">
                      <td className="py-2 pr-3">
                        {c.passed ? (
                          <span className="inline-flex items-center gap-1 font-mono text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            PASS
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-mono text-rose-400">
                            <XCircle className="h-3.5 w-3.5" />
                            FAIL
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-mono text-blue-400">
                        {c.category}
                      </td>
                      <td className="py-2 pr-3 text-zinc-200">{c.name}</td>
                      <td className="py-2 pr-3 text-zinc-500 max-w-md truncate" title={c.detail}>
                        {c.detail}
                      </td>
                      <td className="py-2 font-mono text-zinc-400 text-right whitespace-nowrap">
                        {c.latency_ms} ms
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Segmented Hairline KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#1b1b1b] rounded-xl border border-[#1f1f1f] bg-[#080808] overflow-hidden">
          <div className="p-4">
            <div className="flex items-center gap-2 text-xs text-zinc-500">
              <Activity className="h-3.5 w-3.5 text-zinc-400" />
              Total Queries
            </div>
            <div className="mt-2 text-2xl font-semibold text-white tabular-nums">
              {metrics.total_queries}
            </div>
          </div>
          <div className="p-4">
            <div className="flex items-center gap-2 text-xs text-zinc-500">
              <Clock className="h-3.5 w-3.5 text-blue-400" />
              Avg Latency
            </div>
            <div className="mt-2 text-2xl font-semibold text-white tabular-nums">
              {metrics.avg_latency_ms}{" "}
              <span className="text-xs font-mono text-zinc-500">ms</span>
            </div>
          </div>
          <div className="p-4">
            <div className="flex items-center gap-2 text-xs text-zinc-500">
              <Cpu className="h-3.5 w-3.5 text-zinc-400" />
              Total Tokens
            </div>
            <div className="mt-2 text-2xl font-semibold text-white tabular-nums">
              {metrics.total_tokens.toLocaleString()}
            </div>
          </div>
          <div className="p-4">
            <div className="flex items-center gap-2 text-xs text-zinc-500">
              <Coins className="h-3.5 w-3.5 text-emerald-400" />
              Est. Cost &amp; SQL Pass
            </div>
            <div className="mt-2 text-xl font-semibold text-white tabular-nums flex items-baseline gap-2 flex-wrap">
              <span>${metrics.total_cost_usd.toFixed(5)}</span>
              <span className="text-xs font-mono font-normal text-emerald-400">
                {metrics.sql_success_rate !== null
                  ? `${metrics.sql_success_rate}% SQL ok`
                  : "no SQL yet"}
              </span>
            </div>
          </div>
        </div>

        {/* Route Breakdown */}
        <div className="rounded-xl border border-[#1f1f1f] bg-[#080808] p-4">
          <h3 className="text-xs font-medium text-zinc-400 mb-3">
            Agentic Route Breakdown
          </h3>
          <div className="grid grid-cols-3 divide-x divide-[#1b1b1b] rounded-lg border border-[#1b1b1b] bg-black text-center">
            {(["rag_only", "sql_only", "hybrid"] as const).map((route) => (
              <div key={route} className="p-3.5">
                <div className="text-xs font-mono text-zinc-500">{route}</div>
                <div className="mt-1 text-xl font-semibold text-white tabular-nums">
                  {metrics.route_breakdown[route] || 0}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Recent Runs Table */}
        <div className="rounded-xl border border-[#1f1f1f] bg-[#080808] p-4">
          <h3 className="text-xs font-medium text-zinc-400 mb-3">
            Recent Runs
          </h3>
          {metrics.recent_runs.length === 0 ? (
            <p className="text-xs text-zinc-500">
              No queries recorded yet. Ask a question in the Copilot tab.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="text-zinc-500 border-b border-[#1c1c1c] font-mono">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Route</th>
                    <th className="py-2 pr-4 font-medium">Latency</th>
                    <th className="py-2 pr-4 font-medium">Tokens</th>
                    <th className="py-2 pr-4 font-medium">Cost</th>
                    <th className="py-2 pr-4 font-medium">SQL Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#161616]">
                  {metrics.recent_runs.map((run) => (
                    <tr
                      key={run.id}
                      className="hover:bg-[#111111] transition-colors"
                    >
                      <td className="py-2.5 pr-4 font-mono text-blue-400">
                        {run.route_taken}
                      </td>
                      <td className="py-2.5 pr-4 text-zinc-200">
                        {run.latency_ms} ms
                      </td>
                      <td className="py-2.5 pr-4 text-zinc-300">{run.tokens}</td>
                      <td className="py-2.5 pr-4 font-mono text-zinc-300">
                        ${run.cost_usd.toFixed(6)}
                      </td>
                      <td className="py-2.5 pr-4">
                        {run.sql_succeeded === null ? (
                          <span className="text-zinc-600">N/A</span>
                        ) : run.sql_succeeded ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            OK {run.sql_retried ? "(retried)" : ""}
                          </span>
                        ) : (
                          <span className="text-rose-400">Failed</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
