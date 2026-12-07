# Approved workflow — first review release

**Revision 2 (November 2026) supersedes everything below where they differ.** The Purchasing and Planning teams and every approval stage are removed: a submitted payment request goes straight to Finance. Roles are Requester, Finance, Viewer and Admin. Finance has full operational access except User Manager and Settings: it maintains companies, projects, approved budgets (with revisions), suppliers and currencies, imports records, raises orders and payment requests, approves amendments, rejects orders, releases locks and deletes recorded payments. Nobody acts on a request or amendment they raised themselves, so a Finance user's own request is processed by another Finance user or Admin. Projects carry tasks (name, status To do / In progress / Done, optional owner and due date); a project's progress is the share of its tasks that are Done, and only Finance and Admin change tasks. The Projects page lists projects with their progress; each project page shows that project's budget, payments, progress, tasks, breakdowns and activity. Existing data migrates once: requests and amendments waiting at Reviewer, Approval 1 or Approval 2 move to Finance (committing their order if needed), Reviewer and Approver accounts become Viewer, and each change is audited.

**Revision 3 (November 2026) supersedes everything below where they differ.** Supporting PDFs are optional when creating or amending a request, importing requests and recording a payment; answering Finance's request for additional documents still needs at least one PDF. Only Admin can delete a request or a payment request, with a mandatory reason, from its record view. A payment request can be deleted whatever its status, including Paid. A request can be deleted only when none of its payment requests has been processed: its draft payment requests are deleted with it, and every other payment request must be deleted first. A deleted record keeps all its details, history, payment and documents, but counts nowhere: it leaves every list and queue, the dashboard and its trends, balances, budget usage, currency figures and duplicate checks, and nobody can act on it. The Admin-only Deleted page lists the deleted records and the log of every deletion and restoration; Admin reviews a record there, including its documents, and can restore it to exactly the status it had. A request is restored with the drafts deleted with it; a payment request deleted on its own is restored after its request. Restoring is refused when its PO or invoice was reused in the meantime, when it would exceed the order balance, or when its request was rejected after it was deleted. Each deletion and restoration is audited.

**Revision 4 (November 2026) supersedes everything below where they differ.** A payment request goes straight to Finance when it is created, whether on its own, with a new request or by import: there is no Draft stage and no separate Submit to Finance step. Creating it has the effect submitting had: it is with Finance, and the first payment request of an order commits the whole order to its budget. A Draft now arises only when Finance returns a payment request; the requester corrects it and submits it to Finance again. Existing drafts saved before this revision are submitted the same way. Because every payment request is with Finance from the start, Admin deletes a request's payment requests before the request itself unless they are returned drafts.

**Revision 5 (17 November 2026) supersedes everything below where they differ.**

- **Roles:** Finance, Planning, Viewer and Admin.
- **Requester combined into Finance:** a Finance user raises orders and payment requests and also processes them. The separation of duties stays: nobody acts on a request or amendment they raised themselves, so another Finance user or Admin processes it. Existing Requester accounts become Finance automatically on the next load, with an audit entry for each.
- **Planning** works on project tasks only:
  - Only Planning and Admin add, edit and delete tasks. Finance and Viewer read them.
  - Planning opens only the Projects list and project pages, which show progress and tasks without budget figures.
  - The server sends Planning no budgets, orders, payment requests, suppliers or record locks, and only task entries from the audit log.
  - Planning cannot lock a request or download its documents.
- **Corrections:** correcting a returned (draft) payment request sends it back to Finance in the same step; there is no separate Submit step.
- **Balance to request:** the tab shows each order's Balance Amount (still to be requested, in the order's currency) next to its Total Amount.
- **Budgets page:**
  - It lists every approved budget in the selected company scope, with its Approved Budget, Budget Utilized, Available Budget and share utilized in USD, and each category's approved, utilized and available amounts.
  - Admin can add and revise budgets from it, using the Master Data budget form (Finance could too until Revision 6).
  - The Dashboard shortcuts link to it.

**Revision 6 (24 November 2026) supersedes everything below where they differ.**

