// @vitest-environment happy-dom
// UI regression suite for the React app, ported from the legacy node:test suite. Every test
// case and assertion is kept; only the mechanics changed: the app is rendered with React in
// Vitest's happy-dom window, events and waits run inside act(), and controlled text inputs
// are typed into through the native value setter (as a browser does).
import { test } from "vitest";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { URL as NodeURL } from "node:url";
import { Window } from "happy-dom";
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import * as domain from "../src/domain/domain.ts";
import { sampleState } from "./fixtures/sample.ts";
import { fakePortal } from "./fixtures/portal.ts";
import type { FakePortal } from "./fixtures/portal.ts";
import * as imports from "../src/domain/import-data.ts";
import ExcelJS from "exceljs";
import { App } from "../src/App.tsx";
import type { Amendment, State } from "../src/domain/types.ts";

// The tests read the app's DOM, where every element they query is an HTML element.
interface TestDocument extends Document {
  querySelector<E extends Element = HTMLElement>(selectors: string): E | null;
  querySelectorAll<E extends Element = HTMLElement>(selectors: string): NodeListOf<E>;
  readonly activeElement: HTMLElement | null;
}
// The window as the tests address it (see app()): its own close() and a no-op happyDOM.abort().
// (`Window` here is happy-dom's class, imported above, so the DOM window type is named through globalThis.)
interface TestWindow extends Omit<(typeof globalThis)["window"], "document"> {
  document: TestDocument;
  happyDOM: { abort(): Promise<void> };
}
// A stubbed fetch: the tests answer with plain objects that carry only what the app reads.
type FetchStub = (url: string, options?: { headers?: Record<string, string> }) => Promise<any>;
// A form whose controls the tests reach by name (form.elements.total).
type TestForm = HTMLFormElement & { elements: Record<string, HTMLInputElement> };
interface AppOptions { withoutRandomUUID?: boolean; keepUrl?: boolean; width?: number; reload?: boolean }

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// happy-dom does not know the customizable-select <selectedcontent> element; React reports it once.
const consoleError = console.error;
console.error = (...args: unknown[]) => {
  if (String(args[0]).includes("is unrecognized in this browser") && args.includes("selectedcontent")) return;
  consoleError(...args);
};

// public/theme.js is a classic script that owns the appearance preference; it runs once for
// this file, and each test starts from the System preference with empty storage.
(0, eval)(await readFile(new NodeURL("../public/theme.js", import.meta.url), "utf8"));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Two act() passes: a state change renders and runs its effects when act() exits, and a toast
// then needs a further pass (Sonner renders it from a timer).
const flush = async () => { await act(() => sleep(20)); await act(() => sleep(20)); };
const wait = (ms: number) => act(() => sleep(ms));

// The portal server the app talks to (tests/fixtures/portal.ts) and the mounted app.
let portal: FakePortal;
let root: Root | null = null;
// The stored workspace on the server, as a copy (what the database holds), read loosely as
// stored JSON.
const serverState = (): any => structuredClone(portal.state);
// (Re)loads the page: the app starts again from the server, keeping the URL and storage.
async function mount() {
  if (root) { const old = root; act(() => old.unmount()); }
  document.body.innerHTML = '<div id="app"></div>';
  root = createRoot(document.getElementById("app")!);
  await act(async () => root!.render(<StrictMode><App /></StrictMode>));
  await flush();
}
// Signs a user in. Sign-in is Microsoft's, so the server now knows the user and the page
// loads signed in, as after the Microsoft redirect. The default is the first user (Admin).
async function signIn(_w: TestWindow, id: string = portal.state.users[0].id) {
  portal.userId = id;
  await mount();
}
// Another user signs in on this browser: the open dialog is closed (releasing its lock) first.
async function actor(w: TestWindow, id: string) {
  if (modalOpen(w)) { click(w, "[data-slot=dialog-close]"); await flush(); }
  await signIn(w, id);
}

