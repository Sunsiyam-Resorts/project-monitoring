import { test } from 'vitest';
import assert from "node:assert/strict";
import {
  apply,
  visibleState,
  kpis,
  kpiTrend,
  budgetAmount,
  money,
  migrateState,
  remainingToRequest,
  reservation,
  currencyStats,
  supportingFile,
  projectProgress,
  masterKinds,
  MASTER_KINDS,
  warnings,
  isOpenBudget,
  canAddFunds,
  deletedCategory,
} from "../src/domain/domain.ts";
import { sampleState } from "./fixtures/sample.ts";
import type { Budget, Command, Order, PaymentRequest, Role, Settings, State, User } from "../src/domain/types.ts";
const now = Date.parse("2026-10-14T12:00:00Z");
function setup() {
  const s = sampleState();
  s.orders = [];
  s.requests = [];
  s.audit = [];
  s.locks = {};
  const requester = s.users.find((u) => u.id === "req0")!;
  const payload = {
    companyId: "c1",
    projectId: "p1",
    budgetId: "b0",
    supplierId: "s1",
    currency: "USD",
    total: 100000,
    po: "PO-1",
    invoice: "INV-1",
    description: "Works",
    allocations: [
      { categoryId: "civil0", amount: 60000 },
      { categoryId: "mep0", amount: 40000 },
    ],
    files: [
      { name: "support.pdf", type: "application/pdf", data: "JVBERi0xLjQK" },
    ],
  };
  const run = (u: User, type: string, id?: string | null, data?: unknown) => apply(s, u, { type, id, data } as Command, now);
  const lock = (u: User, id: string) => run(u, "lock", id);
  run(requester, "order.create", null, payload);
  const o = s.orders[0];
  lock(requester, o.id);
  run(requester, "request.create", null, {
    orderId: o.id,
    percent: 30,
    terms: "Advance",
    date: "2026-10-14",
  });
  const r = s.requests[0];
  lock(requester, r.id);
  return {
    s,
    requester,
    payload,
    run,
    lock,
    o,
    r,
    finance: s.users.find((u) => u.id === "fin")!,
    finance2: s.users.find((u) => u.id === "fin2")!,
    viewer: s.users.find((u) => u.id === "viewer")!,
    planner: s.users.find((u) => u.id === "planner")!,
    admin: s.users[0],
  };
}
// There are no approval stages, and a new payment request is already with Finance (Revision 4):
// the requester only lets go of it.
type Setup = ReturnType<typeof setup>;
function approve(x: Setup) {
  x.run(x.requester, "unlock", x.r.id);
}
// Finance returns the setup payment request; the requester holds its lock again to correct it.
function returnToDraft(x: Setup) {
  x.run(x.requester, "unlock", x.r.id);
  x.lock(x.finance, x.r.id);
  x.run(x.finance, "request.return", x.r.id, { reason: "Correct the request" });
  x.run(x.finance, "unlock", x.r.id);
  x.lock(x.requester, x.r.id);
}
test("Admin and Finance can raise requests; each payment request goes to Finance on its own", () => {
  const x = setup();
  x.run(x.admin, "order.create", null, {
    ...x.payload, po: "ADMIN-PO", invoice: "ADMIN-INV",
    payment: { percent: 30 },
  });
  const o = x.s.orders.at(-1)!, r = x.s.requests.at(-1)!;
  assert.equal(o.requestedBy, x.admin.id);
  assert.equal((o as Order & { team?: unknown }).team, undefined);
  // The first payment request goes straight to Finance and commits the order.
  assert.equal(r.status, "Finance");
  assert.equal(o.committedAt, r.createdAt);
  assert.equal(o.commitmentRequestId, r.id);
  x.lock(x.admin, r.id);
  assert.throws(() => x.run(x.admin, "request.submit", r.id), /draft/);
  assert.throws(() => x.run(x.admin, "request.approve", r.id), /Unknown request action/);
  // Admin may process a request it raised itself: it also enters and imports records for others.
  x.run(x.admin, "request.pay", r.id, { paymentDate: "2026-10-14", paymentType: "TT", files: x.payload.files });
  assert.equal(r.status, "Paid");
  assert.equal(r.payment!.userId, x.admin.id);
  assert.throws(() => x.run(x.admin, "request.edit", r.id, { percent: 50 }), /draft/);
  x.lock(x.admin, o.id);
  x.run(x.admin, "request.create", null, { orderId: o.id, percent: 20 });
  assert.equal(x.s.requests.at(-1)!.status, "Finance");
  assert.deepEqual(x.s.requests.at(-1)!.approvals, []);
  x.run(x.admin, "order.amend", o.id, { ...x.payload, po: o.po, invoice: o.invoice, description: "Admin proposed correction", reason: "Population correction" });
  assert.equal(o.description, x.payload.description);
  assert.equal(o.amendment!.status, "Finance");
  x.run(x.admin, "amendment.approve", o.id);
  assert.equal(o.description, "Admin proposed correction");
  x.run(x.admin, "unlock", o.id);
  // Finance can raise an order too, but never processes it: a different Finance user pays it.
  x.run(x.finance, "order.create", null, { ...x.payload, po: "FIN-PO", invoice: "FIN-INV", payment: { percent: 50 } });
  const fr = x.s.requests.at(-1)!;
  x.lock(x.finance, fr.id);
  assert.throws(() => x.run(x.finance, "request.hold", fr.id, { reason: "x" }), /Finance role/);
  x.run(x.finance, "unlock", fr.id);
  x.lock(x.finance2, fr.id);
  x.run(x.finance2, "request.pay", fr.id, { paymentDate: "2026-10-14", paymentType: "Transfer", files: x.payload.files });
  assert.equal(fr.status, "Paid");
});

test("Admin data entry preserves requester ownership, locks, scope and balance limits", () => {
  const x = setup();
  // Only a payment request Finance returned is a draft that can be corrected.
  returnToDraft(x);
  assert.throws(() => x.run(x.admin, "request.edit", x.r.id, { percent: 20 }), /another user/);
  x.run(x.requester, "unlock", x.r.id);
  x.lock(x.admin, x.r.id);
  x.run(x.admin, "request.edit", x.r.id, { percent: 20 });
  assert.equal(x.r.requestedBy, x.requester.id);
  x.run(x.requester, "unlock", x.o.id);
  x.lock(x.admin, x.o.id);
  x.run(x.admin, "request.create", null, { orderId: x.o.id, percent: 30 });
  const child = x.s.requests.at(-1)!;
  assert.equal(child.requestedBy, x.requester.id);
  assert.equal(child.createdBy, x.admin.id);
  assert.equal(x.s.audit.at(-1)!.userId, x.admin.id);
  assert.throws(() => x.run(x.admin, "request.create", null, { orderId: x.o.id, percent: 90 }), /remaining/);
  const restricted = { ...x.admin, groupAccess: false, companies: ["c2"] };
  assert.throws(() => x.run(restricted, "request.edit", x.r.id, { percent: 10 }), /not available/);
  assert.throws(() => x.run(restricted, "order.create", null, { ...x.payload, po: "SCOPED-PO" }), /Company access/);
  assert.throws(() => x.run(x.viewer, "order.create", null, { ...x.payload, po: "VIEW-PO" }), /role required/);
  x.run(x.finance, "order.create", null, { ...x.payload, po: "FIN-PO", invoice: "FIN-INV" });
  assert.equal(x.s.orders.at(-1)!.requestedBy, x.finance.id);
});
test("Creating a payment request sends it straight to Finance and commits the full parent once", () => {
  const x = setup();
  assert.equal(x.r.amount, 30000);
  assert.equal(x.r.status, "Finance");
  assert.equal(x.r.finalApprovedAt, x.r.createdAt);
  assert.deepEqual(x.r.approvals, []);
  assert.equal(x.o.committedAt, x.r.createdAt);
  assert.equal(x.o.commitmentRequestId, x.r.id);
  assert.equal(kpis(x.s).commitment, 100000);
  // There is no separate submit step.
  assert.throws(() => x.run(x.requester, "request.submit", x.r.id), /draft/);
  // An order without a payment request is not committed.
  x.run(x.requester, "order.create", null, { ...x.payload, po: "PO-2", invoice: "INV-2" });
  assert.equal(x.s.orders.at(-1)!.committedAt, undefined);
  assert.equal(kpis(x.s).commitment, 100000);
});


