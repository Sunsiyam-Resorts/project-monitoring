// List toolbars composed from shadcn components: the search box (InputGroup with a search
// icon), the toolbar row, and the count chip inside a tab.
import type * as React from "react";
import { Icon } from "./Icon.tsx";
import { cn } from "@/lib/utils";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Badge } from "@/components/ui/badge";

export interface ListToolbarProps { className?: string; children?: React.ReactNode }
export const ListToolbar = ({ className, children }: ListToolbarProps) => (
  <div className={cn("list-toolbar mb-5 flex flex-wrap items-center justify-between gap-4", className)}>{children}</div>
);

export interface SearchBoxProps {
  id: string;
  /** The accessible name. */
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}
export function SearchBox({ id, label, placeholder, value, onChange, className }: SearchBoxProps) {
  return (
    <InputGroup className={cn("searchbox max-w-[440px] flex-1 max-sm:max-w-none max-sm:basis-full", className)}>
      <InputGroupAddon><Icon name="search" /></InputGroupAddon>
      <InputGroupInput id={id} aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} className="text-[13px]" />
    </InputGroup>
  );
}

export interface TabCountProps { active?: boolean; children?: React.ReactNode }
export const TabCount = ({ active, children }: TabCountProps) => (
  <Badge className={cn("count min-w-5 justify-center rounded-full px-1.5", active && "bg-foreground text-background")}>{children}</Badge>
);
