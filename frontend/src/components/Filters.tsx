// Scope filters. compact (Dashboard): the Project and Budget labels are for screen readers
// only, the blank options read "All projects" / "All budgets", and there is no Clear
// filters link. The Budget select (budgets) lists the budgets of the chosen project, or of
// every project in scope with the project named after each budget.
import type * as React from "react";
import { Icon } from "./Icon.tsx";
import { DateInput, FormSelect } from "./ui.tsx";
import { useApp, useAppState, useData } from "../lib/store.ts";
import type { FilterId } from "../lib/types.ts";
import { nameOf } from "../lib/selectors.ts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

const STATUSES = ["Draft", "Finance", "On Hold", "Paid", "Rejected", "Documents Required"].map((x) => ({ id: x, name: x }));

export interface FiltersProps {
  /** Show the Filters toggle with the date and status filters (Requests). */
  dates?: boolean;
  /** Extra controls at the end of the row. */
  actions?: React.ReactNode;
  /** Dashboard layout: screen-reader labels, "All projects" / "All budgets", no Clear filters. */
  compact?: boolean;
  /** Show the Budget select after Project (Dashboard). */
  budgets?: boolean;
}
export function Filters({ dates = false, actions: extraActions = null, compact = false, budgets = false }: FiltersProps) {
  const { actions } = useApp();
  const { state } = useData();
  const { company, project, budget, from, to, statusFilter, filtersExpanded } = useAppState();
  const extra = Boolean(from || to || statusFilter);
  const set = (id: FilterId) => (value: string) => actions.setFilter(id, value);
  const budgetOptions = state.budgets
    .filter((b) => (!company || b.companyId === company) && (!project || b.projectId === project))
    .map((b) => ({ value: b.id, label: project ? b.name : `${b.name} · ${nameOf(state, "projects", b.projectId)}` }));
  return (
    <Collapsible open={!!filtersExpanded} onOpenChange={() => actions.toggleFilters()} className="filters mb-6 flex flex-wrap items-end gap-3">
      <div className={cn("grid gap-1.5", compact && "flex items-center")}>
        <Label htmlFor="project" className={compact ? "sr-only" : "text-xs"}>Project</Label>
        <FormSelect id="project" value={project} onValueChange={set("project")} clearable blank={compact ? "All projects" : "All"}
          items={state.projects.filter((p) => !company || p.companyId === company)} className="min-w-[190px]" />
      </div>
      {budgets ? (
        <div className={cn("grid gap-1.5", compact && "flex items-center")}>
          <Label htmlFor="budget" className={compact ? "sr-only" : "text-xs"}>Budget</Label>
          <FormSelect id="budget" value={budget} onValueChange={set("budget")} clearable blank={compact ? "All budgets" : "All"}
            options={budgetOptions} className="min-w-[190px]" />
        </div>
      ) : null}
      {dates ? (
        <Button variant="outline" data-action="toggleFilters" aria-expanded={String(!!filtersExpanded) as "true" | "false"} aria-controls="extraFilters" onClick={() => actions.toggleFilters()}>
          <Icon name="filter" />Filters{extra ? <Badge variant="success" className="count">Active</Badge> : null}
        </Button>
      ) : null}
      <div className={cn("filter-end flex items-center gap-2 text-[11px] text-muted-foreground", compact ? "order-first mr-auto self-center" : "ml-auto self-center")}>
        Reporting currency <Badge className="currency-label rounded-full px-2.5">USD</Badge>
      </div>
      {!compact && (company || project || (budgets && budget) || extra) ? <Button variant="link" className="linkbtn self-center" data-action="clearFilters" onClick={() => actions.clearFilters()}>Clear filters</Button> : null}
      {extraActions}
      {dates ? (
        <CollapsibleContent id="extraFilters" className="advanced-filters basis-full">
          <div className="grid grid-cols-1 gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-3">
            <div className="grid gap-1.5"><Label htmlFor="from" className="text-xs">Request date · From</Label><DateInput id="from" value={from} onChange={(v) => actions.setFilter("from", v)} /></div>
            <div className="grid gap-1.5"><Label htmlFor="to" className="text-xs">To</Label><DateInput id="to" value={to} onChange={(v) => actions.setFilter("to", v)} /></div>
            <div className="grid gap-1.5"><Label htmlFor="statusFilter" className="text-xs">Status</Label>
              <FormSelect id="statusFilter" value={statusFilter} onValueChange={set("statusFilter")} clearable blank="All" items={STATUSES} /></div>
          </div>
        </CollapsibleContent>
      ) : null}
    </Collapsible>
  );
}