- **Admin processes any request:** Admin may hold, release, pay, reject, return and ask for documents on any payment request, and approve any amendment, including ones it raised or imported itself. The separation of duties stays for Finance: a Finance user never processes a request or amendment they raised.
- **Finance and master data:** Finance opens Master Data for Suppliers only, and adds, edits and imports suppliers. Companies, projects, approved budgets (and their revisions) and currencies are Admin's alone; Finance does not see them in Master Data, and the Budgets and Projects pages offer no add, revise or edit actions to Finance. The server refuses any other master data change or import from Finance.
- **Audit trail:** only Admin opens the Audit Log. The server sends Finance, like Viewer, only the audit entries of records in its companies, which feed Recent activity on the Dashboard and project pages; entries without a company (master data, users, settings, imports, sign-ins) go to Admin only.
- **Payment updates by import:** each payment request's system-generated reference (its number, for example `FLR-VU-PAY-000001`) identifies it for a payment update import (see [IMPORTS.md](IMPORTS.md)):
  - Finance and Admin download a template already listing the payment requests they can process (with Finance or On Hold), with read-only context, and fill in New status (Paid, On Hold or Rejected) on the rows to change.
  - Paid needs a payment type and a payment date no later than today, and releases a hold first; On Hold and Rejected need a remark as the reason.
  - Each row becomes the same actions taken one by one (release, remark, pay, hold or reject) with their usual checks, locks and audit entries, and the whole file is refused if any row fails.

**Revision 7 (December 2026) supersedes everything below where they differ.**

- **Budget types:** every budget is **Closed** or **Open**.
  - Admin chooses the type when adding a budget and can change it when revising one (with the usual revision reason).
  - A budget saved before this revision, or imported, is Closed.
  - Each revision keeps the type the budget had before it.
- **Closed** budgets follow the existing workflow: a fixed approved budget that only Admin revises; an order that takes a category past its approved amount shows the overrun warning.
- **Open** budgets have no spending limit:
  - Orders against them never show an overrun warning.
  - The Budgets page shows no over-budget flag for them.
  - Their approved amount is the total of the funds added so far, labelled Funds Added; Available Budget may go below zero.
- **Adding funds:** Finance and Admin with access to the budget's company can add funds to an open budget at any time from the Budgets page (`budget.addFunds`).
  - They can add an amount to any existing categories and add new categories, in the budget currency, with a mandatory note.
  - Amounts must be above zero; funds can only be added, never reduced (a reduction is an Admin revision).
  - The budget as it was before is kept as a revision listing what was added (`added`), so earlier amounts, history and dashboard trends stay intact.
  - Each addition is audited as `budget.addFunds` with the budget, the total added and the note.
  - The server refuses funds for a closed budget, from other roles, or for a budget outside the user's companies.
- Dashboard totals count an open budget's funds like any approved budget.

**Revision 8 (December 2026) supersedes everything below where they differ.**

- **No demo:** the browser-only demo workspace and its role switching are removed. Only users an Admin has added can sign in (with Microsoft, or from the ERP) and see how the portal works; there is no other way in.
- Sample data and a demo user that an earlier version left in a browser are deleted from its storage when the portal next opens.
- The fictional sample workspace remains only as a fixture for the automated tests.
- **Sign-in page:**
  - The whole page is the portal's main green.
  - On the left (hidden on phones), only the message "Every commitment. Every payment. One clear picture of every project.", with "project." shown as if selected
  - On the right, a small white card: the Sun Siyam Project Monitoring logo centred at its top, then, aligned left, "Welcome back" and one line "Sign in to your project workspace with your Sun Siyam Microsoft account.", any sign-in notice, and the Sign in with Microsoft button, which carries the Microsoft logo in one colour.
  - The page has no appearance button and always shows the light appearance; the appearance the user chose still applies once signed in.

**Revision 9 (December 2026) supersedes everything below where they differ.**

- **Deleting budget categories:** when Admin revises an approved budget (Master Data budget form, with the usual revision reason), a category and its approved amount can be deleted.
  - A category cannot be deleted while any request refers to it: in its allocations or in any of its amendments (pending, approved or refused), whatever the request's status. The form shows which requests use it, and the server refuses the revision naming one of them.
  - A category that only deleted requests refer to can be deleted. Those requests can then no longer be restored from the Deleted page: Restore is unavailable there with the deleted category named, and the server refuses `order.restore`. A payment request deleted on its own under such a request stays deleted, as it is restored only after its request.
  - The budget as it was before keeps the deleted categories in its revision history, so earlier amounts, dashboard trends and the category names shown on deleted requests stay intact.
  - The audit entry of the revision lists the deleted categories.
  - A budget keeps at least one category.

**Revision 10 (December 2026) supersedes everything below where they differ.**

