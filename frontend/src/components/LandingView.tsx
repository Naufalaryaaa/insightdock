"use client";

import { useRef, useState } from "react";
import {
  BarChart3,
  Database,
  FileText,
  Loader2,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { TiltCard3D } from "@/components/TiltCard3D";
import { BrandLogo } from "@/components/BrandLogo";

interface LandingViewProps {
  email: string;
  password: string;
  authLoading: boolean;
  authError: string | null;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onGuestLogin: () => void;
  onEmailAuth: (mode: "login" | "register") => void;
}

export function LandingView({
  email,
  password,
  authLoading,
  authError,
  onEmailChange,
  onPasswordChange,
  onGuestLogin,
  onEmailAuth,
}: LandingViewProps) {
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const spotlightRef = useRef<HTMLDivElement>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onEmailAuth(authMode);
  };

  const handlePagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = spotlightRef.current;
    if (!el) return;
    el.style.opacity = "1";
    el.style.background = `radial-gradient(640px circle at ${e.clientX}px ${e.clientY}px, rgba(59, 130, 246, 0.09), transparent 60%)`;
  };

  const handlePagePointerLeave = () => {
    if (spotlightRef.current) {
      spotlightRef.current.style.opacity = "0";
    }
  };

  return (
    <div
      onPointerMove={handlePagePointerMove}
      onPointerLeave={handlePagePointerLeave}
      className="min-h-screen bg-black text-zinc-100 flex flex-col relative overflow-x-hidden"
    >
      {/* Subtle Architectural Grid Background */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-obsidian-grid mask-radial-fade"
      />

      {/* Dynamic Pointer-Following Ambient Spotlight */}
      <div
        ref={spotlightRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 opacity-0 transition-opacity duration-500"
      />

      {/* Minimal Header */}
      <header className="relative z-10 border-b border-white/[0.06] bg-black/70 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <BrandLogo className="h-6 w-6 shrink-0" />
            <span className="text-sm font-semibold tracking-tight text-white">
              InsightDock AI
            </span>
          </div>

          <div className="flex items-center gap-3 text-xs text-zinc-500 font-mono">
            <span className="hidden sm:inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              RAG + Text-to-SQL Ready
            </span>
          </div>
        </div>
      </header>

      {/* Main Above-the-Fold Split Layout */}
      <main className="relative z-10 flex-1 flex items-center">
        <div className="mx-auto w-full max-w-6xl px-6 py-12 lg:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            {/* Left Column: Product Overview + Interactive 3D Query Flow Card */}
            <div className="lg:col-span-7 space-y-7">
              <div className="space-y-4">
                <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.04em] text-white leading-[1.08] text-balance">
                  Ask your documents and CSV tables in one place.
                </h1>
                <p className="max-w-xl text-sm sm:text-base text-zinc-400 leading-relaxed">
                  InsightDock combines Hybrid RAG document search with safe,
                  read-only Text-to-SQL analytics. Upload PDFs, Markdown reports,
                  or any CSV schema and get cited answers with charts.
                </p>
              </div>

              {/* 3D Interactive Multi-Layer Pipeline Showcase */}
              <TiltCard3D
                maxTilt={9}
                liftScale={1.018}
                glowColor="rgba(59, 130, 246, 0.18)"
                surfaceClassName="rounded-xl border border-[#222222] hover:border-[#343434] bg-[#080808]/95 shadow-[0_24px_70px_rgba(0,0,0,0.85)]"
              >
                <div className="flex items-center justify-between border-b border-[#181818] px-4 py-2.5 text-[11px] font-mono text-zinc-500">
                  <span>sample-run · hybrid-router</span>
                  <span className="text-emerald-400">AST verified · 1.8s</span>
                </div>

                <div className="p-4 space-y-3.5 text-xs preserve-3d">
                  <div className="flex items-start justify-between gap-4 depth-sm">
                    <div className="text-zinc-100 font-medium">
                      &ldquo;Why did Electronics revenue dip in November and how much was it?&rdquo;
                    </div>
                    <span className="shrink-0 rounded border border-blue-500/30 bg-blue-500/10 px-2 py-0.5 font-mono text-[10px] text-blue-300">
                      hybrid
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 preserve-3d">
                    <div className="rounded-lg border border-[#1f1f1f] bg-black/95 p-3 depth-md shadow-[0_12px_28px_rgba(0,0,0,0.65)]">
                      <div className="flex items-center gap-1.5 text-[11px] text-zinc-300 font-medium">
                        <FileText className="h-3.5 w-3.5 text-zinc-400" />
                        Document RAG
                      </div>
                      <p className="mt-1.5 text-[11px] text-zinc-400 leading-relaxed">
                        22-day Shenzhen chipset customs delay reduced stock below
                        20% safety levels{" "}
                        <span className="font-mono text-blue-400">[1]</span>.
                      </p>
                    </div>

                    <div className="rounded-lg border border-[#1f1f1f] bg-black/95 p-3 depth-lg shadow-[0_14px_32px_rgba(0,0,0,0.75)]">
                      <div className="flex items-center gap-1.5 text-[11px] text-zinc-300 font-medium">
                        <Database className="h-3.5 w-3.5 text-blue-400" />
                        Read-Only SQL
                      </div>
                      <div className="mt-1.5 flex items-baseline justify-between font-mono text-[11px] tabular-nums">
                        <span className="text-zinc-500">Oct → Nov</span>
                        <span className="text-white">$9,465 → $2,725</span>
                      </div>
                      <div className="mt-2 h-1.5 w-full rounded-full bg-[#161616] overflow-hidden flex gap-0.5">
                        <div className="h-full w-3/4 bg-blue-500 rounded-full" />
                        <div className="h-full w-1/4 bg-zinc-600 rounded-full" />
                      </div>
                    </div>
                  </div>
                </div>
              </TiltCard3D>

              {/* 4 Tactile 3D Capability Tiles */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <TiltCard3D
                  maxTilt={14}
                  liftScale={1.03}
                  glowColor="rgba(255, 255, 255, 0.12)"
                  surfaceClassName="rounded-lg border border-[#1d1d1d] hover:border-[#323232] bg-[#080808] px-3.5 py-3 shadow-[0_10px_25px_rgba(0,0,0,0.6)]"
                >
                  <div className="depth-sm">
                    <FileText className="h-4 w-4 text-zinc-300 mb-2" />
                    <div className="font-medium text-zinc-100">Hybrid RAG</div>
                    <div className="text-[11px] text-zinc-500">pgvector + FTS</div>
                  </div>
                </TiltCard3D>

                <TiltCard3D
                  maxTilt={14}
                  liftScale={1.03}
                  glowColor="rgba(59, 130, 246, 0.22)"
                  surfaceClassName="rounded-lg border border-[#1d1d1d] hover:border-blue-500/40 bg-[#080808] px-3.5 py-3 shadow-[0_10px_25px_rgba(0,0,0,0.6)]"
                >
                  <div className="depth-sm">
                    <Database className="h-4 w-4 text-blue-400 mb-2" />
                    <div className="font-medium text-zinc-100">Any CSV</div>
                    <div className="text-[11px] text-zinc-500">Auto SQL schema</div>
                  </div>
                </TiltCard3D>

                <TiltCard3D
                  maxTilt={14}
                  liftScale={1.03}
                  glowColor="rgba(34, 197, 94, 0.18)"
                  surfaceClassName="rounded-lg border border-[#1d1d1d] hover:border-emerald-500/40 bg-[#080808] px-3.5 py-3 shadow-[0_10px_25px_rgba(0,0,0,0.6)]"
                >
                  <div className="depth-sm">
                    <ShieldCheck className="h-4 w-4 text-emerald-400 mb-2" />
                    <div className="font-medium text-zinc-100">SQL Guardrail</div>
                    <div className="text-[11px] text-zinc-500">SELECT-only AST</div>
                  </div>
                </TiltCard3D>

                <TiltCard3D
                  maxTilt={14}
                  liftScale={1.03}
                  glowColor="rgba(255, 255, 255, 0.12)"
                  surfaceClassName="rounded-lg border border-[#1d1d1d] hover:border-[#323232] bg-[#080808] px-3.5 py-3 shadow-[0_10px_25px_rgba(0,0,0,0.6)]"
                >
                  <div className="depth-sm">
                    <BarChart3 className="h-4 w-4 text-zinc-300 mb-2" />
                    <div className="font-medium text-zinc-100">Auto Charts</div>
                    <div className="text-[11px] text-zinc-500">Recharts + CSV</div>
                  </div>
                </TiltCard3D>
              </div>
            </div>

            {/* Right Column: Subtle 3D Obsidian Sign-In / Guest Access Card */}
            <div className="lg:col-span-5">
              <TiltCard3D
                maxTilt={4.5}
                liftScale={1.01}
                glowColor="rgba(59, 130, 246, 0.14)"
                surfaceClassName="rounded-2xl border border-[#242424] hover:border-[#333333] bg-[#090909]/95 p-6 sm:p-7 shadow-[0_28px_75px_rgba(0,0,0,0.9)]"
              >
                <div className="space-y-1 depth-sm">
                  <h2 className="text-lg font-semibold tracking-tight text-white">
                    Open your workspace
                  </h2>
                  <p className="text-xs text-zinc-500">
                    Try instantly in guest mode or sign in to keep your files.
                  </p>
                </div>

                {/* Primary Instant Guest Demo Button */}
                <button
                  type="button"
                  onClick={onGuestLogin}
                  disabled={authLoading}
                  className="mt-5 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#3b82f6] hover:bg-[#2563eb] active:scale-[0.985] py-2.5 px-4 text-sm font-medium text-white transition-all duration-150 shadow-[0_1px_0_0_rgba(255,255,255,0.2)_inset,0_8px_24px_rgba(59,130,246,0.28)] disabled:opacity-60"
                >
                  {authLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Zap className="h-4 w-4" />
                  )}
                  Continue with Guest Demo
                </button>

                <div className="my-5 flex items-center gap-3 text-[11px] text-zinc-600">
                  <div className="h-px flex-1 bg-[#1c1c1c]" />
                  <span>or use your account</span>
                  <div className="h-px flex-1 bg-[#1c1c1c]" />
                </div>

                {/* Mode Switcher Tabs */}
                <div className="grid grid-cols-2 rounded-lg border border-[#1e1e1e] bg-black p-1 text-xs mb-4">
                  <button
                    type="button"
                    onClick={() => setAuthMode("login")}
                    className={`rounded-md py-1.5 font-medium transition-colors ${
                      authMode === "login"
                        ? "bg-[#161616] text-white"
                        : "text-zinc-500 hover:text-zinc-300"
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthMode("register")}
                    className={`rounded-md py-1.5 font-medium transition-colors ${
                      authMode === "register"
                        ? "bg-[#161616] text-white"
                        : "text-zinc-500 hover:text-zinc-300"
                    }`}
                  >
                    Create Account
                  </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="auth-email"
                      className="block text-xs text-zinc-400 mb-1.5"
                    >
                      Email
                    </label>
                    <input
                      id="auth-email"
                      type="email"
                      required
                      placeholder="you@company.com"
                      value={email}
                      onChange={(e) => onEmailChange(e.target.value)}
                      className="w-full rounded-lg border border-[#242424] bg-black px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 focus:border-[#3b82f6] focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="auth-password"
                      className="block text-xs text-zinc-400 mb-1.5"
                    >
                      Password
                    </label>
                    <input
                      id="auth-password"
                      type="password"
                      required
                      minLength={6}
                      placeholder="Minimum 6 characters"
                      value={password}
                      onChange={(e) => onPasswordChange(e.target.value)}
                      className="w-full rounded-lg border border-[#242424] bg-black px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 focus:border-[#3b82f6] focus:outline-none transition-colors"
                    />
                  </div>

                  {authError && (
                    <p className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">
                      {authError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full rounded-lg border border-[#2c2c2c] bg-white hover:bg-zinc-200 active:scale-[0.985] py-2.5 text-sm font-medium text-black transition-all duration-150 disabled:opacity-60"
                  >
                    {authMode === "login" ? "Sign In" : "Create Account"}
                  </button>
                </form>
              </TiltCard3D>
            </div>
          </div>
        </div>
      </main>

      {/* Minimal Footer */}
      <footer className="relative z-10 border-t border-[#141414] py-4">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 text-[11px] text-zinc-600 font-mono">
          <span>InsightDock AI</span>
          <span>PostgreSQL pgvector · Redis ARQ · Gemini</span>
        </div>
      </footer>
    </div>
  );
}