test("Second child goes to Finance with no inherited approvals and cannot double commit", () => {
  const x = setup();
  approve(x);
  x.lock(x.requester, x.o.id);
  x.run(x.requester, "request.create", null, {
    orderId: x.o.id,
    percent: 70,
    terms: "Balance",
  });
  const second = x.s.requests[1];
  assert.equal(second.status, "Finance");
  assert.deepEqual(second.approvals, []);
  assert.equal(x.o.commitmentRequestId, x.r.id);
  assert.equal(kpis(x.s).commitment, 100000);
  assert.throws(
    () =>
      x.run(x.requester, "request.create", null, {
        orderId: x.o.id,
        percent: 1,
        terms: "Extra",
      }),
    /remaining/,
  );
});
test("A payment request with Finance cannot be edited directly; parent changes require an amendment", () => {
  const x = setup();
  assert.throws(
    () =>
      x.run(x.requester, "request.edit", x.r.id, {
        percent: 40,
        terms: "Changed",
      }),
    /draft/,
  );
  assert.throws(
    () => x.run(x.requester, "order.edit", x.o.id, x.payload),
    /reason/,
  );
  x.run(x.requester, "order.amend", x.o.id, {
    ...x.payload,
    description: "Proposed",
    reason: "Updated scope",
  });
  assert.equal(x.o.description, "Works");
  assert.equal(x.o.amendment!.status, "Finance");
});
test("Finance return goes to the requester, who corrects and resubmits to Finance", () => {
  const x = setup();
  approve(x);
  x.lock(x.finance, x.r.id);
  assert.throws(() => x.run(x.finance, "request.return", x.r.id), /Reason/);
  x.run(x.finance, "request.return", x.r.id, { reason: "Correct terms" });
  assert.equal(x.r.status, "Draft");
  assert.equal(x.r.finalApprovedAt, undefined);
  x.run(x.finance, "unlock", x.r.id);
  x.lock(x.requester, x.r.id);
  x.run(x.requester, "request.submit", x.r.id);
  assert.equal(x.r.status, "Finance");
  assert.equal(x.r.history.at(-1)!.reason, "Correct terms");
});

test("Rejection requires reason and releases child allocation", () => {
  const x = setup();
  x.run(x.requester, "unlock", x.r.id);
  x.lock(x.finance, x.r.id);
  assert.throws(() => x.run(x.finance, "request.reject", x.r.id), /Reason/);
  x.run(x.finance, "request.reject", x.r.id, { reason: "Not accepted" });
  x.run(x.finance, "unlock", x.r.id);
  x.run(x.requester, "request.create", null, {
    orderId: x.o.id,
    percent: 100,
    terms: "Replacement",
  });
  assert.equal(x.s.requests[1].amount, 100000);
});
test("Only Finance or Admin, never the requester or a Viewer, act on a submitted request", () => {
  const x = setup();
  assert.throws(() => x.run(x.requester, "request.hold", x.r.id, { reason: "x" }), /Finance role/);
  assert.throws(() => x.run(x.requester, "request.return", x.r.id, { reason: "x" }), /cannot review/);
  assert.throws(() => x.run(x.requester, "request.approve", x.r.id), /Unknown request action/);
  x.run(x.requester, "unlock", x.r.id);
  x.lock(x.viewer, x.r.id);
  assert.throws(() => x.run(x.viewer, "request.hold", x.r.id, { reason: "x" }), /Finance role/);
  assert.throws(() => x.run(x.viewer, "request.reject", x.r.id, { reason: "x" }), /cannot review/);
  x.run(x.viewer, "unlock", x.r.id);
  x.lock(x.admin, x.r.id);
  x.run(x.admin, "request.hold", x.r.id, { reason: "Admin can act at Finance" });
  assert.equal(x.r.status, "On Hold");
});

