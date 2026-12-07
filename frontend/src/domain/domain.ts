import type {
  Budget, BudgetType, Category, Command, Company, Currency, FileRef, ImportUpdateCommand, MasterKind, Order, OrderFields,
  OrderSnapshot, PaymentRequest, Project, Role, Stage, State, Supplier, Task, TaskStatus, User,
} from './types.ts';
import type { ImportKind } from './import-data.ts';
import { importFields, importCommand } from './import-data.ts';
import { randomId } from './ids.ts';
export { randomId };
// One role per user. Finance raises requests and reviews and pays every payment request
// (never one they raised themselves); there are no approval teams or approval levels.
// Planning works on project tasks only. Viewers read; Admin administers and may process any
// request, including its own.
export const ROLES: Role[] = [
  "Finance",
  "Planning",
  "Viewer",
  "Admin",
];
// Retired approval stages and roles, kept only so migration can recognise older data.
export const RETIRED_STAGES: string[] = ["Reviewer", "Approval 1", "Approval 2"];
export const RETIRED_ROLES: string[] = ["Reviewer", "Approver"];
// Roles combined into another role: their users keep working under the new one.
export const MERGED_ROLES: Record<string, Role> = { Requester: "Finance" };
export const TASK_STATUSES: TaskStatus[] = ["To do", "In progress", "Done"];
export const STAGES: Stage[] = [
  "Draft",
  "Finance",
  "On Hold",
  "Documents Required",
  "Paid",
  "Rejected",
];
export const money = (n: unknown): number =>
  Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const fail = (m: string): never => {
    throw new Error(m);
  },
  need: (v: unknown, m: string) => asserts v = (v, m) => {
    if (!v) fail(m);
  },
  positive = (n: unknown) => Number.isFinite(Number(n)) && Number(n) > 0,
  text = (v: unknown) => String(v ?? "").trim(),
  norm = (v: unknown) => text(v).toUpperCase().replace(/\s+/g, " "),
  isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
export const today = (now: number = Date.now()): string =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Indian/Maldives",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(now));
export function emptyState(): State {
  return {
    version: 3,
    companies: [],
    projects: [],
    tasks: [],
    budgets: [],
    suppliers: [],
    currencies: [
      { id: "USD", name: "US Dollar", rate: 1 },
      { id: "MVR", name: "Maldivian Rufiyaa", rate: 15.42 },
    ],
    users: [],
    orders: [],
    requests: [],
    audit: [],
    locks: {},
    settings: {
      orderFormat: "{COMPANY}-{PROJECT}-REQ-{SEQ}",
      numberFormat: "{COMPANY}-{PROJECT}-PAY-{SEQ}",
      lockMinutes: 10,
    },
    counters: {},
    sequence: 0,
  };
}
export const access = (u: User | null | undefined, c: string | undefined): boolean =>
  !!u && (u.groupAccess || (u.companies || []).includes(c as string));
// Finance and Admin have full operational access to requests and payments.
export const isFinanceAdmin = (u: User | null | undefined): boolean => !!u && u.active !== false && ["Finance", "Admin"].includes(u.role);
// Master data is Admin's; Finance maintains suppliers only and opens no other master data.
export const MASTER_KINDS: MasterKind[] = ["companies", "projects", "budgets", "suppliers", "currencies"];
export const masterKinds = (u: User | null | undefined): MasterKind[] =>
  !u || u.active === false ? [] : u.role === "Admin" ? MASTER_KINDS : u.role === "Finance" ? ["suppliers"] : [];
export const canCreateRequests = (u: User | null | undefined): boolean => !!u && u.active !== false && ["Finance", "Admin"].includes(u.role);
// Budget types: a Closed budget is a fixed approved amount that Admin revises; an Open budget
// has no spending limit and Finance or Admin add funds to it whenever they need to.
export const BUDGET_TYPES: BudgetType[] = ["Closed", "Open"];
export const isOpenBudget = (b: Pick<Budget, "type"> | null | undefined): boolean => b?.type === "Open";
export const canAddFunds = (u: User | null | undefined, b: Pick<Budget, "type" | "companyId">): boolean =>
  isFinanceAdmin(u) && access(u, b.companyId) && isOpenBudget(b);
/** Any record raised for a company by a user: an order, payment request or amendment. */
export interface Requested { companyId: string; requestedBy: string }
export const canManageRequest = (u: User | null | undefined, r: Requested): boolean => canCreateRequests(u) && access(u, r.companyId) &&
  (isFinanceAdmin(u) || u!.id === r.requestedBy);
export function roleFor(u: User, r: Requested, role: Role): boolean {
  return u.role === role && access(u, r.companyId) && u.id !== r.requestedBy;
}
// Who may act on a request or amendment waiting for Finance: Finance or Admin with access to
// the company. Finance never acts on a record it requested itself (separation of duties);
// Admin may, since it also enters and imports records for others.
export const financeActor = (u: User | null | undefined, r: Requested): boolean =>
  isFinanceAdmin(u) && access(u, r.companyId) && (u!.role === "Admin" || u!.id !== r.requestedBy);
// Project tasks are Planning's work (Admin may also change them); Finance only reads them.
export const canEditTasks = (u: User | null | undefined, companyId: string): boolean => !!u && u.active !== false && ["Planning", "Admin"].includes(u.role) && access(u, companyId);
// Project progress is the share of its tasks that are Done; null when it has no tasks.
export interface ProjectProgress { total: number; done: number; inProgress: number; todo: number; overdue: number; pct: number | null }
export function projectProgress(s: State, projectId: string, now: number = Date.now()): ProjectProgress {
  const ts = (s.tasks || []).filter((t) => t.projectId === projectId);
  const done = ts.filter((t) => t.status === "Done").length;
  const inProgress = ts.filter((t) => t.status === "In progress").length;
  const day = today(now);
  return {
    total: ts.length,
    done,
    inProgress,
    todo: ts.length - done - inProgress,
    overdue: ts.filter((t) => t.status !== "Done" && t.due && t.due < day).length,
    pct: ts.length ? Math.round((done / ts.length) * 100) : null,
  };
}
// Admin can delete a request (main order) or a payment request. A deleted record keeps all
// its details under `deleted` and can be restored by Admin, but until then every list,
// balance, total and check treats it as if it did not exist.
export const isDeleted = (x: { deleted?: unknown } | null | undefined): boolean => !!x?.deleted;
const liveOrders = (s: State) => s.orders.filter((o) => !o.deleted);
/** Every budget category an order refers to, as budget and category ids: its allocations
 * and those of its amendments (pending, approved and refused), before and after. */
export function orderCategoryRefs(o: Order): { budgetId: string; categoryId: string }[] {
  const amendments = [o.amendment, ...(o.amendments || []), ...(o.amendmentAttempts || [])];
  const versions: (Pick<Order, "budgetId" | "allocations"> | null | undefined)[] = [o, ...amendments.flatMap((m) => (m ? [m.previous, m.data] : []))];
  return versions.flatMap((v) => (v?.allocations || []).map((a) => ({ budgetId: v!.budgetId || o.budgetId, categoryId: a.categoryId })));
}
/** A category's name: the current one, or the latest a revision kept after it was deleted. */
export function categoryName(b: Budget | null | undefined, id: string): string {
  const c = b?.categories?.find((c) => c.id === id) ||
    [...(b?.revisions || [])].reverse().flatMap((r) => r.categories || []).find((c) => c.id === id);
  return c?.name || id;
}
/** The name of the first category an order refers to that its budget no longer has, if any:
 * Admin deleted it from the budget while the order was deleted, so the order cannot return. */
export function deletedCategory(s: Pick<State, "budgets">, o: Order): string | undefined {
  for (const ref of orderCategoryRefs(o)) {
    const b = s.budgets.find((x) => x.id === ref.budgetId);
    if (!b?.categories?.some((c) => c.id === ref.categoryId)) return categoryName(b, ref.categoryId);
  }
  return undefined;
}
const liveRequests = (s: State) => s.requests.filter((r) => !r.deleted);
/** The posting dates of a budget's revisions; revisions saved before they had one have none. */
const revisionDates = (b: Partial<Pick<Budget, "revisions">>): string[] =>
  (b.revisions || []).map((v) => v?.date).filter((x): x is string => !!x);
export const approved = (r: PaymentRequest): boolean =>
  ["Finance", "On Hold", "Documents Required", "Paid"].includes(r.status);