- **Posting dates:** every figure on the dashboard trends follows the date a record is posted, not the day it was entered.
  - **Budget date:** each approved budget has a budget date, the posting date of its approval. Admin enters it when adding a budget (in the Master Data budget form or the Budget date column of a budget import, DD/MM/YYYY). It is required whenever a budget is saved, so a budget saved before this revision gets one at its next revision.
  - **Revision date:** each revision has its own posting date, entered with its reason. Funds added to an open budget have one too, entered with the note.
  - Dates are no later than today. A revision or addition of funds is not dated before the budget date or before an earlier dated revision, and the budget date is not after any dated revision. The server refuses anything else.
  - The revision keeps when it was saved (`at`), its posting date (`date`) and the budget date before it (`budgetDate`). The Budgets page and budget history show both dates.
- **Trends:**
  - A budget counts from its budget date, and each revision or addition of funds from its posting date. A budget without a budget date counts from 1 January, and a revision without a posting date from when it was saved.
  - An order counts as utilized from the earliest request date of its payment requests sent to Finance, or from its commitment time when none has a date.
  - A payment request counts from its request date and as paid from its payment date. A payment dated before its request counts as requested on the payment date.
  - Holds, releases and rejections have no posting date and count from when they were recorded.
  - A date after today counts today, so the last value still equals the figure shown. A month's value is taken just before the next month starts, so a posting dated the 1st falls in its own month.
- **Budget filter:** the Dashboard has a Budget filter beside the Project filter (blank option "All budgets").
  - It lists the budgets of the chosen project, or of every project in scope with each budget named "Budget · Project".
  - Choosing a budget also selects its project. Choosing another project, all projects or another company clears it.
  - While a budget is chosen, every Dashboard figure, trend, breakdown and the activity list counts only that budget and the orders charged to it, as does Export summary (one row, named "Project · Budget").

The approved first-review contract is documented in [REVIEW-1.md](REVIEW-1.md). It supersedes the earlier testing-release rules below where they differ, including Planning approvals, financial calculations, amendments, payment deletion, numbering and currencies.

## Temporary Admin data population access

For the current data population period, Admin may also create orders and draft payment requests, import orders/payments, edit and submit drafts, propose parent amendments and supply requested documents within assigned company access. Admin selects Planning or Purchasing for new orders (and for each order-import batch); the team stays fixed after numbering. Master data and user creation remain Admin capabilities.

Admin additions to an existing order preserve its original requester; `createdBy` and the audit trail identify the actual creator. These data-entry permissions do not grant Reviewer, Approver or Finance payment-processing actions. Each payment and amendment still follows the complete team approval route, and locks, duplicate checks, reservations, documents, references and prior history remain enforced. This exception supersedes requester-only data-entry restrictions below and in REVIEW-1.md until explicitly withdrawn.

# Approved workflow — testing release 0.1

## Repository and scope

Only `Sunsiyam-Resorts/project-monitoring` may be used, plus the ERP repository `Sunsiyam-Resorts/rene-next` for the ERP single sign-on link only. No other repository, including Test1, may be accessed or changed. GitHub is the source repository; the portal is self-hosted in Docker on the internal server at 192.168.135.39 and served at https://project.ssrsys.com (see DEPLOYMENT.md). Project progress is tracked from project tasks (Revision 2).

## Master structure

Company (also referred to as property) → Project → Approved Budget → Categories and approved amounts. Company is the portal label. Admin maintains these, shared supplier master and currencies. Budget currency is USD. Currency rates represent currency units per USD 1: USD 1, MVR 15.42. Other currencies can be added. Rates are saved with an order to keep historical reporting stable. No FX gain/loss model in this release.

## Parent and children

The main request is an order anchor and is not approved. It holds company, project, approved budget, supplier, PO number, optional invoice number, description, currency, full amount, multiple category allocations, team and optional supporting PDFs. Allocations in order currency must sum to the full amount. One parent covers one project and one budget, with multiple categories within that budget.

Each child payment request has a permanent generated number, request date, percentage of the original full amount, calculated exact amount, terms, requester, independent status, approval history, Finance remarks and its own payment evidence. No due date. The same parent information is reused for further part or balance requests. Paid + non-rejected pending requests cannot exceed the order total. Rejected requests release their reserved instalment amount.

## Approval and correction

All payment requests: Requester → Finance → Paid (Revision 2).


Every child follows the complete workflow. No approvals carry from its parent or siblings. Reviewer and approver actions require matching team, company access and approval level. Users cannot approve their own requests.

Submitting removes requester editing access. Reviewers and approvers check/approve, reject or return with a reason; they cannot edit financial details. Return goes directly to the requester and reopens that child as Draft. Resubmission restarts at Reviewer. Current approvals are cleared but all prior actions remain in review history and audit. The parent is frozen while any child is submitted or after commitment. Before commitment, if all children are Draft or Rejected, the original requester can correct parent details. Paid records are immutable through the application.

## Commitment and budget

