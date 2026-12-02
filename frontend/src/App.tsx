import { useEffect, useMemo, useState, type ComponentType } from "react";
import { createActions } from "./lib/actions.ts";
import { AppContext, DataContext, createStore, useApp, useAppState } from "./lib/store.ts";
import { startPageMotion } from "./lib/motion.ts";
import { startHistory } from "./lib/history.ts";
import { startIdleWatch } from "./lib/idle.ts";
import type { AppContextValue, Data, Page } from "./lib/types.ts";
import { LoadingSkeleton } from "./components/ui.tsx";
import { Shell } from "./components/Shell.tsx";
import { ModalHost, ToastHost } from "./modals/ModalHost.tsx";
import { Login } from "./pages/Login.tsx";
import { Dashboard } from "./pages/Dashboard.tsx";
import { Projects } from "./pages/Projects.tsx";
import { ProjectPage } from "./pages/ProjectPage.tsx";
import { Requests } from "./pages/Requests.tsx";
import { MasterData } from "./pages/MasterData.tsx";
import { Users } from "./pages/Users.tsx";
import { Audit } from "./pages/Audit.tsx";
import { Deleted } from "./pages/Deleted.tsx";
import { Settings } from "./pages/Settings.tsx";
import { Budgets } from "./pages/Budgets.tsx";

const PAGES: Record<Page, ComponentType> = { dashboard: Dashboard, projects: Projects, project: ProjectPage, budgets: Budgets, requests: Requests, master: MasterData, users: Users, audit: Audit, deleted: Deleted, settings: Settings };

// Background behaviour: start-up, browser history for pages, 30-second refresh, cross-tab demo sync, the drawer on
// wide screens, and page scroll motion. Menus, selects and dialogs (Radix) close themselves on Escape or outside clicks.
function useWorkspaceEffects() {
  const { actions, store } = useApp();
  useEffect(() => {
    let alive = true;
    const stopHistory = startHistory(store, actions.restorePage);
    actions.boot(() => alive);
    const timer = setInterval(actions.poll, 30000);
    // The sidebar is a drawer below 768px (shadcn Sidebar); widening the window closes the drawer.
    const wide = window.matchMedia?.("(min-width: 768px)");
    const onWide = (e: MediaQueryListEvent) => { if (e.matches) actions.drawerClosed(); };
    window.addEventListener("storage", actions.storageSync);
    wide?.addEventListener?.("change", onWide);
    const stopMotion = startPageMotion();
    // Sign a live session out after 5 minutes of inactivity (lib/idle.js).
    const idle = startIdleWatch({
      active: () => { const s = store.get(); return Boolean(s.user) && !s.demo; },
      onIdle: actions.idleSignOut,
      keepAlive: actions.keepAlive,
    });
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("storage", actions.storageSync);
      wide?.removeEventListener?.("change", onWide);
      stopMotion();
      idle.stop();
      stopHistory();
      actions.dispose();
    };
  }, [actions, store]);
}

function Workspace() {
  const { state, user, demo, page } = useAppState();
  // Workspace renders only while signed in, when the workspace and user are set.
  const data = useMemo(() => ({ state, user, demo }) as Data, [state, user, demo]);
  const Page = PAGES[page] || Dashboard;
  return (
    <DataContext.Provider value={data}>
      <Shell><Page /></Shell>
    </DataContext.Provider>
  );
}

function Root() {
  useWorkspaceEffects();
  const { boot, user } = useAppState();
  return (
    <>
      {boot ? <LoadingSkeleton /> : user ? <Workspace /> : <Login />}
      <ModalHost />
      <ToastHost />
    </>
  );
}

export function App() {
  // One store per mounted app; motion remembers the figures and charts already shown.
  const [app] = useState((): AppContextValue => {
    const store = createStore();
    return { store, actions: createActions(store), motion: { figures: new Map(), charts: new Map() } };
  });
  return (
    <AppContext.Provider value={app}>
      <Root />
    </AppContext.Provider>
  );
}