test("On hold requires reason; exact payment requires date and type, its PDFs are optional", () => {
  const x = setup();
  approve(x);
  x.lock(x.finance, x.r.id);
  assert.throws(() => x.run(x.finance, "request.hold", x.r.id), /Reason/);
  x.run(x.finance, "request.hold", x.r.id, { reason: "Bank confirmation" });
  assert.equal(x.r.status, "On Hold");
  assert.throws(() => x.run(x.finance, "request.pay", x.r.id, {}), /Release/);
  x.run(x.finance, "request.resume", x.r.id);
  assert.throws(() => x.run(x.finance, "request.pay", x.r.id, { paymentDate: "2026-10-14" }), /payment type/);
  assert.throws(() => x.run(x.finance, "request.pay", x.r.id, { paymentType: "Transfer" }), /payment date/);
  x.run(x.finance, "request.pay", x.r.id, {
    amount: 1,
    paymentDate: "2026-10-14",
    paymentType: "Transfer",
  });
  assert.equal(x.r.payment!.amount, 30000);
  assert.deepEqual(x.r.payment!.files, []);
  assert.equal(x.r.status, "Paid");
  assert.throws(
    () =>
      x.run(x.finance, "request.remark", x.r.id, { reason: "After payment" }),
    /submitted request/,
  );
});
test("Finance sees full commitment including unrequested balances", () => {
  const x = setup();
  approve(x);
  assert.equal(kpis(x.s).notReceived, 70000);
  assert.equal(kpis(x.s).finance, 30000);
  assert.equal(kpis(x.s).outstanding, 30000);
  x.lock(x.finance, x.r.id);
  x.run(x.finance, "request.pay", x.r.id, {
    paymentDate: "2026-10-14",
    paymentType: "TT",
    file: x.payload.files[0],
  });
  assert.equal(kpis(x.s).paid, 30000);
  assert.equal(kpis(x.s).notReceived, 70000);
});
test("PO duplicates span all requesters in the same company; invoice duplicates span same supplier", () => {
  const x = setup();
  const p = { ...x.payload, invoice: "NEW" };
  assert.throws(
    () =>
      x.run(
        x.s.users.find((u) => u.id === "req1")!,
        "order.create",
        null,
        p,
      ),
    /Duplicate PO/,
  );
  assert.throws(
    () =>
      x.run(x.requester, "order.create", null, { ...x.payload, po: "PO-2" }),
    /Duplicate invoice/,
  );
  x.run(x.requester, "order.create", null, {
    ...x.payload,
    po: "PO-3",
    supplierId: "s2",
  });
  assert.equal(x.s.orders.length, 2);
});
test("Multiple category allocations must sum to full order", () => {
  const x = setup();
  assert.throws(
    () =>
      x.run(x.requester, "order.create", null, {
        ...x.payload,
        po: "PO-2",
        invoice: "INV-2",
        allocations: [{ categoryId: "civil0", amount: 1 }],
      }),
    /equal/,
  );
});
test("Budget exceeded does not block approval", () => {
  const x = setup();
  x.o.total = 2000000;
  x.o.allocations = [{ categoryId: "civil0", amount: 2000000 }];
  approve(x);
  assert.equal(kpis(x.s, "c1", "p1").available, -400000);
});
test("MVR conversion uses units per USD and preserves order rate", () => {
  const x = setup();
  x.o.currency = "MVR";
  x.o.total = 1542000;
  x.o.rate = 15.42;
  x.o.allocations = [{ categoryId: "civil0", amount: 1542000 }];
  approve(x);
  assert.equal(kpis(x.s).commitment, 100000);
  x.s.currencies.find((c) => c.id === "MVR")!.rate = 20;
  assert.equal(kpis(x.s).commitment, 100000);
});
test("Company scoping hides inaccessible records and all secret hashes", () => {
  const x = setup();
  const u = { ...x.finance, groupAccess: false, companies: ["c2"] };
  x.s.users[0].passwordHash = "SECRET";
  x.s.users[0].totpSecret = "SECRET";
  const v = visibleState(x.s, u);
  assert.equal(v.orders.length, 0);
  assert.equal(v.requests.length, 0);
  assert.equal(v.companies.length, 1);
  assert.ok(!JSON.stringify(v).includes("SECRET"));
  assert.throws(() => x.run(u, "lock", x.r.id), /available/);
});
test("10-minute record lock blocks opening by another user and Admin can release", () => {
  const x = setup();
  assert.throws(() => x.lock(x.finance, x.r.id), /another user/);
  x.run(x.admin, "unlock", x.r.id);
  x.lock(x.finance, x.r.id);
  assert.equal(x.s.locks[x.r.id].expires, now + 600000);
  apply(x.s, x.requester, { type: "lock", id: x.r.id }, now + 600001);
  assert.equal(x.s.locks[x.r.id].userId, x.requester.id);
});
test("Expired lock cannot authorize mutation", () => {
  const x = setup();
  assert.throws(
    () =>
      apply(
        x.s,
        x.requester,
        { type: "request.submit", id: x.r.id },
        now + 600001,
      ),
    /again/,
  );
});
test("Number format changes retain sequence and existing numbers", () => {
  const x = setup();
  const original = x.r.number;
  x.run(x.admin, "settings.save", null, {
    orderFormat: "{COMPANY}-{PROJECT}-REQ-{SEQ}",
    numberFormat: "{COMPANY}-{PROJECT}-SS-{SEQ}",
    lockMinutes: 10,
  });
  x.run(x.requester, "request.create", null, {
    orderId: x.o.id,
    percent: 20,
    terms: "Second",
  });
  assert.match(x.s.requests[1].number, /^SSO-TMP-SS-00000[0-9]$/);
  assert.equal(x.r.number, original);
  assert.throws(
    () =>
      x.run(x.admin, "settings.save", null, {
        numberFormat: "SS",
        lockMinutes: 10,
      }),
    /SEQ/,
  );
});
test("Budget revisions keep prior approved values and demand reason", () => {
  const x = setup();
  const b = structuredClone(x.s.budgets[0]);
  b.categories[0].amount = 1000000;
  assert.throws(
    () => x.run(x.admin, "master.save", null, { kind: "budgets", record: b }),
    /reason/,
  );
  x.run(x.admin, "master.save", null, {
    kind: "budgets",
    record: b,
    reason: "Approved variation",
    date: "2026-10-14",
  });
  assert.equal(x.s.budgets[0].revisions[0].categories[0].amount, 900000);
});
test("Admin deletes budget categories no request uses; deleted requests that use them cannot be restored", () => {
  const x = setup();
  const revise = (keep: string[]) => {
    const b = structuredClone(x.s.budgets[0]);
    b.categories = b.categories.filter((c) => keep.includes(c.id));
    x.run(x.admin, "master.save", null, { kind: "budgets", record: b, reason: "Scope change", date: "2026-10-14" });
  };
  revise(["civil0", "mep0"]);
  assert.deepEqual(x.s.budgets[0].categories.map((c) => c.id), ["civil0", "mep0"]);
  assert.deepEqual(x.s.budgets[0].revisions.at(-1)!.categories.map((c) => c.id), ["civil0", "mep0", "fit0"]);
  assert.match(x.s.audit.at(-1)!.detail, /Scope change · deleted categories: Furniture & Finishes$/);
  // An approved amendment that moved the order off MEP Works still refers to it.
  for (const id of [x.r.id, x.o.id]) x.run(x.requester, "unlock", id);
  x.lock(x.admin, x.o.id);
  x.run(x.admin, "order.amend", x.o.id, { ...x.payload, allocations: [{ categoryId: "civil0", amount: 100000 }], reason: "All civil" });
  x.run(x.admin, "amendment.approve", x.o.id);
  assert.deepEqual(x.o.allocations.map((a) => a.categoryId), ["civil0"]);
  assert.throws(() => revise(["civil0"]), new RegExp(`Category MEP Works is used by request ${x.o.number} and cannot be deleted`));
  assert.equal(x.s.budgets[0].categories.length, 2);
  // Once the request is deleted, the category can go, and the request can no longer return.
  x.lock(x.admin, x.r.id);
  x.run(x.admin, "request.delete", x.r.id, { reason: "Wrong budget" });
  x.run(x.admin, "order.delete", x.o.id, { reason: "Wrong budget" });
  assert.equal(deletedCategory(x.s, x.o), undefined);
  revise(["civil0"]);
  assert.equal(deletedCategory(x.s, x.o), "MEP Works");
  assert.equal(deletedCategory(visibleState(x.s, x.admin), x.o), "MEP Works");
  assert.throws(() => x.run(x.admin, "order.restore", x.o.id), /Budget category MEP Works was deleted, so this request can no longer be restored/);
  assert.throws(() => x.run(x.admin, "request.restore", x.r.id), /main request first/);
  assert.ok(x.o.deleted);
});
test("Budgets are Closed unless Admin makes them Open; the type is kept in revisions", () => {
  const x = setup();
  x.run(x.admin, "master.save", null, {
    kind: "budgets",
    record: { name: "Open works", companyId: "c1", projectId: "p1", currency: "USD", type: "Unknown", date: "2026-10-01", categories: [{ id: "k1", name: "Works", amount: 10 }] },
  });
  assert.equal(x.s.budgets.at(-1)!.type, "Closed");
  const b = structuredClone(x.s.budgets[0]);
  assert.equal(isOpenBudget(b), false);
  b.type = "Open";
  x.run(x.admin, "master.save", null, { kind: "budgets", record: b, reason: "Running costs budget", date: "2026-10-14" });
  assert.equal(x.s.budgets[0].type, "Open");
  assert.equal(x.s.budgets[0].revisions.at(-1)!.type, "Closed");
  assert.throws(() => x.run(x.finance, "master.save", null, { kind: "budgets", record: { ...b, type: "Closed" }, reason: "x" }), /suppliers only/);
});
test("Open budgets take funds from Finance or Admin at any time and have no spending limit", () => {
  const x = setup();
  x.o.allocations = [{ categoryId: "civil0", amount: 2000000 }];
  x.o.total = 2000000;
  approve(x);
  assert.equal(warnings(x.s, x.o).length, 1);
  const add = (u: User, data: object) => x.run(u, "budget.addFunds", "b0", { date: "2026-10-14", ...data });
  const funds = { reason: "Board top-up", categories: [{ id: "civil0", amount: 100000 }, { name: "Contingency", amount: 50000.004 }] };
  assert.throws(() => add(x.finance, funds), /only to an open budget/);
  assert.equal(canAddFunds(x.finance, x.s.budgets[0]), false);
  const b = structuredClone(x.s.budgets[0]);
  b.type = "Open";
  x.run(x.admin, "master.save", null, { kind: "budgets", record: b, reason: "Open budget", date: "2026-10-14" });
  // No spending limit: an open budget never warns of an overrun.
  assert.deepEqual(warnings(x.s, x.o), []);
  assert.ok(canAddFunds(x.finance, x.s.budgets[0]) && canAddFunds(x.admin, x.s.budgets[0]));
  for (const u of [x.viewer, x.planner]) {
    assert.equal(canAddFunds(u, x.s.budgets[0]), false);
    assert.throws(() => add(u, funds), /Finance or Admin/);
  }
  const outsider = { ...x.finance, id: "fin-c2", groupAccess: false, companies: ["c2"] };
  assert.equal(canAddFunds(outsider, x.s.budgets[0]), false);
  assert.throws(() => add(outsider, funds), /Budget not available/);
  assert.throws(() => add(x.finance, { ...funds, reason: " " }), /Note required/);
  assert.throws(() => add(x.finance, { reason: "x", categories: [] }), /at least one category/);
  assert.throws(() => add(x.finance, { reason: "x", categories: [{ id: "civil0", amount: 0.001 }] }), /more than zero/);
  assert.throws(() => add(x.finance, { reason: "x", categories: [{ id: "civil0", amount: 1 }, { id: "civil0", amount: 2 }] }), /each category once/);
  assert.throws(() => add(x.finance, { reason: "x", categories: [{ name: " civil  works", amount: 1 }] }), /unique/);
  assert.throws(() => add(x.finance, { reason: "x", categories: [{ name: "", amount: 1 }] }), /Name each new category/);
  const before = kpis(x.s, "c1", "p1").budget;
  add(x.finance, funds);
  const after = x.s.budgets[0];
  assert.equal(after.categories.find((c) => c.id === "civil0")!.amount, 1000000);
  assert.equal(after.categories.at(-1)!.name, "Contingency");
  assert.equal(after.categories.at(-1)!.amount, 50000);
  assert.equal(kpis(x.s, "c1", "p1").budget, money(before + 150000));
  const rev = after.revisions.at(-1)!;
  assert.equal(rev.reason, "Board top-up");
  assert.equal(rev.by, x.finance.name);
  assert.equal(rev.type, "Open");
  assert.equal(rev.categories.find((c) => c.id === "civil0")!.amount, 900000);
  assert.deepEqual(rev.added!.map((c) => [c.name, c.amount]), [["Civil Works", 100000], ["Contingency", 50000]]);
  const log = x.s.audit.at(-1)!;
  assert.equal(log.action, "budget.addFunds");
  assert.equal(log.companyId, "c1");
  assert.equal(log.detail, "Approved BOQ 2026: USD 150000 added — Board top-up");
  // Admin can close it again; then funds are refused and overruns warn once more.
  x.run(x.admin, "master.save", null, { kind: "budgets", record: { ...structuredClone(after), type: "Closed" }, reason: "Closed at year end", date: "2026-10-14" });
  assert.throws(() => add(x.admin, funds), /only to an open budget/);
  assert.equal(warnings(x.s, x.o).length, 1);
});
test("Admin manages all master data; Finance manages suppliers only; only Admin manages users and settings", () => {
  const x = setup();
  x.run(x.admin, "master.save", null, { kind: "companies", record: { name: "Admin Co", code: "ACO" } });
  assert.ok(x.s.companies.some((c) => c.code === "ACO"));
  const b = structuredClone(x.s.budgets[0]);
  b.categories[0].amount = 950000;
  x.run(x.admin, "master.save", null, { kind: "budgets", record: b, reason: "Admin revision", date: "2026-10-14" });
  assert.equal(x.s.budgets[0].revisions.at(-1)!.by, x.admin.name);
  x.run(x.finance, "master.save", null, { kind: "suppliers", record: { name: "Finance Supplier", email: "" } });
  assert.ok(x.s.suppliers.some((v) => v.name === "Finance Supplier"));
  for (const kind of ["companies", "projects", "budgets", "currencies"] as const)
    assert.throws(() => x.run(x.finance, "master.save", null, { kind, record: { ...x.s[kind][0], name: "Changed by Finance" }, reason: "x" }), /suppliers only/);
  assert.deepEqual(masterKinds(x.finance), ["suppliers"]);
  assert.deepEqual(masterKinds(x.admin), MASTER_KINDS);
  for (const u of [x.planner, x.viewer])
    assert.throws(() => x.run(u, "master.save", null, { kind: "companies", record: { name: "X", code: "XX" } }), /Finance or Admin/);
  assert.throws(() => x.run(x.finance, "settings.save", null, {}), /Admin/);
  assert.throws(() => x.run(x.finance, "user.save", null, { record: { ...x.viewer, role: "Admin" } }), /Admin required/);
});

