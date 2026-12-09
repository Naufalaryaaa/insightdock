"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Upload,
  FileText,
  Database,
  BarChart3,
  MessageSquare,
  Trash2,
  Loader2,
  LogOut,
  Wand2,
  RefreshCw,
  ChevronRight,
  Plus,
  LayoutDashboard,
  Download,
  History,
  Check,
  X,
  Link2,
  ArrowLeftRight,
  Copy,
  ChevronDown,
  PanelLeft,
} from "lucide-react";
import {
  api,
  streamWorkspaceChat,
  type ChatSessionItem,
  type CitationItem,
  type DatasetItem,
  type DocumentItem,
  type MetricsSummary,
  type PinnedWidget,
  type SqlArtifact,
  type User,
  type Workspace,
} from "@/lib/api";
import { SqlArtifactCard } from "@/components/SqlArtifactCard";
import {
  CitationPanel,
  formatFriendlyFilename,
} from "@/components/CitationPanel";
import { MetricsTab } from "@/components/MetricsTab";
import { DashboardTab } from "@/components/DashboardTab";
import { MarkdownContent } from "@/components/MarkdownContent";
import { LandingView } from "@/components/LandingView";
import { TiltCard3D } from "@/components/TiltCard3D";
import {
  AssetInspectorModal,
  type InspectedAsset,
} from "@/components/AssetInspectorModal";
import { CompareDocsModal } from "@/components/CompareDocsModal";
import { BrandLogo } from "@/components/BrandLogo";

interface ChatMessageUI {
  id: string;
  role: "user" | "assistant";
  content: string;
  route?: string;
  routeReason?: string;
  statusText?: string;
  citations?: CitationItem[];
  sqlArtifact?: SqlArtifact;
  followups?: string[];
  meta?: { latency_ms?: number; tokens?: number; cost_usd?: number };
}

const SAMPLE_PROMPTS = [
  {
    tag: "Sales Chart",
    text: "Bandingkan total revenue per bulan dan kategori dari data sales, tampilkan bar chart.",
  },
  {
    tag: "Root Cause · Retail",
    text: "Kenapa penjualan kategori Electronics turun di November 2026 dan apa rencana perbaikannya?",
  },
  {
    tag: "SaaS · PDF + CSV",
    text: "Berapa total MRR aktif per plan tier SaaS, kenapa pelanggan Pro churn, dan berapa jaminan SLA uptime Enterprise?",
  },
  {
    tag: "HR Policy & Bonus",
    text: "Siapa karyawan yang eligible bonus dengan performance score tertinggi, kenapa Siti Rahma tidak eligible, dan berapa tunjangan remote work?",
  },
  {
    tag: "Marketing ROAS",
    text: "Hitung ROAS (attributed revenue / spend) per channel marketing dan jelaskan kenapa konversi LinkedIn Ads turun di November.",
  },
];

function formatFriendlyRoute(route?: string): {
  label: string;
  dotClass: string;
} {
  if (route === "hybrid") {
    return { label: "Docs + Data", dotClass: "bg-blue-400" };
  }
  if (route === "sql_only") {
    return { label: "SQL Analysis", dotClass: "bg-emerald-400" };
  }
  if (route === "rag_only") {
    return { label: "Documents", dotClass: "bg-amber-400" };
  }
  return { label: route || "Assistant", dotClass: "bg-zinc-400" };
}

type DemoPack = "all" | "retail" | "saas" | "hr" | "marketing";

const TOKEN_STORAGE_KEY = "insightdock_token";
const WS_STORAGE_KEY = "insightdock_active_ws";
const PINS_STORAGE_KEY = "insightdock_pinned_widgets";

function getFileExtBadge(filename: string): {
  label: string;
  className: string;
} {
  const ext = filename.split(".").pop()?.toLowerCase() || "file";
  if (ext === "pdf") {
    return {
      label: "PDF",
      className: "border-rose-500/30 bg-rose-500/10 text-rose-300",
    };
  }
  if (ext === "md") {
    return {
      label: "MD",
      className: "border-blue-500/30 bg-blue-500/10 text-blue-300",
    };
  }
  if (ext === "txt") {
    return {
      label: "TXT",
      className: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    };
  }
  if (ext === "docx") {
    return {
      label: "DOCX",
      className: "border-violet-500/30 bg-violet-500/10 text-violet-300",
    };
  }
  if (ext === "url") {
    return {
      label: "URL",
      className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    };
  }
  return {
    label: ext.toUpperCase(),
    className: "border-zinc-700 bg-zinc-900 text-zinc-400",
  };
}

