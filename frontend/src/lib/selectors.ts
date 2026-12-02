// Read-only derivations over the visible workspace state, shared by pages and dialogs.
import { canManageRequest, isFinanceAdmin, masterKinds, stageActor } from "../domain/domain.ts";
import { PAYMENT_UPDATE_TEMPLATE_ROWS } from "../domain/import-data.ts";
import type { MasterKind, Order, PaymentRequest, State, User } from "../domain/types.ts";
import type { AppState, Page, RecordKind, SortOrder } from "./types.ts";

type MaybeUser = User | null | undefined;
/** The list controls orderMatch and filteredRequests read (AppState provides them). */
export type RequestFilters = Pick<AppState, "company" | "project" | "search" | "from" | "to" | "statusFilter" | "financeOnly">;
/** The State members that hold named records. */
type NamedKind = "companies" | "projects" | "budgets" | "suppliers" | "currencies" | "users" | "tasks";

// Planning works on project tasks only; every other role sees the financial workspace.
export const isPlanning = (user: MaybeUser) => user?.role === "Planning";

// The pages a role may open, the first being where it lands. The server sends Planning no
// financial records, so these pages would be empty for it anyway.
export function allowedPages(user: MaybeUser): Page[] {
  if (isPlanning(user)) return ["projects", "project"];
  return ["dashboard", "projects", "project", "budgets", "requests",
    ...(isFinanceAdmin(user) ? ["master"] as const : []),
    ...(user?.role === "Admin" ? ["users", "audit", "deleted", "settings"] as const : [])];
}

// The Master Data tabs a role may open: every kind for Admin, Suppliers only for Finance.
export const masterTabs = (user: MaybeUser) => masterKinds(user) as MasterKind[];

export const nameOf = (state: State, kind: NamedKind, id: string | null | undefined) =>
  (state[kind] as { id: string; name: string }[]).find((x) => x.id === id)?.name || "—";

export function amendmentAttention(user: MaybeUser, o: Order) {
  return !o.rejectedAt && o.amendment && (stageActor(user, o.amendment) ||
    (o.amendment.status === "Draft" && canManageRequest(user, o)));
}

export function attention(user: MaybeUser, r: PaymentRequest) {
  return (["Draft", "Documents Required"].includes(r.status) && canManageRequest(user, r)) || stageActor(user, r);
}

// The payment update template's rows: each payment request the user can process now (with
// Finance or On Hold), by its system-generated reference, with read-only context to find it.
export function paymentUpdateRows(state: State, user: MaybeUser) {
  return state.requests
    .filter((r) => stageActor(user, r) && !state.orders.find((o) => o.id === r.orderId)?.rejectedAt)
    .sort((a, b) => a.number.localeCompare(b.number))
    .slice(0, PAYMENT_UPDATE_TEMPLATE_ROWS)
    .map((r) => {
      const o = state.orders.find((x) => x.id === r.orderId);
      return [r.number, o?.number || "", nameOf(state, "suppliers", o?.supplierId), r.currency, r.amount, r.status, "", "", "", ""];
    });
}

export const pendingCount = (state: State, user: MaybeUser) =>
  state.requests.filter((r) => attention(user, r)).length + state.orders.filter((o) => amendmentAttention(user, o)).length;

export function sortRequests(state: State, rs: PaymentRequest[], sortOrder: SortOrder) {
  return rs.slice().sort((a, b) => {
    if (sortOrder === "amount-desc") {
      const oa = state.orders.find((o) => o.id === a.orderId), ob = state.orders.find((o) => o.id === b.orderId);
      return b.amount / (b.rate || ob!.rate) - a.amount / (a.rate || oa!.rate);
    }
    if (sortOrder === "date-asc") return a.date!.localeCompare(b.date!) || a.number.localeCompare(b.number);
    if (sortOrder === "number") return a.number.localeCompare(b.number);
    return b.date!.localeCompare(a.date!) || b.number.localeCompare(a.number);
  });
}

export function orderMatch(state: State, ui: RequestFilters, o: Order) {
  const { company, project, search } = ui;
  return (!company || o.companyId === company) &&
    (!project || o.projectId === project) &&
    (!search ||
      [o.number, o.po, o.invoice, o.description, nameOf(state, "suppliers", o.supplierId),
        ...state.requests.filter((r) => r.orderId === o.id).map((r) => r.number)]
        .join(" ").toLowerCase().includes(search.toLowerCase()));
}

export function filteredRequests(state: State, ui: RequestFilters) {
  const { from, to, statusFilter, financeOnly } = ui;
  return state.requests.filter((r) => {
    const o = state.orders.find((o) => o.id === r.orderId);
    return o && orderMatch(state, ui, o) &&
      (!from || r.date! >= from) && (!to || r.date! <= to) &&
      (!statusFilter || r.status === statusFilter) &&
      (!financeOnly || ["Finance", "On Hold"].includes(r.status));
  });
}

// Deleted records (Admin only) sit beside the live ones.
export const allOrders = (state: State) => [...state.orders, ...(state.deletedOrders || [])];
export const allRequests = (state: State) => [...state.requests, ...(state.deletedRequests || [])];
export const deletedRecord = (state: State, id: string, kind: RecordKind): Order | PaymentRequest | undefined =>
  (kind === "order" ? state.deletedOrders : state.deletedRequests)?.find((x: Order | PaymentRequest) => x.id === id);
