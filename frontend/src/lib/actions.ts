// The action layer: every workflow step the UI can take. It mirrors the legacy controller —
// commands, record locks, dialogs, toasts and focus — and is the only writer of the store.
// Components call the guarded entry points (errors become toasts); dialog forms call the
// submit* functions, which throw so the form can show the message.
import { flushSync } from "react-dom";
import { apply, migrateState, visibleState, supportingFile } from "../domain/domain.ts";
import { demoState } from "../domain/demo.ts";
import { api } from "./api.ts";
import { IDLE_MINUTES } from "./idle.ts";
import { csvExport, downloadPDF, readFiles, readPDF } from "./files.ts";
import { importTemplate } from "./excel.ts";
import { allowedPages, deletedRecord, paymentUpdateRows } from "./selectors.ts";
import { emptyAuditFilter } from "./store.ts";
import type { Command, FileRef, MasterKind, State, TaskStatus, User } from "../domain/types.ts";
import type {
  AppState, AuditFilter, AuditFilterId, FileQuery, FilterId, ImportKind, Modal, ModalPropsMap, ModalView,
  OrderPreset, Page, PageTarget, RecordKind, RequestTab, SearchId, SortOrder, Store, ToastKind,
} from "./types.ts";

/** The workspace and user the API returns (state, command, verify). */
interface SessionResponse { state: State; user: User }

/** The actions every page, dialog and component calls (useApp().actions). */
export type Actions = ReturnType<typeof createActions>;

export const STORE_KEY = "ss-project-monitoring-demo-v1";
const ACTOR_KEY = "demo-actor";
// Set while this tab is in the demo workspace, so a page refresh reopens the demo (per tab,
// like the chosen demo user) instead of the sign-in page.
const DEMO_KEY = "demo-active";
const session = {
  get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};

