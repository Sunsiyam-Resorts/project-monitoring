// Every form carries an alert region (shadcn Alert) for validation and server messages as its
// first child. Fields stay uncontrolled and are read with FormData on submit.
import type * as React from "react";
import { createContext, useContext, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Icon } from "./Icon.tsx";
import { NONE } from "./ui.tsx";
import { useApp } from "../lib/store.ts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

const FormState = createContext({ pending: false });

// A control's visible label: its own <label>, the shadcn Field label around it (selects keep
// their value in a hidden native select), or its accessible name.
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function labelOf(control: Control) {
  const own = control.labels?.[0]?.textContent;
  const field = control.closest?.("[data-slot=field]")?.querySelector("[data-slot=field-label]")?.textContent;
  return (own || field || control.getAttribute("aria-label") || "This field").replace(/\s*\*$/, "").trim();
}

/**
 * A form read with FormData on submit. Other props (ref, data-*, onInput, onChange…) go to the
 * <form>. A thrown error is shown in the form's alert unless onError handles it.
 */
export type FormProps = Omit<React.ComponentProps<"form">, "onSubmit" | "onError"> & {
  /** The data-form attribute. */
  kind: string;
  onSubmit: (data: FormData, form: HTMLFormElement) => unknown;
  onError?: (error: Error) => void;
};
export function Form({ kind, onSubmit, onError, onInput, onChange, className, children, ...rest }: FormProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState({ message: "", hidden: true });
  const errorRef = useRef<HTMLDivElement>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setPending(true);
    setError((x) => ({ ...x, hidden: true }));
    try {
      const data = new FormData(form);
      // A cleared shadcn Select submits as an empty value, as a native blank option did.
      for (const [key, value] of [...data.entries()]) if (value === NONE) data.set(key, "");
      await onSubmit(data, form);
    } catch (err) {
      if (onError) onError(err as Error);
      else {
        flushSync(() => setError({ message: (err as Error).message, hidden: false }));
        errorRef.current?.focus();
      }
    } finally {
      setPending(false);
    }
  }

  // Native validation: mark the control and name it in the form's alert.
  function invalid(e: React.FormEvent<HTMLFormElement>) {
    const control = e.target as Control;
    control.setAttribute("aria-invalid", "true");
    const trigger = control.closest?.("[data-slot=field]")?.querySelector("[data-slot=select-trigger]");
    trigger?.setAttribute("aria-invalid", "true");
    setError({ message: labelOf(control) + ": " + (control.validationMessage || "Select an option."), hidden: false });
  }

  function input(e: React.InputEvent<HTMLFormElement>) {
    (e.target as Control).removeAttribute?.("aria-invalid");
    (e.target as Control).setCustomValidity?.("");
    onInput?.(e);
  }

  return (
    <form data-form={kind} onSubmit={submit} onInvalid={invalid} onInput={input} onChange={onChange} className={cn("flex min-h-0 flex-1 flex-col", className)} {...rest}>
      <Alert variant="destructive" className="form-error mb-5 whitespace-pre-line" tabIndex={-1} hidden={error.hidden} ref={errorRef}>
        <AlertDescription>{error.message}</AlertDescription>
      </Alert>
      <FormState.Provider value={{ pending }}>{children}</FormState.Provider>
    </form>
  );
}

// The form's submit button is disabled while the submission runs.
export interface SubmitButtonProps {
  children?: React.ReactNode;
  variant?: React.ComponentProps<typeof Button>["variant"];
  className?: string;
  /** null leaves the button without a type attribute. */
  type?: "submit" | "button" | null;
}
export function SubmitButton({ children, variant = "default", className, type = "submit" }: SubmitButtonProps) {
  const { pending } = useContext(FormState);
  return (
    <Button variant={variant} className={className} type={type || undefined} disabled={pending} aria-busy={pending ? "true" : undefined}>
      {pending ? <Spinner /> : null}{children}
    </Button>
  );
}

// A dialog form's footer: an optional note, Cancel and the submit button (shadcn DialogFooter).
// A form with a later step passes it as children, after the submit button, and demotes the
// submit button with submitVariant so the footer keeps a single primary action.
export interface FooterProps {
  /** The submit button's text. */
  label: React.ReactNode;
  note?: React.ReactNode;
  /** Show the Cancel button (default true). */
  cancel?: boolean;
  submitVariant?: SubmitButtonProps["variant"];
  className?: string;
  /** Placed after the submit button (a later step). */
  children?: React.ReactNode;
}
export function Footer({ label, note = "", cancel = true, submitVariant = "default", className, children }: FooterProps) {
  const { actions } = useApp();
  return (
    <DialogFooter className={cn("form-footer sticky -bottom-6 z-10 -mx-7 -mb-6 mt-7 bg-card max-md:-mx-5", className)}>
      {note ? <small className="mr-auto text-[11px] text-muted-foreground max-md:basis-full">{note}</small> : null}
      {cancel ? <Button type="button" variant="outline" data-action="close" onClick={() => actions.closeModal()}>Cancel</Button> : null}
      <SubmitButton variant={submitVariant}>{label}<Icon name="arrow" /></SubmitButton>
      {children}
    </DialogFooter>
  );
}