const onHold = (r: PaymentRequest) => r.status === "On Hold" ||
  (r.status === "Documents Required" && r.documentRequest?.returnStatus === "On Hold");
export const parentAmount = (r: PaymentRequest): number => Number(r.orderAmount ?? r.amount);
export function totalUSD(s: State, o: Order): number {
  return money(o.total / o.rate);
}
export const committed = (s: State, o: Order): boolean => !!o.committedAt && !o.rejectedAt;
// A budget's total in USD; also used for an earlier revision of a budget.
export function budgetAmount(b: { categories: Category[]; rate?: number }): number {
  return money(
    b.categories.reduce((a, c) => a + Number(c.amount), 0) / (b.rate || 1),
  );
}
export const reservation = (s: State, o: Order, exclude?: string): number =>
  money(
    liveRequests(s)
      .filter(
        (r) =>
          r.orderId === o.id && r.id !== exclude && r.status !== "Rejected",
      )
      .reduce((a, r) => a + parentAmount(r), 0),
  );
export const remainingToRequest = (s: State, o: Order): number => money(o.total - reservation(s, o));
// A payment request or amendment waiting for review.
export type Reviewed = Requested & { status: string };
export function stageActor(u: User | null | undefined, r: Reviewed): boolean {
  return ["Finance", "On Hold"].includes(r.status) && financeActor(u, r);
}
export const canReject = (u: User, r: Reviewed): boolean =>
  r.status !== "Paid" &&
  r.status !== "Rejected" &&
  ((u.role === "Admin" && access(u, r.companyId)) || stageActor(u, r));
