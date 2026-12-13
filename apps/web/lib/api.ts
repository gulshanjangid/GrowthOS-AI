export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if ((options.method ?? "GET") !== "GET") headers.set("X-GrowthOS-Request", "1");
  if (typeof options.body === "string") headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch("/api" + path, { ...options, headers, cache: "no-store" });
  } catch {
    throw new ApiError(503, "The workspace service is temporarily unavailable.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = data.detail;
    const validation = Array.isArray(detail) ? detail.map((entry) => entry.msg).join(". ") : undefined;
    throw new ApiError(response.status, typeof detail === "string" ? detail : (validation ?? "The request could not be completed."));
  }
  return data as T;
}

export const post = <T,>(path: string, body?: unknown) =>
  api<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

export type User = {
  name: string; email: string | null; org_id: string; organization: string; role: string;
  demo: boolean; permissions: string[]; currency: string;
  workspaces: { org_id: string; name: string; role: string }[];
};

export type Opportunity = {
  id: string; rule: string; title: string; detail: string; label: string; priority: string;
  amount_cents: number | null; status: string; observed_at: string;
};

export type DashboardData = {
  period: { start: string; end: string; days: number };
  metrics: Record<"revenue" | "expenses" | "profit" | "leads", { value: number; change: number | null }>;
  series: { date: string; revenue: number; expenses: number }[];
  summary: {
    pending: number; opportunity_count: number; customers: number; active_customers: number;
    overdue_count: number; overdue_amount: number; active_runs: number; invoices: number; expense_records: number;
  };
  opportunities: Opportunity[];
};

export function money(cents: number, currency = "USD", compact = false) {
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency, maximumFractionDigits: compact ? 1 : cents % 100 === 0 ? 0 : 2,
    notation: compact ? "compact" : "standard",
  }).format(cents / 100);
}

export function dateLabel(value: string | null, options?: Intl.DateTimeFormatOptions) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", timeZone: "UTC", ...options,
  }).format(new Date(value));
}