export function createActions(store: Store) {
  const { get, set } = store;
  // Record lock held by the open dialog, the element to refocus when it closes, and the
  // payment a request was opened from (its "Back to Payment Request" link).
  let busy = false, selected: string | null = null, focusReturn: HTMLElement | null = null, returnPaymentId: string | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | undefined, modalSeq = 0, toastSeq = 0;

  const $ = (s: string) => document.querySelector<HTMLElement>(s);
  const focus = (el: HTMLElement | null | undefined) => el?.focus({ preventScroll: true });
  // Commit now when the next step needs the updated DOM (focus, scrolling, dialog state).
  const commit = (patch?: Partial<AppState>) => flushSync(() => { if (patch) set(patch); });

  // Click entry points report failures as error toasts; change handlers use the default kind.
  const guard = <A extends unknown[], R>(fn: (...args: A) => R, kind: ToastKind = "error") => async (...args: A): Promise<Awaited<R> | undefined> => {
    try { return await fn(...args); } catch (e) { toast((e as Error).message, kind); }
  };

  function toast(message: string, kind: ToastKind = "success") {
    clearTimeout(toastTimer);
    const s = get();
    set({
      toast: { seq: ++toastSeq, message, kind, visible: true },
      // An open dialog repeats the message at the top of its body.
      modal: s.modal ? { ...s.modal, feedback: { message, kind } } : s.modal,
    });
    toastTimer = setTimeout(() => set({ toast: { ...get().toast!, visible: false } }), 5000);
  }

  async function command(a: Command) {
    if (busy) throw Error("Please wait for the current action");
    busy = true;
    try {
      const s = get();
      if (s.demo) {
        const next = structuredClone(s.raw!);
        apply(next, s.user!, a);
        localStorage.setItem(STORE_KEY, JSON.stringify(next));
        // The demo actor stays in the workspace (users are never removed).
        const user = next.users.find((u: User) => u.id === s.user!.id)!;
        set({ raw: next, user, state: visibleState(next, user) });
      } else {
        const out = await api<SessionResponse>("command", a);
        set({ state: out.state, user: out.user });
      }
      return true;
    } finally {
      busy = false;
    }
  }

  // ---- Start-up, refresh and cross-tab sync -------------------------------------------
  async function boot(alive: () => boolean) {
    // A refresh in the demo workspace returns to it.
    if (session.get(DEMO_KEY)) {
      enterDemo();
      set({ boot: false });
      return;
    }
    try {
      const r = await api<SessionResponse>("state");
      if (alive()) set({ boot: false, user: r.user, state: r.state });
      return;
    } catch { /* not signed in, or no database or API: sign-in and demo still work */ }
    if (alive()) set({ boot: false });
  }

  async function poll() {
    const s = get();
    if (!s.user || s.modal || s.drawerOpen || $("[role=menu], [role=listbox]") || document.activeElement?.matches("input,select,textarea")) return;
    try {
      if (s.demo) {
        const saved = localStorage.getItem(STORE_KEY);
        const raw: State = saved ? JSON.parse(saved) : get().raw;
        set({ raw, state: visibleState(raw, get().user!) });
      } else {
        const r = await api<SessionResponse>("state", undefined, { background: true });
        set({ state: r.state, user: r.user });
      }
    } catch (e) {
      if ((e as Error).message === "Sign in required") sessionEnded();
    }
  }

  // Signed-out views keep the theme and the demo data, and clear the workspace.
  const SIGNED_OUT: Partial<AppState> = { demo: false, user: null, state: null, raw: null, page: "dashboard", drawerOpen: false };

  // The server ended the session (inactivity in another tab, or an Admin change).
  function sessionEnded() {
    if (!get().user || get().demo) return;
    selected = null;
    returnPaymentId = null;
    loginView({ ...SIGNED_OUT, modal: null, loginNotice: "Your session has ended. Sign in again to continue." });
  }

  // Signed out after 5 minutes without activity (lib/idle.ts). Ends this browser's session.
  async function idleSignOut() {
    if (!get().user || get().demo) return;
    selected = null;
    returnPaymentId = null;
    commit({ modal: null });
    try { await api("end-session", {}); } catch { /* already ended on the server */ }
    loginView({ ...SIGNED_OUT, loginNotice: `You were signed out after ${IDLE_MINUTES} minutes of inactivity.` });
  }

  // The user is active but made no request: keep the server session alive.
  async function keepAlive() {
    if (!get().user || get().demo) return;
    try { await api("session", {}); } catch (e) { if ((e as Error).message === "Sign in required") sessionEnded(); }
  }

  function storageSync(e: StorageEvent) {
    const s = get();
    if (s.demo && e.key === STORE_KEY && e.newValue) {
      const raw: State = JSON.parse(e.newValue);
      const user = raw.users.find((u) => u.id === s.user!.id) || raw.users[0];
      set({ raw, user, state: visibleState(raw, user), drawerOpen: false });
    }
  }

  // ---- Sign-in ------------------------------------------------------------------------
  function enterDemo() {
    let raw: State | null | undefined;
    // JSON.parse(null) is null: no saved demo.
    try { raw = JSON.parse(localStorage.getItem(STORE_KEY) as string); } catch { /* replaced below */ }
    // A demo saved from older sample data is replaced with the current sample.
    if (!raw || raw.sampleVersion !== demoState().sampleVersion) raw = demoState({ history: true });
    migrateState(raw);
    localStorage.setItem(STORE_KEY, JSON.stringify(raw));
    const user = raw.users.find((u: User) => u.id === sessionStorage.getItem(ACTOR_KEY)) || raw.users[0];
    session.set(DEMO_KEY, "1");
    set({ demo: true, raw, user, state: visibleState(raw, user), loginNotice: "" });
  }

  const loginView = (patch: Partial<AppState>) => set({ ...patch, loginSeq: get().loginSeq + 1 });

  // Sign-in is with Microsoft: the server sends the browser to Microsoft and back, and the
  // page then loads signed in (or with ?signin=<reason>, see signInResult).
  function signInWithMicrosoft() {
    session.set(DEMO_KEY, null);
    location.assign("/api/auth/microsoft");
  }

  // Why a Microsoft sign-in did not complete (the server returns ?signin=<reason>).
  function signInResult(reason: string) {
    const notices: Record<string, string> = {
      "not-registered": "Your Microsoft account is not registered for the portal. Ask an Admin to add you with the email of your Microsoft account.",
      unavailable: "Microsoft sign-in is not available right now. Try again later, or contact an Admin.",
    };
    loginView({ loginNotice: notices[reason] || "Microsoft sign-in did not complete. Try again." });
  }

  async function logout() {
    await closeModal();
    if (!get().demo) await api("logout", {});
    session.set(DEMO_KEY, null);
    loginView({ ...SIGNED_OUT, loginNotice: "" });
  }

  async function resetDemo() {
    await closeModal();
    const raw = demoState({ history: true });
    localStorage.setItem(STORE_KEY, JSON.stringify(raw));
    const user = raw.users[0];
    set({ raw, user, state: visibleState(raw, user), drawerOpen: false });
    toast("Demo data reset");
  }

  // Demo role switching is for testing only; it is not a secure login.
  async function switchActor(id: string) {
    await closeModal();
    const s = get();
    const user = s.raw!.users.find((u) => u.id === id)!;
    sessionStorage.setItem(ACTOR_KEY, user.id);
    const allowed = allowedPages(user);
    set({ user, state: visibleState(s.raw!, user), page: allowed.includes(get().page) ? get().page : allowed[0], company: "", project: "", drawerOpen: false });
  }

  // ---- Navigation and list controls -----------------------------------------------------
  function navigate(page: Page, fromDrawer = false) {
    commit({ page, drawerOpen: false });
    window.scrollTo({ top: 0, behavior: "instant" });
    focus(fromDrawer ? $("#pageTitle") : $(`[data-page="${page}"]`));
  }

  function setTab(tab: RequestTab) {
    commit({ tab });
    focus($(`[data-tab="${tab}"]`));
  }

  function setMasterTab(masterTab: MasterKind) {
    commit({ masterTab, masterSearch: "" });
    focus($(`[data-master="${masterTab}"]`));
  }

  function toggleExpand(id: string) {
    const expanded = get().expanded;
    commit({ expanded: expanded.includes(id) ? expanded.filter((x) => x !== id) : [...expanded, id] });
    $(`[data-action="expand"][data-id="${id}"]`)?.focus();
  }

  function openProject(projectId: string) {
    commit({ projectId, page: "project" });
    window.scrollTo({ top: 0, behavior: "instant" });
    focus($("#pageTitle"));
  }

  // Back and Forward in the browser: close any dialog (releasing its lock) and the drawer,
  // then show the page that history entry recorded.
  async function restorePage(target: PageTarget) {
    if (get().modal) await closeModal();
    commit({ page: target.page, ...(target.projectId ? { projectId: target.projectId } : {}), drawerOpen: false });
    window.scrollTo({ top: 0, behavior: "instant" });
    focus($("#pageTitle"));
  }

  function backProjects() {
    const from = get().projectId;
    commit({ page: "projects" });
    focus($(`[data-action="openProject"][data-id="${from}"]`));
  }

  function toggleFilters() {
    commit({ filtersExpanded: !get().filtersExpanded });
    focus($('[data-action="toggleFilters"]'));
  }

  function auditGo(n: number | string) {
    commit({ auditPageNo: Number(n) || 1 });
    focus($(".pager .current"));
    $(".audit-table")?.scrollIntoView({ block: "start" });
  }

  function auditClear() {
    commit({ auditFilter: emptyAuditFilter(), auditSearch: "", auditPageNo: 1 });
    focus($("#auditAction"));
  }

  const clearFilters = () => set({ company: "", project: "", from: "", to: "", statusFilter: "", search: "", financeOnly: false });

  function queue(target: string) {
    const tab: RequestTab = target === "Finance" ? "finance" : target === "commitments" ? "balance" : target === "inbox" ? "inbox" : "requests";
    commit({ page: "requests", search: "", from: "", to: "", statusFilter: "", financeOnly: false, tab });
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  // Scope and filter selects keep focus where the user left it.
  function setFilter(id: FilterId, value: string) {
    if (id === "company" || id === "drawerCompany") commit({ company: value, project: "", drawerOpen: false });
    else if (id === "project") commit({ project: value });
    else if (id === "from") commit({ from: value });
    else if (id === "to") commit({ to: value });
    else if (id === "statusFilter") commit({ statusFilter: value, financeOnly: false });
    focus(document.getElementById(id));
  }

  function setAuditFilter(id: AuditFilterId, value: string) {
    const key = ({ auditAction: "action", auditUser: "user", auditCompany: "company", auditFrom: "from", auditTo: "to" } as Record<AuditFilterId, keyof AuditFilter>)[id];
    commit({ auditFilter: { ...get().auditFilter, [key]: value }, auditPageNo: 1 });
    focus(document.getElementById(id));
  }

  // Search boxes filter as you type and keep focus (and the caret) in the box.
  function setSearch(id: SearchId, value: string) {
    if (id === "masterSearch") set({ masterSearch: value });
    else if (id === "projectSearch") set({ projectSearch: value });
    else if (id === "auditSearch") set({ auditSearch: value, auditPageNo: 1 });
    else if (id === "userSearch") set({ userSearch: value });
    else if (id === "budgetSearch") set({ budgetSearch: value });
    else set({ search: value });
    const box = document.getElementById(id);
    if (box && document.activeElement !== box) box.focus();
  }

  const setSortOrder = (sortOrder: SortOrder) => commit({ sortOrder });
  const setDisclosure = (key: string, open: boolean) => { if (Boolean(get().disclosures[key]) !== open) set({ disclosures: { ...get().disclosures, [key]: open } }); };

  // ---- Mobile navigation drawer ---------------------------------------------------------
  const openNavigation = () => set({ drawerOpen: true });
  function closeNavigation() {
    commit({ drawerOpen: false });
    $("[data-action=openNavigation]")?.focus();
  }
  const drawerClosed = () => { if (get().drawerOpen) set({ drawerOpen: false }); };

  // ---- Dialogs ----------------------------------------------------------------------------
  // Every show replaces the dialog's content with a fresh view of the workspace as it is now.
  // Dialogs open only while signed in, so the snapshot's workspace and user are set.
  function showModal<V extends ModalView>(view: V, props: ModalPropsMap[V] = {} as ModalPropsMap[V]) {
    const s = get();
    if (!s.modal && document.activeElement !== document.body) focusReturn = document.activeElement as HTMLElement | null;
    set({ modal: { seq: ++modalSeq, view, props, snap: { state: s.state!, user: s.user!, demo: s.demo, raw: s.raw }, feedback: null } as Modal });
  }

  async function closeModal() {
    const id = selected;
    selected = null;
    returnPaymentId = null;
    commit({ modal: null });
    document.body.classList.remove("document-mode");
    if (id)
      try { await command({ type: "unlock", id }); } catch (e) { toast((e as Error).message, "error"); }
    commit();
    const action = focusReturn?.dataset?.action;
    const restored = action ? $(`[data-action="${action}"]${focusReturn!.dataset.id ? '[data-id="' + focusReturn!.dataset.id + '"]' : ""}`) : null;
    if (focusReturn?.isConnected) focus(focusReturn);
    else if (restored) focus(restored);
    else focus($(`[data-page="${get().page}"]`));
  }

  async function openRecord(id: string, kind: RecordKind, paymentId: string | null = null) {
    if (selected && selected !== id) await closeModal();
    if (!get().modal) focusReturn = document.activeElement as HTMLElement | null;
    await command({ type: "lock", id });
    selected = id;
    returnPaymentId = kind === "order" && get().state!.requests.some((r) => r.id === paymentId && r.orderId === id) ? paymentId : null;
    kind === "order" ? orderDetail(id) : requestDetail(id);
  }

  const orderDetail = (id: string) => showModal("orderDetail", { id, returnPaymentId });
  const requestDetail = (id: string) => showModal("requestDetail", { id });
  const orderForm = (id?: string, preset: OrderPreset | null = null) => showModal("orderForm", { id, preset });
  const paymentForm = (orderId: string, id?: string) => showModal("paymentForm", { orderId, id });
  const masterForm = (id?: string) => showModal("masterForm", { kind: get().masterTab, id });
  const taskForm = (projectId: string | null, id?: string) => showModal("taskForm", { projectId, id });
  const reasonForm = (id: string, action: string) => showModal("reasonForm", { id, action });

  async function openDeleted(id: string, kind: RecordKind) {
    if (selected && selected !== id) await closeModal();
    if (!get().modal) focusReturn = document.activeElement as HTMLElement | null;
    await command({ type: "lock", id });
    selected = id;
    deletedDetail(id, kind);
  }

  function deletedDetail(id: string, kind: RecordKind) {
    if (!deletedRecord(get().state!, id, kind)) return closeModal();
    showModal("deletedDetail", { id, kind });
  }

  function restoreForm(id: string, kind: RecordKind) {
    if (deletedRecord(get().state!, id, kind)) showModal("restoreForm", { id, kind });
  }

  // The Budgets page adds and revises budgets with the Master Data budget form.
  function budgetForm(id?: string) {
    set({ masterTab: "budgets" });
    masterForm(id);
  }

  function newProject(id?: string) {
    set({ masterTab: "projects" });
    masterForm(id);
  }

  function projectOrder(projectId: string) {
    const pr = get().state!.projects.find((x) => x.id === projectId)!;
    orderForm(undefined, { companyId: pr.companyId, projectId: pr.id });
  }

  // A payment request needs the order's lock, as when it is raised from the order itself.
  async function projectPayment(orderId: string) {
    await command({ type: "lock", id: orderId });
    selected = orderId;
    paymentForm(orderId);
  }

  async function amendApprove(id: string) {
    await command({ type: "amendment.approve", id });
    orderDetail(id);
  }

  async function advance(id: string, step: "submit" | "resume") {
    await command({ type: "request." + step, id });
    requestDetail(id);
    toast(step === "submit" ? "Submitted to Finance" : "Hold released");
  }

  async function unlock(id: string) {
    await command({ type: "unlock", id });
    toast("Lock released");
  }

  // The task status Select is controlled by the stored task, so a refused change shows the
  // stored status again by itself.
  async function taskStatus(taskId: string, status: TaskStatus) {
    const task = get().state!.tasks.find((x) => x.id === taskId)!;
    try {
      await command({ type: "task.save", data: { record: { ...task, status } } });
      toast(`${task.name}: ${status}`);
    } catch (error) {
      toast((error as Error).message, "error");
    }
    focus($(`[data-task="${task.id}"]`));
  }

  async function fileDownload(b: FileQuery) {
    const s = get();
    // URLSearchParams writes the numeric index as text.
    const f = s.demo
      ? supportingFile(s.raw!, s.user, b)
      : (await api("file&" + new URLSearchParams({ id: b.id, kind: b.kind, index: b.index || 0, version: b.version || "", side: b.side || "data" } as Record<string, string>))).file;
    downloadPDF(f);
  }

  // ---- Dialog form submissions (they throw; the form shows the message) ------------------
  async function submitOrder(id: string, fd: FormData) {
    // The command payload: the form fields plus the files, allocations and first payment.
    const d: Record<string, any> = Object.fromEntries(fd);
    const { state, demo, raw } = get();
    const old = id ? state!.orders.find((o) => o.id === id) : null;
    if (old) {
      d.companyId = old.companyId;
      d.projectId = old.projectId;
      d.currency = old.currency;
    }
    const source = old?.amendment?.status === "Draft" ? old.amendment.data : old;
    // The form's "files" entries are File objects (an empty file input submits one of size 0).
    const files = (fd.getAll("files") as File[]).filter((x) => x.size);
    if (files.reduce((a, f) => a + f.size, 0) > 2000000) throw Error("Combined supporting PDFs must not exceed 2 MB");
    let keep: FileRef[] | undefined;
    if (old && (!files.length || d.fileMode === "append")) {
      if (demo) {
        const rec = raw!.orders.find((o) => o.id === id)!;
        keep = rec.amendment?.status === "Draft" ? rec.amendment.data.files : rec.files;
      } else
        keep = await Promise.all(source!.files!.map((_, i) =>
          api<{ file: FileRef }>("file&id=" + id + "&kind=" + (old.amendment?.status === "Draft" ? "amendment" : "order") + "&index=" + i).then((r) => r.file)));
    }
    d.files = files.length ? [...(d.fileMode === "append" ? keep || [] : []), ...(await Promise.all(files.map(readPDF)))] : keep || [];
    d.allocations = state!.budgets.find((b) => b.id === d.budgetId)!.categories
      .map((c) => ({ categoryId: c.id, amount: Number(fd.get("allocation_" + c.id)) }))
      .filter((c) => c.amount > 0);
    if (!id) d.payment = { date: d.firstdate, currency: d.firstcurrency, percent: d.firstpercent, amount: d.firstamount, terms: d.firstterms };
    await command({ type: id ? "order.amend" : "order.create", id, data: d });
    await closeModal();
    if (!id) await openRecord(get().state!.requests.at(-1)!.id, "request");
    toast(id ? "Amendment submitted to Finance" : "Request and first payment request created");
  }

  // A new payment request goes straight to Finance. Correcting a returned (draft) one sends
  // it back to Finance in the same step: there is no separate submit.
  async function submitPayment(id: string, orderId: string, fd: FormData) {
    const d = Object.fromEntries(fd);
    await command({ type: id ? "request.edit" : "request.create", id, data: { ...d, orderId } });
    if (id) await command({ type: "request.submit", id });
    const s = get();
    await openRecord(id || (s.demo ? s.raw!.requests.at(-1)!.id : s.state!.requests.at(-1)!.id), "request");
    toast(id ? "Payment request corrected and sent to Finance" : "Payment request submitted to Finance");
  }

  async function submitReason(id: string, action: string, fd: FormData) {
    const d = Object.fromEntries(fd);
    const type = action === "parentReject" ? "order.reject"
      : action === "deleteOrder" ? "order.delete"
        : action === "deleteRequest" ? "request.delete"
          : action === "amendReturn" ? "amendment.return"
            : action === "amendReject" ? "amendment.reject"
              : "request." + action;
    await command({ type, id, data: d });
    if (type.endsWith(".delete")) {
      await closeModal();
      toast(`${type === "order.delete" ? "Request" : "Payment request"} deleted. Admin can restore it from the Deleted page.`);
    } else {
      if (type.startsWith("order.") || type.startsWith("amendment.")) orderDetail(id);
      else requestDetail(id);
      toast("Request updated");
    }
  }

  async function submitRestore(id: string, kind: RecordKind) {
    await command({ type: `${kind}.restore`, id });
    await closeModal();
    toast(`${kind === "order" ? "Request" : "Payment request"} restored. It counts again in the dashboard and balances.`);
  }

  async function submitSupport(id: string, fd: FormData) {
    const d: Record<string, any> = Object.fromEntries(fd);
    d.files = await readFiles(fd);
    await command({ type: "request.support", id, data: d });
    requestDetail(id);
    toast("Documents submitted to Finance");
  }

  async function submitPay(id: string, fd: FormData) {
    const d: Record<string, any> = Object.fromEntries(fd);
    d.files = await readFiles(fd, false);
    await command({ type: "request.pay", id, data: d });
    requestDetail(id);
    toast("Payment recorded");
  }

  async function submitMaster(kind: MasterKind, id: string, fd: FormData, form: HTMLFormElement) {
    const d = Object.fromEntries(fd);
    const old = id ? (get().state![kind] as { id: string; companyId?: string; projectId?: string }[]).find((x) => x.id === id) : null;
    // The master.save payload; its members depend on the kind.
    const record: Record<string, any> = { id: id || undefined, name: d.name };
    if (["companies", "projects"].includes(kind)) record.code = d.code;
    if (kind === "budgets") record.currency = d.currency;
    if (kind === "projects" || kind === "budgets") record.companyId = old?.companyId || d.companyId;
    if (kind === "suppliers") record.email = d.email;
    if (kind === "currencies") {
      record.id = d.code;
      record.rate = Number(d.rate);
    }
    if (kind === "budgets") {
      record.projectId = old?.projectId || d.projectId;
      record.categories = [...form.querySelectorAll<HTMLElement>("[data-category]")].map((row) => ({
        id: row.dataset.category,
        name: row.querySelector<HTMLInputElement>("[name=categoryName]")!.value,
        amount: Number(row.querySelector<HTMLInputElement>("[name=categoryAmount]")!.value),
      }));
    }
    await command({ type: "master.save", data: { kind, record, reason: d.reason } });
    await closeModal();
    toast("Master data saved");
  }

  async function submitTask(id: string, projectId: string, fd: FormData) {
    const d = Object.fromEntries(fd);
    await command({ type: "task.save", data: { record: { id: id || undefined, projectId, name: d.name, status: d.status, owner: d.owner, due: d.due } } });
    await closeModal();
    toast(id ? "Task saved" : "Task added");
  }

  async function submitTaskDelete(id: string) {
    await command({ type: "task.delete", id });
    await closeModal();
    toast("Task deleted");
  }

  async function submitUser(id: string, fd: FormData) {
    const d = Object.fromEntries(fd);
    // The user.save record: the form fields. Users sign in with Microsoft, so there is no password.
    const record: Record<string, any> = { ...d, id: id || undefined, companies: fd.getAll("companies"), groupAccess: fd.has("groupAccess"), active: fd.has("active") };
    await command({ type: "user.save", data: { record } });
    await closeModal();
    toast("User saved");
  }

  async function submitSettings(fd: FormData) {
    await command({ type: "settings.save", data: Object.fromEntries(fd) });
    toast("Settings saved");
  }

  // The import payload (ImportForm builds it from the validated file).
  async function previewImport(data: any) {
    await command({ type: "import.preview", data });
  }

  async function confirmImport(data: any) {
    if (!data) throw Error("Validate the file first");
    await command({ type: "import.create", data });
    await closeModal();
    toast("Import completed");
  }

  const g = guard;
  return {
    get, toast, command,
    // Background work started by the app shell.
    boot, poll, storageSync, drawerClosed, setDisclosure,
    // Sign-in.
    enterDemo: g(enterDemo), signInWithMicrosoft, signInResult, logout: g(logout), idleSignOut, keepAlive,
    resetDemo: g(resetDemo), switchActor: g(switchActor, "success"),
    // Navigation and lists.
    navigate: g(navigate), setTab: g(setTab), setMasterTab: g(setMasterTab), toggleExpand: g(toggleExpand),
    openProject: g(openProject), backProjects: g(backProjects), toggleFilters: g(toggleFilters),
    auditGo: g(auditGo), auditClear: g(auditClear), clearFilters: g(clearFilters), queue: g(queue),
    setFilter: g(setFilter, "success"), setAuditFilter: g(setAuditFilter, "success"), setSearch, setSortOrder: g(setSortOrder, "success"),
    openNavigation, closeNavigation: g(closeNavigation),
    exportSummary: g(() => { const s = get(); csvExport(s.state!, s.company, s.project); }),
    // Records and dialogs.
    closeModal: g(closeModal),
    openOrder: g((id: string, paymentId?: string | null) => openRecord(id, "order", paymentId)),
    openRequest: g((id: string) => openRecord(id, "request")),
    openDeleted: g(openDeleted), restoreForm: g(restoreForm),
    newOrder: g(() => orderForm()), editOrder: g((id: string) => orderForm(id)),
    newPayment: g((orderId: string) => paymentForm(orderId)),
    editPayment: g((id: string) => paymentForm(get().state!.requests.find((r) => r.id === id)!.orderId, id)),
    submitRequest: g((id: string) => advance(id, "submit")), resume: g((id: string) => advance(id, "resume")),
    reasonForm: g(reasonForm), payForm: g((id: string) => showModal("payForm", { id })),
    supply: g((id: string) => showModal("supply", { id })),
    documentView: g((id: string) => showModal("documentView", { id, generatedAt: Date.now() })),
    print: g(() => window.print()),
    amendApprove: g(amendApprove),
    newProject: g(() => newProject()), editProject: g((id: string) => newProject(id)),
    newBudget: g(() => budgetForm()), editBudget: g((id: string) => budgetForm(id)),
    restorePage: g(restorePage),
    projectOrder: g(projectOrder), projectPayment: g(projectPayment),
    newTask: g((projectId: string) => taskForm(projectId)), editTask: g((id: string) => taskForm(null, id)),
    deleteTask: g((id: string) => showModal("taskDelete", { id })),
    taskStatus: g(taskStatus, "success"),
    importForm: g(() => { const s = get(); showModal("importForm", { kinds: s.page === "master" ? [s.masterTab] : ["orders", "payments", "paymentUpdates"] as ImportKind[] }); }),
    // The payment update template comes filled with the payment requests the user can process.
    importTemplate: g((kind: ImportKind, asExcel: boolean) => {
      const s = get();
      return importTemplate(kind, asExcel, kind === "paymentUpdates" ? paymentUpdateRows(s.state!, s.user) : []);
    }),
    newMaster: g(() => masterForm()), editMaster: g((id: string) => masterForm(id)),
    newUser: g(() => showModal("userForm", {})), editUser: g((id: string) => showModal("userForm", { id })),
    unlock: g(unlock), fileDownload: g(fileDownload),
    // Form submissions.
    submitOrder, submitPayment, submitReason, submitRestore, submitSupport, submitPay, submitMaster,
    submitTask, submitTaskDelete, submitUser, submitSettings, previewImport, confirmImport: g(confirmImport),
    dispose: () => clearTimeout(toastTimer),
  };
}
