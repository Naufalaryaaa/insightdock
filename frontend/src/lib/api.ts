export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL !== undefined
    ? process.env.NEXT_PUBLIC_API_URL
    : typeof window !== "undefined" && window.location.hostname !== "localhost"
      ? ""
      : "http://localhost:8000";

export interface User {
  id: string;
  email: string;
  full_name: string;
  is_guest: boolean;
}

export interface Workspace {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
}

export interface DocumentItem {
  id: string;
  workspace_id: string;
  filename: string;
  status: "queued" | "processing" | "ready" | "failed";
  error_message: string | null;
  page_count: number;
  chunk_count: number;
  created_at: string;
}

export interface DatasetColumnSchema {
  name: string;
  type: string;
  null_count?: number;
  unique_count?: number;
  cleaned_note?: string;
  min?: number;
  max?: number;
  mean?: number;
}

export interface DatasetItem {
  id: string;
  workspace_id: string;
  name: string;
  physical_table_name: string;
  schema_json: DatasetColumnSchema[];
  sample_rows_json: Record<string, unknown>[];
  row_count: number;
  created_at: string;
}

export interface CitationItem {
  index: number;
  document_id: string;
  filename: string;
  page_number: number;
  excerpt: string;
  score: number;
}

export interface ChartConfig {
  chart_type: "bar" | "line" | "pie" | "kpi" | "table";
  title: string;
  x_key: string | null;
  y_keys: string[];
}

export interface SqlArtifact {
  sql: string;
  columns: string[];
  rows: Record<string, unknown>[];
  row_count: number;
  retries: number;
  chart: ChartConfig;
  error: string | null;
}

export interface CompareDocumentsResult {
  doc_a: { id: string; filename: string; page_count: number };
  doc_b: { id: string; filename: string; page_count: number };
  comparison_markdown: string;
  latency_ms: number;
  tokens: number;
}

export interface DocumentChunkPreview {
  id: string;
  page_number: number;
  chunk_index: number;
  content: string;
}

export interface ChatSessionItem {
  id: string;
  workspace_id: string;
  title: string;
  created_at: string;
}

export interface ChatMessageRecord {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations_json: CitationItem[] | null;
  sql_artifact_json: SqlArtifact | null;
  created_at: string;
}

export interface PinnedWidget {
  id: string;
  workspaceId: string;
  question: string;
  pinnedAt: string;
  artifact: SqlArtifact;
}

export interface EvalCaseResult {
  id: string;
  category: string;
  name: string;
  passed: boolean;
  latency_ms: number;
  detail: string;
}

export interface EvalBenchmarkResult {
  passed: number;
  total: number;
  score_pct: number;
  duration_ms: number;
  workspace_assets: { ready_documents: number; datasets: number };
  categories: Record<string, { passed: number; total: number }>;
  cases: EvalCaseResult[];
}

export interface MetricsSummary {
  total_queries: number;
  avg_latency_ms: number;
  total_tokens: number;
  total_cost_usd: number;
  route_breakdown: Record<string, number>;
  sql_success_rate: number | null;
  recent_runs: {
    id: string;
    route_taken: string;
    latency_ms: number;
    tokens: number;
    cost_usd: number;
    sql_retried: boolean;
    sql_succeeded: boolean | null;
    created_at: string;
  }[];
}

