// App-level types: the UI store (AppState), its Store, the open dialog, and the contexts
// that pages, dialogs and components read. The workspace data model is domain/types.ts.
import type { MasterKind, State, User } from "../domain/types.ts";
import type { Actions } from "./actions.ts";

export type { Actions } from "./actions.ts";

/** The workspace pages (App.tsx PAGES); `project` is one project's page. */
export type Page = "dashboard" | "projects" | "project" | "budgets" | "requests" | "master" | "users" | "audit" | "deleted" | "settings";
/** The Requests page tabs. */
export type RequestTab = "requests" | "finance" | "balance" | "inbox";
export type SortOrder = "date-desc" | "date-asc" | "amount-desc" | "number";
export type ToastKind = "success" | "error";
/** Records that open in dialogs, can be deleted and restored. */
export type RecordKind = "order" | "request";
/** What an import (and its template) creates or updates. */
export type ImportKind = MasterKind | "orders" | "payments" | "paymentUpdates";

/** Scope and filter controls by element id (actions.setFilter). */
export type FilterId = "company" | "drawerCompany" | "project" | "from" | "to" | "statusFilter";
/** Audit filter controls by element id (actions.setAuditFilter). */
export type AuditFilterId = "auditAction" | "auditUser" | "auditCompany" | "auditFrom" | "auditTo";
/** Search boxes by element id (actions.setSearch). */
export type SearchId = "search" | "masterSearch" | "projectSearch" | "auditSearch" | "userSearch" | "budgetSearch";

export interface AuditFilter { action: string; user: string; company: string; from: string; to: string }

export interface Toast { seq: number; message: string; kind: ToastKind; visible: boolean }
export interface Feedback { message: string; kind: ToastKind }

/**
 * What a component renders from (DataContext): the live workspace on pages, the dialog's
 * snapshot inside a dialog. Both exist only while a user is signed in.
 */
export interface Data { state: State; user: User; demo: boolean }
/** The workspace as it was when a dialog was (re)shown; `raw` is the demo's full state. */
export interface ModalSnap extends Data { raw: State | null }

/** A new request's company and project when raised from a project page. */
export interface OrderPreset { companyId: string; projectId: string }

/** The props each dialog view receives (actions.showModal). */
export interface ModalPropsMap {
  orderDetail: { id: string; returnPaymentId: string | null };
  requestDetail: { id: string };
  deletedDetail: { id: string; kind: RecordKind };
  documentView: { id: string; generatedAt: number };
  orderForm: { id?: string; preset: OrderPreset | null };
  paymentForm: { orderId: string; id?: string };
  masterForm: { kind: MasterKind; id?: string };
  userForm: { id?: string };
  importForm: { kinds: ImportKind[] };
  /** `action` names the step: parentReject, deleteOrder, deleteRequest, amendReturn, amendReject, or a request.<action>. */
  reasonForm: { id: string; action: string };
  payForm: { id: string };
  supply: { id: string };
  restoreForm: { id: string; kind: RecordKind };
  taskForm: { projectId: string | null; id?: string };
  taskDelete: { id: string };
}
export type ModalView = keyof ModalPropsMap;

/** The open dialog, discriminated by `view`. */
export type Modal = {
  [V in ModalView]: { seq: number; view: V; props: ModalPropsMap[V]; snap: ModalSnap; feedback: Feedback | null }
}[ModalView];

/** The UI store (store.initialState). */
export interface AppState {
  boot: boolean;
  // Session: the workspace visible to the signed-in (or demo) user; null when signed out.
  state: State | null;
  user: User | null;
  /** Demo only: the full workspace before visibleState. */
  raw: State | null;
  demo: boolean;
  // Sign-in page: remounted when loginSeq changes.
  loginSeq: number;
  loginNotice: string;
  // Navigation, scope and list controls.
  page: Page;
  tab: RequestTab;
  masterTab: MasterKind;
  company: string;
  project: string;
  from: string;
  to: string;
  search: string;
  statusFilter: string;
  financeOnly: boolean;
  sortOrder: SortOrder;
  masterSearch: string;
  userSearch: string;
  projectSearch: string;
  budgetSearch: string;
  projectId: string;
  auditSearch: string;
  auditFilter: AuditFilter;
  auditPageNo: number;
  filtersExpanded: boolean;
  expanded: string[];
  disclosures: Record<string, boolean>;
  drawerOpen: boolean;
  modal: Modal | null;
  toast: Toast | null;
}

/** A store update: a partial patch, or a function of the current state returning one. */
export type StatePatch = Partial<AppState> | ((current: AppState) => Partial<AppState>);

export interface Store {
  get: () => AppState;
  set: (patch: StatePatch) => void;
  subscribe: (listener: () => void) => () => void;
}

/** Figures and charts already shown, so motion only animates changes (components/Overview). */
export interface MotionMemory { figures: Map<string, string>; charts: Map<string, unknown> }

/** AppContext: one per mounted app (App.tsx). */
export interface AppContextValue { store: Store; actions: Actions; motion: MotionMemory }

/** A page in browser history (lib/history). */
export interface PageTarget { page: Page; projectId?: string }

/** A supporting file to download (actions.fileDownload, domain supportingFile). */
export interface FileQuery {
  id: string;
  kind: string;
  index?: number | string;
  version?: string;
  side?: string;
  action?: string;
}
