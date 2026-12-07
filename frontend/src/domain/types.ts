// The workspace data model: the JSON stored in portal_state and returned by the API. It
// mirrors backend/internal/domain/state.go; member names are the stored JSON names.
// Members that are only present in some records are optional.

export type Role = "Finance" | "Planning" | "Viewer" | "Admin";
export type Stage = "Draft" | "Finance" | "On Hold" | "Documents Required" | "Paid" | "Rejected";
export type TaskStatus = "To do" | "In progress" | "Done";
export type MasterKind = "companies" | "projects" | "budgets" | "suppliers" | "currencies";
/** Closed: a fixed approved budget that Admin revises. Open: Finance and Admin add funds at
 * any time and spending has no limit. A budget without a type is Closed. */
export type BudgetType = "Closed" | "Open";

export interface Company { id: string; name: string; code: string }

export interface Project { id: string; name: string; code: string; companyId: string }

export interface Task {
  id: string;
  companyId: string;
  projectId: string;
  name: string;
  status: TaskStatus;
  due?: string;
  owner?: string;
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
  completedAt?: string;
}

export interface Category { id: string; name: string; amount: number }

/** A budget's categories, currency, rate and type before a revision. `at` is when the revision
 * was saved and `date` its posting date, YYYY-MM-DD (revisions saved before posting dates have
 * none); `budgetDate` is the budget date before it, when it had one. `added` marks funds
 * added to an open budget: the amounts added by category, in the budget currency. */
export interface Revision {
  at: string;
  date?: string;
  by: string;
  reason: string;
  currency?: string;
  rate?: number;
  type?: BudgetType;
  budgetDate?: string;
  categories: Category[];
  added?: Category[];
}

/** An approved budget. `date` is the posting date of its approval, YYYY-MM-DD; budgets saved
 * before budget dates have none until Admin next revises them. */
export interface Budget {
  id: string;
  name: string;
  companyId: string;
  projectId: string;
  currency: string;
  rate: number;
  type?: BudgetType;
  date?: string;
  categories: Category[];
  revisions: Revision[];
}

export interface Supplier { id: string; name: string; email?: string }

/** Currency rates are currency units per USD 1. */
export interface Currency { id: string; name: string; rate: number }

export interface User {
  id: string;
  name: string;
  username: string;
  email?: string;
  role: Role;
  companies: string[];
  groupAccess?: boolean;
  active?: boolean;
  // Server-only sign-in details: never sent to the browser.
  passwordHash?: string;
  totpSecret?: string;
  lastTotp?: string;
  // Retired members, removed by migration.
  team?: string;
  approvalLevel?: number;
}

/** A supporting PDF. `data` (base64) is left out of general state responses. */
export interface FileRef { name: string; type?: string; data?: string; size?: number }

export interface Allocation { categoryId: string; amount: number }

export interface Approval { stage: string; by: string; userId?: string; at: string }

export interface HistoryEntry {
  stage: string;
  action: string;
  by: string;
  userId?: string;
  at: string;
  reason?: string;
}

/** Marks a deleted record; restoring moves it into deletionHistory. */
export interface Deletion {
  id?: string;
  at: string;
  by: string;
  userId?: string;
  reason: string;
  withOrder?: string;
  restoredAt?: string;
  restoredBy?: string;
  restoredById?: string;
}

/** The order details a request or amendment sets: what validateOrder returns. */
export type OrderFields = Pick<
  Order,
  "companyId" | "projectId" | "budgetId" | "supplierId" | "currency" | "rate" | "total" | "po" | "invoice" | "description" | "allocations" | "files"
>;

/** An order without its amendments, as kept in an amendment's `previous`. */
export type OrderSnapshot = Omit<Order, "amendment" | "amendments" | "amendmentAttempts">;

export interface Amendment {
  id: string;
  previous: OrderSnapshot;
  data: OrderFields;
  reason: string;
  status: string;
  companyId: string;
  requestedBy: string;
  approvals: Approval[];
  history: HistoryEntry[];
  createdAt: string;
  approvedAt?: string;
}

/** A main request: the unapproved parent of payment requests. */
export interface Order {
  id: string;
  number: string;
  companyId: string;
  projectId: string;
  budgetId: string;
  supplierId: string;
  currency: string;
  rate: number;
  total: number;
  po?: string;
  invoice?: string;
  description: string;
  allocations: Allocation[];
  files: FileRef[];
  requestedBy: string;
  createdBy?: string;
  createdAt: string;
  committedAt?: string;
  commitmentRequestId?: string;
  rejectedAt?: string;
  rejectedBy?: string;
  rejectionReason?: string;
  amendment?: Amendment | null;
  amendments?: Amendment[];
  amendmentAttempts?: Amendment[];
  deleted?: Deletion | null;
  deletionHistory?: Deletion[];
}

export interface Remark { by: string; at: string; text: string }

export interface DocumentRequest { description: string; by: string; at: string; returnStatus: Stage }

/** The payment of a request; `file` is the legacy single document. Older payments
 * may have no `currency`. */
export interface Payment {
  amount: number;
  currency?: string;
  date: string;
  type: string;
  files?: FileRef[];
  file?: FileRef;
  by: string;
  userId?: string;
  at: string;
}

/** A payment request: a child of an order with its own status and history. */
export interface PaymentRequest {
  id: string;
  number: string;
  orderId: string;
  companyId: string;
  status: Stage;
  requestedBy: string;
  createdBy?: string;
  createdAt: string;
  currency: string;
  rate: number;
  amount: number;
  orderAmount?: number;
  orderRate?: number;
  percent?: number;
  date?: string;
  terms?: string;
  approvals: Approval[];
  history: HistoryEntry[];
  remarks: Remark[];
  files: FileRef[];
  finalApprovedAt?: string;
  documentRequest?: DocumentRequest | null;
  payment?: Payment | null;
  deleted?: Deletion | null;
  deletionHistory?: Deletion[];
}

export interface AuditEntry {
  id: string;
  at: string;
  userId?: string;
  user: string;
  action: string;
  entity: string;
  companyId?: string;
  detail: string;
}

/** A user-facing record lock; `expires` is in epoch milliseconds. */
export interface Lock { userId: string; name: string; expires: number }

export interface Settings { orderFormat: string; numberFormat: string; lockMinutes: number }

/** The whole workspace. */
export interface State {
  version: number;
  companies: Company[];
  projects: Project[];
  tasks: Task[];
  budgets: Budget[];
  suppliers: Supplier[];
  currencies: Currency[];
  users: User[];
  orders: Order[];
  requests: PaymentRequest[];
  audit: AuditEntry[];
  locks: Record<string, Lock>;
  settings: Settings;
  /** Number sequences per company, project and kind; left out of visibleState. */
  counters?: Record<string, number>;
  /** Legacy. */
  sequence?: number;
  /** Only in visibleState for Admin: deleted records for the Deleted page. */
  deletedOrders?: Order[];
  deletedRequests?: PaymentRequest[];
}

/** A workflow command sent to apply() (and to the API as action=command). */
export interface Command { type: string; id?: string; data?: any }

/** An imported payment update: ordinary request commands applied one by one. */
export interface ImportUpdateCommand extends Command { type: "import.update"; id: string; steps: Command[] }