On the first child's final approval, record the entire parent's commitment once. Subsequent approved children do not add commitment again.

Available budget = approved budget − committed order allocations.

Outstanding commitment = full commitment − paid requests.

With Finance = approved unpaid requests + requests on hold.

Not received by Finance = outstanding commitment − With Finance; includes unrequested amounts and draft/approval-stage children under committed orders.

Budget overrun produces a category warning and the instruction to inform Finance of additional approvals. It never blocks request creation or approval. Admin records approved budget revisions with a mandatory reason; earlier category amounts and revision history remain intact. Additional approval routing for overruns is not introduced.

## Duplicates

Checks run only on parents. Block same PO within same company across both Planning and Purchasing. Block same invoice under the same supplier across companies. Case and repeated whitespace are normalised. Blank advance invoice values do not trigger duplicate detection. Children can share all their parent's references.

## Finance

Company access grants visibility; Finance role grants payment processing. Any Finance user with access to that company can act. Remarks may be added before payment. On Hold needs a reason; release returns to Finance. Record exact requested amount only; require payment date and type (Cheque, Transfer, TT); separate payment supporting PDFs are optional (Revision 3). No partial settlement of a child. To split a payment, create appropriately sized child requests first.

## Access and login

Single role per user: Requester, Finance, Viewer, Admin. Users have explicit company access or full group access. Full group users can inspect all companies and projects; role still controls actions. Admin manages all configuration. Master data, User Manager and Settings are Admin-only in this release. Requesters see and create their team's requests within company access; they can edit their own drafts only. Group scope updates automatically when new companies are added.

Admin creates each user in User Manager with name, username, email, role, company access and active status; the portal has no passwords. Users sign in with **Sign in with Microsoft**: the OpenID Connect authorization code flow with PKCE against the organisation's Microsoft Entra ID tenant (single tenant), using a client secret. The browser opens `GET /api/auth/microsoft`, signs in at Microsoft and returns to `GET /api/auth/microsoft/callback`. The pending sign-in (state, nonce and PKCE verifier) is bound to the browser by the HttpOnly cookie `portal_signin` (SameSite=Lax, Path=/api/auth/microsoft, 10 minutes, Secure in production), which the callback clears. The portal verifies the ID token's signature, issuer, audience, expiry, nonce and tenant (`tid`).

Microsoft sign-in never creates users. It admits the active portal user whose email matches, case-insensitively, the Microsoft account's `email` claim or `preferred_username` (UPN). The first sign-in links the Microsoft account's object ID to that user (`microsoftId` on the user record, never sent to the browser); afterwards the account is recognised by its ID even if its user name changes, and a different Microsoft account with the same email is refused. Old `passwordHash`, `totpSecret` and `lastTotp` members are removed from a user's record at their first Microsoft sign-in. Each Microsoft sign-in is audited as "Signed in with Microsoft" with the detail "Microsoft account <user name>".

A sign-in that does not complete returns to the sign-in page with the reason: `/?signin=unavailable` (not configured, Microsoft unreachable, or the app itself rejected, e.g. an expired client secret), `/?signin=failed` (cancelled, expired or invalid) or `/?signin=not-registered` (no active portal user for that Microsoft account). Multi-factor authentication is Microsoft's responsibility: the tenant must enforce MFA for portal users (Entra Conditional Access or security defaults). A lost device or account recovery is handled through Microsoft; the portal has no passwords, authenticator codes or email reset of its own.

Sessions:
- Each session is stored in PostgreSQL (`portal_sessions`) with when it started (`created`), when the user was last active (`last_active`), when it expires and, if it ended early, why (`ended`: signed out, inactive in the browser, or sign-in details changed by an Admin; rows from before Microsoft sign-in may also say password reset). A row past its expiry with no reason ended on the server after inactivity. Ended sessions are kept for 90 days as a record of sign-ins, then removed.
- Sign out ends only that browser's session; the same user's other browsers and devices stay signed in.
- An Admin change ends all of the user's sessions only when it changes how the user signs in: a new email (which also unlinks the Microsoft account; the account with the new email is linked at its next sign-in) or deactivation. Other changes (name, username, role, company access) keep the user signed in and apply at once, because every request reads the current user record.