// Year-to-date monthly trend of the seven dashboard figures, rebuilt only from dated
// records. One bucket per calendar month (UTC) from 1 January to now; the current
// month runs to now. Each bucket carries open/close/high/low in USD, and the last
// close equals the current kpis() figures for the same scope (company, project and, with
// budgetId, one budget and the orders charged to it).
// Figures follow posting dates, not the day a record was entered: a budget counts from its
// budget date and each revision or addition of funds from its own date; an order is
// utilized from the earliest request date of its payment requests sent to Finance; a
// payment request counts from its request date and is paid on its payment date. Holds,
// releases and rejections have no posting date and count from when they were recorded
// (the audit trail's hold / resume / reject events). Dates after today count today.
// Fallbacks for records saved before posting dates: a budget without a date counts from
// 1 January and a revision without one from when it was saved; an order whose payment
// requests have no date counts from its commitment time. Limits: an amended order counts
// at its current value from its commitment date; a request on hold with no recorded hold
// event counts as held from its latest Finance remark.
export type TrendKey = "budget" | "utilized" | "available" | "paid" | "outstanding" | "hold" | "balance";
/** One month of a dashboard figure, in USD; start and end are epoch milliseconds. */
export interface TrendBucket { start: number; end: number; open: number; close: number; high: number; low: number }
export type KpiTrend = Record<TrendKey, TrendBucket[]>;
export function kpiTrend(s: State, company = "", project = "", { now = Date.now(), budgetId = "" }: { now?: number; budgetId?: string } = {}): KpiTrend {
  const inScope = (x: { companyId: string; projectId: string }) => (!company || x.companyId === company) && (!project || x.projectId === project);
  const bs = s.budgets.filter((b) => inScope(b) && (!budgetId || b.id === budgetId));
  const scoped = liveOrders(s).filter((o) => inScope(o) && (!budgetId || o.budgetId === budgetId));
  const os = scoped.filter((o) => committed(s, o));
  const live = new Map(scoped.filter((o) => !o.rejectedAt).map((o) => [o.id, o]));
  const time = (v: string | undefined) => (v ? Date.parse(v) : NaN);
  // A posting date (a YYYY-MM-DD day counts from midnight UTC), or the fallback time when
  // there is none; never later than now, so the last value is the current figure.
  const posted = (day: string | undefined, fallback: number) => {
    const t = time(day);
    return Math.min(Number.isFinite(t) ? t : fallback, now);
  };
  const revisionValue = (rev: { categories: { amount: number }[]; rate?: number }) =>
    money(rev.categories.reduce((a, c) => a + Number(c.amount), 0) / (rev.rate || 1));
  const budgetStart = (b: Budget) => posted(b.date, -Infinity);
  const changedAt = (rev: Budget["revisions"][number]) => posted(rev.date, time(rev.at));
  // Revision i holds the budget before change i, which replaced it with revision i + 1 (or
  // the current budget). The value at t follows the latest change posted by then.
  const budgetValueAt = (b: Budget, t: number) => {
    if (t < budgetStart(b)) return 0;
    const revs = b.revisions || [];
    let last = -1;
    revs.forEach((rev, i) => { if (changedAt(rev) <= t) last = i; });
    return last + 1 < revs.length ? revisionValue(revs[last + 1]) : budgetAmount(b);
  };
  // An order is utilized from the earliest request date of its payment requests sent to
  // Finance (the first one commits it), or from its commitment time when none has a date.
  const sent = (r: PaymentRequest) => !!r.finalApprovedAt || approved(r) || r.status === "Rejected";
  const committedOn = (o: Order) => {
    const days = liveRequests(s)
      .filter((r) => r.orderId === o.id && (sent(r) || r.id === o.commitmentRequestId))
      .map((r) => time(r.date)).filter(Number.isFinite);
    return posted(undefined, days.length ? Math.min(...days) : time(o.committedAt));
  };
  const commitments = new Map(os.map((o) => [o.id, committedOn(o)]));
  const events = (r: PaymentRequest) => (s.audit || [])
    .filter((a) => a.entity === r.id && ["request.hold", "request.resume", "request.pay", "request.reject"].includes(a.action))
    .map((a) => ({ action: a.action, at: time(a.at) }))
    .sort((a, b) => a.at - b.at);
  const requests = liveRequests(s).filter((r) => live.has(r.orderId)).map((r) => {
    const o = live.get(r.orderId);
    const log = events(r);
    // Sent to Finance: counted from its request date, or from when it was sent without one.
    const sentAt = r.finalApprovedAt
      ? time(r.finalApprovedAt)
      : sent(r)
        ? Math.max(...(r.approvals || []).map((x) => time(x.at)).filter(Number.isFinite), -Infinity)
        : NaN;
    const rejectedAt = r.status === "Rejected"
      ? (log.filter((e) => e.action === "request.reject").at(-1)?.at ?? -Infinity)
      : Infinity;
    const paidAt = r.status === "Paid" && r.payment ? posted(r.payment.date, time(r.payment.at)) : Infinity;
    // A payment dated before its request counts as requested when it was paid.
    const approvedAt = Number.isFinite(sentAt) ? Math.min(posted(r.date, sentAt), paidAt) : NaN;
    const holds = log.filter((e) => e.action !== "request.reject");
    const heldByLog = (t: number) => holds.filter((e) => e.at <= t).at(-1)?.action === "request.hold";
    // A request held now but without a recorded hold event: held since its latest remark.
    const fallbackHold = onHold(r) && !heldByLog(now)
      ? Math.max(approvedAt, ...(r.remarks || []).map((m) => time(m.at)).filter(Number.isFinite))
      : Infinity;
    return {
      usd: r.amount / (r.rate || o!.rate),
      approvedAt: Number.isFinite(approvedAt) ? approvedAt : Infinity,
      rejectedAt, paidAt,
      heldAt: (t: number) => heldByLog(t) || t >= fallbackHold,
    };
  });
  const values = (t: number): Record<TrendKey, number> => {
    const budget = money(bs.reduce((a, b) => a + budgetValueAt(b, t), 0));
    const utilized = money(os.filter((o) => commitments.get(o.id)! <= t).reduce((a, o) => a + totalUSD(s, o), 0));
    let paid = 0, hold = 0, outstanding = 0;
    for (const r of requests) {
      if (!(r.approvedAt <= t) || r.rejectedAt <= t) continue;
      if (r.paidAt <= t) paid += r.usd;
      else if (r.heldAt(t)) hold += r.usd;
      else outstanding += r.usd;
    }
    paid = money(paid); hold = money(hold); outstanding = money(outstanding);
    return {
      budget, utilized, available: money(budget - utilized),
      paid, outstanding, hold, balance: money(utilized - paid - outstanding - hold),
    };
  };
  const eventTimes = [
    ...bs.flatMap((b) => [budgetStart(b), ...(b.revisions || []).map(changedAt)]),
    ...commitments.values(),
    ...requests.flatMap((r) => [r.approvedAt, r.paidAt, r.rejectedAt]),
    ...(s.audit || []).filter((a) => a.action === "request.hold" || a.action === "request.resume").map((a) => time(a.at)),
  ].filter(Number.isFinite);
  const year = new Date(now).getUTCFullYear();
  const months = new Date(now).getUTCMonth() + 1;
  const series: KpiTrend = { budget: [], utilized: [], available: [], paid: [], outstanding: [], hold: [], balance: [] };
  for (let i = 0; i < months; i++) {
    const t0 = Date.UTC(year, i, 1), t1 = i === months - 1 ? now : Date.UTC(year, i + 1, 1);
    // A past month closes just before the next one starts, so a posting dated the 1st (midnight
    // UTC) falls in its own month.
    const last = i === months - 1 ? t1 : t1 - 1;
    const points = [t0, ...eventTimes.filter((t) => t > t0 && t <= last), last].map(values);
    for (const key of Object.keys(series) as TrendKey[]) {
      const v = points.map((p) => p[key]);
      series[key].push({ start: t0, end: t1, open: v[0], close: v[v.length - 1], high: Math.max(...v), low: Math.min(...v) });
    }
  }
  return series;
}
/** The dashboard figures in USD; commitment, utilized and finance repeat other figures. */
export interface Kpis {
  budget: number; commitment: number; utilized: number; available: number; paid: number; outstanding: number;
  finance: number; hold: number; balance: number; notReceived: number; approval: number; projects: number;
  orders: number; requests: number;
}
export function kpis(s: State, company = "", project = "", budgetId = ""): Kpis {
  const os = liveOrders(s).filter(
      (o) =>
        (!company || o.companyId === company) &&
        (!project || o.projectId === project) &&
        (!budgetId || o.budgetId === budgetId),
    ),
    ids = new Set(os.filter((o) => !o.rejectedAt).map((o) => o.id)),
    rs = liveRequests(s).filter((r) => ids.has(r.orderId) && approved(r));
  const bs = s.budgets.filter(
    (b) =>
      (!company || b.companyId === company) &&
      (!project || b.projectId === project) &&
      (!budgetId || b.id === budgetId),
  );
  const budget = money(bs.reduce((a, b) => a + budgetAmount(b), 0)),
    commitment = money(
      os.filter((o) => committed(s, o)).reduce((a, o) => a + totalUSD(s, o), 0),
    );
  const sum = (fn: (r: PaymentRequest) => boolean) =>
    money(
      rs
        .filter(fn)
        .reduce(
          (a, r) =>
            a +
            r.amount /
              (r.rate || s.orders.find((o) => o.id === r.orderId)!.rate),
          0,
        ),
    );
  const paid = sum((r) => r.status === "Paid"),
    hold = sum(onHold),
    outstanding = sum((r) => r.status !== "Paid" && !onHold(r)),
    finance = outstanding,
    balance = money(commitment - paid - outstanding - hold);
  return {
    budget,
    commitment,
    utilized: commitment,
    available: money(budget - commitment),
    paid,
    outstanding,
    finance,
    hold,
    balance,
    notReceived: balance,
    approval: liveRequests(s).filter(
      (r) =>
        ids.has(r.orderId) &&
        RETIRED_STAGES.includes(r.status),
    ).length,
    projects: new Set(bs.map((b) => b.projectId)).size,
    orders: os.length,
    requests: rs.length,
  };
}
/** Figures in one currency's own units. */
export interface CurrencyStat { currency: string; budget: number; utilized: number; paid: number; outstanding: number; hold: number }
export function currencyStats(s: State, company = "", project = "", budgetId = ""): CurrencyStat[] {
  const os = liveOrders(s).filter(
      (o) =>
        (!company || o.companyId === company) &&
        (!project || o.projectId === project) &&
        (!budgetId || o.budgetId === budgetId) &&
        !o.rejectedAt,
    ),
    ids = new Set(os.map((o) => o.id));
  return s.currencies
    .map((c) => {
      const bs = s.budgets.filter(
          (b) =>
            (!company || b.companyId === company) &&
            (!project || b.projectId === project) &&
            (!budgetId || b.id === budgetId) &&
            (b.currency || "USD") === c.id,
        ),
        orders = os.filter((o) => o.currency === c.id && committed(s, o)),
        rs = liveRequests(s).filter(
          (r) => ids.has(r.orderId) && approved(r) && r.currency === c.id,
        ),
        sum = (fn: (r: PaymentRequest) => boolean) => money(rs.filter(fn).reduce((a, r) => a + r.amount, 0));
      return {
        currency: c.id,
        budget: money(
          bs.reduce(
            (a, b) =>
              a + b.categories.reduce((v, x) => v + Number(x.amount), 0),
            0,
          ),
        ),
        utilized: money(orders.reduce((a, o) => a + o.total, 0)),
        paid: sum((r) => r.status === "Paid"),
        outstanding: sum((r) => r.status !== "Paid" && !onHold(r)),
        hold: sum(onHold),
      };
    })
    .filter((c) => c.budget || c.utilized || c.paid || c.outstanding || c.hold);
}
export function categoryUsed(s: State, budgetId: string, categoryId: string, exclude?: string): number {
  return money(
    liveOrders(s)
      .filter(
        (o) => o.id !== exclude && o.budgetId === budgetId && committed(s, o),
      )
      .reduce(
        (a, o) =>
          a +
          (o.allocations.find((x) => x.categoryId === categoryId)?.amount ||
            0) /
            o.rate,
        0,
      ),
  );
}
// Category overrun warnings for an order; an open budget has no spending limit, so none.
export function warnings(s: State, o: Order): string[] {
  const b = s.budgets.find((b) => b.id === o.budgetId)!;
  if (isOpenBudget(b)) return [];
  return o.allocations
    .filter(
      (a) =>
        categoryUsed(s, o.budgetId, a.categoryId, o.id) + a.amount / o.rate >
        b.categories.find((c) => c.id === a.categoryId)!.amount / (b.rate || 1) +
          0.005,
    )
    .map(
      (a) =>
        `${b.categories.find((c) => c.id === a.categoryId)!.name}: budget exceeded. Inform Finance of additional budget approvals.`,
    );
}
function audit(s: State, u: Pick<User, "id" | "name">, action: string, entity: string, companyId: string | undefined, detail = "", now = Date.now()) {
  s.audit.push({
    id: randomId(),
    at: new Date(now).toISOString(),
    userId: u.id,
    user: u.name,
    action,
    entity,
    companyId,
    detail,
  });
}
function issue(s: State, o: Pick<Order, "companyId" | "projectId">, kind: "order" | "payment", now: number): string {
  const key = `${o.companyId}:${o.projectId}:${kind}`,
    n = (s.counters![key] || 0) + 1,
    format =
      kind === "order" ? s.settings.orderFormat : s.settings.numberFormat,
    number = format
      .replaceAll(
        "{COMPANY}",
        s.companies.find((c) => c.id === o.companyId)!.code,
      )
      .replaceAll(
        "{PROJECT}",
        s.projects.find((p) => p.id === o.projectId)!.code,
      )
      .replaceAll("{YYYY}", String(new Date(now).getUTCFullYear()))
      .replaceAll("{SEQ}", String(n).padStart(6, "0"));
  need(
    ![...s.orders, ...s.requests].some((r) => r.number === number),
    "Number format would create a duplicate; change the format in Settings",
  );
  s.counters![key] = n;
  return number;
}
// Roles combined into another (Requester into Finance) move on every load, whatever the
// data version, so no stored user keeps a role that no longer exists.
function mergeRoles(s: any, now: number) {
  for (const u of s.users || []) {
    if (!Object.hasOwn(MERGED_ROLES, u.role)) continue;
    const from = u.role;
    u.role = MERGED_ROLES[from];
    audit(s, SYSTEM, "user.migrated", u.id, undefined, `${u.username}: ${from} role combined into ${u.role}`, now);
  }
}
export function migrateState(s: any, now: number = Date.now()): State {
  mergeRoles(s, now);
  if (
    s.version >= 3 &&
    Array.isArray(s.tasks) &&
    s.counters &&
    s.orders.every((o: any) => o.number) &&
    s.requests.every((r: any) => r.currency)
  )
    return s;
  s.counters ||= {};
  s.settings.orderFormat ||= "{COMPANY}-{PROJECT}-REQ-{SEQ}";
  s.settings.numberFormat = "{COMPANY}-{PROJECT}-PAY-{SEQ}";
  for (const list of [s.companies, s.projects])
    for (const x of list) {
      if (!x.code) {
        const base =
          x.name
            .split(/\s+/)
            .map((w: string) => w[0])
            .join("")
            .replace(/[^a-z0-9]/gi, "")
            .toUpperCase()
            .slice(0, 8) || "CODE";
        let code = base,
          i = 1;
        while (
          list.some(
            (y: any) =>
              y !== x &&
              y.code === code &&
              (list === s.companies || y.companyId === x.companyId),
          )
        )
          code = base + i++;
        x.code = code;
      }
    }
  for (const b of s.budgets) {
    b.currency ||= "USD";
    b.rate ||= 1;
  }
  for (const o of s.orders) {
    o.number ||= issue(s, o, "order", now);
    o.files ||= [];
  }
  for (const r of s.requests) {
    const o = s.orders.find((o: any) => o.id === r.orderId);
    r.currency ||= o.currency;
    r.rate ||= o.rate;
    r.orderAmount ??= r.amount;
    r.orderRate ||= o.rate;
    r.files ||= [];
    if (r.payment) {
      r.payment.files ||= r.payment.file ? [r.payment.file] : [];
      delete r.payment.file;
    }
    // Approval stages are retired: anything waiting for an approver now waits for Finance.
    if (RETIRED_STAGES.includes(r.status)) {
      const from = r.status;
      r.status = "Finance";
      r.finalApprovedAt ||= new Date(now).toISOString();
      if (o && !o.committedAt) {
        o.committedAt = r.finalApprovedAt;
        o.commitmentRequestId = r.id;
      }
      audit(s, SYSTEM, "workflow.migrated", r.id, r.companyId, `Approval workflow removed; moved from ${from} to Finance`, now);
    }
    const key = `${r.companyId}:${o.projectId}:payment`;
    s.counters[key] = Math.max(
      s.counters[key] || 0,
      Number(r.number?.match(/(\d+)$/)?.[1]) || 0,
    );
  }
  for (const o of s.orders)
    if (o.amendment && RETIRED_STAGES.includes(o.amendment.status)) {
      const from = o.amendment.status;
      o.amendment.status = "Finance";
      audit(s, SYSTEM, "workflow.migrated", o.id, o.companyId, `Approval workflow removed; amendment moved from ${from} to Finance`, now);
    }
  for (const u of s.users) {
    if (RETIRED_ROLES.includes(u.role)) {
      const from = u.role;
      u.role = "Viewer";
      audit(s, SYSTEM, "user.migrated", u.id, undefined, `${u.username}: ${from} role retired; now Viewer`, now);
    }
    delete u.team;
    delete u.approvalLevel;
  }
  s.tasks ||= [];
  s.version = 3;
  return s;
}
const SYSTEM: Pick<User, "id" | "name"> = { id: "system", name: "System" };
export function visibleState(s: State, u: User): State {
  const out = structuredClone(s);
  out.tasks ||= [];
  for (const k of ["companies", "projects", "tasks", "budgets", "orders", "requests"])
    (out as any)[k] = (out as any)[k].filter((c: { id: string; companyId?: string }) =>
      access(u, k === "companies" ? c.id : c.companyId),
    );
  out.audit = out.audit.filter(
    (c) =>
      (!c.companyId || access(u, c.companyId)) &&
      (u.role === "Admin" || c.companyId),
  );
  out.users = out.users.map(
    ({
      id,
      name,
      username,
      email,
      role,
      companies,
      groupAccess,
      active,
    }) => ({
      id,
      name,
      username,
      ...(u.role === "Admin" ? { email } : {}),
      role,
      companies,
      groupAccess,
      active,
    }),
  );
  // Planning sees projects and their tasks only: no budgets, requests, suppliers, locks or
  // financial history.
  if (u.role === "Planning") {
    out.budgets = [];
    out.orders = [];
    out.requests = [];
    out.suppliers = [];
    out.locks = {};
    out.audit = out.audit.filter((c) => typeof c.action === "string" && c.action.startsWith("task."));
  }
  if (u.role !== "Admin")
    out.users = out.users.filter(
      (x) =>
        x.id === u.id ||
        x.groupAccess ||
        (x.companies || []).some((c) => access(u, c)),
    );
  delete out.sequence;
  delete out.counters;
  function strip(v: any) {
    if (!v || typeof v !== "object") return;
    for (const k of Object.keys(v))
      if (k === "data" && typeof v[k] === "string") delete v[k];
      else strip(v[k]);
  }
  // Deleted records leave every working list. Only Admin receives them, separately, for
  // the Deleted page where they are reviewed and restored.
  const deletedOrders = out.orders.filter(isDeleted),
    deletedRequests = out.requests.filter(isDeleted);
  out.orders = out.orders.filter((o) => !o.deleted);
  out.requests = out.requests.filter((r) => !r.deleted);
  if (u.role === "Admin") {
    out.deletedOrders = deletedOrders;
    out.deletedRequests = deletedRequests;
  }
  for (const list of [out.orders, out.requests, out.deletedOrders || [], out.deletedRequests || []])
    list.forEach(strip);
  return out;
}
function documentCheck(f: FileRef) {
  need(
    f &&
      f.type === "application/pdf" &&
      text(f.name).toLowerCase().endsWith(".pdf"),
    "Upload a PDF document",
  );
  need(
    typeof f.data === "string" &&
      f.data.startsWith("JVBERi0") &&
      f.data.length <= 2800000,
    "PDF must be valid and at most 2 MB",
  );
}
// Supporting PDFs are optional on requests, amendments and payments; they are required only
// when Finance has explicitly asked for additional documents.
function documents(files: FileRef[] = [], required = false): FileRef[] {
  need(
    Array.isArray(files) && (!required || files.length),
    "Attach supporting PDFs",
  );
  files.forEach(documentCheck);
  need(
    files.reduce((a, f) => a + f.data!.length, 0) <= 2800000,
    "Combined uploads must be at most 2 MB",
  );
  return files;
}
function findOrder(s: State, id: string | undefined, u: User, { deleted = false } = {}): Order {
  const o = s.orders.find((o) => o.id === id);
  need(o && access(u, o.companyId), "Order not available");
  need(deleted || !o.deleted, "This request has been deleted");
  return o;
}
function findRequest(s: State, id: string | undefined, u: User, { deleted = false } = {}): PaymentRequest {
  const r = s.requests.find((r) => r.id === id);
  need(r && access(u, r.companyId), "Request not available");
  need(deleted || !r.deleted, "This payment request has been deleted");
  return r;
}
function restoreRecord(x: Order | PaymentRequest, u: User, at: string) {
  x.deletionHistory ||= [];
  x.deletionHistory.push({ ...x.deleted!, restoredAt: at, restoredBy: u.name, restoredById: u.id });
  delete x.deleted;
}
function checkLock(s: State, u: User, id: string, now: number, required = true) {
  const l = s.locks[id];
  need(
    !l || l.expires <= now || l.userId === u.id,
    "This record is opened by another user",
  );
  if (required)
    need(
      l && l.userId === u.id && l.expires > now,
      "Open this record again to obtain a lock",
    );
}
/** Which supporting PDF to fetch: `kind` is order, amendment, amendment-history, amendment-attempt,
 * request or payment; `version` and `side` pick an amendment version and its data or previous. */
