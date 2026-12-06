// Companies, projects, approved budgets (with revisions), suppliers and currencies.
import { useState } from "react";
import { BUDGET_TYPES, randomId } from "../domain/domain.ts";
import { Icon } from "../components/Icon.tsx";
import { Field, FieldGrid, FormSelect, Help, Input, Section, TextArea, text } from "../components/ui.tsx";
import { fmt } from "../lib/format.ts";
import { Notice } from "../components/detail.tsx";
import { Footer, Form } from "../components/Form.tsx";
import { useApp, useData } from "../lib/store.ts";
import { Button } from "@/components/ui/button";
import { Input as ShadcnInput } from "@/components/ui/input";
import { Modal } from "./ModalHost.tsx";
import { BudgetHistory } from "./parts.tsx";
import type { Budget, Category, Currency, Project, Supplier } from "../domain/types.ts";
import type { ModalPropsMap } from "../lib/types.ts";

/** A record of any master kind: members beyond id and name exist only on some kinds. */
type MasterRecord = { id: string; name: string } & Partial<Omit<Project & Budget & Supplier & Currency, "id" | "name">>;
/** A category row; a new row's amount starts blank. */
type CategoryRow = Omit<Category, "amount"> & { amount: number | string };

const named = (list: ReadonlyArray<{ id: string; name: string }>) => list.map((x) => ({ value: String(x.id), label: x.name }));

const BudgetRow = ({ c, amountLabel = "Approved category amount", placeholder = "Approved amount" }: { c: CategoryRow; amountLabel?: string; placeholder?: string }) => (
  <div className="category-row grid grid-cols-[minmax(0,1fr)_minmax(140px,220px)] gap-3 max-sm:grid-cols-1" data-category={c.id}>
    <ShadcnInput name="categoryName" defaultValue={text(c.name)} required placeholder="Category name" aria-label="Category name" />
    <ShadcnInput name="categoryAmount" defaultValue={text(c.amount)} required type="number" min="0.01" step="0.01" placeholder={placeholder} aria-label={amountLabel} className="text-right tabular" />
  </div>
);

const BUDGET_TYPE_OPTIONS = BUDGET_TYPES.map((t) => ({ value: t, label: t === "Open" ? "Open · no spending limit" : "Closed · fixed approved budget" }));

// Add funds to an open budget: more to existing categories, or new categories.
export function BudgetFundsForm({ id }: ModalPropsMap["budgetFunds"]) {
  const { actions } = useApp();
  const { state } = useData();
  const b = state.budgets.find((x) => x.id === id);
  const [rows, setRows] = useState<CategoryRow[]>([]);
  if (!b) return null;
  const currency = b.currency || "USD";
  return (
    <Modal title={`Add funds · ${b.name}`}>
      <Form kind="budgetFunds" data-id={id} onSubmit={(fd, form) => actions.submitFunds(id, fd, form)}>
        <div className="grid gap-7">
          <Section number="01" title={`Add to existing categories · ${currency}`} description="Enter an amount only for the categories that receive funds.">
            <FieldGrid>
              {b.categories.map((c) => (
                <Field key={c.id} label={c.name}>
                  <Input name={`fund:${c.id}`} type="number" min="0.01" step="0.01" placeholder="0.00" className="text-right tabular" />
                  <Help>{`Now ${currency} ${fmt(c.amount)}`}</Help>
                </Field>
              ))}
            </FieldGrid>
          </Section>
          <Section number="02" title="New categories · optional">
            {rows.length ? <div id="fundCategories" className="grid gap-3">{rows.map((c) => <BudgetRow key={c.id} c={c} amountLabel="Amount to add" placeholder="Amount to add" />)}</div> : null}
            <div>
              <Button type="button" variant="outline" size="sm" data-action="addFundCategory" onClick={() => setRows((cs) => [...cs, { id: randomId(), name: "", amount: "" }])}><Icon name="plus" />Add category</Button>
            </div>
          </Section>
          <Section number="03" title="Note">
            <Field label="Note"><TextArea name="reason" required placeholder="Record why funds are added, for example the approval reference." /></Field>
          </Section>
        </div>
        <BudgetHistory budget={b} />
        <Footer label="Add funds" note="Open budget · no spending limit. The budget before this addition is kept in its history." />
      </Form>
    </Modal>
  );
}

