// The workspace frame (shadcn Sidebar): a floating dark-glass rail with company scope,
// navigation and the account row; on phones the same rail opens as a sheet from the top bar.
import { Component } from "react";
import type { ReactNode } from "react";
import type { User } from "../domain/types.ts";
import type { Page } from "../lib/types.ts";
import type { IconName } from "./Icon.tsx";
import type { TablesSnapshot } from "../lib/motion.ts";
import { ChevronsUpDown, LogOut, Moon, Sun } from "lucide-react";
import { isFinanceAdmin } from "../domain/domain.ts";
import { Icon } from "./Icon.tsx";
import { Brand, FormSelect, UserAvatar } from "./ui.tsx";
import { useApp, useAppState } from "../lib/store.ts";
import { isPlanning, pendingCount } from "../lib/selectors.ts";
import { animateTables, snapshotTables } from "../lib/motion.ts";
import { setAppearance, toggleAppearance, useAppearance } from "../lib/appearance.ts";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarInset,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar,
} from "@/components/ui/sidebar";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const OPERATIONAL: Page[] = ["dashboard", "projects", "project", "budgets", "requests"];
const APPEARANCES: [value: string, label: string][] = [["system", "System"], ["light", "Light"], ["dark", "Dark"]];

// The glass pill shared by the sidebar's footer controls.
const FOOT_CONTROL = "h-9 shrink-0 rounded-full border border-white/10 bg-white/[0.06] text-sidebar-foreground/80 hover:bg-white/10 hover:text-sidebar-foreground focus-visible:ring-sidebar-ring";
// The control that hides the sidebar shows it again (the top bar's button) and the other way round.
const focusLater = (selector: string) => setTimeout(() => document.querySelector<HTMLElement>(selector)?.focus());

function ThemeToggle() {
  const { theme } = useAppearance();
  const label = theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  return (
    <Button type="button" size="icon" variant="ghost" className={`theme-toggle size-9 ${FOOT_CONTROL}`}
      data-theme-toggle="" aria-label={label} title={label} onClick={toggleAppearance}>
      {theme === "dark" ? <Sun /> : <Moon />}
    </Button>
  );
}

// Hides the sidebar; on phones it closes the drawer. Ctrl/⌘ B does the same.
function HideSidebar() {
  const { toggleSidebar, isMobile } = useSidebar();
  return (
    <Button type="button" variant="ghost" className={`sidebar-hide min-w-0 flex-1 justify-start gap-2 px-3 text-xs font-medium ${FOOT_CONTROL}`}
      data-action="hideSidebar" title="Hide sidebar (Ctrl+B)"
      onClick={() => { toggleSidebar(); if (!isMobile) focusLater(".topbar [data-sidebar=trigger]"); }}>
      <Icon name="hideSidebar" className="size-4" /><span className="truncate">Hide sidebar</span>
    </Button>
  );
}