async function app(seed?: State | null, handleFetch?: FetchStub | null, { withoutRandomUUID = false, keepUrl = false, width = 1280, reload = false }: AppOptions = {}): Promise<TestWindow> {
  // The layout follows the window width (the sidebar becomes a drawer below 768px).
  (window as unknown as { happyDOM: { setViewport(viewport: { width: number; height: number }): void } }).happyDOM.setViewport({ width, height: 900 });
  document.body.innerHTML =
    '<div id="app"></div>';
  // reload: a browser refresh, which keeps this tab's storage and URL.
  if (!reload) {
    localStorage.clear();
    sessionStorage.clear();
    document.cookie = "sidebar_state=; path=/; max-age=0";
  }
  // Every test starts on a fresh URL: no page from an earlier test in the history entry.
  if (!keepUrl && !reload) history.replaceState(null, "", location.href.split("#")[0]);
  window.dispatchEvent(new StorageEvent("storage", { key: null }));
  const restore = { fetch: window.fetch, createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
  if (withoutRandomUUID) Object.defineProperty(window.crypto, "randomUUID", { value: undefined, configurable: true });
  // A reload keeps the server and who is signed in; otherwise the server starts with the seed
  // (default: the fictional sample with a year of activity) and nobody signed in.
  if (!reload || !portal) portal = fakePortal(seed || sampleState({ history: true }));
  window.fetch = (handleFetch || ((url: string, options?: { body?: string }) => portal.fetch(url, options))) as unknown as typeof fetch;
  await mount();
  const close = () => {
    if (root) { const old = root; act(() => old.unmount()); root = null; }
    if (withoutRandomUUID) delete (window.crypto as Partial<Crypto>).randomUUID;
    window.fetch = restore.fetch;
    URL.createObjectURL = restore.createObjectURL;
    URL.revokeObjectURL = restore.revokeObjectURL;
  };
  // The tests address the window as `w`, as the legacy suite did with its own happy-dom Window.
  return new Proxy(window as unknown as TestWindow, {
    get(target, key) {
      if (key === "close") return close;
      if (key === "happyDOM") return { abort: async () => {} };
      const value = Reflect.get(target, key);
      return typeof value === "function" && !/^[A-Z]/.test(String(key)) ? value.bind(target) : value;
    },
  });
}
const click = (w: TestWindow, s: string | Element | null) => {
  const el = typeof s === "string" ? w.document.querySelector(s) : s;
  assert.ok(el, "Missing " + s);
  // A pointer click: mousedown first (Radix Tabs switch on mousedown), then click.
  act(() => {
    el.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    (el as HTMLElement).click();
  });
};
const fire = (el: EventTarget | null, event: Event) => act(() => { el!.dispatchEvent(event); });
// Picks an option in a shadcn Select as a keyboard user does: Enter opens the list, then the
// option (each carries its value as data-value; "" is a clearable Select's blank choice).
const choose = (w: TestWindow, s: string | HTMLElement, value: string) => {
  const el = typeof s === "string" ? w.document.querySelector(s) : s;
  assert.ok(el, "Missing " + s);
  assert.equal(el.dataset.slot, "select-trigger", "Not a select: " + s);
  act(() => { el.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  const option = w.document.querySelector(`[role=option][data-value="${value}"]`);
  assert.ok(option, `No option ${value} for ${s}: ` + [...w.document.querySelectorAll("[role=option]")].map((o) => o.dataset.value));
  act(() => option.click());
};
// A Select's options as [value, label] pairs: opens the list, reads it and closes it again.
const optionsOf = (w: TestWindow, s: string | HTMLElement) => {
  const el = typeof s === "string" ? w.document.querySelector(s) : s;
  assert.ok(el, "Missing " + s);
  act(() => { el.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  const list = [...w.document.querySelectorAll("[role=option]")].map((o) => [o.dataset.value, o.textContent] as [string, string]);
  act(() => { w.document.activeElement!.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  return list;
};
// The sidebar navigation (shadcn Sidebar; on phones the same menu opens in a Sheet).
const NAV = "[data-sidebar=menu-button][data-page]";
// The text of the toasts on screen (Sonner).
const toastText = (w: TestWindow) => [...w.document.querySelectorAll("[data-sonner-toast]")].map((t) => t.textContent).join(" ");
// The workspace dialog is open while its content (#modal) is mounted.
const modalOpen = (w: TestWindow) => Boolean(w.document.querySelector("#modal"));
// Signs out through the account menu (a shadcn DropdownMenu).
const signOut = async (w: TestWindow) => {
  fire(w.document.querySelector(".profile-menu"), new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await flush();
  click(w, "[data-action=logout]");
  await flush();
};
// Types into an input as a browser does (React tracks values set through the element's own setter).
const type = (w: TestWindow, el: HTMLElement | null, value: string) => {
  Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value")!.set!.call(el, value);
  fire(el, new w.Event("input", { bubbles: true }));
};
test("Sign-in is with Microsoft only: no password, authenticator or reset forms", async () => {
  const w = await app();
  const opened: string[] = [];
  const assign = Object.getOwnPropertyDescriptor(w.location, "assign");
  Object.defineProperty(w.location, "assign", { value: (url: string) => opened.push(String(url)), configurable: true });
  try {
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Welcome back");
    for (const name of ["username", "password", "code", "email"]) assert.equal(w.document.querySelector(`[name="${name}"]`), null, name);
    assert.equal(w.document.querySelector("[data-action=resetPassword]"), null);
    click(w, "[data-action=microsoftSignIn]");
    assert.deepEqual(opened, ["/api/auth/microsoft"]);
    // While the browser leaves for Microsoft the button says so and cannot be pressed again.
    await flush();
    const button = w.document.querySelector<HTMLButtonElement>("[data-action=microsoftSignIn]")!;
    assert.equal(button.disabled, true);
    assert.equal(button.getAttribute("aria-busy"), "true");
    assert.equal(button.textContent, "Opening Microsoft sign-in…");
    // Back from Microsoft, the cached page is usable again.
    w.dispatchEvent(Object.assign(new w.Event("pageshow"), { persisted: true }));
    await flush();
    assert.equal(button.disabled, false);
    assert.equal(button.textContent, "Sign in with Microsoft");
  } finally {
    if (assign) Object.defineProperty(w.location, "assign", assign); else delete (w.location as Partial<Location>).assign;
    w.close(); await w.happyDOM.abort();
  }
});

test("A Microsoft sign-in that did not complete returns to the sign-in page with the reason", async () => {
  for (const [reason, notice] of [
    ["not-registered", /not registered for the portal\. Ask an Admin to add you/],
    ["unavailable", /not available right now/],
    ["failed", /did not complete\. Try again/],
  ] as [string, RegExp][]) {
    history.replaceState(null, "", "/?signin=" + reason);
    const w = await app(null, undefined, { keepUrl: true });
    try {
      await flush();
      assert.match(w.document.querySelector("#loginNotice")!.textContent, notice);
      assert.equal(w.location.search, "", "the reason is removed from the address");
    } finally { w.close(); await w.happyDOM.abort(); }
  }
});

test("Printed requests include supporting references, prior decisions and the Finance submission", async () => {
  const seed = sampleState(), o = seed.orders[0], r = seed.requests[0];
  o.files[0].name = "order-evidence.pdf";
  r.files = [{ ...o.files[0], name: "additional-evidence.pdf" }];
  r.payment!.files = [{ ...r.payment!.files![0], name: "settlement-evidence.pdf" }];
  r.history = [
    { stage: "Finance", action: "return", by: "Finance Officer", at: r.createdAt, reason: "Correct <terms>" },
  ];
  const w = await app(seed);
  try {
    await signIn(w);
    click(w, "[data-page=requests]");
    click(w, "[data-action=expand][data-id=o1]");
    click(w, "[data-action=openRequest][data-id=r0]");
    await flush();
    click(w, "[data-action=document]");
    const print = w.document.querySelector(".printdoc")!;
    for (const label of ["order-evidence.pdf", "additional-evidence.pdf", "settlement-evidence.pdf", "Review history", "Correct <terms>", "Submitted to Finance", o.number])
      assert.ok(print.textContent.includes(label), label);
    assert.equal(print.querySelector("terms"), null);
    assert.doesNotMatch(print.textContent, /Team|Checked by|Approval 2/);
  } finally { w.close(); await w.happyDOM.abort(); }
});

test("Budget history uses each version's saved currency and exchange rate", async () => {
  const seed = sampleState();
  seed.currencies.find((c) => c.id === "MVR")!.rate = 20;
  seed.budgets[0].revisions = [
    { at: "2026-10-01T08:00:00Z", by: "Administrator", reason: "MVR baseline", currency: "MVR", rate: 15.42, categories: [{ id: "civil0", name: "Civil", amount: 15420 }] },
    { at: "2026-09-01T08:00:00Z", by: "Administrator", reason: "Legacy USD baseline", categories: [{ id: "civil0", name: "Civil", amount: 500 }] },
  ];
  const w = await app(seed);
  try {
    await signIn(w); click(w, "[data-page=master]");
    click(w, "[data-master=budgets]"); click(w, "[data-action=editMaster][data-id=b0]");
    const history = w.document.querySelector(".details-disclosure")!;
    assert.match(history.textContent, /MVR 15,420\.00/);
    assert.match(history.textContent, /USD 1,000\.00/);
    assert.match(history.textContent, /1 USD = 15\.42 MVR/);
    assert.doesNotMatch(history.textContent, /USD 15,420\.00/);
    assert.match(history.textContent, /USD 500\.00/);
  } finally { w.close(); await w.happyDOM.abort(); }
});

test("Amendment history exposes complete versions, attempts and archived document downloads", async () => {
  const seed = sampleState(), o = seed.orders[0];
  const previous = structuredClone(o), data = { ...structuredClone(o), po: "UPDATED-PO", description: "Approved updated scope" };
  previous.files[0].name = "previous-support.pdf";
  data.files[0].name = "approved-support.pdf";
  const history = [{ stage: "Approval 1", action: "return", by: "First approver", at: o.createdAt, reason: "Clarify scope" }];
  o.amendments = [{ id: "approved-version", createdAt: o.createdAt, approvedAt: "2026-10-20T08:00:00Z", previous, data, reason: "Approved variation", history }] as unknown as Amendment[];
  o.amendmentAttempts = [{ id: "returned-version", createdAt: o.createdAt, status: "Draft", previous, data: { ...data, description: "Returned proposal" }, reason: "Initial proposal", history }] as unknown as Amendment[];
  const w = await app(seed);
  try {
    await signIn(w); click(w, "[data-page=requests]");
    click(w, "[data-action=openOrder][data-id=o1]"); await flush();
    const text = w.document.querySelector("#modal")!.textContent;
    for (const label of ["Previous effective details", "Approved details", "UPDATED-PO", "Approved updated scope", "Returned for correction", "Returned proposal", "Clarify scope", "previous-support.pdf", "approved-support.pdf"])
      assert.ok(text.includes(label), label);
    const button = w.document.querySelector('[data-kind="amendment-history"][data-side="previous"]')!;
    assert.equal(button.dataset.version, "approved-version");
    let downloaded = undefined as Blob | undefined;
    w.URL.createObjectURL = (blob: Blob) => { downloaded = blob; return "blob:test-history"; };
    w.URL.revokeObjectURL = () => {};
    click(w, button); await flush();
    assert.ok(downloaded, toastText(w));
    assert.equal(downloaded.type, "application/pdf");
    assert.equal(await downloaded.text(), Buffer.from(previous.files[0].data!, "base64").toString());
    const saved = serverState();
    assert.equal(saved.orders[0].amendments[0].previous.po, previous.po);
  } finally { w.close(); await w.happyDOM.abort(); }
});
test("All five pages and document render, scoped role switching works", async () => {
  const w = await app();
  assert.match(w.document.body.textContent, /Welcome back/);
  await signIn(w);
  assert.match(w.document.body.textContent, /Project dashboard/);
  assert.deepEqual([...w.document.querySelectorAll('.budget-kpis h2')].map(x=>x.textContent), ['Total Approved Budget','Budget Utilized','Available Budget']);
  assert.deepEqual([...w.document.querySelectorAll('.payment-overview h3')].map(x=>x.textContent), ['Paid','Outstanding Payments','On Hold','Balance Payments Pending']);
  // REVIEW-1 (amended): tiles add only a year-to-date trend chart, no other text.
  assert.equal(w.document.querySelectorAll('.dashboard-kpis p,.dashboard-kpis small').length, 0);
  // One main card: three figures above one area chart; payment columns split into the four buckets.
  assert.equal(w.document.querySelectorAll('.budget-overview .dashboard-kpi').length, 3);
  assert.equal(w.document.querySelectorAll('.budget-overview .kpi-trend-overview').length, 1);
  assert.match(w.document.querySelector('.kpi-trend-overview')!.getAttribute('aria-label')!, /approved budget USD .+; utilized USD .+; available USD .+/);
  assert.equal(w.document.querySelectorAll('.payment-overview .kpi-trend-payments').length, 1);
  // Both charts (shadcn Charts) plot the same months.
  const months = Number(w.document.querySelector('.budget-overview .kpi-trend-overview')!.dataset.months);
  assert.ok(months > 0);
  assert.equal(Number(w.document.querySelector('.payment-overview .kpi-trend-payments')!.dataset.months), months);
  assert.match(w.document.querySelector('.kpi-trend-payments')!.getAttribute('aria-label')!, /Paid USD .+; Outstanding Payments USD .+; On Hold USD .+; Balance Payments Pending USD .+/);
  // Shortcuts: Finance payments and Projects (My Actions is no longer a shortcut).
  assert.ok(w.document.querySelector('.kpi-side > .workspace-actions [data-target=Finance]'));
  assert.ok(w.document.querySelector('.kpi-side > .workspace-actions [data-page=projects]'));
  assert.equal(w.document.querySelector('.kpi-side > .workspace-actions [data-target=inbox]'), null);
  for (const page of ["projects", "requests", "master", "users", "audit", "deleted", "settings", "dashboard"]) {
    click(w, "[data-page=" + page + "]");
    assert.ok(w.document.querySelector(".content")!.textContent.length > 100);
  }
  click(w, "[data-page=requests]");
  click(w, "[data-action=expand]");
  click(w, "[data-action=openRequest]");
  await flush();
  assert.match(
    w.document.querySelector("#modal")!.textContent +
      " TOAST: " +
      toastText(w),
    /PR-2026/,
  );
  click(w, "[data-action=document]");
  assert.ok(w.document.querySelector(".printdoc"));
  assert.match(
    w.document.querySelector(".printdoc")!.textContent,
    /This payment request/,
  );
  click(w, "[data-action=close]");
  await flush();
  await actor(w, "viewer");
  await flush();
  assert.deepEqual([...w.document.querySelectorAll(NAV)].map((b) => b.dataset.page), ["dashboard", "projects", "budgets", "requests"]);
  // Planning works on project tasks only: Projects is its only page.
  await actor(w, "planner");
  await flush();
  assert.deepEqual([...w.document.querySelectorAll(NAV)].map((b) => b.dataset.page), ["projects"]);
  assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Projects");
  await actor(w, "fin");
  await flush();
  // Finance opens Master Data for suppliers only, and never the Audit Log.
  assert.deepEqual([...w.document.querySelectorAll(NAV)].map((b) => b.dataset.page), ["dashboard", "projects", "budgets", "requests", "master"]);
  click(w, "[data-page=master]");
  await flush();
  assert.equal(w.document.querySelectorAll("[data-master]").length, 0);
  assert.equal(w.document.querySelector("#masterSearch")!.getAttribute("placeholder"), "Search suppliers");
  click(w, "[data-page=dashboard]");
  assert.match(w.document.body.textContent, /All/);
  await actor(w, "req0");
  await flush();
  assert.ok(
    !optionsOf(w, "#company").some(([, label]) => label.includes("Siyam World")),
  );
  w.close();
  await w.happyDOM.abort();
});
test("Requester forms populate dependent project, budget, category and instalment fields", async () => {
  const w = await app();
  await signIn(w);
  await actor(w, "req0");
  await flush();
  click(w, "[data-page=requests]");
  click(w, "[data-action=newOrder]");
  choose(w, "#formCompany", "c1");
  assert.match(
    w.document.querySelector("[name=projectId]")!.textContent,
    /Tropical/,
  );
  choose(w, "#formProject", "p1");
  choose(w, "#formBudget", "b0");
  assert.equal(w.document.querySelectorAll("#allocations input").length, 3);
  click(w, "[data-action=close]");
  await flush();
  click(w, "[data-tab=requests]");
  click(w, "[data-action=openOrder][data-id=o1]");
  await flush();
  click(w, "[data-action=newPayment]");
  const percent = w.document.querySelector<HTMLInputElement>("#paymentPercent")!;
  percent.value = "20";
  fire(percent, new w.Event("input", { bubbles: true }));
  assert.equal(w.document.querySelector<HTMLInputElement>("#paymentAmount")!.value, "84000");
  w.close();
  await w.happyDOM.abort();
});
// Sets a field: a shadcn Select by choosing the option, any other control by value + change.
const change = (w: TestWindow, id: string, value: string) => {
  const el = w.document.getElementById(id) as HTMLInputElement;
  if (el?.dataset.slot === "select-trigger") return choose(w, el, value);
  el.value = value;
  fire(el, new w.Event("change", { bubbles: true }));
};
const submit = (w: TestWindow, form: string) =>
  fire(w.document.querySelector(form), new w.Event("submit", { bubbles: true, cancelable: true }));
test("Filter disclosure, grouped Finance queue, sorting and search reflect real records", async () => {
  // Uses the fixed sample without the year of history, so counts and order are exact.
  const w = await app(sampleState());
  try {
    await signIn(w);
    click(w, "[data-action=queue][data-target=Finance]");
    assert.match(w.document.body.textContent, /Finance/);
    assert.equal(w.document.querySelectorAll(".work-table tbody tr").length, 3);
    click(w, "[data-tab=requests]");
    click(w, "[data-tab=finance]");
    assert.equal(w.document.querySelectorAll(".work-table tbody tr").length, 3);
    assert.ok(w.document.querySelector("#extraFilters")!.hidden);
    click(w, "[data-action=toggleFilters]");
    assert.equal(
      w.document
        .querySelector("[data-action=toggleFilters]")!
        .getAttribute("aria-expanded"),
      "true",
    );
    assert.equal(w.document.querySelector("#extraFilters")!.hidden, false);
    change(w, "statusFilter", "Paid");
    assert.equal(w.document.querySelectorAll(".work-table tbody tr").length, 1);
    click(w, "[data-action=clearFilters]");
    change(w, "sortOrder", "date-asc");
    assert.match(
      w.document.querySelector(".work-table tbody tr")!.textContent,
      /PR-2026-000001/,
    );
    change(w, "sortOrder", "amount-desc");
    assert.deepEqual(
      [
        ...w.document.querySelectorAll(
          '.work-table tbody tr [data-label=\"Payment request\"] strong',
        ),
      ].map((x) => x.textContent),
      ["PR-2026-000001", "PR-2026-000003", "PR-2026-000002"],
    );
    const search = w.document.querySelector("#search");
    type(w, search, "not-a-real-supplier");
    assert.match(
      w.document.querySelector(".empty")!.textContent,
      /Nothing in this view/,
    );
    assert.equal(w.document.activeElement!.id, "search");
  } finally {
    w.close();
    await w.happyDOM.abort();
  }
});
test("Every master form, user form and login state has persistent accessible labels", async () => {
  const w = await app();
  try {
    await signIn(w);
    click(w, "[data-page=master]");
    for (const master of [
      "companies",
      "projects",
      "budgets",
      "suppliers",
      "currencies",
    ]) {
      click(w, "[data-master=" + master + "]");
      click(w, "[data-action=newMaster]");
      assert.equal(
        w.document.querySelector("#modal")!.getAttribute("aria-labelledby"),
        "modalTitle",
      );
      for (const control of w.document.querySelectorAll<HTMLInputElement>(
        "#modal input:not([aria-hidden=true]):not([type=hidden]),#modal textarea,#modal [data-slot=select-trigger],#modal [role=checkbox]",
      ))
        assert.ok(
          control.labels!.length || control.getAttribute("aria-label"),
          control.outerHTML,
        );
      click(w, "[data-action=close]");
      await flush();
    }
    click(w, "[data-page=users]");
    click(w, "[data-action=newUser]");
    assert.equal(w.document.querySelectorAll(".form-section").length, 3);
    assert.equal(w.document.querySelector("#modal [name=password]"), null);
    assert.ok(w.document.querySelector<HTMLInputElement>("#modal [name=email]")!.labels!.length);
    click(w, "[data-action=close]");
    await flush();
    // The audit log has its own admin page; Settings no longer lists it.
    click(w, "[data-sidebar=menu-button][data-page=audit]");
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Audit Log");
    const auditRows = () => w.document.querySelectorAll(".audit-table tbody tr").length;
    assert.ok(auditRows() > 0 && auditRows() <= 20);
    const auditUsers = optionsOf(w, "#auditUser").map(([v]) => v).filter(Boolean);
    assert.ok(auditUsers.length);
    change(w, "auditUser", auditUsers[0]);
    assert.ok([...w.document.querySelectorAll(".audit-table tbody tr td:nth-child(3)")].every((td) => td.textContent === auditUsers[0]));
    click(w, "[data-action=auditClear]");
    if (w.document.querySelector("[data-action=auditGo][data-n='2']")) {
      click(w, "[data-action=auditGo][data-n='2']");
      assert.equal(w.document.querySelector(".pager .current")!.textContent, "2");
    }
    assert.ok(w.document.querySelector("#auditSearch")!.getAttribute("aria-label"));
    click(w, "[data-sidebar=menu-button][data-page=settings]");
    assert.doesNotMatch(w.document.querySelector(".content")!.textContent, /Audit trail/);
    await signOut(w);
    assert.ok(w.document.querySelector("[data-action=microsoftSignIn]")!.textContent.includes("Sign in with Microsoft"));
  } finally {
    w.close();
    await w.happyDOM.abort();
  }
});
test("Submitting goes straight to Finance, and a Finance return goes back to the requester", async () => {
  const seed = sampleState();
  seed.requests[0].status = "Draft";
  seed.requests[0].approvals = [];
  delete seed.requests[0].finalApprovedAt;
  delete seed.requests[0].payment;
  delete seed.orders[0].committedAt;
  const w = await app(seed);
  try {
    await signIn(w);
    await actor(w, "req0");
    click(w, "[data-page=requests]");
    click(w, "[data-tab=inbox]");
    var expand = w.document.querySelector(`[data-action=expand][data-id="${seed.requests[0].orderId}"][aria-expanded="false"]`);
    if (expand) click(w, expand);
    click(w, "[data-action=openRequest][data-id=r0]");
    await flush();
    assert.match(w.document.querySelector("[data-action=submit]")!.textContent, /Submit to Finance/);
    click(w, "[data-action=submit]");
    await flush();
    assert.equal(w.document.querySelector("[aria-current=step] strong")!.textContent, "Finance");
    assert.equal(w.document.querySelector("[data-action=approve]"), null);
    click(w, "[data-action=close]");
    await flush();
    await actor(w, "fin");
    click(w, "[data-tab=finance]");
    click(w, "[data-action=openRequest][data-id=r0]");
    await flush();
    assert.ok(w.document.querySelector("[data-action=pay]"));
    click(w, "[data-action=return]");
    w.document.querySelector<HTMLInputElement>("[name=reason]")!.value = "Clarify the advance terms";
    submit(w, "[data-form=reason]");
    await flush();
    assert.match(w.document.querySelector("#modal")!.textContent, /Draft/);
    const saved = serverState();
    assert.equal(saved.requests[0].status, "Draft");
    assert.equal(saved.requests[0].history.at(-1).reason, "Clarify the advance terms");
    // Correcting the returned request sends it back to Finance in the same step.
    click(w, "[data-action=close]");
    await flush();
    await actor(w, "req0");
    click(w, "[data-tab=inbox]");
    const again = w.document.querySelector(`[data-action=expand][data-id="${seed.requests[0].orderId}"][aria-expanded="false"]`);
    if (again) click(w, again);
    click(w, "[data-action=openRequest][data-id=r0]");
    await flush();
    click(w, "[data-action=editPayment]");
    assert.match(w.document.querySelector("[data-form=payment] .form-footer")!.textContent, /Submit to Finance/);
    submit(w, "[data-form=payment]");
    await flush();
    const resent = serverState();
    assert.equal(resent.requests[0].status, "Finance", toastText(w));
    assert.match(toastText(w), /sent to Finance/);
  } finally {
    w.close();
    await w.happyDOM.abort();
  }
});

test("Validation errors remain inside the form and submitted draft details are not editable", async () => {
  const seed = sampleState();
  seed.requests[0].status = "Draft";
  seed.requests[0].approvals = [];
  delete seed.requests[0].payment;
  const w = await app(seed);
  try {
    await signIn(w);
    await actor(w, "req0");
    click(w, "[data-page=requests]");
    click(w, "[data-tab=inbox]");
    var expand = w.document.querySelector(
      `[data-action=expand][data-id="${seed.requests[0].orderId}"][aria-expanded="false"]`,
    );
    if (expand) click(w, expand);
    click(w, `[data-action=openRequest][data-id="${seed.requests[0].id}"]`);
    await flush();
    click(w, "[data-action=editPayment]");
    const percent = w.document.querySelector<HTMLInputElement>("#paymentPercent")!;
    percent.value = "110";
    fire(percent, new w.Event("input", { bubbles: true }));
    submit(w, "[data-form=payment]");
    await flush();
    const error = w.document.querySelector(".form-error")!;
    assert.equal(error.hidden, false);
    assert.match(error.textContent, /percentage|between/);
    assert.equal(w.document.activeElement, error);
    click(w, "[data-action=close]");
    await flush();
    click(w, "[data-tab=requests]");
    const exp = w.document.querySelector(
      '[data-action=expand][data-id=o1][aria-expanded="false"]',
    );
    if (exp) click(w, exp);
    const r0 = w.document.querySelector(
      "[data-action=openRequest][data-id=r0]",
    );
    click(w, r0);
    await flush();
    click(w, "[data-action=submit]");
    await flush();
    assert.equal(w.document.querySelector("[data-action=editPayment]"), null);
    assert.equal(w.document.querySelector("[data-action=approve]"), null);
  } finally {
    w.close();
    await w.happyDOM.abort();
  }
});
test("Tables expose regions, column headers and mobile labels; navigation exposes current page", async () => {
  const w = await app();
  try {
    await signIn(w);
    assert.equal(
      w.document
        .querySelector("[data-page=dashboard]")!
        .getAttribute("aria-current"),
      "page",
    );
    click(w, "[data-page=requests]");
    assert.equal(
      w.document
        .querySelector("[data-page=requests]")!
        .getAttribute("aria-current"),
      "page",
    );
    assert.equal(w.document.activeElement!.dataset.page, "requests");
    const region = w.document.querySelector(".table-wrap")!;
    assert.equal(region.getAttribute("role"), "region");
    assert.equal(region.tabIndex, 0);
    assert.ok(region.getAttribute("aria-label"));
    for (const th of w.document.querySelectorAll<HTMLTableCellElement>("th"))
      assert.equal(th.scope, "col");
    for (const td of w.document.querySelectorAll(
      ".work-table tr td:not(:last-child)",
    ))
      assert.ok(td.dataset.label);
    for (const action of w.document.querySelectorAll(".row-action"))
      assert.ok(action.getAttribute("aria-label"));
    assert.equal(
      w.document
        .querySelector(".tabs button.active")!
        .getAttribute("aria-pressed"),
      "true",
    );
  } finally {
    w.close();
    await w.happyDOM.abort();
  }
});
test("Responsive layout: the sidebar becomes a drawer on phones; tables, form grids and filters carry their phone layouts", async () => {
  for (const width of [1440, 1024, 768, 390]) {
    const w = await app(null, null, { width });
    try {
      await signIn(w);
      // Below 768px the shadcn Sidebar is not rendered in the page; the menu button opens it in a drawer.
      assert.equal(Boolean(w.document.querySelector("[data-slot=sidebar-container]")), width >= 768, "sidebar at " + width);
      assert.equal(Boolean(w.document.querySelector("[data-mobile=true]")), false);
      if (width < 768) { click(w, "[data-action=openNavigation]"); await flush(); }
      click(w, "[data-page=requests]");
      await flush();
      // Work tables turn each row into a card on phones (Tailwind max-sm variants).
      const table = w.document.querySelector(".work-table")!;
      for (const name of ["max-sm:block", "max-sm:[&_thead]:hidden", "max-sm:[&_tr.children-row>td]:static"]) assert.ok(table.classList.contains(name), name);
      // Advanced filters start collapsed.
      assert.equal(w.document.querySelector("[data-action=toggleFilters]")!.getAttribute("aria-expanded"), "false");
      assert.ok(!w.document.querySelector(".advanced-filters") || w.document.querySelector(".advanced-filters")!.hidden);
      click(w, "[data-action=newOrder]");
      const grid = w.document.querySelector("#modal .grid2")!;
      assert.ok(grid.classList.contains("grid-cols-1") && grid.classList.contains("sm:grid-cols-2"));
    } finally {
      w.close();
    }
  }
});
test("Core text and primary controls meet WCAG AA contrast against their surfaces in both themes", async () => {
  // Theme tokens from globals.css: :root and [data-theme="light"] (light) and [data-theme="dark"], which overrides it.
  const css = await readFile(new NodeURL("../src/styles/globals.css", import.meta.url), "utf8");
  const block = (selector: string): Record<string, string> => Object.fromEntries([...css.slice(css.indexOf(selector + " {")).split("}")[0].matchAll(/--([a-z0-9-]+):\s*(#[a-fA-F0-9]{3,6})\b/g)].map((m) => [m[1], m[2]]));
  const light = block('[data-theme="light"]'), dark = { ...light, ...block('[data-theme="dark"]') };
  const lum = (h: string) => {
    if (h.length === 4) h = "#" + [...h.slice(1)].map((c) => c + c).join("");
    const c = h
      .slice(1)
      .match(/../g)!
      .map((x) => parseInt(x, 16) / 255)
      .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
  };
  const contrast = (a: string, b: string) =>
    (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const pairs = [
    ["foreground", "background"], ["foreground", "card"], ["foreground", "popover"],
    ["muted-foreground", "background"], ["muted-foreground", "card"], ["muted-foreground", "muted"],
    ["link", "card"], ["link", "soft"], ["soft-foreground", "soft"],
    ["primary-foreground", "primary"], ["primary-foreground", "primary-hover"],
    ["sidebar-foreground", "sidebar"], ["sidebar-muted", "sidebar"], ["sidebar-foreground", "sidebar-accent"],
    ["sidebar-primary-foreground", "sidebar-primary"],
    ["chip-foreground", "chip-green"], ["chip-foreground", "chip-blue"], ["chip-foreground", "chip-amber"], ["chip-foreground", "chip-red"],
    ["chip-grey-foreground", "chip-grey"],
    ["danger", "danger-soft"], ["warning", "warning-soft"], ["success", "success-soft"], ["info", "info-soft"],
    ["destructive", "card"],
  ];
  for (const [theme, tokens] of [["light", light], ["dark", dark]] as [string, Record<string, string>][])
    for (const [fg, bg] of pairs) {
      assert.ok(tokens[fg] && tokens[bg], `${theme}: ${fg} / ${bg} defined`);
      assert.ok(contrast(tokens[fg], tokens[bg]) >= 4.5, `${theme}: ${fg} ${tokens[fg]} on ${bg} ${tokens[bg]}`);
    }
  // Keyboard focus rings stand out from the surfaces they sit on.
  for (const tokens of [light, dark]) assert.ok(contrast(tokens.ring, tokens.card) >= 3, "focus ring");
});

test("Four tabs use contextual creation and new request percent/amount/currency inputs work both ways", async () => {
  const w = await app();
  try {
    await signIn(w);
    await actor(w, "req0");
    click(w, "[data-page=requests]");
    assert.deepEqual(
      [...w.document.querySelectorAll("[data-tab]")].map((x) => x.dataset.tab),
      ["requests", "finance", "balance", "inbox"],
    );
    for (const tab of ["finance", "balance", "inbox"]) {
      click(w, "[data-tab=" + tab + "]");
      assert.equal(w.document.querySelector("[data-action=newOrder]"), null);
    }
    click(w, "[data-tab=requests]");
    click(w, "[data-action=newOrder]");
    const f = w.document.querySelector<TestForm>("[data-form=order]")!;
    f.elements.total.value = "100000";
    const p = f.querySelector<HTMLInputElement>("#paymentPercent")!,
      a = f.querySelector<HTMLInputElement>("#paymentAmount")!;
    p.value = "30";
    fire(p, new w.Event("input", { bubbles: true }));
    assert.equal(a.value, "30000");
    change(w, "paymentCurrency", "MVR");
    assert.equal(a.value, "462600");
    a.value = "771000";
    fire(a, new w.Event("input", { bubbles: true }));
    assert.equal(p.value, "50");
    assert.equal(f.elements.firstdate.value, domain.today());
  } finally {
    w.close();
    await w.happyDOM.abort();
  }
});
test("Date fields show and accept DD/MM/YYYY and submit YYYY-MM-DD", async () => {
  const w = await app();
  try {
    await signIn(w);
    await actor(w, "req0");
    click(w, "[data-page=requests]");
    click(w, "[data-action=newOrder]");
    const f = w.document.querySelector<TestForm>("[data-form=order]")!;
    const hidden = f.elements.firstdate, shown = f.querySelector<HTMLInputElement>(".date-input input")!;
    const [y, m, d] = domain.today().split("-");
    assert.equal(shown.value, `${d}/${m}/${y}`);
    const enter = (v: string) => type(w, shown, v);
    enter("3/4/2026");
    assert.equal(hidden.value, "2026-04-03");
    assert.equal(shown.validationMessage, "");
    enter("31/02/2026");
    assert.equal(hidden.value, "2026-04-03");
    assert.match(shown.validationMessage, /DD\/MM\/YYYY/);
    enter("");
    assert.equal(hidden.value, "");
  } finally {
    w.close();
    await w.happyDOM.abort();
  }
});
test("Combined form creates the parent and first child with one submission and sends the child straight to Finance", async () => {
  const w = await app();
  try {
    await signIn(w);
    await actor(w, "req0");
    click(w, "[data-page=requests]");
    click(w, "[data-action=newOrder]");
    change(w, "formCompany", "c1");
    change(w, "formProject", "p1");
    change(w, "formBudget", "b0");
    const f = w.document.querySelector<TestForm>("[data-form=order]")!;
    for (const [k, v] of Object.entries({
      supplierId: "s1",
      po: "NEW-PO",
      invoice: "NEW-INV",
      total: "100000",
      description: "New testing order",
      allocation_civil0: "100000",
      firstpercent: "30",
      firstamount: "30000",
      firstterms: "Advance",
    }))
      f.elements[k].value = v;
    const file = new w.File(["%PDF-1.4\nTest supporting"], "evidence.pdf", {
      type: "application/pdf",
    });
    const transfer = new w.DataTransfer();
    transfer.items.add(file);
    f.elements.files.files = transfer.files;
    submit(w, "[data-form=order]");
    await wait(80);
    const raw = serverState(),
      o = raw.orders.at(-1),
      r = raw.requests.at(-1);
    assert.equal(
      o.po,
      "NEW-PO",
      w.document.querySelector("#modal")!.textContent,
    );
    assert.equal(r.orderId, o.id);
    assert.equal(r.amount, 30000);
    assert.equal(r.status, "Finance");
    assert.equal(o.committedAt, r.createdAt);
    assert.equal(o.files.length, 1);
    // There is no separate submit step.
    assert.equal(w.document.querySelector("#modal [data-action=submit]"), null);
    assert.match(w.document.querySelector("#modal")!.textContent, /Finance/);
  } finally {
    w.close();
    await w.happyDOM.abort();
  }
});
test("Finance supporting request and requester multi-file return preserve approvals in the interface", async () => {
  const w = await app();
  try {
    await signIn(w);
    await actor(w, "fin");
    click(w, "[data-page=requests]");
    click(w, "[data-tab=finance]");
    click(w, "[data-action=openRequest][data-id=r1]");
    await flush();
    click(w, "[data-action=documents]");
    w.document.querySelector<HTMLInputElement>("[name=reason]")!.value = "Bank letter";
    submit(w, "[data-form=reason]");
    await flush();
    assert.match(
      w.document.querySelector("#modal")!.textContent,
      /Additional supporting required/,
    );
    click(w, "[data-action=close]");
    await flush();
    await actor(w, "req0");
    click(w, "[data-tab=inbox]");
    click(w, "[data-action=expand][data-id=o2]");
    click(w, "[data-action=openRequest][data-id=r1]");
    await flush();
    assert.equal(w.document.querySelector("[data-action=editPayment]"), null);
    click(w, "[data-action=supply]");
    const f = w.document.querySelector<TestForm>("[data-form=support]")!;
    const transfer = new w.DataTransfer();
    transfer.items.add(
      new w.File(["%PDF-1.4\nBank"], "bank.pdf", { type: "application/pdf" }),
    );
    transfer.items.add(
      new w.File(["%PDF-1.4\nInvoice"], "invoice.pdf", {
        type: "application/pdf",
      }),
    );
    f.elements.files.files = transfer.files;
    submit(w, "[data-form=support]");
    await wait(80);
    const r = serverState().requests.find((r: any) => r.id === "r1");
    assert.equal(
      r.status,
      "Finance",
      w.document.querySelector("#modal")!.textContent,
    );
    assert.equal(r.files.length, 2);
    assert.ok(r.finalApprovedAt);
  } finally {
    w.close();
    await w.happyDOM.abort();
  }
});

test('Main details opened from a payment provide a direct return to that payment without stale navigation or locks',async()=>{
 const w=await app();try{
 await signIn(w);click(w,'[data-page=requests]');click(w,'[data-action=expand][data-id=o1]');click(w,'[data-action=openRequest][data-id=r0]');await flush();
 click(w,'[data-action=openOrder][data-payment=r0]');await flush();
 const back=w.document.querySelector('[data-return-payment]');assert.ok(back);assert.equal(back.dataset.id,'r0');assert.match(back.textContent,/Back to Payment Request/);assert.match(w.document.querySelector('#modal')!.textContent,/Supporting documents/);
 let saved=serverState();assert.ok(saved.locks.o1);assert.equal(saved.locks.r0,undefined);
 click(w,back);await flush();assert.equal(w.document.querySelector('#modalTitle')!.textContent,'Payment request');assert.match(w.document.querySelector('.detail-number')!.textContent,/PR-2026-000001/);saved=serverState();assert.ok(saved.locks.r0);assert.equal(saved.locks.o1,undefined);
 click(w,'[data-action=close]');await flush();click(w,'[data-action=openOrder][data-id=o1]');await flush();assert.equal(w.document.querySelector('[data-return-payment]'),null);
 }finally{w.close();await w.happyDOM.abort()}
});

test('CSV and Excel imports preview without saving, confirm creates masters, and changing the file invalidates preview', async () => {
  for (const format of ['csv', 'xlsx']) {
    const w = await app();
    try {
      await signIn(w); click(w, '[data-page=master]');
      click(w, '[data-master=suppliers]'); click(w, '[data-action=import]');
      const f = w.document.querySelector<TestForm>('[data-form=import]')!;
      const name = `Fictional ${format} import supplier`;
      let contents: BlobPart = `Name,Email\r\n${name},fictional@example.com\r\n`;
      if (format === 'xlsx') {
        const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Import');
        sheet.addRow(imports.importFields.suppliers); sheet.addRow([name, 'fictional@example.com']);
        contents = await book.xlsx.writeBuffer();
      }
      const transfer = new w.DataTransfer();
      transfer.items.add(new w.File([contents], `fictional.${format}`));
      f.elements.importFile.files = transfer.files;
      fire(f.elements.importFile, new w.Event('change', { bubbles: true }));
      const before = serverState().suppliers.length;
      submit(w, '[data-form=import]');
      await wait(100);
      assert.ok(w.document.querySelector('[data-action=confirmImport]'), f.textContent);
      assert.equal(serverState().suppliers.length, before);
      assert.ok(w.document.querySelector('#importPreview')!.textContent.includes(name));
      fire(f.elements.importFile, new w.Event('change', { bubbles: true }));
      assert.equal(w.document.querySelector('[data-action=confirmImport]'), null);
      submit(w, '[data-form=import]'); await wait(100);
      click(w, '[data-action=confirmImport]'); await flush();
      const saved = serverState();
      assert.equal(saved.suppliers.length, before + 1);
      assert.equal(saved.suppliers.at(-1).name, name);
      assert.equal(modalOpen(w), false);
      await actor(w, 'req0'); click(w, '[data-page=requests]'); click(w, '[data-action=import]');
      assert.deepEqual([...w.document.querySelectorAll<HTMLOptionElement>('[name=importKind] option')].map(o => o.value), ['orders', 'payments', 'paymentUpdates']);
    } finally { w.close(); await w.happyDOM.abort(); }
  }
});

test('The sidebar keeps one company switcher, preserves scope across operational pages and scopes project options', async () => {
  const w = await app();
  try {
    await signIn(w);
    assert.equal(w.document.querySelectorAll('#company').length, 1);
    assert.ok(w.document.querySelector('[data-slot=sidebar] .sidebar-scope #company'));
    change(w, 'company', 'c1');
    assert.ok(optionsOf(w, '#project').every(([v]) => !v || ['p1','p2'].includes(v)));
    click(w, '[data-page=requests]');
    assert.equal(w.document.querySelector('#company')!.dataset.value, 'c1');
    assert.equal(w.document.querySelectorAll('#company').length, 1);
    click(w, '[data-page=master]');
    assert.equal(w.document.querySelector('#company'), null);
    assert.match(w.document.querySelector('[data-slot=sidebar] .sidebar-scope')!.textContent, /Group administration/);
    click(w, '[data-page=dashboard]');
    assert.equal(w.document.querySelector('#company')!.dataset.value, 'c1');
  } finally { w.close(); await w.happyDOM.abort(); }
});

test('Mobile drawer opens, closes and navigates with focus; role restrictions apply to both navigations', async () => {
  const w = await app(null, null, { width: 390 });
  const drawer = () => w.document.querySelector('[data-mobile=true]');
  try {
    await signIn(w);
    assert.equal(drawer(), null);
    click(w, '[data-action=openNavigation]'); await flush();
    assert.ok(drawer());
    assert.equal(w.document.querySelector('[data-action=openNavigation]')!.getAttribute('aria-expanded'), 'true');
    fire(w.document.activeElement, new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await flush();
    assert.equal(drawer(), null);
    assert.equal(w.document.activeElement!.dataset.action, 'openNavigation');
    click(w, '[data-action=openNavigation]'); await flush();
    click(w, '[data-mobile=true] [data-page=requests]'); await flush();
    assert.equal(drawer(), null);
    assert.equal(w.document.activeElement!.id, 'pageTitle');
    assert.equal(w.document.querySelector('#pageTitle')!.textContent, 'Requests');
    click(w, '[data-action=openNavigation]'); await flush();
    await actor(w, 'viewer');
    assert.equal(w.document.querySelector('[data-page=master]'), null);
    if (!drawer()) { click(w, '[data-action=openNavigation]'); await flush(); }
    assert.ok(w.document.querySelector('[data-mobile=true] [data-page=requests]'));
    assert.equal(w.document.querySelector('[data-mobile=true] [data-page=master]'), null);
  } finally { w.close(); await w.happyDOM.abort(); }
});

test('Dashboard breakdowns use progressive disclosure, preserve the chosen state and retain financial metrics', async () => {
  const w = await app();
  try {
    await signIn(w);
    const report = w.document.querySelector('[data-disclosure=currency]')!;
    assert.equal(report.dataset.state, 'closed');
    click(w, '[data-disclosure=currency] [data-slot=collapsible-trigger]'); await flush();
    change(w, 'project', 'p1');
    assert.equal(w.document.querySelector('[data-disclosure=currency]')!.dataset.state, 'open');
    assert.ok(w.document.querySelector('[data-disclosure=categories] table'));
    assert.match(w.document.querySelector('[data-disclosure=payments]')!.textContent, /Payments Completed/);
    assert.equal(w.document.querySelectorAll('[data-kpi]').length, 7);
    assert.equal(w.document.querySelector('[data-kpi=budget] .dashboard-kpi-value')!.textContent, '1,600,000.00');
  } finally { w.close(); await w.happyDOM.abort(); }
});

test('The dashboard Budget filter sits beside Project, narrows every figure to one budget and follows the project scope', async () => {
  const seed = sampleState({ history: true });
  seed.budgets.push({ id: 'b9', name: 'Landscaping', date: '2026-03-01', companyId: 'c1', projectId: 'p1', currency: 'USD', rate: 1,
    categories: [{ id: 'land9', name: 'Landscaping', amount: 25000 }], revisions: [] });
  const w = await app(seed);
  try {
    await signIn(w);
    const filters = w.document.querySelector('.filters')!;
    const ids = [...filters.querySelectorAll('[data-slot=select-trigger]')].map((x) => x.id);
    assert.deepEqual(ids.slice(0, 2), ['project', 'budget']);
    assert.equal(w.document.querySelector('label[for=budget]')!.textContent, 'Budget');
    const value = (kpi: string) => w.document.querySelector(`[data-kpi=${kpi}] .dashboard-kpi-value`)!.textContent;
    // With every project in view, each budget is named with its project.
    assert.ok(optionsOf(w, '#budget').some(([v, label]) => v === 'b9' && label === 'Landscaping · Tropical Maldives Project'));
    choose(w, '#budget', 'b9');
    assert.equal(w.document.querySelector('#budget')!.dataset.value, 'b9');
    assert.equal(w.document.querySelector('#project')!.dataset.value, 'p1');
    assert.equal(value('budget'), '25,000.00');
    assert.equal(value('utilized'), '0.00');
    assert.match(w.document.querySelector('.section-title')!.textContent, /1 project · Landscaping budget/);
    // With a project chosen, its budgets are listed by name alone.
    assert.deepEqual(optionsOf(w, '#budget').map(([v]) => v), ['', 'b0', 'b9']);
    choose(w, '#budget', 'b0');
    assert.equal(value('budget'), '1,600,000.00');
    choose(w, '#budget', '');
    assert.equal(value('budget'), '1,625,000.00');
    // Another project, or another company, drops the budget.
    choose(w, '#budget', 'b9');
    change(w, 'project', 'p2');
    assert.equal(w.document.querySelector('#budget')!.dataset.value, '');
    change(w, 'project', 'p1');
    choose(w, '#budget', 'b9');
    change(w, 'company', 'c2');
    assert.equal(w.document.querySelector('#budget')!.dataset.value, '');
    assert.equal(w.document.querySelector('#project')!.dataset.value, '');
  } finally { w.close(); await w.happyDOM.abort(); }
});

test('User menus close on Escape and outside interaction without losing page state', async () => {
  const w = await app();
  try {
    await signIn(w);
    const trigger = w.document.querySelector('.profile-menu');
    const open = async () => { fire(trigger, new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await flush(); };
    const menu = () => w.document.querySelector('[role=menu]');
    await open();
    assert.ok(menu());
    fire(w.document.activeElement, new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await flush();
    assert.equal(menu(), null);
    assert.equal(w.document.activeElement, trigger);
    await open();
    assert.ok(menu());
    fire(w.document.querySelector('#pageTitle'), new w.PointerEvent('pointerdown', { bubbles: true, button: 0 })); await flush();
    assert.equal(menu(), null);
    assert.equal(w.document.querySelector('#pageTitle')!.textContent, 'Project dashboard');
  } finally { w.close(); await w.happyDOM.abort(); }
});

test('The sign-in page is green with a white card and no appearance picker, in either appearance', async () => {
  const w = await app();
  try {
    const login = w.document.querySelector('.login')!;
    assert.equal(w.document.querySelector('#loginAppearance,[data-theme-toggle]'), null);
    assert.equal(login.dataset.theme, 'light');
    assert.match(login.className, /\bbg-primary\b/);
    const card = login.querySelector('.login-panel')!;
    assert.match(card.className, /\bbg-card\b/);
    // The logo heads the card, centred above the title and the one sign-in button.
    assert.equal(card.querySelector('.login-card')!.firstElementChild, card.querySelector('.brand'));
    assert.match(card.querySelector('.brand')!.className, /\bitems-center\b/);
    assert.equal(card.querySelectorAll('button').length, 1);
    assert.deepEqual([...login.querySelectorAll('h1, h2, p')].map((x) => x.textContent), [
      'Every commitment.Every payment.One clear pictureof every project.', 'Welcome back', 'Sign in to your project workspace with your Sun Siyam Microsoft account.',
    ]);
    // The message ends on "project.", shown as if selected: dark ink behind green letters.
    assert.equal(login.querySelector('.login-message mark')!.textContent, 'project.');
    assert.match(login.querySelector('.login-message mark')!.className, /\bbg-primary-foreground\b.*\btext-primary\b/);
    // The card's bottom padding equals its side padding.
    assert.match(card.className, /\bpx-6\b.*\bpb-6\b/);
    // The welcome text sits on the left under the centred logo.
    assert.match(card.querySelector('.login-welcome')!.className, /\btext-left\b/);
    // The button carries Microsoft's logo, in the button's own text colour, not an arrow.
    const button = card.querySelector('[data-action=microsoftSignIn]')!;
    assert.match(button.querySelector('.microsoft-logo')!.className, /\bbg-current\b.*\bmask-\[url\(\/microsoft\.svg\)\]/);
    assert.equal(button.querySelector('svg'), null);
  } finally { w.close(); await w.happyDOM.abort(); }
});

test('Appearance changes persist across navigation; the sign-in page stays light', async () => {
  const w = await app();
  try {
    await signIn(w);
    const openMenu0 = async () => { fire(w.document.querySelector('.profile-menu'), new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await flush(); };
    await openMenu0();
    click(w, '[data-appearance=dark]'); await flush();
    assert.equal(w.document.documentElement.dataset.theme, 'dark');
    assert.equal(w.localStorage.getItem('ss-project-monitoring-appearance'), 'dark');
    await signOut(w);
    // Signed out: the preference is kept, and the sign-in page is pinned to light.
    assert.equal(w.document.documentElement.dataset.theme, 'dark');
    assert.equal(w.document.querySelector('.login')!.dataset.theme, 'light');
    await signIn(w);
    // The account menu's Appearance choice (a shadcn DropdownMenu radio group).
    const openMenu = async () => { fire(w.document.querySelector('.profile-menu'), new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await flush(); };
    const checked = () => w.document.querySelector('[data-appearance][data-state=checked]')?.dataset.appearance;
    await openMenu();
    assert.equal(checked(), 'dark');
    fire(w.document.activeElement, new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await flush();
    click(w, '[data-page=master]');
    await openMenu();
    assert.equal(checked(), 'dark');
    click(w, '[data-appearance=light]'); await flush();
    assert.equal(w.document.documentElement.dataset.theme, 'light');
    await openMenu();
    click(w, '[data-action=logout]'); await flush();
    assert.equal(w.document.documentElement.dataset.theme, 'light');
    assert.ok(w.document.querySelector('[data-action=microsoftSignIn]'));
  } finally { w.close(); await w.happyDOM.abort(); }
});

test('Below the user details, the sidebar hides itself beside the theme button; the top bar shows it again', async () => {
  const w = await app();
  try {
    await signIn(w);
    const foot = w.document.querySelector('[data-slot=sidebar] .sidebar-foot')!;
    // The account row first, then Hide sidebar and the theme button side by side.
    assert.ok(foot.firstElementChild!.matches('.sidebar-account'));
    const controls = foot.querySelector('.sidebar-controls')!;
    assert.deepEqual([...controls.children].map((x) => (x as HTMLElement).dataset.action ?? ('themeToggle' in (x as HTMLElement).dataset ? 'theme' : '')), ['hideSidebar', 'theme']);
    const sidebar = () => w.document.querySelector<HTMLElement>('[data-slot=sidebar]')!;
    const container = () => w.document.querySelector<HTMLElement>('[data-slot=sidebar-container]')!;
    assert.equal(sidebar().dataset.state, 'expanded');
    assert.ok(w.document.querySelector('.topbar')!.classList.contains('md:hidden'));
    click(w, '[data-action=hideSidebar]'); await flush();
    assert.equal(sidebar().dataset.state, 'collapsed');
    assert.ok(container().hasAttribute('inert'), 'a hidden sidebar is out of the tab order');
    const show = w.document.querySelector<HTMLElement>('.topbar [data-action=openNavigation]')!;
    assert.equal(w.document.querySelector('.topbar')!.classList.contains('md:hidden'), false);
    assert.equal(show.getAttribute('aria-label'), 'Show sidebar');
    assert.equal(show.getAttribute('aria-expanded'), 'false');
    assert.equal(w.document.activeElement, show);
    click(w, show); await flush();
    assert.equal(sidebar().dataset.state, 'expanded');
    assert.equal(container().hasAttribute('inert'), false);
    assert.equal(w.document.activeElement, w.document.querySelector('[data-action=hideSidebar]'));
  } finally { w.close(); await w.happyDOM.abort(); }
});

test('Sidebar theme icon switches themes in place, keeps focus and remembers the choice', async () => {
  const w = await app();
  try {
    await signIn(w);
    const before = JSON.stringify(serverState());
    const toggle = w.document.querySelector('[data-slot=sidebar] [data-theme-toggle]');
    assert.ok(toggle);
    assert.equal(toggle.getAttribute('aria-label'), 'Switch to dark theme');
    toggle.focus();
    fire(toggle.querySelector('svg'), new w.MouseEvent('click', { bubbles: true }));
    await flush(); // The button re-renders from <html> (a MutationObserver).
    assert.equal(w.document.documentElement.dataset.theme, 'dark');
    assert.equal(toggle.getAttribute('aria-label'), 'Switch to light theme');
    assert.equal(w.document.activeElement, toggle);
    assert.equal(w.localStorage.getItem('ss-project-monitoring-appearance'), 'dark');
    assert.equal(w.document.documentElement.dataset.themePreference, 'dark');
    assert.equal(JSON.stringify(serverState()), before);
    click(w, '[data-page=requests]');
    const nextToggle = w.document.querySelector('[data-theme-toggle]')!;
    assert.equal(nextToggle.getAttribute('aria-label'), 'Switch to light theme');
    click(w, nextToggle);
    await flush();
    assert.equal(w.document.documentElement.dataset.theme, 'light');
    assert.equal(nextToggle.getAttribute('aria-label'), 'Switch to dark theme');
    assert.equal(w.localStorage.getItem('ss-project-monitoring-appearance'), 'light');
  } finally { w.close(); await w.happyDOM.abort(); }
});

// Types a DD/MM/YYYY day into the date field whose hidden input has the given name.
const enterDay = (w: TestWindow, f: HTMLFormElement, name: string, day: string) =>
  type(w, f.querySelector(`input[type=hidden][name="${name}"]`)!.previousElementSibling!.querySelector<HTMLInputElement>('input')!, day);

test('Approved budgets can be created and revised when crypto.randomUUID is unavailable', async () => {
  const w = await app(null, null, { withoutRandomUUID: true });
  try {
    assert.equal(typeof w.crypto.randomUUID, 'undefined');
    await signIn(w); click(w, '[data-page=master]');
    click(w, '[data-master=budgets]'); click(w, '[data-action=newMaster]');
    let f = w.document.querySelector<TestForm>('[data-form=master]')!;
    assert.ok(f, toastText(w));
    f.elements.name.value = 'Fictional compatibility budget';
    change(w, 'masterCompany', 'c1'); change(w, 'masterProject', 'p1');
    f.querySelector<HTMLInputElement>('[name=categoryName]')!.value = 'Civil';
    f.querySelector<HTMLInputElement>('[name=categoryAmount]')!.value = '1000';
    click(w, '[data-action=addCategory]');
    const names = f.querySelectorAll<HTMLInputElement>('[name=categoryName]'), amounts = f.querySelectorAll<HTMLInputElement>('[name=categoryAmount]');
    assert.equal(names.length, 2);
    names[1].value = 'Electrical'; amounts[1].value = '500';
    enterDay(w, f, 'date', '01/03/2026');
    const categoryIds = [...f.querySelectorAll<HTMLElement>('[data-category]')].map(el => el.dataset.category);
    assert.equal(new Set(categoryIds).size, 2);
    for (const id of categoryIds) assert.match(id!, /^[0-9a-f-]{36}$/);
    submit(w, '[data-form=master]'); await flush();
    let saved = serverState();
    const b = saved.budgets.at(-1);
    assert.equal(b.name, 'Fictional compatibility budget', toastText(w));
    assert.deepEqual(b.categories.map((c: any) => c.id), categoryIds);
    click(w, `[data-action=editMaster][data-id="${b.id}"]`);
    f = w.document.querySelector<TestForm>('[data-form=master]')!;
    f.querySelector<HTMLInputElement>('[name=categoryAmount]')!.value = '1200';
    f.elements.reason.value = 'Fictional budget adjustment';
    enterDay(w, f, 'revisionDate', '02/03/2026');
    submit(w, '[data-form=master]'); await flush();
    saved = serverState();
    const revised = saved.budgets.find((x: any) => x.id === b.id);
    assert.equal(revised.categories[0].amount, 1200);
    assert.equal(revised.revisions[0].categories[0].amount, 1000);
    assert.deepEqual([b.date, revised.revisions[0].date, revised.revisions[0].budgetDate], ['2026-03-01', '2026-03-02', '2026-03-01']);
    assert.deepEqual(revised.categories.map((c: any) => c.id), categoryIds);
  } finally { w.close(); await w.happyDOM.abort(); }
});

test('Admin opens a budget; Finance adds funds to it from the Budgets page', async () => {
  const w = await app();
  const saved = () => serverState();
  try {
    await signIn(w); click(w, '[data-page=budgets]');
    assert.equal(w.document.querySelector('[data-action=addFunds]'), null);
    assert.match(w.document.querySelector('.budget-card')!.textContent!, /Closed budget/);
    click(w, '[data-action=editBudget][data-id=b0]');
    let f = w.document.querySelector<TestForm>('[data-form=master]')!;
    change(w, 'masterBudgetType', 'Open');
    f.elements.reason.value = 'Fictional running costs';
    enterDay(w, f, 'revisionDate', '01/02/2026');
    submit(w, '[data-form=master]'); await flush();
    assert.equal(saved().budgets.find((b: any) => b.id === 'b0').type, 'Open', toastText(w));
    await actor(w, 'fin');
    click(w, '[data-page=budgets]');
    const card = w.document.querySelector('[data-action=addFunds][data-id=b0]')!.closest('.budget-card')!;
    assert.match(card.textContent!, /Open budget/);
    assert.equal(card.querySelector('.budget-figures dt')!.textContent, 'Funds Added');
    assert.equal(w.document.querySelector('[data-action=editBudget]'), null);
    const before = saved().budgets.find((b: any) => b.id === 'b0');
    click(w, '[data-action=addFunds][data-id=b0]');
    f = w.document.querySelector<TestForm>('[data-form=budgetFunds]')!;
    assert.ok(f, toastText(w));
    f.querySelector<HTMLInputElement>('[name="fund:civil0"]')!.value = '1000';
    click(w, '[data-action=addFundCategory]');
    f.querySelector<HTMLInputElement>('[name=categoryName]')!.value = 'Fictional contingency';
    f.querySelector<HTMLInputElement>('[name=categoryAmount]')!.value = '250';
    f.elements.reason.value = 'Fictional approval FA-1';
    enterDay(w, f, 'date', '01/03/2026');
    submit(w, '[data-form=budgetFunds]'); await flush();
    const b = saved().budgets.find((x: any) => x.id === 'b0');
    assert.equal(b.categories.find((c: any) => c.id === 'civil0').amount, before.categories.find((c: any) => c.id === 'civil0').amount + 1000, toastText(w));
    assert.deepEqual([b.categories.at(-1).name, b.categories.at(-1).amount], ['Fictional contingency', 250]);
    assert.deepEqual(b.revisions.at(-1).added.map((c: any) => c.amount), [1000, 250]);
    assert.equal(b.revisions.at(-1).reason, 'Fictional approval FA-1');
    assert.equal(b.revisions.at(-1).date, '2026-03-01');
    await actor(w, 'viewer');
    click(w, '[data-page=budgets]');
    assert.equal(w.document.querySelector('[data-action=addFunds]'), null);
  } finally { w.close(); await w.happyDOM.abort(); }
});

test('Admin creates requests that go straight to Finance and adds further independent payments', async () => {
  const w = await app();
  try {
    await signIn(w); click(w, '[data-page=requests]');
    assert.ok(w.document.querySelector('[data-action=import]'));
    click(w, '[data-action=newOrder]');
    let f = w.document.querySelector<TestForm>('[data-form=order]')!;
    assert.equal(f.elements.team, undefined);
    change(w, 'formCompany', 'c1'); change(w, 'formProject', 'p1'); change(w, 'formBudget', 'b0');
    for (const [key, value] of Object.entries({ supplierId: 's1', po: 'ADMIN-POPULATION-PO', invoice: 'ADMIN-POPULATION-INV', total: '1000', description: 'Fictional Admin data entry', allocation_civil0: '1000', firstpercent: '30', firstamount: '300', firstterms: 'Advance' }))
      f.elements[key].value = value;
    const transfer = new w.DataTransfer();
    transfer.items.add(new w.File(['%PDF-1.4\nFictional evidence'], 'sample.pdf', { type: 'application/pdf' }));
    f.elements.files.files = transfer.files;
    submit(w, '[data-form=order]'); await wait(80);
    let saved = serverState();
    const order = saved.orders.at(-1), child = saved.requests.at(-1);
    assert.equal(order.po, 'ADMIN-POPULATION-PO', toastText(w));
    assert.equal(order.requestedBy, 'admin');
    assert.equal(child.status, 'Finance');
    assert.equal(w.document.querySelector('[data-action=submit]'), null);
    assert.ok(order.committedAt);
    click(w, '[data-action=close]'); await flush();
    click(w, `[data-action=openOrder][data-id="${order.id}"]`); await flush();
    click(w, '[data-action=newPayment]');
    f = w.document.querySelector<TestForm>('[data-form=payment]')!;
    f.elements.percent.value = '20'; f.elements.amount.value = '200';
    submit(w, '[data-form=payment]'); await flush();
    saved = serverState();
    assert.equal(saved.requests.at(-1).amount, 200, toastText(w));
    assert.equal(saved.requests.at(-1).status, 'Finance');
    assert.match(toastText(w), /submitted to Finance/);
    assert.deepEqual(saved.requests.at(-1).approvals, []);
  } finally { w.close(); await w.happyDOM.abort(); }
});

test('Projects list and project pages show task progress; only Planning and Admin edit tasks', async () => {
  const w = await app();
  try {
    await signIn(w);
    await actor(w, 'fin');
    click(w, '.kpi-side > .workspace-actions [data-page=projects]');
    assert.equal(w.document.querySelector('#pageTitle')!.textContent, 'Projects');
    const cards = [...w.document.querySelectorAll('.project-card')];
    assert.equal(cards.length, 4);
    assert.equal(cards[0].querySelector('.project-pct')!.textContent, '47%');
    assert.match(cards[0].querySelector('.project-foot')!.textContent, /8 of 17 done/);
    // Anywhere on the card opens the project, not only the title.
    click(w, cards[1].querySelector('.project-foot'));
    await flush();
    assert.equal(w.document.querySelector('#pageTitle')!.textContent, 'Villa Refurbishment');
    click(w, '[data-action=backProjects]');
    // Projects are master data: only Admin adds and edits them.
    assert.equal(w.document.querySelector('[data-action=newProject]'), null);
    const search = w.document.querySelector('#projectSearch');
    type(w, search, 'villa');
    await flush();
    assert.equal(w.document.querySelectorAll('.project-card').length, 2);
    const search2 = w.document.querySelector('#projectSearch');
    type(w, search2, '');
    await flush();
    click(w, '[data-action=openProject][data-id=p1]');
    assert.equal(w.document.querySelector('#pageTitle')!.textContent, 'Tropical Maldives Project');
    assert.ok(w.document.querySelector('.kpi-layout .budget-overview .kpi-trend-overview'));
    assert.ok(w.document.querySelector('.kpi-side > .progress-card'));
    assert.ok(w.document.querySelector('.kpi-side > .payment-overview'));
    assert.match(w.document.querySelector('.progress-figure')!.textContent, /^47%$/);
    assert.equal(w.document.querySelectorAll('.task-row').length, 17);
    assert.ok(w.document.querySelector('.explore-card [data-disclosure=payments]'));
    // Finance reads the tasks but cannot change them.
    assert.equal(w.document.querySelector('.task-status,[data-action=newTask],[data-action=editTask],[data-action=deleteTask]'), null);
    // Payment requests from the project page: a new request is preset to this project, and
    // an order with value left to request takes a further payment request directly.
    click(w, '[data-action=projectOrder]');
    const of = w.document.querySelector<TestForm>('[data-form=order]')!;
    assert.equal(of.elements.companyId.value, 'c1');
    assert.equal(of.elements.projectId.value, 'p1');
    assert.equal(of.elements.budgetId.value, 'b0');
    assert.ok(of.querySelector('[name=allocation_civil0]'));
    click(w, '[data-action=close]');
    await flush();
    const before = serverState().requests.length;
    const payButton = w.document.querySelector('[data-action=projectPayment]')!;
    const orderId = payButton.dataset.id;
    click(w, payButton);
    await flush();
    const pf = w.document.querySelector<TestForm>('[data-form=payment]')!;
    assert.equal(pf.dataset.order, orderId);
    pf.elements.percent.value = '1';
    pf.elements.amount.value = '';
    fire(pf.elements.percent, new w.Event('input', { bubbles: true }));
    submit(w, '[data-form=payment]');
    await flush();
    let saved = serverState();
    assert.equal(saved.requests.length, before + 1, w.document.querySelector('#modal')!.textContent.slice(0, 300));
    assert.equal(saved.requests.at(-1).orderId, orderId);
    assert.equal(saved.requests.at(-1).status, 'Finance');
    click(w, '[data-action=close]');
    await flush();
    // Planning: projects and tasks only, without budget figures; it adds and changes tasks.
    await actor(w, 'planner');
    click(w, '[data-page=projects]');
    assert.equal(w.document.querySelector('#pageTitle')!.textContent, 'Projects');
    assert.doesNotMatch(w.document.querySelector('.project-card .project-foot')!.textContent, /available/);
    click(w, '[data-action=openProject][data-id=p1]');
    assert.equal(w.document.querySelector('#pageTitle')!.textContent, 'Tropical Maldives Project');
    assert.equal(w.document.querySelector('.budget-overview,.payment-overview,.requests-card,.explore-card'), null);
    assert.ok(w.document.querySelector('.kpi-side > .progress-card'));
    assert.match(w.document.querySelector('.progress-figure')!.textContent, /^47%$/);
    // Add a task through the form.
    click(w, '[data-action=newTask]');
    const f = w.document.querySelector<TestForm>('[data-form=task]')!;
    f.elements.name.value = 'Commissioning';
    f.elements.status.value = 'Done';
    submit(w, '[data-form=task]');
    await flush();
    assert.equal(w.document.querySelectorAll('.task-row').length, 18);
    assert.match(w.document.querySelector('.progress-figure')!.textContent, /^50%$/);
    // Inline status change saves straight away.
    choose(w, '.task-status', 'Done');
    await flush();
    assert.match(w.document.querySelector('.progress-figure')!.textContent, /^56%$/);
    saved = serverState();
    assert.equal(saved.tasks.filter((t: any) => t.projectId === 'p1' && t.status === 'Done').length, 10);
    assert.ok(saved.audit.some((a: any) => a.action === 'task.save' && a.user === 'Project Planner'));
    // Delete with an in-page confirmation.
    const added = saved.tasks.find((t: any) => t.name === 'Commissioning');
    click(w, `[data-action=deleteTask][data-id="${added.id}"]`);
    submit(w, '[data-form=taskDelete]');
    await flush();
    assert.equal(w.document.querySelectorAll('.task-row').length, 17);
    click(w, '[data-action=backProjects]');
    assert.equal(w.document.querySelector('#pageTitle')!.textContent, 'Projects');
    // A Viewer sees progress but no task controls.
    await actor(w, 'viewer');
    click(w, '[data-page=projects]');
    assert.equal(w.document.querySelector('[data-action=newProject]'), null);
    click(w, '[data-action=openProject][data-id=p1]');
    assert.equal(w.document.querySelectorAll('.task-row').length, 17);
    assert.equal(w.document.querySelector('.task-status,[data-action=newTask],[data-action=editTask],[data-action=deleteTask]'), null);
    assert.ok(w.document.querySelector('.task-badge'));
  } finally { w.close(); await w.happyDOM.abort(); }
});

test("Admin deletes a budget category only when no live request uses it; a deleted request using it cannot be restored", async () => {
  // Fixed sample: one request holds only a draft payment request; it alone uses a fictional category.
  const seed = sampleState();
  const order = seed.orders.find((o) => seed.requests.filter((r) => r.orderId === o.id).every((r) => r.status === "Draft"))!;
  const budget = seed.budgets.find((b) => b.id === order.budgetId)!;
  budget.categories.push({ id: "tmpcat", name: "Fictional temporary works", amount: 5000 });
  order.allocations = [{ categoryId: "tmpcat", amount: order.total }];
  const w = await app(seed);
  const row = () => w.document.querySelector('[data-category="tmpcat"]')!;
  const editBudget = () => {
    click(w, "[data-page=master]");
    click(w, "[data-master=budgets]");
    click(w, `[data-action=editMaster][data-id="${budget.id}"]`);
  };
  try {
    await signIn(w);
    editBudget();
    assert.ok(row().querySelector<HTMLButtonElement>("[data-action=removeCategory]")!.disabled);
    assert.match(row().parentElement!.textContent!, new RegExp(`Used by request ${order.number}`));
    click(w, "#modal [data-action=close]");
    await flush();
    // Once the request is deleted, the category can be deleted with the revision.
    click(w, "[data-page=requests]");
    click(w, `[data-action=openOrder][data-id="${order.id}"]`);
    await flush();
    click(w, "[data-action=deleteOrder]");
    w.document.querySelector<HTMLInputElement>("[name=reason]")!.value = "Raised against the wrong budget";
    submit(w, "[data-form=reason]");
    await flush();
    editBudget();
    const remove = row().querySelector<HTMLButtonElement>("[data-action=removeCategory]")!;
    assert.equal(remove.disabled, false);
    click(w, remove);
    assert.equal(row(), null);
    assert.match(w.document.querySelector("#modal")!.textContent!, new RegExp(`Deleted request ${order.number} uses this category and can no longer be restored`));
    w.document.querySelector<TestForm>("[data-form=master]")!.elements.reason.value = "Fictional scope reduction";
    enterDay(w, w.document.querySelector<TestForm>("[data-form=master]")!, "revisionDate", "01/03/2026");
    submit(w, "[data-form=master]");
    await flush();
    const saved = serverState().budgets.find((b: any) => b.id === budget.id);
    assert.equal(saved.categories.some((c: any) => c.id === "tmpcat"), false, toastText(w));
    assert.ok(saved.revisions.at(-1).categories.some((c: any) => c.id === "tmpcat"));
    // The Deleted page keeps the request but no longer offers to restore it.
    click(w, "[data-sidebar=menu-button][data-page=deleted]");
    const restore = w.document.querySelector<HTMLButtonElement>(`.deleted-table [data-action=restoreDeleted][data-id="${order.id}"]`)!;
    assert.ok(restore.disabled);
    assert.match(restore.closest("tr")!.textContent!, /Budget category Fictional temporary works was deleted/);
  } finally { w.close(); await w.happyDOM.abort(); }
});

test("Admin deletes payment requests and requests, reviews them on the Deleted page and restores them", async () => {
  // Fixed sample: r0 is Paid; one request holds only a draft payment request.
  const seed = sampleState();
  const paid = seed.requests.find((r) => r.status === "Paid")!;
  const paidOrder = seed.orders.find((o) => o.id === paid.orderId)!;
  const draftOrder = seed.orders.find((o) => seed.requests.filter((r) => r.orderId === o.id).every((r) => r.status === "Draft"))!;
  const draft = seed.requests.find((r) => r.orderId === draftOrder.id)!;
  const w = await app(seed);
  const saved = () => serverState();
  const deleteWith = async (action: string, reason: string) => {
    click(w, `[data-action=${action}]`);
    w.document.querySelector<HTMLInputElement>("[name=reason]")!.value = reason;
    submit(w, "[data-form=reason]");
    await flush();
  };
  try {
    await signIn(w);
    const paidBefore = domain.kpis(saved()).paid;
    assert.ok(paidBefore >= paid.amount);
    assert.ok(w.document.querySelector("[data-sidebar=menu-button][data-page=deleted]"));
    // A request with a processed payment request offers deletion only after that one goes.
    click(w, "[data-page=requests]");
    click(w, `[data-action=openOrder][data-id="${paidOrder.id}"]`);
    await flush();
    assert.ok(w.document.querySelector<HTMLButtonElement>("[data-action=deleteOrder]")!.disabled);
    assert.match(w.document.querySelector("#deleteOrderNote")!.textContent, new RegExp(paid.number));
    click(w, `#modal [data-action=openRequest][data-id="${paid.id}"]`);
    await flush();
    await deleteWith("deleteRequest", "Entered against the wrong order");
    assert.equal(modalOpen(w), false);
    assert.equal(saved().requests.find((r: any) => r.id === paid.id).deleted.reason, "Entered against the wrong order");
    assert.equal(domain.kpis(saved()).paid, domain.money(paidBefore - paid.amount / paid.rate));
    // A request holding only a draft is deleted together with that draft.
    click(w, `[data-action=openOrder][data-id="${draftOrder.id}"]`);
    await flush();
    assert.equal(w.document.querySelector<HTMLButtonElement>("[data-action=deleteOrder]")!.disabled, false);
    await deleteWith("deleteOrder", "Raised twice");
    assert.ok(saved().orders.find((o: any) => o.id === draftOrder.id).deleted);
    assert.equal(saved().requests.find((r: any) => r.id === draft.id).deleted.withOrder, draftOrder.id);
    assert.equal(w.document.querySelector(`[data-action=openOrder][data-id="${draftOrder.id}"]`), null);
    // The Deleted page lists both, with the draft shown under its request, and logs each deletion.
    click(w, "[data-sidebar=menu-button][data-page=deleted]");
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Deleted");
    const listed = () => [...w.document.querySelectorAll(".deleted-table tbody tr td:first-child strong")].map((x) => x.textContent);
    assert.deepEqual(listed().sort(), [paid.number, draftOrder.number].sort());
    assert.match(w.document.querySelector(".deleted-table")!.textContent, new RegExp(`with draft ${draft.number}`));
    assert.equal(w.document.querySelectorAll(".deletion-log tbody tr").length, 3);
    click(w, `[data-action=openDeleted][data-id="${paid.id}"]`);
    await flush();
    assert.match(w.document.querySelector("#modalTitle")!.textContent, /Deleted payment request/);
    assert.match(w.document.querySelector("#modal")!.textContent, /Entered against the wrong order/);
    click(w, "#modal [data-action=restoreDeleted]");
    submit(w, "[data-form=restore]");
    await flush();
    assert.equal(saved().requests.find((r: any) => r.id === paid.id).deleted, undefined);
    assert.equal(domain.kpis(saved()).paid, paidBefore);
    assert.deepEqual(listed(), [draftOrder.number]);
    click(w, `.deleted-table [data-action=restoreDeleted][data-id="${draftOrder.id}"]`);
    submit(w, "[data-form=restore]");
    await flush();
    assert.equal(saved().orders.find((o: any) => o.id === draftOrder.id).deleted, undefined);
    assert.equal(saved().requests.find((r: any) => r.id === draft.id).deleted, undefined);
    assert.equal(w.document.querySelector(".deleted-table"), null);
    assert.equal(w.document.querySelectorAll(".deletion-log tbody tr").length, 6);
    // Finance never sees the page or the delete buttons.
    await actor(w, "fin");
    assert.equal(w.document.querySelector("[data-sidebar=menu-button][data-page=deleted]"), null);
    click(w, "[data-page=requests]");
    click(w, `[data-action=openOrder][data-id="${paidOrder.id}"]`);
    await flush();
    assert.equal(w.document.querySelector("[data-action=deleteOrder]"), null);
    click(w, `#modal [data-action=openRequest][data-id="${paid.id}"]`);
    await flush();
    assert.equal(w.document.querySelector("[data-action=deleteRequest]"), null);
  } finally {
    w.close();
    await w.happyDOM.abort();
  }
});

test("Budgets page lists each approved budget; the Balance to request tab shows the balance amount", async () => {
  const w = await app();
  try {
    await signIn(w);
    await actor(w, "fin");
    click(w, ".kpi-side > .workspace-actions [data-page=budgets]");
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Budgets");
    const cards = w.document.querySelectorAll(".budget-card");
    assert.ok(cards.length > 0);
    assert.deepEqual([...cards[0].querySelectorAll(".budget-figures dt")].map((x) => x.textContent), ["Approved Budget", "Budget Utilized", "Available Budget", "Utilized"]);
    assert.ok(cards[0].querySelector(".dashboard-table tbody tr"));
    // Budgets are master data: only Admin adds and revises them.
    assert.equal(w.document.querySelector("[data-action=newBudget]"), null);
    type(w, w.document.querySelector("#budgetSearch"), "no such budget");
    await flush();
    assert.equal(w.document.querySelectorAll(".budget-card").length, 0);
    click(w, "[data-page=requests]");
    click(w, "[data-tab=balance]");
    const heads = [...w.document.querySelectorAll(".work-table thead th")].map((th) => th.textContent);
    assert.deepEqual(heads.slice(3, 5), ["Total Amount", "Balance Amount"]);
    assert.match(w.document.querySelector('.work-table tbody td[data-label="Balance Amount"]')!.textContent, /^[A-Z]{3}[\d,]+\.\d{2}$/);
    await actor(w, "viewer");
    click(w, "[data-page=budgets]");
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Budgets");
    assert.equal(w.document.querySelector("[data-action=newBudget],[data-action=editBudget]"), null);
  } finally { w.close(); await w.happyDOM.abort(); }
});

test("Browser Back and Forward move between portal pages, and the URL reopens the page", async () => {
  const w = await app();
  const title = () => w.document.querySelector("#pageTitle")!.textContent;
  const back = async () => { w.history.back(); await new Promise((r) => setTimeout(r, 30)); await flush(); };
  try {
    await signIn(w);
    await flush();
    assert.equal(w.location.hash, "#dashboard");
    click(w, "[data-page=projects]");
    click(w, "[data-action=openProject][data-id=p1]");
    assert.equal(w.location.hash, "#project/p1");
    click(w, "[data-page=budgets]");
    assert.equal(title(), "Budgets");
    await back();
    assert.equal(title(), "Tropical Maldives Project");
    await back();
    assert.equal(title(), "Projects");
    // (happy-dom does not implement history.forward(); Forward is checked in a real browser.)
    click(w, "[data-action=openProject][data-id=p1]");
    assert.equal(title(), "Tropical Maldives Project");
    // Going Back with a dialog open closes it and shows the previous page.
    click(w, "[data-page=requests]");
    click(w, "[data-action=openOrder]");
    await flush();
    assert.ok(modalOpen(w));
    await back();
    assert.equal(title(), "Tropical Maldives Project");
    assert.equal(modalOpen(w), false);
  } finally { w.close(); await w.happyDOM.abort(); }
  // A reload on a page URL reopens that page.
  history.replaceState(null, "", location.href.split("#")[0] + "#budgets");
  const w2 = await app(undefined, undefined, { keepUrl: true });
  try {
    await signIn(w2);
    await flush();
    assert.equal(w2.document.querySelector("#pageTitle")!.textContent, "Budgets");
    assert.equal(w2.location.hash, "#budgets");
  } finally { w2.close(); await w2.happyDOM.abort(); }
});

test("A live session signs out after 5 minutes of inactivity, never while active or visible, and the background refresh does not count", async () => {
  const seed = sampleState(), user = seed.users[0];
  const calls: { action: string | null; background: boolean }[] = [];
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;
  const w = await app(null, async (url, options = {}) => {
    const action = new URL(url, "http://localhost:3000").searchParams.get("action");
    calls.push({ action, background: options.headers?.["X-Portal-Background"] === "1" });
    return { ok: true, json: async () => action === "state" ? { user, state: seed } : { ok: true } };
  });
  const later = async (ms: number) => {
    offset += ms;
    fire(w.document, new w.Event("visibilitychange"));
    await flush();
  };
  try {
    await flush();
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Project dashboard");
    // The 30-second refresh is marked as background, so the server does not extend the session.
    await act(() => sleep(0));
    calls.length = 0;
    // Active for 24 minutes (a key press every 4): keep-alives, no sign-out.
    for (let i = 0; i < 6; i++) {
      await later(4 * 60 * 1000);
      fire(w.document.body, new w.KeyboardEvent("keydown", { key: "Shift", bubbles: true }));
    }
    await later(61 * 1000);
    assert.ok(calls.some((c) => c.action === "session"), JSON.stringify(calls));
    assert.equal(calls.some((c) => c.action === "end-session"), false);
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Project dashboard");
    // Reading with the portal visible for 24 minutes, no input: still active, renewed silently.
    calls.length = 0;
    for (let i = 0; i < 6; i++) await later(4 * 60 * 1000);
    assert.ok(calls.some((c) => c.action === "session"), JSON.stringify(calls));
    assert.equal(calls.some((c) => c.action === "end-session"), false);
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Project dashboard");
    // Idle with the portal hidden: back after 4 minutes, still signed in; hidden again for
    // 5 minutes, signed out with a notice.
    const visibility = (state: string) => Object.defineProperty(w.document, "visibilityState", { value: state, configurable: true });
    visibility("hidden");
    await later(0);
    visibility("visible");
    await later(4 * 60 * 1000);
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Project dashboard");
    visibility("hidden");
    await later(0);
    visibility("visible");
    await later(5 * 60 * 1000);
    assert.ok(calls.some((c) => c.action === "end-session"));
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Welcome back");
    assert.match(w.document.querySelector("#loginNotice")!.textContent, /signed out after 5 minutes of inactivity/);
  } finally {
    Date.now = realNow;
    w.close();
    await w.happyDOM.abort();
  }
});

test("The background refresh tells the server it is not user activity", async () => {
  const seed = sampleState(), user = seed.users[0];
  const calls: { action: string | null; background: boolean }[] = [];
  const w = await app(null, async (url, options = {}) => {
    const action = new URL(url, "http://localhost:3000").searchParams.get("action");
    calls.push({ action, background: options.headers?.["X-Portal-Background"] === "1" });
    return { ok: true, json: async () => action === "state" ? { user, state: seed } : { ok: true } };
  });
  try {
    await flush();
    const startup = calls.find((c) => c.action === "state");
    assert.equal(startup!.background, false); // opening the portal is activity
    assert.equal(calls[0].action, "state"); // a signed-in session is restored straight from state
    assert.ok(!calls.some((c) => c.action === "config")); // config is only for the container health check
    await act(() => sleep(30100)); // the 30-second refresh
    const refresh = calls.filter((c) => c.action === "state").at(-1);
    assert.notEqual(refresh, startup);
    assert.equal(refresh!.background, true);
  } finally {
    w.close();
    await w.happyDOM.abort();
  }
}, 40000);

test("There is no demo: old demo data is cleared, and only a signed-in user sees the workspace", async () => {
  // Sample data and a demo user left in this browser by an earlier version.
  localStorage.setItem("ss-project-monitoring-demo-v1", JSON.stringify(sampleState()));
  sessionStorage.setItem("demo-active", "1");
  sessionStorage.setItem("demo-actor", "fin");
  let w = await app(null, null, { reload: true });
  try {
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Welcome back");
    assert.equal(w.document.querySelector("[data-action=demo]"), null);
    assert.doesNotMatch(w.document.body.textContent!, /demo|sample data/i);
    assert.equal(localStorage.getItem("ss-project-monitoring-demo-v1"), null);
    assert.equal(sessionStorage.getItem("demo-active"), null);
    assert.equal(sessionStorage.getItem("demo-actor"), null);
  } finally { w.close(); }
});

test("Refreshing the page keeps the signed-in user on the same page; signing out ends the session", async () => {
  let w = await app();
  await signIn(w, "fin");
  click(w, "[data-page=requests]");
  await flush();
  w.close();
  w = await app(null, null, { reload: true });
  try {
    await flush();
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Requests");
    assert.match(w.document.querySelector(".profile-menu")!.textContent!, /Finance Officer/);
    assert.equal(w.document.querySelector("#actor"), null);
    await signOut(w);
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Welcome back");
  } finally { w.close(); }
  w = await app(null, null, { reload: true });
  try {
    await flush();
    assert.equal(w.document.querySelector("#pageTitle")!.textContent, "Welcome back");
  } finally { w.close(); }
});