test("At least one active Admin remains", () => {
  const x = setup();
  assert.throws(
    () =>
      x.run(x.admin, "user.save", null, {
        record: { ...x.admin, active: false },
      }),
    /at least one/,
  );
});
test("Non-PDF and oversized supporting is rejected", () => {
  const x = setup();
  assert.throws(
    () =>
      x.run(x.requester, "order.create", null, {
        ...x.payload,
        po: "PO-2",
        invoice: "INV-2",
        files: [{ name: "x.pdf", type: "application/pdf", data: "evil" }],
      }),
    /valid/,
  );
});
test("Audit identifies actor, action, record and company", () => {
  const x = setup();
  approve(x);
  assert.ok(
    x.s.audit.some(
      (a) =>
        a.action === "request.create" &&
        a.user === "Project Requester" &&
        a.companyId === "c1" &&
        a.entity === x.r.id,
    ),
  );
});

test("A returned draft keeps its reservation, hiding a fully raised order, without counting as with Finance", () => {
  const x = setup();
  approve(x);
  x.lock(x.requester, x.o.id);
  x.run(x.requester, "request.create", null, { orderId: x.o.id, percent: 70 });
  const second = x.s.requests[1];
  assert.equal(remainingToRequest(x.s, x.o), 0);
  let k = kpis(x.s);
  assert.equal(k.balance, 0);
  assert.equal(k.outstanding, 100000);
  assert.equal(k.utilized, k.paid + k.outstanding + k.hold + k.balance);
  x.lock(x.finance, second.id);
  x.run(x.finance, "request.return", second.id, { reason: "Correct the terms" });
  assert.equal(second.status, "Draft");
  assert.equal(remainingToRequest(x.s, x.o), 0);
  k = kpis(x.s);
  assert.equal(k.balance, 70000);
  assert.equal(k.outstanding, 30000);
  assert.equal(k.utilized, k.paid + k.outstanding + k.hold + k.balance);
});
test("Held amounts are separate from outstanding; rejection restores dashboard balance without releasing utilization", () => {
  const x = setup();
  approve(x);
  x.lock(x.finance, x.r.id);
  x.run(x.finance, "request.hold", x.r.id, {
    reason: "Missing bank confirmation",
  });
  let k = kpis(x.s);
  assert.equal(k.finance, 0);
  assert.equal(k.hold, 30000);
  assert.equal(k.outstanding, 0);
  assert.equal(k.balance, 70000);
  assert.equal(k.utilized, k.paid + k.outstanding + k.hold + k.balance);
  x.run(x.finance, "request.reject", x.r.id, {
    reason: "Order payment cancelled",
  });
  k = kpis(x.s);
  assert.equal(k.utilized, 100000);
  assert.equal(k.outstanding, 0);
  assert.equal(k.hold, 0);
  assert.equal(k.balance, 100000);
  assert.equal(remainingToRequest(x.s, x.o), 100000);
});
test("Finance financial correction removes current approvals and requires the whole workflow again", () => {
  const x = setup();
  approve(x);
  x.lock(x.finance, x.r.id);
  x.run(x.finance, "request.return", x.r.id, {
    reason: "Correct financial terms",
  });
  assert.equal(kpis(x.s).outstanding, 0);
  assert.equal(kpis(x.s).balance, 100000);
  assert.equal(kpis(x.s).utilized, 100000);
  x.run(x.finance, "unlock", x.r.id);
  x.lock(x.requester, x.r.id);
  x.run(x.requester, "request.edit", x.r.id, {
    amount: 20000,
    currency: "USD",
    terms: "Corrected",
  });
  x.run(x.requester, "request.submit", x.r.id);
  assert.equal(kpis(x.s).outstanding, 20000);
});
test("Additional supporting preserves final approval and returns directly to Finance with multiple files", () => {
  const x = setup();
  approve(x);
  x.lock(x.finance, x.r.id);
  x.run(x.finance, "request.documents", x.r.id, {
    reason: "Bank letter and revised invoice",
  });
  assert.equal(kpis(x.s).outstanding, 30000);
  assert.equal(x.r.status, "Documents Required");
  const approvals = structuredClone(x.r.approvals);
  x.run(x.finance, "unlock", x.r.id);
  x.lock(x.requester, x.r.id);
  assert.throws(
    () => x.run(x.requester, "request.edit", x.r.id, { percent: 20 }),
    /draft/,
  );
  x.run(x.requester, "request.support", x.r.id, {
    files: [x.payload.files[0], { ...x.payload.files[0], name: "bank.pdf" }],
  });
  assert.equal(x.r.status, "Finance");
  assert.deepEqual(x.r.approvals, approvals);
  assert.equal(x.r.files.length, 2);
  assert.ok(!JSON.stringify(visibleState(x.s, x.finance)).includes("JVBERi0"));
});
test("Finance or Admin can delete a paid payment, with remarks and actual removal of supporting and details", () => {
  const x = setup();
  approve(x);
  x.lock(x.finance, x.r.id);
  x.run(x.finance, "request.pay", x.r.id, {
    paymentDate: "2026-10-14",
    paymentType: "TT",
    files: [x.payload.files[0], { ...x.payload.files[0], name: "second.pdf" }],
  });
  assert.throws(
    () => x.run(x.finance, "request.reject", x.r.id, { reason: "Reject" }),
    /cannot review/,
  );
  x.run(x.finance, "unlock", x.r.id);
  x.lock(x.viewer, x.r.id);
  assert.throws(
    () => x.run(x.viewer, "request.deletePayment", x.r.id, { reason: "Wrong evidence" }),
    /Only Finance or Admin/,
  );
  x.run(x.viewer, "unlock", x.r.id);
  x.lock(x.finance, x.r.id);
  assert.throws(() => x.run(x.finance, "request.deletePayment", x.r.id), /Reason/);
  x.run(x.finance, "request.deletePayment", x.r.id, { reason: "Incorrect payment entry" });
  assert.equal(x.r.payment, undefined);
  assert.equal(x.r.status, "Finance");
  assert.equal(kpis(x.s).paid, 0);
  assert.equal(kpis(x.s).outstanding, 30000);
  assert.ok(x.r.history.some((h) => h.action === "Payment deleted" && h.reason === "Incorrect payment entry"));
  x.run(x.finance, "request.reject", x.r.id, { reason: "Cancelled payment request" });
  assert.equal(x.r.status, "Rejected");
});

test("Parent rejection requires all children rejected and releases budget only at parent rejection", () => {
  const x = setup();
  approve(x);
  x.run(x.requester, "unlock", x.o.id);
  x.lock(x.admin, x.o.id);
  assert.throws(
    () => x.run(x.admin, "order.reject", x.o.id, { reason: "Cancelled order" }),
    /all child/,
  );
  x.lock(x.admin, x.r.id);
  x.run(x.admin, "request.reject", x.r.id, { reason: "Cancelled instalment" });
  assert.equal(kpis(x.s).utilized, 100000);
  x.run(x.admin, "order.reject", x.o.id, { reason: "Cancelled order" });
  assert.equal(kpis(x.s).utilized, 0);
  assert.equal(kpis(x.s).balance, 0);
});
test("Cross-currency requests reserve a frozen parent equivalent and preserve rates after master changes", () => {
  const x = setup();
  returnToDraft(x);
  x.run(x.requester, "request.edit", x.r.id, { currency: "MVR", percent: 30 });
  assert.equal(x.r.amount, 462600);
  assert.equal(x.r.orderAmount, 30000);
  assert.equal(x.r.rate, 15.42);
  x.run(x.requester, "request.submit", x.r.id);
  approve(x);
  assert.equal(kpis(x.s).outstanding, 30000);
  x.s.currencies.find((c) => c.id === "MVR")!.rate = 20;
  assert.equal(x.r.rate, 15.42);
  assert.equal(kpis(x.s).outstanding, 30000);
  x.lock(x.requester, x.o.id);
  x.run(x.requester, "request.create", null, {
    orderId: x.o.id,
    currency: "MVR",
    amount: 1400000,
  });
  assert.equal(x.s.requests[1].orderAmount, 70000);
  assert.equal(remainingToRequest(x.s, x.o), 0);
  // The second request is with Finance too, so nothing is left as balance pending.
  assert.equal(kpis(x.s).balance, 0);
  assert.equal(kpis(x.s).outstanding, 100000);
  assert.throws(
    () =>
      x.run(x.requester, "request.create", null, {
        orderId: x.o.id,
        currency: "USD",
        amount: 1,
      }),
    /remaining/,
  );
});
test("Parent amendment holds effective text and amounts until Finance approves it", () => {
  const x = setup();
  approve(x);
  x.lock(x.requester, x.o.id);
  x.run(x.requester, "order.amend", x.o.id, {
    ...x.payload,
    total: 150000,
    description: "Expanded scope",
    allocations: [{ categoryId: "civil0", amount: 150000 }],
    reason: "Approved variation",
    date: "2026-10-14",
  });
  assert.equal(x.o.total, 100000);
  assert.equal(x.o.description, "Works");
  assert.equal(kpis(x.s).utilized, 100000);
  assert.equal(x.o.amendment!.status, "Finance");
  assert.throws(() => x.run(x.requester, "amendment.approve", x.o.id), /cannot review/);
  x.run(x.requester, "unlock", x.o.id);
  x.lock(x.finance, x.o.id);
  x.run(x.finance, "amendment.approve", x.o.id);
  assert.equal(x.o.total, 150000);
  assert.equal(x.o.description, "Expanded scope");
  assert.equal(kpis(x.s).utilized, 150000);
  assert.equal(kpis(x.s).outstanding, 30000);
  assert.equal(kpis(x.s).balance, 120000);
  assert.equal(x.o.amendments![0].previous.total, 100000);
  assert.equal(x.r.percent, 30);
  assert.equal(x.r.amount, 30000);
});