// The signed-in user's menu (shadcn DropdownMenu): appearance and sign out.
function AccountMenu({ user }: { user: User }) {
  const { actions } = useApp();
  const { preference } = useAppearance();
  return (
    <div className="sidebar-account flex items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger className="profile-menu flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xl p-1 pr-2 text-left outline-none hover:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[state=open]:bg-white/[0.06]" aria-label={`User menu for ${user.name}`}>
          <UserAvatar name={user.name} className="ring-1 ring-white/15 [&_[data-slot=avatar-fallback]]:bg-linear-to-br [&_[data-slot=avatar-fallback]]:from-white/90 [&_[data-slot=avatar-fallback]]:to-white/55 [&_[data-slot=avatar-fallback]]:text-sidebar-indicator-foreground" />
          <span className="profile-name min-w-0 flex-1">
            <strong className="block truncate text-xs font-semibold">{user.name}</strong>
            <small className="block truncate text-[11px] text-sidebar-muted">{user.role}</small>
          </span>
          <ChevronsUpDown className="size-3.5 text-white/60" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-60">
          <DropdownMenuLabel className="font-normal"><strong className="block text-[13px]">{user.name}</strong><small className="text-xs text-muted-foreground">{user.role}</small></DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="pb-1 text-xs text-muted-foreground">Appearance</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={preference} onValueChange={setAppearance} aria-label="Appearance">
            {APPEARANCES.map(([value, label]) => <DropdownMenuRadioItem key={value} value={value} data-appearance={value}>{label}</DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem data-action="logout" onSelect={() => actions.logout()}><LogOut />Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function CompanyScope() {
  const { actions } = useApp();
  const { state, company, page } = useAppState();
  if (!OPERATIONAL.includes(page)) {
    return <span className="admin-scope block rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2.5 text-xs font-semibold">Group administration</span>;
  }
  return (
    <div className="property-switcher grid gap-1.5">
      <label htmlFor="company" className="px-1 text-[10px] font-semibold tracking-[0.1em] text-sidebar-muted uppercase">Company</label>
      <FormSelect id="company" value={company} onValueChange={(v) => actions.setFilter("company", v)} clearable blank="All accessible companies" items={state!.companies}
        className="rounded-xl border-white/10 bg-white/[0.06] text-sidebar-foreground shadow-none hover:bg-white/10 focus-visible:ring-sidebar-ring data-[placeholder]:text-sidebar-foreground/80 [&_svg]:text-sidebar-foreground/60" />
    </div>
  );
}

function AppSidebar() {
  const { actions } = useApp();
  const { state, user, page } = useAppState();
  // The shell renders only while signed in.
  const admin = user!.role === "Admin", manage = isFinanceAdmin(user);
  const pending = pendingCount(state!, user);
  // From the phone drawer, focus moves to the new page's title; on the sidebar it stays put.
  const { isMobile, open } = useSidebar();
  const item =(key: Page & IconName, label: string) => (
    <SidebarMenuItem key={key}>
      <SidebarMenuButton data-page={key} isActive={page === key} aria-current={page === key ? "page" : undefined} onClick={() => actions.navigate(key, isMobile)}>
        <Icon name={key} /><span>{label}</span>
      </SidebarMenuButton>
      {key === "requests" && pending ? <SidebarMenuBadge className="nav-count">{pending}<span className="sr-only"> awaiting your action</span></SidebarMenuBadge> : null}
    </SidebarMenuItem>
  );
  return (
    // A hidden sidebar stays in the page off screen; inert keeps it out of the tab order.
    <Sidebar className="sidebar" variant="floating" {...(!isMobile && !open ? { inert: true } : {})}>
      <SidebarHeader className="gap-0 px-5 pt-6 pb-5">
        <Brand className="items-center text-center text-sidebar-foreground [&_.brand-label]:text-sidebar-muted [&_.brand-logo]:object-center [&_.brand-logo]:brightness-0 [&_.brand-logo]:invert" />
      </SidebarHeader>
      <div className="sidebar-scope mx-4 mb-2 pb-2"><CompanyScope /></div>
      <SidebarContent className="nav gap-0 [scrollbar-color:rgb(255_255_255/0.14)_transparent]"aria-label="Main navigation" role="navigation">
        <SidebarGroup>
          <SidebarGroupLabel className="nav-label">Workspace</SidebarGroupLabel>
          <SidebarMenu>
            {isPlanning(user) ? item("projects", "Projects")
              : [item("dashboard", "Dashboard"), item("projects", "Projects"), item("budgets", "Budgets"), item("requests", "Requests")]}
          </SidebarMenu>
        </SidebarGroup>
        {manage ? (
          <SidebarGroup className="pt-4">
            <SidebarGroupLabel className="nav-label">Administration</SidebarGroupLabel>
            <SidebarMenu>
              {item("master", "Master Data")}{admin ? item("users", "User Manager") : null}{admin ? item("audit", "Audit Log") : null}
              {admin ? item("deleted", "Deleted") : null}{admin ? item("settings", "Settings") : null}
            </SidebarMenu>
          </SidebarGroup>
        ) : null}
      </SidebarContent>
      <SidebarFooter className="px-4 pt-2 pb-4">
        <div className="sidebar-foot grid gap-3 border-t border-sidebar-border pt-4 text-sidebar-foreground">
          <AccountMenu user={user!} />
          <div className="sidebar-controls flex items-center gap-2">
            <HideSidebar />
            <ThemeToggle />
          </div>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}

// Measures table rows just before React changes the page and animates them just after
// (getSnapshotBeforeUpdate has no hook equivalent).
interface ChildrenProps { children?: ReactNode }
class TableMotion extends Component<ChildrenProps> {
  override getSnapshotBeforeUpdate() { return snapshotTables(); }
  override componentDidUpdate(_props: ChildrenProps, _state: unknown, snapshot: TablesSnapshot) { animateTables(snapshot); }
  override render() { return this.props.children; }
}

// The top bar: on phones it opens the navigation drawer; on wider screens it appears only
// while the sidebar is hidden, to show it again.
function TopBar() {
  const { drawerOpen } = useAppState();
  const { isMobile, open } = useSidebar();
  const label = isMobile ? "Open navigation" : "Show sidebar";
  return (
    <header className={cn("topbar sticky top-0 z-20 flex h-14 items-center border-b border-border bg-background px-4", open && "md:hidden")}>
      <SidebarTrigger className="menu-toggle size-11 rounded-full border border-border bg-card" data-action="openNavigation" aria-label={label} title={isMobile ? undefined : "Show sidebar (Ctrl+B)"}
        aria-expanded={isMobile ? drawerOpen : open} onClick={() => { if (!isMobile) focusLater("[data-action=hideSidebar]"); }} />
    </header>
  );
}

// The sidebar stays hidden across visits once hidden (the shadcn provider keeps its cookie).
const sidebarOpen = () => !/(?:^|;\s*)sidebar_state=false(?:;|$)/.test(document.cookie);

export function Shell({ children }: ChildrenProps) {
  const { actions } = useApp();
  const { page, drawerOpen } = useAppState();
  return (
    <SidebarProvider defaultOpen={sidebarOpen()} openMobile={drawerOpen} onOpenMobileChange={(open) => (open ? actions.openNavigation() : actions.closeNavigation())}>
      <a className="skip-link sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground" href="#workspace">Skip to workspace</a>
      <AppSidebar />
      <SidebarInset className="main min-w-0" id="workspace" tabIndex={-1} data-view={page}>
        <TopBar />
        <div className="content mx-auto w-full max-w-[1576px] px-9 pt-6 pb-14 max-xl:px-6 max-md:px-4 max-md:pt-5" aria-labelledby="pageTitle">
          <TableMotion>{children}</TableMotion>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