async function apiFetch<T>(
  path: string,
  token: string | null,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${API_BASE}/api/v1${path}`, { ...init, headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || "Request failed");
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  guestLogin: () =>
    apiFetch<{ access_token: string; user: User }>("/auth/guest", null, {
      method: "POST",
    }),
  login: (email: string, password: string) =>
    apiFetch<{ access_token: string; user: User }>("/auth/login", null, {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  register: (email: string, password: string, full_name: string) =>
    apiFetch<{ access_token: string; user: User }>("/auth/register", null, {
      method: "POST",
      body: JSON.stringify({ email, password, full_name }),
    }),
  me: (token: string) => apiFetch<User>("/auth/me", token),
  listWorkspaces: (token: string) => apiFetch<Workspace[]>("/workspaces", token),
  createWorkspace: (token: string, name: string, description?: string) =>
    apiFetch<Workspace>("/workspaces", token, {
      method: "POST",
      body: JSON.stringify({ name, description }),
    }),
  deleteWorkspace: (token: string, workspaceId: string) =>
    apiFetch<void>(`/workspaces/${workspaceId}`, token, {
      method: "DELETE",
    }),
  seedDemo: (
    token: string,
    workspaceId: string,
    pack: "all" | "retail" | "saas" | "hr" | "marketing" = "all"
  ) =>
    apiFetch<{ status: string; pack: string; dataset_ids: string[]; document_ids: string[] }>(
      `/workspaces/${workspaceId}/seed-demo?pack=${pack}`,
      token,
      {
        method: "POST",
      }
    ),
  listDocuments: (token: string, workspaceId: string) =>
    apiFetch<DocumentItem[]>(`/workspaces/${workspaceId}/documents`, token),
  getDocumentChunks: (token: string, workspaceId: string, docId: string) =>
    apiFetch<DocumentChunkPreview[]>(
      `/workspaces/${workspaceId}/documents/${docId}/chunks`,
      token
    ),
  uploadDocument: (token: string, workspaceId: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return apiFetch<DocumentItem>(
      `/workspaces/${workspaceId}/documents`,
      token,
      { method: "POST", body: form }
    );
  },
  importDocumentFromUrl: (token: string, workspaceId: string, url: string) =>
    apiFetch<DocumentItem>(
      `/workspaces/${workspaceId}/documents/from-url`,
      token,
      {
        method: "POST",
        body: JSON.stringify({ url }),
      }
    ),
  compareDocuments: (
    token: string,
    workspaceId: string,
    payload: { document_id_a: string; document_id_b: string; focus?: string }
  ) =>
    apiFetch<CompareDocumentsResult>(
      `/workspaces/${workspaceId}/documents/compare`,
      token,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  deleteDocument: (token: string, workspaceId: string, docId: string) =>
    apiFetch<void>(`/workspaces/${workspaceId}/documents/${docId}`, token, {
      method: "DELETE",
    }),
  listDatasets: (token: string, workspaceId: string) =>
    apiFetch<DatasetItem[]>(`/workspaces/${workspaceId}/datasets`, token),
  uploadDataset: (token: string, workspaceId: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return apiFetch<DatasetItem>(
      `/workspaces/${workspaceId}/datasets`,
      token,
      { method: "POST", body: form }
    );
  },
  deleteDataset: (token: string, workspaceId: string, dsId: string) =>
    apiFetch<void>(`/workspaces/${workspaceId}/datasets/${dsId}`, token, {
      method: "DELETE",
    }),
  executeSandboxSql: (
    token: string,
    workspaceId: string,
    payload: {
      sql: string;
      chart_type?: "bar" | "line" | "pie" | "kpi" | "table";
      title?: string;
      x_key?: string | null;
      y_keys?: string[];
    }
  ) =>
    apiFetch<SqlArtifact>(
      `/workspaces/${workspaceId}/datasets/execute-sql`,
      token,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  getMetrics: (token: string, workspaceId: string) =>
    apiFetch<MetricsSummary>(`/workspaces/${workspaceId}/metrics`, token),
  runEvalBenchmark: (token: string, workspaceId: string) =>
    apiFetch<EvalBenchmarkResult>(
      `/workspaces/${workspaceId}/metrics/eval`,
      token,
      { method: "POST" }
    ),
  listSessions: (token: string, workspaceId: string) =>
    apiFetch<ChatSessionItem[]>(
      `/workspaces/${workspaceId}/chat/sessions`,
      token
    ),
  getSessionMessages: (token: string, workspaceId: string, sessionId: string) =>
    apiFetch<ChatMessageRecord[]>(
      `/workspaces/${workspaceId}/chat/sessions/${sessionId}/messages`,
      token
    ),
  deleteSession: (token: string, workspaceId: string, sessionId: string) =>
    apiFetch<void>(
      `/workspaces/${workspaceId}/chat/sessions/${sessionId}`,
      token,
      { method: "DELETE" }
    ),
};

export interface StreamEvent {
  type:
    | "session"
    | "status"
    | "route"
    | "citations"
    | "sql_artifact"
    | "token"
    | "followups"
    | "done";
  session_id?: string;
  message?: string;
  route?: string;
  reason?: string;
  citations?: CitationItem[];
  artifact?: SqlArtifact;
  text?: string;
  questions?: string[];
  latency_ms?: number;
  tokens?: number;
  cost_usd?: number;
}

export async function streamWorkspaceChat(
  token: string,
  workspaceId: string,
  payload: { message: string; session_id?: string | null; force_route?: string },
  onEvent: (event: StreamEvent) => void
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/api/v1/workspaces/${workspaceId}/chat/stream`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || "Streaming request failed");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";

    for (const block of parts) {
      const line = block
        .split("\n")
        .find((l) => l.startsWith("data: "));
      if (!line) continue;
      const jsonStr = line.slice(6);
      try {
        onEvent(JSON.parse(jsonStr) as StreamEvent);
      } catch {
        // Ignore malformed partial frame
      }
    }
  }
}