test("Amendment documents stay retrievable by version with company access and a live parent lock", () => {
  const x = setup() as Setup & { approver: User };
  x.approver = x.finance;
  const original = structuredClone(x.o.files[0]);
  const revised = { ...original, name: "revised-scope.pdf", data: "JVBERi0xLjUK" };
  x.run(x.requester, "order.amend", x.o.id, {
    ...x.payload, files: [revised], reason: "Scope clarification",
  });
  const version = x.o.amendment!.id;
  x.run(x.requester, "unlock", x.o.id);
  x.lock(x.approver, x.o.id);
  x.run(x.approver, "amendment.return", x.o.id, { reason: "Correct description" });
  x.run(x.approver, "unlock", x.o.id);
  x.lock(x.requester, x.o.id);
  x.run(x.requester, "order.amend", x.o.id, {
    ...x.payload, description: "Corrected scope", files: [revised], reason: "Corrected proposal",
  });
  const locator = { id: x.o.id, kind: "amendment-attempt", version };
  assert.deepEqual(supportingFile(x.s, x.requester, locator, now), revised);
  assert.deepEqual(supportingFile(x.s, x.requester, { ...locator, side: "previous" }, now), original);
  x.run(x.requester, "unlock", x.o.id);
  x.lock(x.approver, x.o.id);
  x.run(x.approver, "amendment.approve", x.o.id);
  const archived = { id: x.o.id, kind: "amendment-history", version: x.o.amendments![0].id };
  assert.deepEqual(supportingFile(x.s, x.approver, archived, now), revised);
  assert.deepEqual(supportingFile(x.s, x.approver, { ...archived, side: "previous" }, now), original);
  assert.throws(() => supportingFile(x.s, { ...x.approver, companies: [], groupAccess: false }, archived, now), /not available/);
  assert.throws(() => supportingFile(x.s, x.requester, archived, now), /another user/);
  assert.throws(() => supportingFile(x.s, x.approver, archived, now + 600001), /obtain a lock/);
  assert.throws(() => supportingFile(x.s, x.approver, { ...archived, version: "unknown" }, now), /not available/);
  assert.throws(() => supportingFile(x.s, x.approver, { ...archived, side: "passwordHash" }, now), /Invalid document version/);
  assert.throws(() => supportingFile(x.s, x.approver, { ...archived, index: -1 }, now), /Invalid file index/);
  assert.throws(() => supportingFile(x.s, x.approver, { ...archived, kind: "unknown" }, now), /Invalid document type/);
  const visible = visibleState(x.s, x.approver).orders.find((o) => o.id === x.o.id)!;
  assert.equal(visible.amendments![0].previous.files[0].data, undefined);
  assert.equal(visible.amendmentAttempts![0].data.files[0].data, undefined);
  assert.equal(x.o.files[0].data, revised.data);
});
test("Reduction cannot contradict any non-rejected children and pending reduction limits new reservations", () => {
  const x = setup();
  x.run(x.requester, "order.amend", x.o.id, {
    ...x.payload,
    total: 50000,
    allocations: [{ categoryId: "civil0", amount: 50000 }],
    reason: "Reduced scope",
  });
  assert.throws(
    () =>
      x.run(x.requester, "request.create", null, {
        orderId: x.o.id,
        amount: 25000,
      }),
    /remaining/,
  );
  assert.throws(() => {
    x.o.amendment!.status = "Rejected";
    x.run(x.requester, "order.amend", x.o.id, {
      ...x.payload,
      total: 20000,
      allocations: [{ categoryId: "civil0", amount: 20000 }],
      reason: "Reduction",
    });
  }, /Reject conflicting/);
});
test("Budget currency and revisions retain original and USD totals", () => {
  const x = setup(),
    b = structuredClone(x.s.budgets[0]);
  b.currency = "MVR";
  b.categories = [
    { ...b.categories[0], amount: 15420000 },
    ...b.categories.slice(1),
  ];
  x.run(x.admin, "master.save", null, {
    kind: "budgets",
    record: b,
    reason: "Currency-approved budget",
    date: "2026-10-14",
  });
  assert.equal(x.s.budgets[0].rate, 15.42);
  assert.equal(x.s.budgets[0].revisions[0].currency, "USD");
  const before = kpis(x.s).budget;
  x.s.currencies.find((c) => c.id === "MVR")!.rate = 20;
  assert.equal(kpis(x.s).budget, before);
});
test("Company/project numbering is independent, immutable and counters cannot be reset through Settings", () => {
  const x = setup(),
    old = x.r.number,
    key = "c1:p1:payment",
    counter = x.s.counters![key];
  x.run(x.admin, "settings.save", null, {
    orderFormat: "{COMPANY}-{PROJECT}-REQ-{SEQ}",
    numberFormat: "{COMPANY}-{PROJECT}-PAY-{YYYY}-{SEQ}",
    lockMinutes: 10,
    counters: {},
  });
  assert.equal(x.s.counters![key], counter);
  x.run(x.requester, "order.create", null, {
    ...x.payload,
    projectId: "p2",
    budgetId: "b1",
    po: "PO-OTHER",
    invoice: "INV-OTHER",
    allocations: [{ categoryId: "civil1", amount: 100000 }],
  });
  const o = x.s.orders.at(-1)!;
  x.lock(x.requester, o.id);
  x.run(x.requester, "request.create", null, { orderId: o.id, percent: 10 });
  assert.equal(x.s.counters!["c1:p2:payment"], 3);
  assert.match(x.s.requests.at(-1)!.number, /SSO-VR-PAY-2026-000003/);
  assert.equal(x.r.number, old);
});
test("Migration is idempotent, keeps legacy references, documents and audit, and retires the approval workflow", () => {
  const s = sampleState();
  s.version = 1;
  delete s.counters;
  delete (s.settings as Partial<Settings>).orderFormat;
  delete (s as Partial<State>).tasks;
  for (const o of s.orders) delete (o as Partial<Order>).number;
  const r = s.requests[3];
  delete (r as Partial<PaymentRequest>).currency;
  delete r.orderAmount;
  (r as { status: string }).status = "Approval 1";
  (r as PaymentRequest & { team?: string }).team = "Planning";
  s.users.push({ id: "legacy", name: "Legacy Approver", username: "legacy", email: "legacy@example.com", role: "Approver" as string as Role, team: "Purchasing", approvalLevel: 2, companies: ["c1"], active: true });
  const o = s.orders.find((x) => x.id === r.orderId)!;
  delete o.committedAt;
  const old = s.requests.map((r) => r.number),
    files = structuredClone(s.orders[0].files),
    audit = s.audit.length;
  migrateState(s, now);
  assert.deepEqual(s.requests.map((r) => r.number), old);
  assert.deepEqual(s.orders[0].files, files);
  assert.equal(r.status, "Finance");
  assert.ok(r.finalApprovedAt);
  assert.ok(o.committedAt);
  const legacy = s.users.find((u) => u.id === "legacy")!;
  assert.equal(legacy.role, "Viewer");
  assert.equal(legacy.team, undefined);
  assert.equal(legacy.approvalLevel, undefined);
  assert.equal(s.audit.length, audit + 2);
  assert.deepEqual(s.tasks, []);
  assert.equal(s.version, 3);
  const snapshot = JSON.stringify(s);
  migrateState(s, now);
  assert.equal(JSON.stringify(s), snapshot);
  assert.equal(s.orders.length, 4);
});