export interface SupportingFileRef { id: string; kind: string; index?: number | string; version?: string; side?: string }
export function supportingFile(s: State, u: User | null | undefined, { id, kind, index = 0, version, side = "data" }: SupportingFileRef, now: number = Date.now()): FileRef {
  need(u && u.active !== false, "Active user required");
  need(u.role !== "Planning", "Record not available"); // Planning has no financial records
  need(Number.isInteger(Number(index)) && Number(index) >= 0, "Invalid file index");
  const parent = ["order", "amendment", "amendment-history", "amendment-attempt"].includes(kind);
  need(parent || ["request", "payment"].includes(kind), "Invalid document type");
  // Admin reviews the documents of deleted records on the Deleted page.
  const review = { deleted: u.role === "Admin" };
  const rec = parent ? findOrder(s, id, u, review) : findRequest(s, id, u, review);
  checkLock(s, u, id, now);
  let files: FileRef[] | undefined;
  if (kind === "order") files = rec.files;
  else if (kind === "amendment") files = (rec as Order).amendment?.data.files;
  else if (kind === "amendment-history" || kind === "amendment-attempt") {
    need(["data", "previous"].includes(side), "Invalid document version");
    const versions = kind === "amendment-history" ? (rec as Order).amendments : (rec as Order).amendmentAttempts;
    const amendment = versions?.find((m) => m.id === version);
    files = amendment?.[side as "data" | "previous"]?.files;
  } else if (kind === "request") files = rec.files;
  else files = (rec as PaymentRequest).payment?.files;
  const file = files?.[Number(index)];
  need(file, "File not available");
  return file;
}
function validateOrder(s: State, u: User | null | undefined, d: any, exclude?: string): OrderFields {
  need(canCreateRequests(u), "Finance or Admin role required");
  need(access(u, d.companyId), "Company access required");
  need(
    s.projects.some((p) => p.id === d.projectId && p.companyId === d.companyId),
    "Select a valid project",
  );
  const b = s.budgets.find(
    (b) =>
      b.id === d.budgetId &&
      b.projectId === d.projectId &&
      b.companyId === d.companyId,
  );
  need(b, "Select an approved budget");
  need(
    s.suppliers.some((x) => x.id === d.supplierId),
    "Select a supplier",
  );
  const c = s.currencies.find((c) => c.id === d.currency);
  need(c && positive(c.rate), "Currency rate not configured");
  need(positive(d.total), "Total amount must be positive");
  need(text(d.po) && text(d.description), "PO and description are required");
  need(
    Array.isArray(d.allocations) && d.allocations.length > 0,
    "Allocate the order to budget categories",
  );
  need(
    new Set(d.allocations.map((a: any) => a.categoryId)).size ===
      d.allocations.length,
    "Each category can appear once",
  );
  for (const a of d.allocations)
    need(
      b.categories.some((c) => c.id === a.categoryId) && positive(a.amount),
      "Enter a positive amount for every selected category",
    );
  need(
    Math.abs(
      money(d.allocations.reduce((a: number, c: any) => a + Number(c.amount), 0)) -
        money(d.total),
    ) < 0.005,
    "Category amounts must equal the full order amount",
  );
  need(
    !liveOrders(s).some(
      (o) =>
        o.id !== exclude &&
        o.companyId === d.companyId &&
        norm(o.po) === norm(d.po),
    ),
    "Duplicate PO number in this company",
  );
  if (text(d.invoice))
    need(
      !liveOrders(s).some(
        (o) =>
          o.id !== exclude &&
          o.supplierId === d.supplierId &&
          norm(o.invoice) === norm(d.invoice),
      ),
      "Duplicate invoice number for this supplier",
    );
  const files = documents(d.files ?? []);
  return {
    companyId: d.companyId,
    projectId: d.projectId,
    budgetId: d.budgetId,
    supplierId: d.supplierId,
    currency: d.currency,
    rate: c.rate,
    total: money(d.total),
    po: text(d.po),
    invoice: text(d.invoice),
    description: text(d.description),
    allocations: d.allocations.map((a: any) => ({
      categoryId: a.categoryId,
      amount: money(a.amount),
    })),
    files,
  };
}
type PaymentFields = Pick<PaymentRequest, "currency" | "rate" | "amount" | "orderAmount" | "orderRate" | "percent" | "date" | "terms">;
function paymentData(s: State, o: Order, d: any, exclude?: string): PaymentFields {
  const currency = d.currency || o.currency,
    c = s.currencies.find((c) => c.id === currency);
  need(c && positive(c.rate), "Select a payment currency");
  const existing = s.requests.find((r) => r.id === exclude),
    rate =
      existing?.currency === currency
        ? existing!.rate
        : currency === o.currency
          ? o.rate
          : c.rate,
    amount =
      d.amount !== undefined && d.amount !== ""
        ? money(d.amount)
        : money(((o.total * Number(d.percent)) / 100 / o.rate) * rate),
    orderAmount = money((amount / rate) * o.rate),
    percent = Number(((orderAmount / o.total) * 100).toFixed(6));
  need(
    positive(amount) && percent <= 100.000001,
    "Payment percentage must be between 0 and 100",
  );
  const limit =
    o.amendment && o.amendment.status !== "Rejected"
      ? Math.min(o.total, o.amendment.data.total)
      : o.total;
  need(
    orderAmount + reservation(s, o, exclude) <= limit + 0.005,
    "Payment requests exceed the remaining order balance",
  );
  const date = text(d.date) || today();
  need(
    /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)),
    "Enter a valid request date",
  );
  return {
    currency,
    rate,
    amount,
    orderAmount,
    orderRate: o.rate,
    percent,
    date,
    terms: text(d.terms) || "Payment against order",
  };
}
// A new payment request goes straight to Finance (Revision 4); there is no separate submit step.
// Only a request Finance returns becomes a Draft, which is corrected and submitted again.
function createPayment(s: State, u: User, o: Order, d: any, now: number): PaymentRequest {
  need(!o.rejectedAt, "This request was rejected");
  const at = new Date(now).toISOString();
  const r: PaymentRequest = {
    ...paymentData(s, o, d),
    id: randomId(),
    orderId: o.id,
    companyId: o.companyId,
    number: issue(s, o, "payment", now),
    status: "Finance",
    requestedBy: o.requestedBy,
    createdBy: u.id,
    createdAt: at,
    finalApprovedAt: at,
    approvals: [],
    history: [],
    remarks: [],
    files: [],
  };
  s.requests.push(r);
  // The first payment request of an order commits the order to its budget.
  if (!o.committedAt) {
    o.committedAt = at;
    o.commitmentRequestId = r.id;
  }
  return r;
}
function orderSnapshot(o: Order): OrderSnapshot {
  const { amendment, amendments, amendmentAttempts, ...details } = o;
  return structuredClone(details);
}
// Any master data record, as master.save handles them.
type MasterRecord = Partial<Company & Project & Budget & Supplier & Currency> & { id: string; name: string };
export function apply(s: State, u: User, a: Command, now: number = Date.now()): State {
  if (a.type === 'import.create' || a.type === 'import.preview') {
    const { kind, rows, files = [] } = a.data || {};
    need(u && u.active !== false, 'Active user required');
    need(importFields[kind as ImportKind], 'Invalid import type');
    need(['orders', 'payments'].includes(kind) ? canCreateRequests(u)
      : ['suppliers', 'paymentUpdates'].includes(kind) ? isFinanceAdmin(u) : u.role === 'Admin', 'Your role cannot import these records');
    need(Array.isArray(rows) && rows.length > 0 && rows.length <= 100, 'Import between 1 and 100 records');
    need(Array.isArray(files) && JSON.stringify(files).length <= 2800000, 'Combined supporting PDFs must not exceed 2 MB');
    const next = structuredClone(s), errors = [];
    for (const [index, row] of rows.entries()) {
      try {
        const cmd = importCommand(next, u, kind, row.values, files);
        // Payment creation keeps the ordinary lock contract of its parent, and a payment update
        // that of its payment request: the row locks the record, then restores whoever had it.
        const lockId = cmd.type === 'request.create' ? cmd.data.orderId : cmd.type === 'import.update' ? cmd.id : null;
        const previousLock = lockId ? next.locks?.[lockId] : null;
        if (lockId) apply(next, u, { type: 'lock', id: lockId }, now);
        // A payment update is one or more ordinary request actions, each checked and audited.
        for (const step of cmd.type === 'import.update' ? (cmd as ImportUpdateCommand).steps : [cmd]) apply(next, u, step, now);
        if (lockId) {
          if (previousLock) next.locks[lockId] = previousLock;
          else apply(next, u, { type: 'unlock', id: lockId }, now);
        }
      } catch (error) { errors.push(`Row ${row.line || index + 2}: ${(error as Error).message}`); }
    }
    need(!errors.length, errors.join('\n'));
    if (a.type === 'import.create') {
      audit(next, u, 'import.create', kind, undefined, `${rows.length} records imported`, now);
      Object.assign(s, next);
    }
    return s;
  }
  migrateState(s, now);
  need(u?.active !== false, "User is inactive");
  const d = a.data || {};
  let company,
    entity = a.id || "",
    detail = "";
  const at = new Date(now).toISOString();
  if (a.type === "lock" || a.type === "unlock") {
    const rec =
      s.requests.find((x) => x.id === a.id) ||
      s.orders.find((x) => x.id === a.id);
    // Planning never opens requests (no financial records), so it cannot lock them either.
    need(rec && access(u, rec.companyId) && u.role !== "Planning", "Record not available");
    // Only Admin opens deleted records (to review them); anyone may let go of a lock.
    need(a.type === "unlock" || !rec.deleted || u.role === "Admin", "Record not available");
    const l = s.locks[a.id!];
    if (a.type === "lock") {
      checkLock(s, u, a.id!, now, false);
      s.locks[a.id!] = {
        userId: u.id,
        name: u.name,
        expires: now + s.settings.lockMinutes * 60000,
      };
    } else {
      need(
        !l || l.userId === u.id || isFinanceAdmin(u),
        "Only Finance or Admin can release another user’s lock",
      );
      delete s.locks[a.id!];
      if (l && l.userId !== u.id)
        audit(s, u, "Admin unlocked", a.id!, rec.companyId, l.name, now);
    }
    return s;
  }
  if (a.type === "order.create") {
    const data = validateOrder(s, u, d),
      o = {
        ...data,
        id: randomId(),
        requestedBy: u.id,
        createdBy: u.id,
        createdAt: at,
      } as Order;
    o.number = issue(s, o, "order", now);
    if (d.payment) paymentData(s, o, d.payment);
    s.orders.push(o);
    if (d.payment) {
      const r = createPayment(s, u, o, d.payment, now);
      audit(s, u, "request.create", r.id, o.companyId, r.number, now);
    }
    entity = o.id;
    company = o.companyId;
    detail = `${o.number}; PO ${o.po}; ${o.currency} ${o.total}`;
  } else if (a.type === "order.edit" || a.type === "order.amend") {
    const o = findOrder(s, a.id, u);
    checkLock(s, u, o.id, now);
    need(
      !o.rejectedAt && canManageRequest(u, o),
      "Only the original requester, Finance or Admin can amend this request",
    );
    need(
      !o.amendment || ["Rejected", "Draft"].includes(o.amendment.status),
      "An amendment is already in progress",
    );
    const next = validateOrder(s, u, d, o.id);
    need(
      (["companyId", "projectId", "currency"] as const).every(
        (k) => next[k] === o[k],
      ),
      "Company, project and order currency cannot change after numbering",
    );
    next.rate = o.rate;
    need(
      next.total + 0.005 >= reservation(s, o),
      "Reject conflicting payment requests before reducing the order total",
    );
    need(text(d.reason), "Amendment reason required");
    if (o.amendment) {
      o.amendmentAttempts ||= [];
      o.amendmentAttempts.push(o.amendment);
    }
    o.amendment = {
      id: randomId(),
      previous: orderSnapshot(o),
      data: next,
      reason: text(d.reason),
      status: "Finance",
      companyId: o.companyId,
      requestedBy: u.id,
      approvals: [],
      history: [],
      createdAt: at,
    };
    company = o.companyId;
    detail = d.reason;
  } else if (a.type.startsWith("amendment.")) {
    const o = findOrder(s, a.id, u),
      m = o.amendment;
    checkLock(s, u, o.id, now);
    need(m && !o.rejectedAt, "No pending amendment");
    const action = a.type.split(".")[1];
    need(
      ["approve", "return", "reject"].includes(action),
      "Unknown amendment action",
    );
    need(
      (m.status === "Finance" && financeActor(u, m)) ||
        (action === "reject" && u.role === "Admin" && m.status === "Finance"),
      "You cannot review this amendment",
    );
    need(action === "approve" || text(d.reason), "Reason is required");
    m.history.push({
      stage: m.status,
      action,
      by: u.name,
      userId: u.id,
      at,
      reason: text(d.reason),
    });
    if (action === "approve") {
      need(financeActor(u, m), "You cannot approve this amendment");
      m.approvals.push({ stage: m.status, by: u.name, userId: u.id, at });
      {
        need(
          m.data.total + 0.005 >= reservation(s, o),
          "Reject conflicting payment requests before reducing the order total",
        );
        validateOrder(
          s,
          s.users.find((x) => x.id === o.requestedBy),
          m.data,
          o.id,
        );
        o.amendments ||= [];
        o.amendments.push({
          ...m,
          previous: orderSnapshot(o),
          approvedAt: at,
        });
        Object.assign(o, m.data);
        delete o.amendment;
      }
    } else if (action === "return") {
      m.status = "Draft";
      m.approvals = [];
    } else {
      m.status = "Rejected";
    }
    company = o.companyId;
    detail = text(d.reason);
  } else if (a.type === "amendment.resubmit") {
    fail("Use a corrected amendment proposal");
  } else if (a.type === "order.reject") {
    const o = findOrder(s, a.id, u);
    checkLock(s, u, o.id, now);
    need(isFinanceAdmin(u), "Finance or Admin required");
    need(!o.rejectedAt, "Request already rejected");
    need(text(d.reason), "Reason is required");
    need(
      liveRequests(s)
        .filter((r) => r.orderId === o.id)
        .every((r) => r.status === "Rejected"),
      "Reject all child payment requests first; paid requests require Admin payment deletion first",
    );
    o.rejectedAt = at;
    o.rejectedBy = u.id;
    o.rejectionReason = text(d.reason);
    company = o.companyId;
    detail = d.reason;
  } else if (a.type === "order.delete") {
    // A request goes only when nothing has been processed under it: its draft payment
    // requests are deleted with it; any other payment request must be deleted first.
    need(u.role === "Admin", "Only Admin can delete a request");
    const o = findOrder(s, a.id, u);
    checkLock(s, u, o.id, now);
    need(text(d.reason), "Reason is required");
    const children = liveRequests(s).filter((r) => r.orderId === o.id);
    const processed = children.filter((r) => r.status !== "Draft");
    need(
      !processed.length,
      `Delete its processed payment requests first: ${processed.map((r) => r.number).join(", ")}`,
    );
    for (const r of children) checkLock(s, u, r.id, now, false);
    const mark = { id: randomId(), at, by: u.name, userId: u.id, reason: text(d.reason) };
    o.deleted = mark;
    for (const r of children) {
      r.deleted = { ...mark, withOrder: o.id };
      delete s.locks[r.id];
    }
    delete s.locks[o.id];
    entity = o.id;
    company = o.companyId;
    detail = `${o.number}${children.length ? ` and ${children.length} draft payment request${children.length === 1 ? "" : "s"}` : ""}: ${text(d.reason)}`;
  } else if (a.type === "request.delete") {
    // Any payment request, whatever its status; its payment and history are kept for review.
    need(u.role === "Admin", "Only Admin can delete a payment request");
    const r = findRequest(s, a.id, u);
    checkLock(s, u, r.id, now);
    need(text(d.reason), "Reason is required");
    r.deleted = { id: randomId(), at, by: u.name, userId: u.id, reason: text(d.reason) };
    delete s.locks[r.id];
    entity = r.id;
    company = r.companyId;
    detail = `${r.number} (${r.status}): ${text(d.reason)}`;
  } else if (a.type === "order.restore") {
    need(u.role === "Admin", "Only Admin can restore a request");
    const o = findOrder(s, a.id, u, { deleted: true });
    need(o.deleted, "This request is not deleted");
    checkLock(s, u, o.id, now, false);
    // References reused while it was deleted would otherwise become duplicates.
    need(
      !liveOrders(s).some((x) => x.companyId === o.companyId && norm(x.po) === norm(o.po)),
      `Another request in this company now uses PO ${o.po}`,
    );
    if (text(o.invoice))
      need(
        !liveOrders(s).some((x) => x.supplierId === o.supplierId && norm(x.invoice) === norm(o.invoice)),
        `Another request from this supplier now uses invoice ${o.invoice}`,
      );
    const lost = deletedCategory(s, o);
    need(lost === undefined, `Budget category ${lost} was deleted, so this request can no longer be restored`);
    const children = s.requests.filter((r) => r.orderId === o.id && r.deleted?.id === o.deleted!.id);
    restoreRecord(o, u, at);
    for (const r of children) restoreRecord(r, u, at);
    entity = o.id;
    company = o.companyId;
    detail = `${o.number}${children.length ? ` and ${children.length} draft payment request${children.length === 1 ? "" : "s"}` : ""}`;
  } else if (a.type === "request.restore") {
    need(u.role === "Admin", "Only Admin can restore a payment request");
    const r = findRequest(s, a.id, u, { deleted: true });
    need(r.deleted, "This payment request is not deleted");
    const o = s.orders.find((o) => o.id === r.orderId);
    need(o && !o.deleted, "Restore its main request first");
    checkLock(s, u, r.id, now, false);
    if (r.status !== "Rejected") {
      need(!o.rejectedAt, "Its main request was rejected after this payment request was deleted");
      const limit =
        o.amendment && o.amendment.status !== "Rejected"
          ? Math.min(o.total, o.amendment.data.total)
          : o.total;
      need(
        parentAmount(r) + reservation(s, o) <= limit + 0.005,
        "Restoring it would exceed the request's remaining balance; reject or delete the payment requests raised since",
      );
    }
    restoreRecord(r, u, at);
    entity = r.id;
    company = r.companyId;
    detail = `${r.number} (${r.status})`;
  } else if (a.type === "request.create") {
    const o = findOrder(s, d.orderId, u);
    need(
      canManageRequest(u, o),
      "Only the order requester, Finance or Admin can create a payment request",
    );
    checkLock(s, u, o.id, now);
    const r = createPayment(s, u, o, d, now);
    entity = r.id;
    company = o.companyId;
    detail = r.number;
  } else if (a.type.startsWith("request.")) {
    const r = findRequest(s, a.id, u),
      o = findOrder(s, r.orderId, u);
    checkLock(s, u, r.id, now);
    company = r.companyId;
    const action = a.type.split(".")[1];
    need(!o.rejectedAt, "Parent request is rejected");
    if (action === "edit" || action === "submit") {
      need(
        r.status === "Draft" && canManageRequest(u, r),
        "Only the requester, Finance or Admin can edit or submit a draft",
      );
      if (action === "edit") Object.assign(r, paymentData(s, o, d, r.id));
      else {
        need(
          reservation(s, o) <= o.total + 0.005,
          "Payment requests exceed order balance",
        );
        // Submitted requests go straight to Finance. The first submitted request of an
        // order commits the order to its budget.
        r.status = "Finance";
        r.approvals = [];
        r.finalApprovedAt = at;
        if (!o.committedAt) {
          o.committedAt = at;
          o.commitmentRequestId = r.id;
        }
      }
    } else if (["return", "reject"].includes(action)) {
      need(
        action === "reject" ? canReject(u, r) : stageActor(u, r),
        "You cannot review this stage",
      );
      need(text(d.reason), "Reason is required");
      r.history.push({
        stage: r.status,
        action,
        by: u.name,
        userId: u.id,
        at,
        reason: text(d.reason),
      });
      r.status = action === "return" ? "Draft" : "Rejected";
      r.approvals = [];
      delete r.finalApprovedAt;
      delete r.documentRequest;
      detail = text(d.reason);
    } else if (action === "documents") {
      need(
        financeActor(u, r) && ["Finance", "On Hold"].includes(r.status),
        "Finance role and submitted request required",
      );
      need(text(d.reason), "Specify the additional documents required");
      r.documentRequest = {
        description: text(d.reason),
        by: u.name,
        at,
        returnStatus: r.status,
      };
      r.status = "Documents Required";
      detail = d.reason;
    } else if (action === "support") {
      need(
        r.status === "Documents Required" && canManageRequest(u, r),
        "Only the original requester or Admin can supply these documents",
      );
      const files = documents(d.files, true);
      r.files.push(...files);
      r.history.push({
        stage: r.status,
        action: "Documents supplied",
        by: u.name,
        userId: u.id,
        at,
        reason: r.documentRequest!.description,
      });
      r.status = r.documentRequest!.returnStatus;
      delete r.documentRequest;
    } else if (action === "deletePayment") {
      need(isFinanceAdmin(u), "Only Finance or Admin can delete a payment");
      need(r.status === "Paid" && r.payment, "Paid request required");
      need(text(d.reason), "Reason is required");
      delete r.payment;
      r.status = "Finance";
      r.history.push({
        stage: "Paid",
        action: "Payment deleted",
        by: u.name,
        userId: u.id,
        at,
        reason: text(d.reason),
      });
      detail = text(d.reason);
    } else if (["remark", "hold", "resume", "pay"].includes(action)) {
      need(
        financeActor(u, r) && ["Finance", "On Hold"].includes(r.status),
        "Finance role and submitted request required",
      );
      if (action === "remark" || action === "hold") {
        need(text(d.reason), "Reason or remark required");
        r.remarks.push({ by: u.name, at, text: text(d.reason) });
        detail = text(d.reason);
      }
      if (action === "hold") r.status = "On Hold";
      if (action === "resume") r.status = "Finance";
      if (action === "pay") {
        need(r.status === "Finance", "Release the hold before payment");
        need(
          ["Cheque", "Transfer", "TT"].includes(d.paymentType),
          "Select a payment type",
        );
        need(
          /^\d{4}-\d{2}-\d{2}$/.test(text(d.paymentDate)) &&
            !Number.isNaN(Date.parse(d.paymentDate)) &&
            d.paymentDate <= today(now),
          "Enter a valid payment date no later than today",
        );
        const files = documents(d.files || (d.file ? [d.file] : []), false);
        r.payment = {
          amount: r.amount,
          currency: r.currency,
          date: d.paymentDate,
          type: d.paymentType,
          files,
          by: u.name,
          userId: u.id,
          at,
        };
        r.status = "Paid";
        detail = `${r.amount} ${r.currency}, ${d.paymentType}, ${d.paymentDate}`;
      }
    } else fail("Unknown request action");
  } else if (a.type === "master.save") {
    need(isFinanceAdmin(u), "Finance or Admin required");
    const kind: MasterKind = d.kind;
    need(MASTER_KINDS.includes(kind), "Invalid master type");
    need(masterKinds(u).includes(kind), "Finance can change suppliers only; other master data is Admin's");
    const rec = structuredClone(d.record);
    need(text(rec.name), "Name required");
    const prev = (s[kind] as MasterRecord[]).find((x) => x.id === rec.id);
    let removed: Category[] = [];
    if (kind === "companies" || kind === "projects") {
      rec.code = norm(rec.code);
      need(
        /^[A-Z0-9]{2,12}$/.test(rec.code),
        "Short code must contain 2–12 letters or digits",
      );
      need(
        !(s[kind] as MasterRecord[]).some(
          (x) =>
            x.id !== rec.id &&
            x.code === rec.code &&
            (kind === "companies" || x.companyId === rec.companyId),
        ),
        "Short code already exists",
      );
    }
    if (kind === "companies" || kind === "suppliers")
      need(
        !(s[kind] as MasterRecord[]).some(
          (x) => x.id !== rec.id && norm(x.name) === norm(rec.name),
        ),
        "Duplicate master name",
      );
    if (kind === "projects")
      need(
        s.companies.some((c) => c.id === rec.companyId),
        "Select company",
      );
    if (kind === "budgets") {
      need(
        s.projects.some(
          (p) => p.id === rec.projectId && p.companyId === rec.companyId,
        ),
        "Select project and company",
      );
      need(
        Array.isArray(rec.categories) && rec.categories.length,
        "Add budget categories",
      );
      need(
        new Set(rec.categories.map((c: Category) => norm(c.name))).size ===
          rec.categories.length,
        "Category names must be unique",
      );
      rec.categories.forEach((c: Category) =>
        need(
          text(c.name) && positive(c.amount),
          "Category name and approved amount required",
        ),
      );
      const currency = s.currencies.find(
        (c) => c.id === (rec.currency || "USD"),
      );
      need(currency, "Select budget currency");
      rec.currency = currency.id;
      rec.rate = prev?.currency === rec.currency ? prev!.rate : currency.rate;
      rec.type = rec.type === "Open" ? "Open" : "Closed";
      // The budget date is the posting date of its approval, not the day it was entered.
      rec.date = text(rec.date);
      need(isDay(rec.date) && rec.date <= today(now), "Enter a valid budget date no later than today");
      if (prev) {
        need(text(d.reason), "Budget revision reason required");
        need(
          prev.companyId === rec.companyId && prev.projectId === rec.projectId,
          "Budget company/project cannot change",
        );
        // Each revision has its own posting date, from the budget date on and in order.
        const date = text(d.date);
        need(isDay(date) && date <= today(now), "Enter a valid revision date no later than today");
        const dated = revisionDates(prev);
        need(date >= rec.date && dated.every((x) => x >= rec.date), "A revision cannot be dated before the budget date");
        need(dated.every((x) => x <= date), "A revision cannot be dated before an earlier revision");
        // A category can be deleted only when no request refers to it; deleted requests
        // that do can no longer be restored.
        removed = prev.categories!.filter((c: Category) => !rec.categories.some((x: Category) => x.id === c.id));
        for (const c of removed) {
          const o = liveOrders(s).find((o) => orderCategoryRefs(o).some((r) => r.budgetId === prev.id && r.categoryId === c.id));
          need(!o, `Category ${c.name} is used by request ${o?.number} and cannot be deleted`);
        }
        rec.revisions = [
          ...(prev.revisions || []),
          {
            at: new Date(now).toISOString(),
            date,
            by: u.name,
            reason: text(d.reason),
            currency: prev.currency,
            rate: prev.rate,
            type: prev.type || "Closed",
            ...(prev.date ? { budgetDate: prev.date } : {}),
            categories: structuredClone(prev.categories),
          },
        ];
      } else rec.revisions = [];
    }
    if (kind === "currencies") {
      rec.id = norm(rec.id);
      need(
        /^[A-Z]{3}$/.test(rec.id) && positive(rec.rate),
        "Currency must have a 3-letter code and positive rate",
      );
      rec.rate = Number(rec.rate);
      need(rec.id !== "USD" || rec.rate === 1, "USD base rate must be 1");
    }
    if (prev && kind === "projects")
      need(prev.companyId === rec.companyId, "Project company cannot change");
    rec.id = rec.id || randomId();
    rec.name = text(rec.name);
    if (prev) (s[kind] as MasterRecord[])[(s[kind] as MasterRecord[]).indexOf(prev)] = rec;
    else (s[kind] as MasterRecord[]).push(rec);
    entity = rec.id;
    company = rec.companyId;
    detail = `${kind}: ${rec.name}${d.reason ? " — " + d.reason : ""}${removed.length ? ` · deleted categories: ${removed.map((c) => c.name).join(", ")}` : ""}`;
  } else if (a.type === "budget.addFunds") {
    // Finance and Admin add funds to an open budget: more to existing categories, or new
    // categories. The budget as it was before is kept as a revision, with what was added.
    need(isFinanceAdmin(u), "Finance or Admin required");
    const b = s.budgets.find((x) => x.id === a.id);
    need(b && access(u, b.companyId), "Budget not available");
    need(isOpenBudget(b), "Funds can be added only to an open budget");
    const reason = text(d.reason);
    need(reason, "Note required");
    // The posting date of the addition, from the budget date on and in order.
    const date = text(d.date);
    need(isDay(date) && date <= today(now), "Enter a valid date no later than today");
    need(!b.date || date >= b.date, "Funds cannot be dated before the budget date");
    need(revisionDates(b).every((x) => x <= date), "Funds cannot be dated before an earlier revision");
    need(Array.isArray(d.categories) && d.categories.length, "Add funds to at least one category");
    const categories = structuredClone(b.categories), added: Category[] = [];
    for (const x of d.categories) {
      const amount = money(x?.amount);
      need(positive(amount), "Each added amount must be more than zero");
      const c = typeof x.id === "string" ? categories.find((y) => y.id === x.id) : undefined;
      if (c) {
        need(!added.some((y) => y.id === c.id), "Add to each category once");
        c.amount = money(Number(c.amount) + amount);
        added.push({ id: c.id, name: c.name, amount });
      } else {
        const name = text(x.name);
        need(name, "Name each new category");
        need(!categories.some((y) => norm(y.name) === norm(name)), "Category names must be unique");
        const n = { id: randomId(), name, amount };
        categories.push(n);
        added.push({ ...n });
      }
    }
    const total = money(added.reduce((n, c) => n + c.amount, 0));
    b.revisions = [
      ...(b.revisions || []),
      { at, date, by: u.name, reason, currency: b.currency, rate: b.rate, type: b.type, categories: b.categories, added },
    ];
    b.categories = categories;
    entity = b.id;
    company = b.companyId;
    detail = `${b.name}: ${b.currency} ${total} added — ${reason}`;
  } else if (a.type === "user.save") {
    need(u.role === "Admin", "Admin required");
    const x = d.record;
    need(
      ROLES.includes(x.role) &&
        text(x.name) &&
        text(x.username) &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(x.email)),
      "Name, username, email and single role required",
    );
    need(
      !s.users.some(
        (y) =>
          y.id !== x.id &&
          (norm(y.username) === norm(x.username) ||
            norm(y.email) === norm(x.email)),
      ),
      "Username or email already exists",
    );
    need(
      x.role === "Admin" ||
        x.groupAccess ||
        (Array.isArray(x.companies) && x.companies.length),
      "Assign company access",
    );
    need(
      (x.companies || []).every((c: string) => s.companies.some((y) => y.id === c)),
      "Invalid company access",
    );
    const prev = s.users.find((y) => y.id === x.id);
    const user = {
      ...(prev || {}),
      id: x.id || randomId(),
      name: text(x.name),
      username: text(x.username),
      email: text(x.email).toLowerCase(),
      role: x.role,
      companies: x.companies || [],
      groupAccess: !!x.groupAccess,
      active: x.active !== false,
    };
    if (prev?.role === "Admin" && (user.role !== "Admin" || !user.active))
      need(
        s.users.some((y) => y.id !== user.id && y.role === "Admin" && y.active),
        "Keep at least one active Admin",
      );
    delete user.team;
    delete user.approvalLevel;
    if (prev) {
      delete prev.team;
      delete prev.approvalLevel;
      Object.assign(prev, user);
    } else s.users.push(user);
    entity = user.id;
    detail = `${user.username}: ${user.role}`;
  } else if (a.type === "task.save") {
    const x = d.record || {};
    const prev = x.id ? s.tasks.find((t) => t.id === x.id) : null;
    need(!x.id || prev, "Task not found");
    const p = s.projects.find((p) => p.id === (prev ? prev.projectId : x.projectId));
    need(p, "Select a valid project");
    need(canEditTasks(u, p.companyId), "Only Planning or Admin can change project tasks");
    const taskName = text(x.name);
    need(taskName && taskName.length <= 120, "Task name required (up to 120 characters)");
    need(TASK_STATUSES.includes(x.status), "Select a task status");
    const due = text(x.due);
    need(!due || (/^\d{4}-\d{2}-\d{2}$/.test(due) && !Number.isNaN(Date.parse(due))), "Enter a valid due date");
    const owner = text(x.owner).slice(0, 80);
    const task: Task = {
      ...(prev || { id: randomId(), createdAt: at, createdBy: u.id }),
      companyId: p.companyId,
      projectId: p.id,
      name: taskName,
      status: x.status,
      due,
      owner,
      updatedAt: at,
    };
    if (task.status === "Done") task.completedAt = prev?.status === "Done" ? prev.completedAt : at;
    else delete task.completedAt;
    if (prev) s.tasks[s.tasks.indexOf(prev)] = task;
    else s.tasks.push(task);
    entity = task.id;
    company = p.companyId;
    detail = `${p.name}: ${task.name} · ${task.status}`;
  } else if (a.type === "task.delete") {
    const t = s.tasks.find((t) => t.id === a.id);
    need(t, "Task not found");
    need(canEditTasks(u, t.companyId), "Only Planning or Admin can change project tasks");
    s.tasks.splice(s.tasks.indexOf(t), 1);
    company = t.companyId;
    detail = `${s.projects.find((p) => p.id === t.projectId)?.name || "Project"}: ${t.name}`;
  } else if (a.type === "settings.save") {
    need(u.role === "Admin", "Admin required");
    for (const key of ["orderFormat", "numberFormat"]) {
      const f = text(d[key]);
      need(
        f.length <= 100 &&
          ["{COMPANY}", "{PROJECT}", "{SEQ}"].every((t) => f.includes(t)) &&
          !/\{(?!COMPANY\}|PROJECT\}|SEQ\}|YYYY\})/.test(f),
        "Formats must contain {COMPANY}, {PROJECT} and {SEQ}; optional {YYYY}",
      );
    }
    need(
      d.orderFormat !== d.numberFormat,
      "Use distinct parent and payment formats",
    );
    need(Number(d.lockMinutes) === 10, "Lock duration is 10 minutes");
    s.settings = {
      orderFormat: text(d.orderFormat),
      numberFormat: text(d.numberFormat),
      lockMinutes: 10,
    };
    detail =
      "Numbering formats updated; existing references and counters retained";
  } else fail("Unknown action");
  audit(
    s,
    u,
    a.type === "request.deletePayment" ? "Payment deleted" : a.type,
    entity,
    company,
    detail,
    now,
  );
  return s;
}