function exportAnswerMarkdown(question: string, msg: ChatMessageUI) {
  const parts: string[] = [
    `# InsightDock AI — Analysis Report`,
    `_Exported on ${new Date().toLocaleString()}_`,
    "",
    `## Question`,
    question || "(Follow-up query)",
    "",
    `## Answer`,
    msg.content,
  ];

  if (msg.sqlArtifact && !msg.sqlArtifact.error) {
    parts.push("", `## Validated SQL (${msg.sqlArtifact.chart.title})`, "```sql", msg.sqlArtifact.sql, "```");
    if (msg.sqlArtifact.columns.length > 0 && msg.sqlArtifact.rows.length > 0) {
      const cols = msg.sqlArtifact.columns;
      parts.push(
        "",
        `| ${cols.join(" | ")} |`,
        `| ${cols.map(() => "---").join(" | ")} |`,
        ...msg.sqlArtifact.rows
          .slice(0, 20)
          .map((r) => `| ${cols.map((c) => String(r[c] ?? "")).join(" | ")} |`)
      );
    }
  }

  if (msg.citations && msg.citations.length > 0) {
    parts.push("", "## Grounded Citations");
    for (const c of msg.citations) {
      parts.push(`- **[${c.index}] ${c.filename}** (Page ${c.page_number}, RRF ${c.score}): ${c.excerpt.replace(/\n+/g, " ")}`);
    }
  }

  const blob = new Blob([parts.join("\n")], {
    type: "text/markdown;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `insightdock_report_${Date.now()}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function HomePage() {
  const [bootstrapping, setBootstrapping] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWsId, setActiveWsId] = useState<string | null>(null);
  const [creatingWs, setCreatingWs] = useState(false);
  const [newWsName, setNewWsName] = useState("");
  const [savingWs, setSavingWs] = useState(false);

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [sessions, setSessions] = useState<ChatSessionItem[]>([]);
  const [metrics, setMetrics] = useState<MetricsSummary | null>(null);
  const [pinnedWidgets, setPinnedWidgets] = useState<PinnedWidget[]>([]);

  const [activeTab, setActiveTab] = useState<"chat" | "dashboard" | "metrics">(
    "chat"
  );
  const [messages, setMessages] = useState<ChatMessageUI[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [loadingSession, setLoadingSession] = useState(false);
  const [input, setInput] = useState("");
  const [forceRoute, setForceRoute] = useState<
    "auto" | "rag_only" | "sql_only" | "hybrid"
  >("auto");
  const [streaming, setStreaming] = useState(false);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [demoPack, setDemoPack] = useState<DemoPack>("all");
  const [inspectedAsset, setInspectedAsset] = useState<InspectedAsset | null>(
    null
  );
  const [showUrlImport, setShowUrlImport] = useState(false);
  const [importUrl, setImportUrl] = useState("");
  const [importingUrl, setImportingUrl] = useState(false);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [expandedTraceId, setExpandedTraceId] = useState<string | null>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const docInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Load persisted pinned widgets from localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PINS_STORAGE_KEY);
      if (raw) setPinnedWidgets(JSON.parse(raw) as PinnedWidget[]);
    } catch {
      // ignore corrupted storage
    }
  }, []);

  const persistPins = (next: PinnedWidget[]) => {
    setPinnedWidgets(next);
    try {
      localStorage.setItem(PINS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota
    }
  };

  const refreshAssets = async (tok: string, wsId: string) => {
    const [docs, ds] = await Promise.all([
      api.listDocuments(tok, wsId),
      api.listDatasets(tok, wsId),
    ]);
    setDocuments(docs);
    setDatasets(ds);
  };

  const refreshSessions = async (tok: string, wsId: string) => {
    const list = await api.listSessions(tok, wsId);
    setSessions(list);
  };

  const refreshMetrics = async (tok: string, wsId: string) => {
    const m = await api.getMetrics(tok, wsId);
    setMetrics(m);
  };

  const bootstrapSession = async (
    accessToken: string,
    loggedUser: User,
    preferredWsId?: string | null
  ) => {
    setToken(accessToken);
    setUser(loggedUser);
    try {
      localStorage.setItem(TOKEN_STORAGE_KEY, accessToken);
    } catch {
      // ignore
    }
    const wsList = await api.listWorkspaces(accessToken);
    setWorkspaces(wsList);
    if (wsList.length > 0) {
      const matched = preferredWsId
        ? wsList.find((w) => w.id === preferredWsId)
        : undefined;
      const chosenId = matched ? matched.id : wsList[0].id;
      setActiveWsId(chosenId);
      try {
        localStorage.setItem(WS_STORAGE_KEY, chosenId);
      } catch {
        // ignore
      }
    }
  };

  // Auto-restore login session on mount
  useEffect(() => {
    let active = true;
    const savedToken =
      typeof window !== "undefined"
        ? localStorage.getItem(TOKEN_STORAGE_KEY)
        : null;
    const savedWs =
      typeof window !== "undefined"
        ? localStorage.getItem(WS_STORAGE_KEY)
        : null;

    if (!savedToken) {
      setBootstrapping(false);
      return;
    }

    api
      .me(savedToken)
      .then((meUser) => {
        if (!active) return;
        return bootstrapSession(savedToken, meUser, savedWs);
      })
      .catch(() => {
        try {
          localStorage.removeItem(TOKEN_STORAGE_KEY);
          localStorage.removeItem(WS_STORAGE_KEY);
        } catch {
          // ignore
        }
      })
      .finally(() => {
        if (active) setBootstrapping(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!token || !activeWsId) return;
    refreshAssets(token, activeWsId).catch(console.error);
    refreshSessions(token, activeWsId).catch(console.error);
    if (activeTab === "metrics") {
      refreshMetrics(token, activeWsId).catch(console.error);
    }
  }, [token, activeWsId, activeTab]);

  // Poll while any document is still queued/processing
  useEffect(() => {
    if (!token || !activeWsId) return;
    const hasPending = documents.some(
      (d) => d.status === "queued" || d.status === "processing"
    );
    if (!hasPending) return;
    const timer = setInterval(() => {
      refreshAssets(token, activeWsId).catch(console.error);
    }, 2500);
    return () => clearInterval(timer);
  }, [token, activeWsId, documents]);

  const handleSignOut = () => {
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      localStorage.removeItem(WS_STORAGE_KEY);
    } catch {
      // ignore
    }
    setToken(null);
    setUser(null);
    setMessages([]);
    setSessions([]);
    setSessionId(null);
    setActiveWsId(null);
  };

  const handleGuestLogin = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await api.guestLogin();
      await bootstrapSession(res.access_token, res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Guest login failed");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleEmailAuth = async (mode: "login" | "register") => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res =
        mode === "login"
          ? await api.login(email, password)
          : await api.register(email, password, email.split("@")[0]);
      await bootstrapSession(res.access_token, res.user);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : "Authentication failed"
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleCreateWorkspace = async () => {
    const trimmed = newWsName.trim();
    if (!trimmed || !token || savingWs) return;
    setSavingWs(true);
    try {
      const ws = await api.createWorkspace(token, trimmed);
      setWorkspaces((prev) => [ws, ...prev]);
      setActiveWsId(ws.id);
      try {
        localStorage.setItem(WS_STORAGE_KEY, ws.id);
      } catch {
        // ignore
      }
      setMessages([]);
      setSessionId(null);
      setNewWsName("");
      setCreatingWs(false);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to create workspace");
    } finally {
      setSavingWs(false);
    }
  };

  const handleOpenSession = async (targetSessionId: string) => {
    if (!token || !activeWsId || streaming) return;
    setLoadingSession(true);
    setActiveTab("chat");
    try {
      const records = await api.getSessionMessages(
        token,
        activeWsId,
        targetSessionId
      );
      setSessionId(targetSessionId);
      setMessages(
        records.map((r) => ({
          id: r.id,
          role: r.role,
          content: r.content,
          citations: r.citations_json || undefined,
          sqlArtifact: r.sql_artifact_json || undefined,
        }))
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to load chat session");
    } finally {
      setLoadingSession(false);
    }
  };

  const handleDeleteSession = async (targetSessionId: string) => {
    if (!token || !activeWsId) return;
    try {
      await api.deleteSession(token, activeWsId, targetSessionId);
      setSessions((prev) => prev.filter((s) => s.id !== targetSessionId));
      if (sessionId === targetSessionId) {
        setSessionId(null);
        setMessages([]);
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to delete session");
    }
  };

  const handleNewChat = () => {
    setSessionId(null);
    setMessages([]);
    setActiveTab("chat");
  };

  const handleSeedDemo = async () => {
    if (!token || !activeWsId) return;
    setSeeding(true);
    try {
      await api.seedDemo(token, activeWsId, demoPack);
      await refreshAssets(token, activeWsId);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to load demo data");
    } finally {
      setSeeding(false);
    }
  };

  const handleUploadDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token || !activeWsId) return;
    setUploadingDoc(true);
    try {
      await api.uploadDocument(token, activeWsId, file);
      await refreshAssets(token, activeWsId);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploadingDoc(false);
      e.target.value = "";
    }
  };

  const handleImportUrl = async () => {
    const trimmed = importUrl.trim();
    if (!trimmed || !token || !activeWsId || importingUrl) return;
    setImportingUrl(true);
    try {
      await api.importDocumentFromUrl(token, activeWsId, trimmed);
      await refreshAssets(token, activeWsId);
      setImportUrl("");
      setShowUrlImport(false);
    } catch (err) {
      alert(err instanceof Error ? err.message : "URL import failed");
    } finally {
      setImportingUrl(false);
    }
  };

  const handleUploadCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token || !activeWsId) return;
    setUploadingCsv(true);
    try {
      await api.uploadDataset(token, activeWsId, file);
      await refreshAssets(token, activeWsId);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Dataset upload failed");
    } finally {
      setUploadingCsv(false);
      e.target.value = "";
    }
  };

  const handleTogglePin = (question: string, artifact: SqlArtifact) => {
    if (!activeWsId) return;
    const existing = pinnedWidgets.find(
      (w) => w.workspaceId === activeWsId && w.artifact.sql === artifact.sql
    );
    if (existing) {
      persistPins(pinnedWidgets.filter((w) => w.id !== existing.id));
    } else {
      const next: PinnedWidget = {
        id: `pin-${Date.now()}`,
        workspaceId: activeWsId,
        question,
        pinnedAt: new Date().toISOString(),
        artifact,
      };
      persistPins([next, ...pinnedWidgets]);
    }
  };

  const handleSend = async (promptOverride?: string) => {
    const text = (promptOverride ?? input).trim();
    if (!text || !token || !activeWsId || streaming) return;

    setActiveTab("chat");
    setInput("");
    setStreaming(true);

    const userMsgId = `u-${Date.now()}`;
    const assistantMsgId = `a-${Date.now()}`;

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", content: text },
      {
        id: assistantMsgId,
        role: "assistant",
        content: "",
        statusText: "Routing query across workspace assets...",
      },
    ]);

    try {
      await streamWorkspaceChat(
        token,
        activeWsId,
        { message: text, session_id: sessionId, force_route: forceRoute },
        (ev) => {
          if (ev.type === "session" && ev.session_id) {
            setSessionId(ev.session_id);
          } else if (ev.type === "status") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, statusText: ev.message } : m
              )
            );
          } else if (ev.type === "route") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, route: ev.route, routeReason: ev.reason }
                  : m
              )
            );
          } else if (ev.type === "citations" && ev.citations) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, citations: ev.citations } : m
              )
            );
          } else if (ev.type === "sql_artifact" && ev.artifact) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, sqlArtifact: ev.artifact }
                  : m
              )
            );
          } else if (ev.type === "token" && ev.text) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      statusText: undefined,
                      content: m.content + ev.text,
                    }
                  : m
              )
            );
          } else if (ev.type === "followups" && ev.questions) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, followups: ev.questions }
                  : m
              )
            );
          } else if (ev.type === "done") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      statusText: undefined,
                      meta: {
                        latency_ms: ev.latency_ms,
                        tokens: ev.tokens,
                        cost_usd: ev.cost_usd,
                      },
                    }
                  : m
              )
            );
          }
        }
      );
      refreshSessions(token, activeWsId).catch(console.error);
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                statusText: undefined,
                content: `Error: ${err instanceof Error ? err.message : "Failed to stream response"}`,
              }
            : m
        )
      );
    } finally {
      setStreaming(false);
    }
  };

  const handleCopyMessage = async (msgId: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMsgId(msgId);
      setTimeout(() => {
        setCopiedMsgId((curr) => (curr === msgId ? null : curr));
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  if (bootstrapping) {
    return (
      <main className="min-h-screen bg-black flex items-center justify-center text-zinc-400 text-xs font-mono gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
        Restoring workspace...
      </main>
    );
  }

  if (!token || !user) {
    return (
      <LandingView
        email={email}
        password={password}
        authLoading={authLoading}
        authError={authError}
        onEmailChange={setEmail}
        onPasswordChange={setPassword}
        onGuestLogin={handleGuestLogin}
        onEmailAuth={handleEmailAuth}
      />
    );
  }

  const activeWorkspace = workspaces.find((w) => w.id === activeWsId);
  const wsPins = pinnedWidgets.filter((w) => w.workspaceId === activeWsId);

  return (
    <div className="h-[100dvh] flex overflow-hidden bg-[#060608] text-zinc-100 relative">
      {/* Mobile Sidebar Backdrop */}
      {mobileSidebarOpen && (
        <button
          type="button"
          aria-label="Close sidebar"
          onClick={() => setMobileSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-black/65 backdrop-blur-[2px] md:hidden"
        />
      )}

      {/* Left Sidebar: Slide-over Drawer on Mobile, Docked Rail on Desktop */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[280px] max-w-[85vw] md:static md:z-auto md:w-[272px] shrink-0 border-r border-white/[0.07] bg-[#0a0a0d] flex flex-col transform transition-transform duration-200 ease-out md:translate-x-0 ${
          mobileSidebarOpen
            ? "translate-x-0 shadow-2xl shadow-black/80"
            : "-translate-x-full pointer-events-none md:pointer-events-auto"
        }`}
      >
        <div className="h-[52px] px-4 border-b border-white/[0.06] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <BrandLogo className="h-6 w-6 shrink-0" />
            <span className="text-sm font-semibold tracking-tight text-white">
              InsightDock
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={handleSignOut}
              title="Sign out"
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(false)}
              title="Close sidebar"
              className="md:hidden rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-white transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-3.5 border-b border-white/[0.06] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-zinc-500">
              Workspace
            </span>
            <button
              type="button"
              onClick={() => setCreatingWs((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/[0.05] hover:text-white transition-colors"
            >
              {creatingWs ? (
                <X className="h-3 w-3" />
              ) : (
                <Plus className="h-3 w-3" />
              )}
              {creatingWs ? "Cancel" : "New"}
            </button>
          </div>

          {creatingWs ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCreateWorkspace();
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                autoFocus
                placeholder="Workspace name..."
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
                className="flex-1 min-w-0 rounded-lg border border-white/[0.12] bg-[#060608] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-blue-500/60 focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingWs || !newWsName.trim()}
                className="rounded-lg bg-blue-500 hover:bg-blue-400 p-1.5 text-white disabled:opacity-50 transition-colors"
              >
                {savingWs ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
              </button>
            </form>
          ) : (
            <select
              value={activeWsId || ""}
              onChange={(e) => {
                const nextId = e.target.value;
                setActiveWsId(nextId);
                try {
                  localStorage.setItem(WS_STORAGE_KEY, nextId);
                } catch {
                  // ignore
                }
                setMessages([]);
                setSessionId(null);
              }}
              className="w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 focus:border-blue-500/50 focus:outline-none transition-colors"
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id} className="bg-[#0e0e12]">
                  {ws.name}
                </option>
              ))}
            </select>
          )}

          <div className="pt-0.5 space-y-1.5">
            <select
              aria-label="Select demo dataset pack"
              value={demoPack}
              onChange={(e) => setDemoPack(e.target.value as DemoPack)}
              className="w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-300 focus:border-blue-500/50 focus:outline-none transition-colors"
            >
              <option value="all" className="bg-[#0e0e12]">
                All Demo Packs (4 Docs + 4 Datasets)
              </option>
              <option value="retail" className="bg-[#0e0e12]">
                Retail E-Commerce (MD + CSV)
              </option>
              <option value="saas" className="bg-[#0e0e12]">
                B2B SaaS (PDF + CSV)
              </option>
              <option value="hr" className="bg-[#0e0e12]">
                HR Performance (TXT + CSV)
              </option>
              <option value="marketing" className="bg-[#0e0e12]">
                Growth Marketing (MD + TSV)
              </option>
            </select>
            <button
              onClick={async () => {
                await handleSeedDemo();
                setMobileSidebarOpen(false);
              }}
              disabled={seeding}
              className="w-full rounded-lg border border-blue-500/20 bg-blue-500/[0.08] hover:bg-blue-500/[0.15] hover:border-blue-500/35 text-blue-200 py-1.5 px-3 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
            >
              {seeding ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
              ) : (
                <Wand2 className="h-3.5 w-3.5 text-blue-400" />
              )}
              {seeding ? "Loading demo..." : "Load Demo Pack"}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
          {/* Chat History Section */}
          <div>
            <div className="flex items-center justify-between px-1 mb-1.5">
              <span className="text-[11px] font-medium text-zinc-500 flex items-center gap-1.5">
                <History className="h-3 w-3 text-zinc-500" />
                Recent Chats
              </span>
              <button
                type="button"
                onClick={() => {
                  handleNewChat();
                  setMobileSidebarOpen(false);
                }}
                className="rounded-md px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 inline-flex items-center gap-1 transition-colors"
              >
                <Plus className="h-3 w-3" />
                New
              </button>
            </div>

            {sessions.length === 0 ? (
              <p className="px-2 py-1.5 text-[11px] text-zinc-600">
                No conversations yet.
              </p>
            ) : (
              <ul className="space-y-0.5 max-h-36 overflow-y-auto">
                {sessions.slice(0, 12).map((s) => {
                  const isActive = s.id === sessionId;
                  return (
                    <li
                      key={s.id}
                      className={`group rounded-lg px-2 py-1.5 text-xs flex items-center justify-between gap-2 transition-colors ${
                        isActive
                          ? "bg-white/[0.08] text-white font-medium"
                          : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          handleOpenSession(s.id);
                          setMobileSidebarOpen(false);
                        }}
                        className="min-w-0 flex-1 text-left truncate"
                      >
                        {s.title}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSession(s.id)}
                        title="Delete chat"
                        className="text-zinc-600 opacity-0 group-hover:opacity-100 hover:text-rose-400 transition-all shrink-0"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Documents Section */}
          <div>
            <div className="flex items-center justify-between gap-1 px-1 mb-1.5">
              <span className="text-[11px] font-medium text-zinc-500 flex items-center gap-1.5">
                <FileText className="h-3 w-3 text-zinc-500" />
                Documents
              </span>
              <div className="flex items-center gap-0.5">
                {documents.filter((d) => d.status === "ready").length >= 2 && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowCompareModal(true);
                      setMobileSidebarOpen(false);
                    }}
                    title="Compare 2 documents"
                    className="rounded-md px-1.5 py-0.5 text-[11px] text-blue-400 hover:bg-blue-500/10 inline-flex items-center gap-1 transition-colors"
                  >
                    <ArrowLeftRight className="h-2.5 w-2.5" />
                    Compare
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowUrlImport((v) => !v)}
                  title="Import web page from URL"
                  className="rounded-md px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 inline-flex items-center gap-1 transition-colors"
                >
                  <Link2 className="h-2.5 w-2.5" />
                  URL
                </button>
                <button
                  type="button"
                  onClick={() => docInputRef.current?.click()}
                  disabled={uploadingDoc}
                  title="Upload PDF, DOCX, MD, or TXT"
                  className="rounded-md px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 inline-flex items-center gap-1 transition-colors"
                >
                  <Upload className="h-2.5 w-2.5" />
                  {uploadingDoc ? "..." : "Add"}
                </button>
              </div>
              <input
                ref={docInputRef}
                type="file"
                accept=".pdf,.md,.txt,.docx"
                className="hidden"
                onChange={handleUploadDoc}
              />
            </div>

            {showUrlImport && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleImportUrl();
                }}
                className="mb-2 flex items-center gap-1.5 px-1"
              >
                <input
                  type="url"
                  required
                  autoFocus
                  placeholder="https://example.com/article"
                  value={importUrl}
                  onChange={(e) => setImportUrl(e.target.value)}
                  className="flex-1 min-w-0 rounded-lg border border-white/[0.12] bg-[#060608] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-blue-500/60 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={importingUrl || !importUrl.trim()}
                  className="rounded-lg bg-blue-500 hover:bg-blue-400 p-1.5 text-white disabled:opacity-50"
                >
                  {importingUrl ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                </button>
              </form>
            )}

            {documents.length === 0 ? (
              <p className="px-2 py-1.5 text-[11px] text-zinc-600">
                Add PDF, DOCX, MD, TXT, or a URL.
              </p>
            ) : (
              <ul className="space-y-0.5">
                {documents.map((doc) => {
                  const badge = getFileExtBadge(doc.filename);
                  const { title } = formatFriendlyFilename(doc.filename);
                  return (
                    <li
                      key={doc.id}
                      className="group rounded-lg hover:bg-white/[0.04] px-2 py-1.5 text-xs flex items-center justify-between gap-2 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setInspectedAsset({ kind: "document", item: doc });
                          setMobileSidebarOpen(false);
                        }}
                        title={doc.filename}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-medium border ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          <span className="truncate text-[12.5px] text-zinc-300 group-hover:text-white transition-colors">
                            {title}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500 tabular-nums">
                          <span
                            className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                              doc.status === "ready"
                                ? "bg-emerald-400/80"
                                : doc.status === "failed"
                                  ? "bg-rose-400"
                                  : "bg-amber-400 animate-pulse"
                            }`}
                          />
                          {doc.status === "ready" ? (
                            <span>
                              {doc.page_count > 1 ? `${doc.page_count} pages · ` : ""}
                              {doc.chunk_count} sections
                            </span>
                          ) : (
                            <span className="capitalize">{doc.status}...</span>
                          )}
                        </div>
                      </button>
                      <button
                        onClick={async () => {
                          if (!token || !activeWsId) return;
                          await api.deleteDocument(token, activeWsId, doc.id);
                          await refreshAssets(token, activeWsId);
                        }}
                        title="Delete document"
                        className="text-zinc-600 opacity-0 group-hover:opacity-100 hover:text-rose-400 transition-all shrink-0 p-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Datasets Section */}
          <div>
            <div className="flex items-center justify-between px-1 mb-1.5">
              <span className="text-[11px] font-medium text-zinc-500 flex items-center gap-1.5">
                <Database className="h-3 w-3 text-zinc-500" />
                Datasets
              </span>
              <button
                onClick={() => csvInputRef.current?.click()}
                disabled={uploadingCsv}
                title="Upload CSV, TSV, Excel, or JSON"
                className="rounded-md px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 inline-flex items-center gap-1 transition-colors"
              >
                <Upload className="h-2.5 w-2.5" />
                {uploadingCsv ? "..." : "Add"}
              </button>
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,.tsv,.xlsx,.json"
                className="hidden"
                onChange={handleUploadCsv}
              />
            </div>

            {datasets.length === 0 ? (
              <p className="px-2 py-1.5 text-[11px] text-zinc-600">
                Add CSV, TSV, Excel, or JSON.
              </p>
            ) : (
              <ul className="space-y-0.5">
                {datasets.map((ds) => {
                  const { title } = formatFriendlyFilename(ds.name);
                  return (
                    <li
                      key={ds.id}
                      className="group rounded-lg hover:bg-white/[0.04] px-2 py-1.5 text-xs flex items-center justify-between gap-2 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setInspectedAsset({ kind: "dataset", item: ds });
                          setMobileSidebarOpen(false);
                        }}
                        title={ds.name}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate text-[12.5px] text-zinc-300 group-hover:text-white transition-colors">
                          {title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-500 tabular-nums">
                          {ds.row_count} rows · {ds.schema_json.length} cols
                        </div>
                      </button>
                      <button
                        onClick={async () => {
                          if (!token || !activeWsId) return;
                          await api.deleteDataset(token, activeWsId, ds.id);
                          await refreshAssets(token, activeWsId);
                        }}
                        title="Delete dataset"
                        className="text-zinc-600 opacity-0 group-hover:opacity-100 hover:text-rose-400 transition-all shrink-0 p-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <div className="px-4 py-2.5 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-zinc-500">
          <span className="truncate">{user.full_name}</span>
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
        </div>
      </aside>

      {/* Main Content Area */}
      <section className="flex-1 flex flex-col min-w-0 bg-[#060608]">
        <header className="h-[52px] border-b border-white/[0.06] px-3 sm:px-5 flex items-center justify-between gap-2 bg-[#060608]/80 backdrop-blur-sm">
          <div className="flex items-center gap-1 min-w-0 overflow-x-auto">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open workspace sidebar"
              className="md:hidden shrink-0 inline-flex items-center justify-center rounded-lg p-1.5 mr-1 text-zinc-300 hover:bg-white/[0.08] hover:text-white transition-colors"
            >
              <PanelLeft className="h-4 w-4" />
            </button>
            <button
              onClick={() => setActiveTab("chat")}
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg px-2 sm:px-2.5 py-1.5 text-xs font-medium transition-colors ${
                activeTab === "chat"
                  ? "bg-white/[0.08] text-white"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.03]"
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span>Copilot</span>
            </button>
            <button
              onClick={() => setActiveTab("dashboard")}
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg px-2 sm:px-2.5 py-1.5 text-xs font-medium transition-colors ${
                activeTab === "dashboard"
                  ? "bg-white/[0.08] text-white"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.03]"
              }`}
            >
              <LayoutDashboard className="h-3.5 w-3.5" />
              <span>Dashboard</span>
              {wsPins.length > 0 && (
                <span className="rounded-full bg-blue-500/20 px-1.5 py-0.5 text-[10px] text-blue-300 tabular-nums">
                  {wsPins.length}
                </span>
              )}
            </button>
            <button
              onClick={() => setActiveTab("metrics")}
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg px-2 sm:px-2.5 py-1.5 text-xs font-medium transition-colors ${
                activeTab === "metrics"
                  ? "bg-white/[0.08] text-white"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.03]"
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span className="sm:hidden">Metrics</span>
              <span className="hidden sm:inline">Observability</span>
            </button>
          </div>

          {activeTab === "metrics" ? (
            <button
              onClick={() =>
                token && activeWsId && refreshMetrics(token, activeWsId)
              }
              className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/[0.07] transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          ) : (
            <div className="hidden sm:flex shrink-0 items-center gap-2 text-xs text-zinc-500 tabular-nums">
              <span>{documents.length} docs</span>
              <span className="text-zinc-700">·</span>
              <span>{datasets.length} datasets</span>
            </div>
          )}
        </header>

        {activeTab === "metrics" ? (
          activeWsId && (
            <MetricsTab
              metrics={metrics}
              token={token}
              workspaceId={activeWsId}
            />
          )
        ) : activeTab === "dashboard" ? (
          <DashboardTab
            widgets={wsPins}
            workspaceName={activeWorkspace?.name || "Workspace"}
            onUnpin={(pinId) =>
              persistPins(pinnedWidgets.filter((w) => w.id !== pinId))
            }
          />
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 sm:py-8">
              {loadingSession ? (
                <div className="flex items-center justify-center py-20 text-xs text-zinc-500 gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
                  Loading conversation...
                </div>
              ) : messages.length === 0 ? (
                <div className="max-w-2xl mx-auto pt-4 sm:pt-12 space-y-6 sm:space-y-8">
                  <div className="space-y-2.5">
                    <BrandLogo className="h-9 w-9" />
                    <h2 className="text-2xl sm:text-[26px] font-semibold tracking-[-0.025em] text-white">
                      What would you like to explore?
                    </h2>
                    <p className="text-sm leading-relaxed text-zinc-400">
                      Ask across your documents and spreadsheets at once — or
                      try one of the starter questions below.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {SAMPLE_PROMPTS.map((item, idx) => (
                      <TiltCard3D
                        key={item.text}
                        maxTilt={3}
                        liftScale={1.008}
                        glowColor="rgba(59, 130, 246, 0.10)"
                        className={
                          idx === SAMPLE_PROMPTS.length - 1
                            ? "sm:col-span-2"
                            : ""
                        }
                        surfaceClassName="rounded-xl border border-white/[0.08] bg-white/[0.02] hover:border-white/[0.16] hover:bg-white/[0.045] transition-colors"
                      >
                        <button
                          onClick={() => handleSend(item.text)}
                          className="group w-full h-full flex items-start justify-between gap-3 px-4 py-3.5 text-left transition-colors"
                        >
                          <div className="space-y-1.5">
                            <span className="block text-[11px] font-medium text-blue-400/90">
                              {item.tag}
                            </span>
                            <div className="text-[13.5px] leading-snug text-zinc-200 group-hover:text-white transition-colors">
                              {item.text}
                            </div>
                          </div>
                          <ChevronRight className="h-4 w-4 mt-0.5 text-zinc-600 group-hover:text-zinc-200 group-hover:translate-x-0.5 transition-all shrink-0" />
                        </button>
                      </TiltCard3D>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="max-w-3xl mx-auto space-y-9 pb-4">
                  {messages.map((msg, idx) => {
                    const prevUserPrompt =
                      idx > 0 && messages[idx - 1].role === "user"
                        ? messages[idx - 1].content
                        : "";
                    const isArtifactPinned = Boolean(
                      msg.sqlArtifact &&
                        wsPins.some(
                          (w) => w.artifact.sql === msg.sqlArtifact?.sql
                        )
                    );

                    if (msg.role === "user") {
                      return (
                        <div key={msg.id} className="flex justify-end">
                          <div className="max-w-[78%] rounded-2xl rounded-br-md bg-white/[0.08] px-4 py-2.5 text-[15px] leading-relaxed text-zinc-100 whitespace-pre-wrap">
                            {msg.content}
                          </div>
                        </div>
                      );
                    }

                    const routeInfo = formatFriendlyRoute(msg.route);
                    const isTraceOpen = expandedTraceId === msg.id;
                    const hasTrace = Boolean(msg.routeReason || msg.meta);
                    const durationSec = msg.meta?.latency_ms
                      ? `${(msg.meta.latency_ms / 1000).toFixed(1)}s`
                      : null;

                    return (
                      <article
                        key={msg.id}
                        className="w-full space-y-4"
                      >
                        {/* Clean Assistant Header (zero outer box) */}
                        <div className="flex flex-wrap items-center gap-2.5">
                          <BrandLogo className="h-5 w-5 shrink-0" />
                          <span className="text-[13px] font-medium text-zinc-200">
                            InsightDock
                          </span>

                          {msg.route && (
                            <button
                              type="button"
                              onClick={() =>
                                hasTrace &&
                                setExpandedTraceId(isTraceOpen ? null : msg.id)
                              }
                              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] text-zinc-400 bg-white/[0.04] transition-colors ${
                                hasTrace
                                  ? "hover:bg-white/[0.08] hover:text-zinc-200 cursor-pointer"
                                  : "cursor-default"
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${routeInfo.dotClass}`}
                              />
                              <span>{routeInfo.label}</span>
                              {durationSec && (
                                <span className="text-zinc-500 tabular-nums">
                                  · {durationSec}
                                </span>
                              )}
                              {hasTrace && (
                                <ChevronDown
                                  className={`h-3 w-3 text-zinc-500 transition-transform ${
                                    isTraceOpen ? "rotate-180" : ""
                                  }`}
                                />
                              )}
                            </button>
                          )}
                        </div>

                        {/* Collapsible Technical Details (hidden by default) */}
                        {isTraceOpen && hasTrace && (
                          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-2.5 text-xs text-zinc-400 space-y-1.5">
                            {msg.routeReason && (
                              <p className="leading-relaxed text-zinc-300">
                                {msg.routeReason}
                              </p>
                            )}
                            {msg.meta && (
                              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-zinc-500 tabular-nums">
                                <span>{msg.meta.latency_ms} ms</span>
                                <span>·</span>
                                <span>{msg.meta.tokens} tokens</span>
                                <span>·</span>
                                <span>
                                  ${(msg.meta.cost_usd ?? 0).toFixed(6)}
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        {msg.statusText && (
                          <div className="flex items-center gap-2 text-[13px] text-zinc-400">
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
                            <span>{msg.statusText}</span>
                          </div>
                        )}

                        {msg.content && (
                          <MarkdownContent content={msg.content} />
                        )}

                        {msg.sqlArtifact && (
                          <SqlArtifactCard
                            artifact={msg.sqlArtifact}
                            token={token}
                            workspaceId={activeWsId}
                            onArtifactChange={(updated) =>
                              setMessages((prev) =>
                                prev.map((m) =>
                                  m.id === msg.id
                                    ? { ...m, sqlArtifact: updated }
                                    : m
                                )
                              )
                            }
                            isPinned={isArtifactPinned}
                            onPin={
                              !msg.sqlArtifact.error
                                ? () =>
                                    handleTogglePin(
                                      prevUserPrompt ||
                                        msg.sqlArtifact!.chart.title,
                                      msg.sqlArtifact!
                                    )
                                : undefined
                            }
                          />
                        )}

                        {msg.citations && msg.citations.length > 0 && (
                          <CitationPanel citations={msg.citations} />
                        )}

                        {/* Quiet Ghost Action Bar */}
                        {msg.content && !msg.statusText && (
                          <div className="flex items-center gap-1 pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyMessage(msg.id, msg.content)
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-zinc-500 hover:bg-white/[0.05] hover:text-zinc-200 transition-colors"
                            >
                              {copiedMsgId === msg.id ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                  <span className="text-emerald-400">
                                    Copied
                                  </span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                exportAnswerMarkdown(prevUserPrompt, msg)
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-zinc-500 hover:bg-white/[0.05] hover:text-zinc-200 transition-colors"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>Export .md</span>
                            </button>
                          </div>
                        )}

                        {/* Perplexity-style Clean Follow-Up List (zero heavy boxes) */}
                        {msg.followups && msg.followups.length > 0 && (
                          <div className="pt-4 border-t border-white/[0.07] space-y-1">
                            <div className="text-xs font-medium text-zinc-500 pb-1">
                              Ask a follow-up
                            </div>
                            <div className="divide-y divide-white/[0.06]">
                              {msg.followups.map((fq) => (
                                <button
                                  key={fq}
                                  type="button"
                                  disabled={streaming}
                                  onClick={() => handleSend(fq)}
                                  className="group w-full flex items-center justify-between gap-4 py-2.5 px-2 -mx-2 rounded-lg text-left text-[14px] text-zinc-300 hover:text-white hover:bg-white/[0.04] transition-colors disabled:opacity-50"
                                >
                                  <span className="leading-snug">{fq}</span>
                                  <Plus className="h-4 w-4 text-zinc-600 group-hover:text-blue-400 transition-colors shrink-0" />
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                  <div ref={messagesEndRef} />
                </div>
              )}
            </div>

            {/* Bottom Prompt Composer */}
            <div className="px-3 sm:px-6 pb-4 sm:pb-5 pt-2 bg-[#060608]">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSend();
                }}
                className="max-w-3xl mx-auto rounded-2xl border border-white/[0.1] bg-[#0d0d11] shadow-[0_8px_30px_rgba(0,0,0,0.45)] focus-within:border-white/[0.22] transition-colors"
              >
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask anything about your documents or data..."
                  disabled={streaming}
                  className="w-full bg-transparent px-4 pt-3.5 pb-2 text-[16px] sm:text-[14.5px] text-zinc-100 placeholder-zinc-500 focus:outline-none"
                />
                <div className="flex items-center justify-between px-3 pb-2.5 pt-1">
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Query router mode"
                      value={forceRoute}
                      onChange={(e) =>
                        setForceRoute(
                          e.target.value as
                            | "auto"
                            | "rag_only"
                            | "sql_only"
                            | "hybrid"
                        )
                      }
                      className="rounded-lg bg-white/[0.04] hover:bg-white/[0.07] px-2.5 py-1 text-xs text-zinc-300 focus:outline-none transition-colors cursor-pointer"
                    >
                      <option value="auto" className="bg-[#0e0e12]">
                        Auto
                      </option>
                      <option value="hybrid" className="bg-[#0e0e12]">
                        Docs + Data
                      </option>
                      <option value="sql_only" className="bg-[#0e0e12]">
                        SQL Only
                      </option>
                      <option value="rag_only" className="bg-[#0e0e12]">
                        Documents Only
                      </option>
                    </select>
                  </div>

                  <button
                    type="submit"
                    disabled={streaming || !input.trim()}
                    aria-label="Send message"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-blue-500 hover:bg-blue-400 text-white transition-colors disabled:opacity-35 disabled:hover:bg-blue-500"
                  >
                    {streaming ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ArrowUp className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </form>
            </div>
          </>
        )}
      </section>

      {/* Dataset & Document Inspector Modal */}
      {activeWsId && (
        <>
          <AssetInspectorModal
            asset={inspectedAsset}
            token={token}
            workspaceId={activeWsId}
            onClose={() => setInspectedAsset(null)}
            onQuickPrompt={(prompt) => handleSend(prompt)}
          />
          <CompareDocsModal
            open={showCompareModal}
            documents={documents}
            token={token}
            workspaceId={activeWsId}
            onClose={() => setShowCompareModal(false)}
          />
        </>
      )}
    </div>
  );
}