test("Retired approval roles cannot be assigned", () => {
  const x = setup();
  for (const role of ["Reviewer", "Approver"])
    assert.throws(() => x.run(x.admin, "user.save", null, { record: { ...x.viewer, role } }), /single role/);
  x.run(x.admin, "user.save", null, { record: { ...x.viewer, role: "Finance", team: "Purchasing", approvalLevel: 2 } });
  const u = x.s.users.find((y) => y.id === x.viewer.id)!;
  assert.equal(u.role, "Finance");
  assert.equal(u.team, undefined);
  assert.equal(u.approvalLevel, undefined);
});

test("Only Planning and Admin change project tasks; Finance reads them; progress is the share of tasks Done", () => {
  const x = setup();
  const before = projectProgress(x.s, "p1");
  assert.equal(before.total, 17);
  assert.equal(before.done, 8);
  assert.equal(before.pct, 47);
  const record = { projectId: "p1", name: "Commissioning", status: "To do", due: "2027-06-30", owner: "MEP contractor" };
  for (const u of [x.finance, x.requester, x.viewer])
    assert.throws(() => x.run(u, "task.save", null, { record }), /Only Planning or Admin/);
  assert.throws(() => x.run({ ...x.planner, groupAccess: false, companies: ["c2"] }, "task.save", null, { record }), /Only Planning or Admin/);
  assert.throws(() => x.run({ ...x.planner, active: false }, "task.save", null, { record }), /inactive/);
  assert.throws(() => x.run(x.planner, "task.save", null, { record: { ...record, name: " " } }), /Task name/);
  assert.throws(() => x.run(x.planner, "task.save", null, { record: { ...record, status: "Blocked" } }), /status/);
  assert.throws(() => x.run(x.planner, "task.save", null, { record: { ...record, due: "30/06/2027" } }), /due date/);
  assert.throws(() => x.run(x.planner, "task.save", null, { record: { ...record, projectId: "nope" } }), /valid project/);
  x.run(x.planner, "task.save", null, { record });
  const t = x.s.tasks.at(-1)!;
  assert.equal(t.companyId, "c1");
  assert.equal(t.createdBy, x.planner.id);
  assert.equal(x.s.audit.at(-1)!.action, "task.save");
  assert.equal(x.s.audit.at(-1)!.entity, t.id);
  assert.equal(projectProgress(x.s, "p1").pct, 44);
  x.run(x.admin, "task.save", null, { record: { ...t, status: "Done", projectId: "p2" } });
  const saved = x.s.tasks.find((y) => y.id === t.id)!;
  assert.equal(saved.projectId, "p1", "a task cannot move project");
  assert.ok(saved.completedAt);
  assert.equal(projectProgress(x.s, "p1").pct, 50);
  x.run(x.planner, "task.save", null, { record: { ...saved, status: "In progress" } });
  assert.equal(x.s.tasks.find((y) => y.id === t.id)!.completedAt, undefined);
  assert.throws(() => x.run(x.finance, "task.delete", t.id), /Only Planning or Admin/);
  x.run(x.planner, "task.delete", t.id);
  assert.ok(!x.s.tasks.some((y) => y.id === t.id));
  assert.equal(x.s.audit.at(-1)!.action, "task.delete");
  assert.equal(projectProgress(x.s, "p1").pct, 47);
  assert.equal(projectProgress(x.s, "missing").pct, null);
  assert.equal(projectProgress(x.s, "p1", Date.parse("2027-03-01T00:00:00Z")).overdue, 5);
  // Tasks follow company visibility.
  const scoped = visibleState(x.s, { ...x.viewer, groupAccess: false, companies: ["c2"] });
  assert.ok(scoped.tasks.length > 0 && scoped.tasks.every((t) => t.companyId === "c2"));
});

test('Held cross-currency requests remain visible in currency stats and never overlap Outstanding through document collection, release and payment', () => {
  const x = setup();
  returnToDraft(x);
  x.run(x.requester, 'request.edit', x.r.id, {currency:'MVR',percent:30});
  x.run(x.requester, 'request.submit', x.r.id);
  approve(x);
  x.lock(x.finance, x.r.id);
  x.run(x.finance, 'request.hold', x.r.id, {reason:'Bank confirmation'});
  const reconcile = (expected: number[]) => {
    const k = kpis(x.s);
    assert.deepEqual([k.paid,k.outstanding,k.hold,k.balance],expected);
    assert.equal(k.utilized,money(k.paid+k.outstanding+k.hold+k.balance));
  };
  reconcile([0,0,30000,70000]);
  let cur=currencyStats(x.s).find(c=>c.currency==='MVR')!;
  assert.ok(cur);
  assert.equal(cur.outstanding,0);
  assert.equal(cur.hold,462600);
  x.run(x.finance,'request.documents',x.r.id,{reason:'Bank letter'});
  reconcile([0,0,30000,70000]);
  assert.equal(currencyStats(x.s).find(c=>c.currency==='MVR')!.hold,462600);
  x.run(x.finance,'unlock',x.r.id);
  x.lock(x.requester,x.r.id);
  x.run(x.requester,'request.support',x.r.id,{files:x.payload.files});
  reconcile([0,0,30000,70000]);
  x.run(x.requester,'unlock',x.r.id);
  x.lock(x.finance,x.r.id);
  x.run(x.finance,'request.resume',x.r.id);
  reconcile([0,30000,0,70000]);
  cur=currencyStats(x.s).find(c=>c.currency==='MVR')!;
  assert.equal(cur.outstanding,462600);
  assert.equal(cur.hold,0);
  x.run(x.finance,'request.pay',x.r.id,{paymentDate:'2026-10-14',paymentType:'Transfer',files:x.payload.files});
  reconcile([30000,0,0,70000]);
  cur=currencyStats(x.s).find(c=>c.currency==='MVR')!;
  assert.equal(cur.paid,462600);
  assert.equal(cur.outstanding,0);
  assert.equal(cur.hold,0);
});

test("KPI trend is a year-to-date monthly series rebuilt from commitment dates and budget revisions", () => {
  const s = sampleState();
  const at = Date.parse("2026-11-05T12:00:00Z");
  const trend = kpiTrend(s, "", "", { now: at });
  const k = kpis(s);
  assert.equal(trend.budget[0].start, Date.UTC(2026, 0, 1));
  assert.equal(trend.budget.at(-1)!.end, at);
  for (const key of ["budget", "utilized", "available"] as const) {
    assert.equal(trend[key].length, 11);
    assert.equal(trend[key].at(-1)!.close, k[key]);
    trend[key].forEach((c) => assert.ok(c.low <= Math.min(c.open, c.close) && c.high >= Math.max(c.open, c.close)));
  }
  // Commitments only ever add to utilized and take from available.
  trend.utilized.forEach((c) => assert.ok(c.close >= c.open));
  trend.available.forEach((c, i) => assert.equal(c.close, money(trend.budget[i].close - trend.utilized[i].close)));
  assert.equal(trend.utilized[0].open, 0);
  // A budget revision appears in the month it was recorded, at the previous value before it.
  const b = s.budgets[0];
  const before = budgetAmount(b);
  b.revisions = [{ at: "2026-10-28T09:00:00Z", currency: b.currency, rate: b.rate, categories: b.categories.map((c) => ({ ...c, amount: c.amount / 2 })) }] as Budget["revisions"];
  const revised = kpiTrend(s, b.companyId, b.projectId, { now: at });
  const month = revised.budget[9];
  assert.equal(month.start, Date.UTC(2026, 9, 1));
  assert.equal(month.open, money(before / 2));
  assert.equal(month.close, before);
  // The October commitments appear in the October candle.
  assert.ok(trend.utilized[9].close > trend.utilized[9].open);
  assert.equal(revised.budget[0].open, money(before / 2));
  assert.ok(revised.budget.filter((c) => c.close > c.open).length === 1);
});