export function MasterForm({ kind, id }: ModalPropsMap["masterForm"]) {
  const { actions } = useApp();
  const { state } = useData();
  const r = id ? (state[kind] as MasterRecord[]).find((x) => x.id === id) : null;
  // The project list follows the chosen company; category rows can be added.
  const [companyId, setCompanyId] = useState(r?.companyId || "");
  const [categories, setCategories] = useState<CategoryRow[]>(() => r?.categories || [{ id: randomId(), name: "", amount: "" }]);
  const currencies = state.currencies.map((c) => ({ value: c.id, label: c.id }));
  return (
    <Modal title={r ? "Edit / Revise master record" : "Add master record"}>
      <Form kind="master" data-id={id || ""} onSubmit={(fd, form) => actions.submitMaster(kind, id || "", fd, form)}>
        <div className="grid gap-7">
          <Section number="01" title="Record details">
            <FieldGrid>
              <Field label="Name"><Input name="name" value={r?.name} required maxLength={150} /></Field>
              {["companies", "projects"].includes(kind) ? <Field label="Short code"><Input name="code" value={r?.code} required pattern="[A-Za-z0-9]{2,12}" maxLength={12} /></Field> : null}
              {kind === "budgets" ? <Field label="Budget currency"><FormSelect name="currency" id="masterCurrency" required defaultValue={r?.currency || "USD"} options={currencies} /></Field> : null}
              {kind === "budgets" ? (
                <Field label="Budget type">
                  <FormSelect name="type" id="masterBudgetType" required defaultValue={r?.type === "Open" ? "Open" : "Closed"} options={BUDGET_TYPE_OPTIONS} />
                  <Help>Finance and Admin can add funds to an open budget at any time.</Help>
                </Field>
              ) : null}
              {kind === "projects" || kind === "budgets" ? (
                <Field label="Company">
                  <FormSelect name="companyId" id="masterCompany" required disabled={!!r} value={companyId} onValueChange={setCompanyId} options={named(state.companies)} />
                </Field>
              ) : null}
              {kind === "budgets" ? (
                <Field label="Project">
                  <FormSelect key={companyId} name="projectId" id="masterProject" required disabled={!!r} defaultValue={r && companyId === r.companyId ? text(r.projectId) : ""}
                    options={named(r || companyId ? state.projects.filter((p) => p.companyId === companyId) : [])} />
                </Field>
              ) : null}
              {kind === "suppliers" ? <Field label="Email · optional"><Input name="email" value={r?.email} type="email" /></Field> : null}
              {kind === "currencies" ? (
                <>
                  <Field label="Currency code"><Input name="code" value={r?.id} required minLength={3} maxLength={3} readOnly={!!r} /></Field>
                  <Field label="Currency units per USD 1"><Input name="rate" value={r?.rate} type="number" required min="0.000001" step="0.000001" /></Field>
                </>
              ) : null}
            </FieldGrid>
          </Section>
          {kind === "budgets" ? (
            <Section number="02" title="Approved category amounts · selected budget currency">
              <div id="budgetCategories" className="grid gap-3">{categories.map((c) => <BudgetRow key={c.id} c={c} />)}</div>
              <div>
                <Button type="button" variant="outline" size="sm" data-action="addCategory" onClick={() => setCategories((cs) => [...cs, { id: randomId(), name: "", amount: "" }])}><Icon name="plus" />Add category</Button>
              </div>
              {r ? (
                <>
                  <Field label="Revision reason"><TextArea name="reason" required placeholder="Record why the approved budget is being revised." /></Field>
                  <Notice className="mt-0">The original budget and all prior revisions will be preserved.</Notice>
                </>
              ) : null}
            </Section>
          ) : null}
        </div>
        <BudgetHistory budget={r} />
        <Footer label="Save record" note={kind === "suppliers" ? "Suppliers are shared across all companies." : kind === "currencies" ? "USD is the base reporting currency." : "Managed by Finance and Admin."} />
      </Form>
    </Modal>
  );
}
