// One small external store per mounted app. Components read it through useAppState()
// (useSyncExternalStore); the action layer (actions.js) is the only writer.
import { createContext, useContext, useSyncExternalStore } from "react";
import { allowedPages, masterTabs } from "./selectors.ts";
import type { AppContextValue, AppState, AuditFilter, Data, StatePatch, Store } from "./types.ts";

export type { AppContextValue, AppState, Data, StatePatch, Store } from "./types.ts";

export const emptyAuditFilter = (): AuditFilter => ({ action: "", user: "", company: "", from: "", to: "" });

export function initialState(): AppState {
  return {
    boot: true,
    // Session: the workspace visible to the signed-in user.
    state: null, user: null,
    // Sign-in flow.
    loginSeq: 0,
    // Why the sign-in screen is showing (inactivity, an ended session); cleared on sign-in.
    loginNotice: "",
    // Navigation, scope and list controls (kept for the session, like the legacy module variables).
    page: "dashboard", tab: "requests", masterTab: "companies",
    company: "", project: "", budget: "", from: "", to: "", search: "", statusFilter: "", financeOnly: false,
    sortOrder: "date-desc", masterSearch: "", userSearch: "", projectSearch: "", budgetSearch: "", projectId: "",
    auditSearch: "", auditFilter: emptyAuditFilter(), auditPageNo: 1,
    filtersExpanded: false,
    expanded: [],
    disclosures: {},
    drawerOpen: false,
    // The open dialog: { seq, view, props, snap, feedback }. `snap` is the workspace as it was
    // when the dialog was (re)shown; dialogs refresh only when an action shows them again.
    modal: null,
    toast: null,
  };
}

// The selected company and budget must stay visible to the user; a vanished project page
// falls back to the list; a page the user's role may not open falls back to the role's
// first page.
function normalise(s: AppState): AppState {
  if (!s.state) return s;
  const pages = allowedPages(s.user);
  if (s.user && !pages.includes(s.page)) s = { ...s, page: pages[0] };
  const tabs = masterTabs(s.user);
  if (tabs.length && !tabs.includes(s.masterTab)) s = { ...s, masterTab: tabs[0] };
  if (s.company && !s.state!.companies.some((c) => c.id === s.company)) s = { ...s, company: "", project: "", budget: "" };
  if (s.budget && !s.state!.budgets.some((b) => b.id === s.budget)) s = { ...s, budget: "" };
  if (s.page === "project" && !s.state!.projects.some((p) => p.id === s.projectId)) s = { ...s, page: "projects" };
  return s;
}

export function createStore(initial: AppState = initialState()): Store {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set(patch: StatePatch) {
      const next = typeof patch === "function" ? patch(current) : patch;
      current = normalise({ ...current, ...next });
      listeners.forEach((l) => l());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// Always provided: App.tsx provides AppContext around the whole app.
export const AppContext = createContext<AppContextValue>(null!);
export const useApp = () => useContext(AppContext);
export function useAppState(): AppState {
  const { store } = useApp();
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

// The data a component renders from: the live workspace on pages, the dialog's snapshot inside the dialog.
// Always provided: App.tsx (Workspace) on pages, ModalHost inside the dialog.
export const DataContext = createContext<Data>(null!);
export const useData = () => useContext(DataContext);