test("KPI trends over the demo's year of history end at the current figures for every tile", () => {
  const s = sampleState({ history: true });
  const at = Date.parse("2026-11-05T12:00:00Z");
  for (const [company, project] of [["", ""], ["c1", ""], ["c2", "p3"], ["c3", "p4"]]) {
    const trend = kpiTrend(s, company, project, { now: at });
    const k = kpis(s, company, project);
    for (const key of ["budget", "utilized", "available", "paid", "outstanding", "hold", "balance"] as const) {
      assert.equal(trend[key].at(-1)!.close, k[key], company + project + " " + key);
    }
  }
  const all = kpiTrend(s, "", "", { now: at });
  assert.ok(all.budget.some((c) => c.close > c.open) && all.budget.some((c) => c.close < c.open));
  assert.ok(all.paid.every((c) => c.close >= c.open));
  assert.ok(all.hold.some((c) => c.close < c.open), "a released hold appears as a fall");
});
test("A budget filter narrows the figures, the trend and the currency summary to one budget and its orders", () => {
  const s = sampleState({ history: true });
  const at = Date.parse("2026-11-05T12:00:00Z");
  const project = kpis(s, "c1", "p1");
  // A second budget in the same project, with no orders charged to it.
  s.budgets.push({ id: "b9", name: "Landscaping", date: "2026-03-01", companyId: "c1", projectId: "p1", currency: "USD", rate: 1,
    categories: [{ id: "land9", name: "Landscaping", amount: 25000 }], revisions: [] } as Budget);
  const main = kpis(s, "c1", "p1", "b0"), extra = kpis(s, "c1", "p1", "b9"), both = kpis(s, "c1", "p1");
  assert.equal(main.budget, project.budget);
  assert.equal(main.utilized, project.utilized);
  assert.equal(main.paid, project.paid);
  assert.deepEqual([extra.budget, extra.utilized, extra.paid, extra.available], [25000, 0, 0, 25000]);
  assert.equal(both.budget, money(project.budget + 25000));
  // A budget id outside the company or project gives nothing.
  assert.equal(kpis(s, "c2", "", "b9").budget, 0);
  for (const [id, k] of [["b0", main], ["b9", extra]] as const) {
    const trend = kpiTrend(s, "", "", { now: at, budgetId: id });
    for (const key of ["budget", "utilized", "available", "paid", "outstanding", "hold", "balance"] as const) {
      assert.equal(trend[key].at(-1)!.close, k[key], id + " " + key);
    }
  }
  // The new budget counts from its budget date.
  const trend = kpiTrend(s, "", "", { now: at, budgetId: "b9" });
  assert.equal(trend.budget[1].close, 0);
  assert.equal(trend.budget[1].high, 0);
  assert.equal(trend.budget[2].close, 25000);
  assert.deepEqual(currencyStats(s, "", "", "b9").map((c) => [c.currency, c.budget, c.utilized]), [["USD", 25000, 0]]);
});
test("Budgets, revisions and added funds each carry a posting date, in order and no later than today", () => {
  const x = setup();
  const record = { name: "Dated works", companyId: "c1", projectId: "p1", currency: "USD", categories: [{ id: "k1", name: "Works", amount: 10 }] };
  const save = (rec: object, data: object = {}) => x.run(x.admin, "master.save", null, { kind: "budgets", record: rec, ...data });
  assert.throws(() => save(record), /valid budget date no later than today/);
  assert.throws(() => save({ ...record, date: "2026-10-15" }), /valid budget date no later than today/);
  assert.throws(() => save({ ...record, date: "14/10/2026" }), /valid budget date/);
  save({ ...record, date: " 2026-09-01 " });
  assert.equal(x.s.budgets.at(-1)!.date, "2026-09-01");
  // A revision needs its own posting date: not before the budget date or an earlier revision.
  const b = structuredClone(x.s.budgets[0]);
  b.categories[0].amount = 1000000;
  assert.throws(() => save(b, { reason: "Variation" }), /valid revision date no later than today/);
  assert.throws(() => save(b, { reason: "Variation", date: "2026-10-15" }), /valid revision date no later than today/);
  assert.throws(() => save(b, { reason: "Variation", date: "2025-12-31" }), /cannot be dated before the budget date/);
  save(b, { reason: "Variation", date: "2026-06-30" });
  const rev = x.s.budgets[0].revisions.at(-1)!;
  assert.deepEqual([rev.date, rev.budgetDate, rev.at], ["2026-06-30", "2026-01-01", new Date(now).toISOString()]);
  assert.throws(() => save(b, { reason: "Earlier variation", date: "2026-05-01" }), /before an earlier revision/);
  assert.throws(() => save({ ...b, date: "2026-07-01" }, { reason: "Later approval", date: "2026-08-01" }), /before the budget date/);
  // Funds added to an open budget are dated the same way.
  save({ ...b, type: "Open" }, { reason: "Open budget", date: "2026-07-01" });
  const add = (id: string, date?: string) => x.run(x.finance, "budget.addFunds", id, { reason: "Top-up", date, categories: [{ id: "civil0", amount: 100 }] });
  assert.throws(() => add("b0"), /valid date no later than today/);
  assert.throws(() => add("b0", "2026-10-15"), /valid date no later than today/);
  assert.throws(() => add("b0", "2026-06-01"), /before an earlier revision/);
  add("b0", "2026-08-01");
  assert.equal(x.s.budgets[0].revisions.at(-1)!.date, "2026-08-01");
  const dated = x.s.budgets.at(-1)!;
  save({ ...structuredClone(dated), type: "Open" }, { reason: "Open budget", date: "2026-09-01" });
  assert.throws(() => x.run(x.admin, "budget.addFunds", dated.id, { reason: "Top-up", date: "2026-08-31", categories: [{ id: "k1", amount: 5 }] }), /before the budget date/);
});
test("KPI trend follows posting dates, not the day records were entered", () => {
  const x = setup();
  const before = budgetAmount(x.s.budgets[0]);
  // Entered today (14 October), posted in March, paid in May.
  x.run(x.requester, "order.create", null, { ...x.payload, po: "PO-2", invoice: "INV-2" });
  const o2 = x.s.orders.at(-1)!;
  x.lock(x.requester, o2.id);
  x.run(x.requester, "request.create", null, { orderId: o2.id, percent: 50, date: "2026-03-10" });
  const r2 = x.s.requests.at(-1)!;
  x.lock(x.finance, r2.id);
  x.run(x.finance, "request.pay", r2.id, { paymentDate: "2026-05-20", paymentType: "Transfer" });
  // A revision entered today, posted in April; a new budget entered today, posted in June.
  const b = structuredClone(x.s.budgets[0]);
  b.categories[0].amount += 100000;
  x.run(x.admin, "master.save", null, { kind: "budgets", record: b, reason: "Variation", date: "2026-04-15" });
  x.run(x.admin, "master.save", null, { kind: "budgets", record: { name: "Annex", companyId: "c1", projectId: "p1", currency: "USD", date: "2026-06-01", categories: [{ id: "k1", name: "Works", amount: 5000 }] } });
  const trend = kpiTrend(x.s, "c1", "p1", { now });
  const close = (key: "budget" | "utilized" | "paid" | "outstanding", month: number) => trend[key][month].close;
  assert.deepEqual([close("utilized", 1), close("utilized", 2), close("utilized", 9)], [0, 100000, 200000]);
  assert.deepEqual([close("outstanding", 2), close("paid", 2), close("outstanding", 4), close("paid", 4)], [50000, 0, 0, 50000]);
  assert.deepEqual([close("outstanding", 9), close("paid", 9)], [30000, 50000]);
  assert.deepEqual([trend.budget[0].open, close("budget", 2), close("budget", 3), close("budget", 4), close("budget", 5)],
    [before, before, before + 100000, before + 100000, before + 105000]);
  const k = kpis(x.s, "c1", "p1");
  for (const key of ["budget", "utilized", "available", "paid", "outstanding", "hold", "balance"] as const) assert.equal(trend[key].at(-1)!.close, k[key], key);
  // A request dated after today counts today, so the last value is still the current figure.
  x.run(x.requester, "request.create", null, { orderId: o2.id, percent: 10, date: "2026-12-01" });
  const later = kpiTrend(x.s, "c1", "p1", { now });
  assert.equal(later.outstanding.at(-1)!.close, kpis(x.s, "c1", "p1").outstanding);
  assert.equal(later.outstanding[8].close, 0);
});
test("Supporting PDFs are optional for requests, amendments and payment; requested documents still need one", () => {
  const x = setup();
  x.run(x.requester, "order.create", null, { ...x.payload, po: "PO-2", invoice: "INV-2", files: undefined });
  const o2 = x.s.orders.at(-1)!;
  assert.deepEqual(o2.files, []);
  x.lock(x.requester, o2.id);
  x.run(x.requester, "order.amend", o2.id, { ...x.payload, po: "PO-2", invoice: "INV-2", files: [], reason: "Clarify scope" });
  assert.deepEqual(o2.amendment!.data.files, []);
  x.run(x.requester, "request.create", null, { orderId: o2.id, percent: 10, date: "2026-10-14" });
  const r2 = x.s.requests.at(-1)!;
  assert.equal(r2.status, "Finance");
  x.lock(x.finance, r2.id);
  x.run(x.finance, "request.documents", r2.id, { reason: "Signed delivery note" });
  x.run(x.finance, "unlock", r2.id);
  x.lock(x.requester, r2.id);
  assert.throws(() => x.run(x.requester, "request.support", r2.id, { files: [] }), /Attach supporting PDFs/);
  x.run(x.requester, "request.support", r2.id, { files: x.payload.files });
  assert.equal(r2.status, "Finance");
  x.run(x.requester, "unlock", r2.id);
  x.lock(x.finance, r2.id);
  x.run(x.finance, "request.pay", r2.id, { paymentDate: "2026-10-14", paymentType: "Cheque" });
  assert.equal(r2.status, "Paid");
});
test("Only Admin deletes a payment request; it leaves every total, list and check until Admin restores it", () => {
  const x = setup();
  approve(x);
  x.lock(x.finance, x.r.id);
  x.run(x.finance, "request.pay", x.r.id, { paymentDate: "2026-10-14", paymentType: "Transfer" });
  assert.equal(kpis(x.s).paid, 30000);
  assert.throws(() => x.run(x.finance, "request.delete", x.r.id, { reason: "Duplicate" }), /Only Admin/);
  x.run(x.finance, "unlock", x.r.id);
  assert.throws(() => x.run(x.admin, "request.delete", x.r.id, { reason: "Duplicate" }), /lock/);
  x.lock(x.admin, x.r.id);
  assert.throws(() => x.run(x.admin, "request.delete", x.r.id, {}), /Reason/);
  x.run(x.admin, "request.delete", x.r.id, { reason: "Duplicate entry" });
  // The record is kept as it was, but counts nowhere.
  assert.equal(x.r.status, "Paid");
  assert.equal(x.r.deleted!.reason, "Duplicate entry");
  assert.equal(x.s.locks[x.r.id], undefined);
  const k = kpis(x.s);
  assert.equal(k.paid, 0);
  assert.equal(k.utilized, 100000);
  assert.equal(k.balance, 100000);
  assert.equal(kpiTrend(x.s, "", "", { now }).paid.at(-1)!.close, 0);
  assert.equal(remainingToRequest(x.s, x.o), 100000);
  assert.equal(currencyStats(x.s).find((c) => c.currency === "USD")!.paid, 0);
  // Hidden from everyone's lists; only Admin receives it, separately and without PDF contents.
  const fin = visibleState(x.s, x.finance);
  assert.equal(fin.requests.some((r) => r.id === x.r.id), false);
  assert.equal(fin.deletedRequests, undefined);
  const adm = visibleState(x.s, x.admin);
  assert.equal(adm.requests.some((r) => r.id === x.r.id), false);
  assert.deepEqual(adm.deletedRequests!.map((r) => r.id), [x.r.id]);
  // Nobody acts on a deleted record; only Admin opens it, to review.
  assert.throws(() => x.lock(x.finance, x.r.id), /not available/);
  x.lock(x.admin, x.r.id);
  assert.throws(() => x.run(x.admin, "request.remark", x.r.id, { reason: "x" }), /deleted/);
  assert.throws(() => x.run(x.finance, "request.restore", x.r.id), /Only Admin/);
  x.run(x.admin, "request.restore", x.r.id);
  assert.equal(x.r.deleted, undefined);
  assert.equal(x.r.status, "Paid");
  assert.equal(kpis(x.s).paid, 30000);
  assert.equal(x.r.deletionHistory!.length, 1);
  assert.equal(x.r.deletionHistory![0].reason, "Duplicate entry");
  assert.ok(x.r.deletionHistory![0].restoredAt);
  assert.deepEqual(x.s.audit.filter((a) => /\.(delete|restore)$/.test(a.action)).map((a) => a.action), ["request.delete", "request.restore"]);
  // Restoring cannot overdraw the order: balance used while it was deleted blocks it.
  x.run(x.admin, "request.delete", x.r.id, { reason: "Entered twice" });
  x.run(x.requester, "request.create", null, { orderId: x.o.id, percent: 80, date: "2026-10-14" });
  assert.throws(() => x.run(x.admin, "request.restore", x.r.id), /exceed/);
});
test("A request with processed payment requests cannot be deleted; its drafts go and come back with it", () => {
  const x = setup();
  // x.r goes back to the requester as a draft; r2 stays with Finance, so it counts as processed.
  returnToDraft(x);
  x.run(x.requester, "request.create", null, { orderId: x.o.id, percent: 20, date: "2026-10-14" });
  const r2 = x.s.requests.at(-1)!;
  for (const id of [r2.id, x.r.id, x.o.id]) x.run(x.requester, "unlock", id);
  x.lock(x.admin, x.o.id);
  assert.throws(() => x.run(x.admin, "order.delete", x.o.id, { reason: "Wrong project" }), new RegExp(`processed payment requests first: ${r2.number}`));
  x.lock(x.admin, r2.id);
  x.run(x.admin, "request.delete", r2.id, { reason: "Wrong project" });
  x.run(x.admin, "order.delete", x.o.id, { reason: "Wrong project" });
  assert.ok(x.o.deleted);
  assert.equal(x.r.deleted!.withOrder, x.o.id);
  assert.equal(x.r.deleted!.id, x.o.deleted.id);
  assert.notEqual(r2.deleted!.id, x.o.deleted.id);
  const k = kpis(x.s);
  assert.equal(k.utilized, 0);
  assert.equal(k.outstanding, 0);
  assert.equal(kpiTrend(x.s, "", "", { now }).utilized.at(-1)!.close, 0);
  const adm = visibleState(x.s, x.admin);
  assert.equal(adm.orders.some((o) => o.id === x.o.id), false);
  assert.equal(adm.deletedOrders!.length, 1);
  assert.equal(adm.deletedRequests!.length, 2);
  assert.equal(adm.deletedOrders![0].files[0].data, undefined);
  // Admin can still open its documents for review; nobody can add to it.
  x.lock(x.admin, x.o.id);
  assert.equal(supportingFile(x.s, x.admin, { id: x.o.id, kind: "order", index: 0 }, now).name, "support.pdf");
  x.run(x.admin, "unlock", x.o.id);
  assert.throws(() => x.lock(x.requester, x.o.id), /not available/);
  // Its PO is free while it is deleted, which blocks restoring until the conflict is gone.
  x.run(x.requester, "order.create", null, { ...x.payload, invoice: "INV-9" });
  const dup = x.s.orders.at(-1)!;
  assert.throws(() => x.run(x.admin, "order.restore", x.o.id), /now uses PO PO-1/);
  x.lock(x.admin, dup.id);
  x.run(x.admin, "order.delete", dup.id, { reason: "Duplicate" });
  // A payment request deleted on its own waits for its request to be restored first.
  assert.throws(() => x.run(x.admin, "request.restore", r2.id), /main request first/);
  x.run(x.admin, "order.restore", x.o.id);
  assert.equal(x.o.deleted, undefined);
  assert.equal(x.r.deleted, undefined);
  assert.ok(r2.deleted);
  assert.equal(kpis(x.s).utilized, 100000);
  x.run(x.admin, "request.restore", r2.id);
  assert.equal(kpis(x.s).outstanding, 20000);
  assert.equal(remainingToRequest(x.s, x.o), 50000);
});