Inactivity sign-out:
- A user is signed out after 5 minutes of inactivity, and never while active. There is no fixed session length; the session cookie lasts until the browser is closed.
- Activity means pointer, key, wheel, touch or scroll input in any of the portal's tabs in that browser, a portal tab that stays visible on screen (so reading a record counts), or a request the user makes. A tab that is hidden (another tab selected, the window minimised or covered, or the screen locked) does not count.
- While the user is active, the browser sends a keep-alive at most once a minute, which silently renews the session on the server. The 30-second background refresh is marked `X-Portal-Background` and does not count, so it never keeps an idle session open.
- The server enforces the same rule: each session expires 5 minutes after its last activity (`store.SessionIdleMinutes`). The browser signs out at 5 minutes, ends only that browser's session (`end-session`), and the sign-in screen says why.
- A computer that sleeps longer than 5 minutes returns to the sign-in screen, even with the portal visible: time asleep is not counted as activity.

ERP single sign-on: users signed in to the ERP open the portal from the ERP sidebar. The ERP signs a 60-second, single-use HMAC-SHA256 token with the user's email; the portal matches an existing active user by email (never creates one) and starts a normal session. By decision, this path trusts the ERP sign-in completely and skips the portal's Microsoft sign-in, so its security depends on the ERP's authentication and on the shared `ERP_SSO_SECRET`. This is acceptable because ERP sign-in uses Microsoft SSO with the Microsoft Authenticator enforced; if the ERP ever allows sign-in without enforced MFA (e.g. plain email/password), require the portal's Microsoft sign-in on this path. It is disabled when that secret is not set. Each ERP sign-in is audited as "Signed in via ERP".

## Locks and audit

Opening a parent or child obtains an exclusive 10-minute lock. Another user cannot open the same record while the lock is active. Closing releases it. Expiry handles abandoned sessions; Admin can unlock and that override is audited. Separate siblings have separate locks. All mutations are serialized by PostgreSQL row-level transaction locking, including permanent sequence allocation and duplicate validation.

Audit tracks actor, timestamp, action, entity, company and relevant reason/details. Admin reads it on its own Audit Log page in the sidebar (newest first, searchable, read-only). Earlier budget revisions and request stage actions remain. The database administrator can edit storage outside the application; this is an application audit trail, not an externally sealed ledger.

## Pages and documents

Dashboard: all defined financial and workflow KPIs, company/project scope, group view, project comparisons, category balances, recent activity and export.

Dashboard trends: year-to-date, one point per calendar month (UTC) from 1 January to today; the current month runs to today, and the last value always equals the figure shown. Total Approved Budget, Budget Utilized and Available Budget share one main card with a combined chart on a zero-based scale: approved budget and utilized as lines, available as the band between them, with a legend and month labels. Paid, Outstanding Payments, On Hold and Balance Payments Pending each show a single line beside the figure. The period is given in each chart's tooltip and accessible summary, not as tile text. Trends follow the selected company and project, and are rebuilt only from dated records: order commitment dates, dated budget revisions, each payment request's final approval and payment times, and the audit trail's hold, release, payment and rejection events; Available = Approved Budget − Budget Utilized and Balance Payments Pending = Budget Utilized − all approved payment requests at each date. A budget's creation date is not recorded, so a budget counts from 1 January; an order amended after commitment counts at its current value from its commitment date; a request on hold with no recorded hold event counts as held from its latest Finance remark. No figures are estimated.

Requests: all parent and child records, My action queue and Not received by Finance; date/company/project/status filters. Date and status apply to payment lists; commitment tab is the current full position.

Master Data, User Manager, Admin Settings. Deleted (Admin only): deleted requests and payment requests, the deletion and restoration log, review and restore (Revision 3). Settings allow number format changes using {YYYY} and {SEQ}; sequence is never editable/resettable.

View Payment Request displays a printable A4 document including main details, child amount and terms, requester, current child approvals and dates, status, prior paid instalments and Finance remarks/payment details. Print/Save as PDF uses the browser.

## Initial implementation choices and limits

- Supporting PDFs are optional at parent creation and payment completion (Revision 3) and required only when Finance asks for additional documents. Combined parent supporting limit: 2 MB; each child payment PDF: 2 MB. These explicit release limits keep uploads below serverless request limits.
- PDF contents are stored in PostgreSQL for the first testing release; they are fetched only by an authorised, lock-owning user and omitted from general state responses. Move to private object storage before substantial document volume.
- Data is persisted as a JSONB workspace under one transactional lock: simple and atomic for initial testing, with limited high-volume concurrency. Normalised storage and incremental queries can be introduced after testing.
- The server is a Go backend (`backend/`) that also serves the React interface (`frontend/`). The workflow rules are implemented in Go, which enforces them, and in TypeScript (`frontend/src/domain`), which the browser uses for on-screen figures; a parity test replays recordings of the TypeScript rules against Go so the two cannot drift apart.
- No live financial data is preloaded. The automated tests use a fictional sample workspace; its names, figures, references and evidence are samples.