test("Requester is combined into Finance: migration moves those users to Finance with an audit entry", () => {
  const s = sampleState();
  const before = s.audit.length;
  s.users.push({ id: "oldreq", name: "Old Requester", username: "oldreq", email: "oldreq@example.test", role: "Requester" as string as Role, companies: ["c1"], active: true });
  migrateState(s, now);
  assert.equal(s.users.find((u) => u.id === "oldreq")!.role, "Finance");
  const entry = s.audit.slice(before).find((a) => a.action === "user.migrated" && a.entity === "oldreq")!;
  assert.match(entry.detail, /oldreq: Requester role combined into Finance/);
  migrateState(s, now);
  assert.equal(s.audit.filter((a) => a.entity === "oldreq").length, 1, "migration runs once");
  const x = setup();
  assert.throws(() => x.run(x.admin, "user.save", null, { record: { ...x.viewer, role: "Requester" } }), /single role/);
  x.run(x.admin, "user.save", null, { record: { ...x.viewer, role: "Planning" } });
  assert.equal(x.s.users.find((u) => u.id === x.viewer.id)!.role, "Planning");
});

test("Planning sees projects and tasks only, and cannot raise requests or touch financial records", () => {
  const x = setup();
  const v = visibleState(x.s, x.planner);
  assert.ok(v.projects.length > 0 && v.tasks.length > 0);
  for (const k of ["budgets", "orders", "requests", "suppliers"] as const) assert.deepEqual(v[k], [], k);
  assert.deepEqual(v.locks, {});
  x.run(x.planner, "task.save", null, { record: { projectId: "p1", name: "Snagging", status: "To do" } });
  const seen = visibleState(x.s, x.planner).audit;
  assert.ok(seen.length > 0 && seen.every((a) => a.action.startsWith("task.")));
  assert.ok(visibleState(x.s, x.finance).audit.some((a) => a.action === "order.create"));
  assert.throws(() => x.run(x.planner, "order.create", null, x.payload), /Finance or Admin role required/);
  assert.throws(() => x.run(x.planner, "master.save", null, { kind: "companies", record: { name: "X", code: "XX" } }), /Finance or Admin/);
  x.run(x.requester, "unlock", x.r.id);
  assert.throws(() => x.run(x.planner, "lock", x.r.id), /Record not available/);
  assert.throws(() => supportingFile(x.s, x.planner, { id: x.o.id, kind: "order" }, now), /Record not available/);
});

test("Finance receives only the audit entries of its companies' records; Admin receives the whole audit trail", () => {
  const x = setup();
  x.run(x.admin, "master.save", null, { kind: "suppliers", record: { name: "Audited Supplier", email: "" } });
  assert.ok(x.s.audit.some((a) => !a.companyId));
  const seen = visibleState(x.s, x.finance).audit;
  assert.ok(seen.length && seen.every((a) => a.companyId));
  assert.equal(visibleState(x.s, x.admin).audit.length, x.s.audit.length);
});
