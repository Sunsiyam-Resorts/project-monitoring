> **File locations (November 2026).** The interface is now a Vite + React app in `frontend/`. The files named below moved: `public/app.js`, `public/ui.js` and `public/icons.js` became React components under `frontend/src/`; `public/domain.js` and `public/demo.js` are in `frontend/src/domain/`; `public/theme.js`, `public/logo.svg`, `public/icon.svg` and `public/fonts/` are in `frontend/public/`. Since 18 November the styles are Tailwind CSS: `frontend/src/styles/globals.css` (theme tokens) and `print.css`; `style.css` and `theme.css` were removed (see the entry below). The design decisions recorded here are unchanged unless a later entry says so.

# shadcn/ui components, Tailwind CSS and Lucide icons — 18 November 2026

Every interface component is now a shadcn/ui component, customised once to the portal theme so the same look is reused everywhere. The green sidebar, dark workspace, Inter type, colours and layouts are unchanged.
- **Where things are:**
  - `frontend/src/components/ui/`: the shadcn components (Button, Badge, Card, Input, Textarea, Select, Checkbox, Tabs, Table, Dialog, Sheet, Sidebar, Dropdown Menu, Collapsible, Alert, Empty, Field, Input Group, Pagination, Chart, Sonner, Avatar, Skeleton, Spinner, Tooltip and others), each restyled to the theme.
  - `frontend/src/styles/globals.css`: the theme tokens for Light and Dark, mapped to Tailwind colours.
  - `frontend/src/components/ui.jsx` and `frontend/src/components/detail.jsx`: app compositions built only from those components, such as page headers, status badges, form fields and record-dialog sections.
- **Rule:** new UI uses a shadcn component when one exists. Missing components are added with `npx shadcn add` and restyled in `components/ui/`. Custom components are never built in its place (see `AGENTS.md`).
- **Dropdowns:** the shadcn Select replaces native selects. This fixes the New Request form, where choosing a company did not stick. In forms, the Select keeps its value in a hidden native select, so form submission and required-field checks are unchanged.
- **Charts:** rebuilt with shadcn Charts (Recharts) in the same sales-dashboard style:
  - Budget: a stacked area for utilized and available, with an approved-budget line.
  - Payments: stacked monthly bars.
  - Each chart keeps its accessible summary.
- **Icons:** Lucide throughout, one 1.75px stroke.
- **Dialogs, menus and toasts:**
  - Record dialogs use shadcn Dialog.
  - The phone navigation drawer is the Sidebar's Sheet.
  - The account menu, with Appearance and Sign out, is a Dropdown Menu.
  - Toasts use Sonner.
  - Expandable sections use Collapsible; their content stays in the page while closed.
- **Fixes along the way:**
  - The sidebar theme button changed the theme twice per click, so the theme did not change. The old document listener in `theme.js` was removed.
  - Sidebar navigation keeps focus on the chosen item. Only the phone drawer moves focus to the page title.
  - The dialog footer now sits flush at the bottom while the form scrolls.
- **Dates:** date fields stay native date inputs, styled as shadcn Inputs.

# Browser Back and Forward — 17 November 2026

Each portal page, and each project page, is now a browser history entry with its own address: `#dashboard`, `#projects`, `#project/<id>`, `#budgets`, `#requests` and so on.
- **Back and Forward:** these move between portal pages instead of leaving the portal. Going Back while a dialog is open closes the dialog (releasing its record lock) and the navigation drawer.
- **Reloads and bookmarks:** reloading or bookmarking a page reopens that page after sign-in.
- **Access:** a page the role may not open, or a project it cannot see, falls back as usual.
- **Not history entries:** dialogs, tabs and filters.
- **Signing out:** removes the page from the address.

The hash keeps addresses working without server changes; the code is in `frontend/src/lib/history.js`.

# Budgets page, Planning view and three shortcuts — 17 November 2026

- **Budgets page:** a new page in the navigation, between Projects and Requests, with its own icon.
  - One card per approved budget, largest first, within the selected company.
  - The card header gives the budget name with project and company, plus Edit / Revise for Finance and Admin.
  - Below it are four figures in USD: Approved Budget, Budget Utilized, Available Budget and the share utilized.
  - A segment bar shows utilized against approved.
  - A note gives the approval currency and rate, any overrun ("inform Finance") and the number and date of revisions.
  - The categories table shows approved, utilized, available and % utilized.
  - A search box filters by budget, project or company. Add budget opens the Master Data budget form.
- **Dashboard shortcuts:** three tiles in one row: Finance payments, Projects and Budgets. Budgets is the green call to action.
- **Balance to request:** the table adds a right-aligned Balance Amount column (bold, in the order's currency) after Total Amount.
- **Planning:**
  - The navigation shows only Projects.
  - Project cards drop the available amount.
  - The project page shows the tasks card beside a side column with the progress card and task activity; there is no budget, payment or request card.

# Charts in the sales dashboard style — 17 November 2026

The charts follow the Sun Siyam sales dashboard (sales.ssrsys.com/demo), at the user's request, and replace a short-lived dense-bar version. The figures, their definitions and the accessible summaries are unchanged.

- **Drawing:** SVG at the plot's real pixel size, so lines and text are crisp.
  - Light gridlines with value ticks (`2M`, `500K`).
  - Month ticks along the bottom, with the latest month in bold.
  - A thin marker line at the latest month, with white-ringed dots on its values.
- **Fills:** pastels with a darker edge, using the sales dashboard's colours:
  - Green `#bcdda8` with edge `#7fbe58`.
  - Aqua `#95d5e6` / `#33aecf`.
  - Amber `#f0cc9b` / `#e39e3f`.
  - Lilac `#cac0ef` / `#9a86e0`.
  - Keys are small squares with the same fill and edge.
- **Main budget card:** a stacked area chart.
  - The green band is Budget Utilized.
  - The pale band above it, up to the approved budget line (darker, 2.25 px), is Available Budget.
  - A caption under the chart says so.
- **Payment card:** one column per month, split from the bottom into Paid (green), Outstanding Payments (aqua), On Hold (amber) and Balance Payments Pending (lilac). The four always add up to Budget Utilized. The figure labels carry the same keys.
- **Payment Status and project progress:** outlined segments on a light track, the sales dashboard's segment bar.
  - Payment Status shows the four buckets.
  - Progress shows Done (green) and In progress (aqua); the empty track is To do.
- **Dark:** the same shapes and pastels on charcoal, with darker gridlines and track, and a light approved-budget line.
- **Hover and motion:**
  - Hovering a month shades it, and its tooltip gives the month's values.
  - On first view and after a filter change, the area wipes in from the left and the columns rise. Resizing the window redraws without motion. Nothing moves when reduced motion is set.
- **Unchanged:** each payment colour matches its status chip, and every amount is also written, so colour is never the only signal.
- **Smaller fixes in the same pass:**
  - The payment card's figure size allows for the decimals and column padding, so ".00" stays on the figure's line.
  - The figures' decimals no longer jump when the rolling animation ends.
    - The rolling digits and the plain figure now share one layout: every digit sits on the text baseline, and the strip is clipped with `clip-path` rather than `overflow: hidden`, which moved the baseline.
    - The decimals follow the number directly, with no gap.
    - The roll's top and bottom fade no longer dims the digits.
  - The Deleted page's card headings line up with their text.
  - The Settings form footer fits its card.
  - The old candle, line and bar chart styles and the unused background-grid scroll effect were removed.

# Green workspace — 17 November 2026

The interface follows a reference image supplied in chat: a sage-green sidebar, a black workspace with charcoal cards, and green pill actions. It replaces the frosted-glass cards, tinted background and spreadsheet grid. Layout, navigation, controls, wording and every figure are unchanged. Light, Dark and System appearance remain. Dark follows the picture, and Light uses the same sidebar with a pale canvas and white cards. The typeface stays Inter (Apple's system font on Apple devices).

- **Files:** `frontend/src/styles/theme.css` holds the look and the Dark tokens; it replaces `glass.css` and `dark.css`. The Light tokens are at the top of `style.css`.
- **Sidebar (both appearances):** sage `#a2d397` from edge to edge, with near-black text `#0e1a0c` and a muted dark green `#2d4a27` for labels.
  - The active page is a full-width darker band `#8fc483`.
  - The pending count is a black disc.
  - The company selector is a black field.
  - The demo user selector, the account and the theme button sit in a black card at the foot.
  - Keyboard focus in the sidebar is drawn in the dark text colour, because sage on sage would not show.
- **Dark:** canvas `#0b0b0b`, cards `#1a1a1a`, hairlines `#2b2b2b`, text `#f4f5f2`, muted text `#9c9e98`. Sage is used for links, focus and accents.
- **Light:** canvas `#eef1ec`, white cards, text `#141713`, muted text `#5e645b`. Dark green `#2f6b2b` is used for links and focus, because sage is too light for text on white.
- **Buttons:** pills.
  - Primary is sage with near-black text.
  - Secondary is a white pill with a hairline in Light and a `#262626` pill in Dark.
  - Icon buttons are circles.
- **Tabs:** plain labels with a 2px underline under the active tab. The active count is an inverted disc. On phones the row scrolls sideways without a visible scrollbar.
- **Dialog labels:** the small labels above record numbers and amounts are in sentence case ("Payment request", "Total order amount"), muted, with no capitals or letter-spacing. Dialog action buttons have room below them before the record details.
- **Status chips:** small solid blocks with dark text, the same in both appearances:
  - Paid, Active and Committed are green.
  - Finance stages are blue.
  - On Hold and Documents required are amber.
  - Rejected and Deleted are red.
  - Draft and Inactive are grey.
  - The status is always written, so colour is never the only signal.
- **Notices:** a hairline all round, with no thick coloured left edge.
- **Charts:** see Charts in the sales dashboard style, above.
- **Dashboard shortcuts:** the Projects tile is sage and Finance payments is a quiet tile.
- **Main budget card figures:** their size now allows for the middle column's padding on both sides, so Budget Utilized no longer pushes its decimals onto a second line.
- **Sign-in:** the message panel is sage with dark text, and the small all-caps labels above the headings are hidden.
- **Unchanged:** print and the printable request preview remain white, as before.

Validation: frontend tests pass, with new contrast checks for sage text and status chips, and the build passes. Headless Chrome screenshots were checked for these screens:
- The Dashboard, Projects, Requests, Master Data and sign-in pages, in Dark and Light, at 1440 px.
- The request and payment request dialogs.
- Phone width (390 px), including the navigation drawer.

# Main budget card — 5 November 2026

Total Approved Budget, Budget Utilized and Available Budget now share one main card: three equal figure columns separated by thin dividers, above one full-width year-to-date chart. The chart is zero-based; approved budget is a grey line, utilized an ink line, and available the soft green band between them, with a small legend, month labels, and a per-month tooltip giving all three values. The figures are sections of the card, so the earlier per-card frosted tint on Available Budget is not used here. The available area between the approved and utilized lines is shaded with diagonal ink hatching (an HTML layer masked to the band so the hatching stays at 45° however the chart stretches), not a colour fill. Paid, Outstanding Payments, On Hold and Balance Payments Pending share one payment card to the right of the main card: four figures (2×2, or one row when the card is full width) over one combined chart, one line each — Paid in ink, Outstanding blue #2a78d6, On Hold orange #eb6834, Balance aqua #1baf7a (dark: #3987e5, #d95926, #199e70; validated for colour-vision deficiency). Each label carries its line colour, so the figures are the legend. Below the payment card, a separate card holds two square shortcut buttons, Finance payments and Projects, labelled in large extra-bold type with a small arrow in the bottom-right corner; there is no other text. Under 1100px everything stacks in one column. On the Dashboard the filter row is one horizontal line: the reporting currency on the left, then on the right the Project and Budget filters (no visible labels; their blank options read "All projects" and "All budgets", and there is no Clear filters link) followed by Export summary, all centred on the same axis at the same height.

---

# Apple system font — 5 November 2026

Interface and display text now use Apple's system font (SF Pro Text / SF Pro Display via `-apple-system`) on Apple devices. SF Pro is licensed for Apple platforms only, so it is not self-hosted; other platforms fall back to the self-hosted Inter and Inter Tight, the closest open match. Print keeps its existing font.

---

# Dashboard figures, motion and scrollbars — 5 November 2026

Tile amounts no longer repeat the "USD" prefix, and their decimals render at half size on the same baseline; the filter row states the reporting currency once, and chart tooltips and accessible summaries still name it. Amounts are larger (up to 46px for budget tiles, 34px for payment tiles) and every tile in a row uses the same size, set by the row's longest figure so none runs under its chart. Figures roll digit by digit (odometer) on first view and when filters change; table rows animate individually (leaving rows slide out right, new rows rise into place, remaining rows and the table height ease), and trend charts wipe in from left to right on first view and whenever their data changes, all with the smooth-scroll ease-out and skipped under reduced motion. Scrollbars are slim (8px), rounded and theme-coloured; Firefox uses its thin native scrollbar in the same colours.

---

# Dashboard year-to-date trends — 5 November 2026

Every dashboard tile carries a minimal year-to-date trend, one mark per calendar month: candles for Total Approved Budget and Available Budget, an ink line for Budget Utilized and the four payment tiles. On wide tiles the chart is centred top-to-bottom on the right and the amount scales with its length so it never runs under the chart; on narrower tiles the chart sits top-right above the amount, and on small tablets (761–1023px) the budget tiles stack label, chart and amount. The period appears only in tooltips and accessible summaries. Rising candles are hollow green and falling candles solid red, so direction never depends on colour alone; unchanged months are left blank. The colours were checked with a colour-vision validator: light `#3d9a5f` / `#a8322c`, dark `#4aa86a` / `#d84a40`. Each candle has a tooltip with its month and start/end values, and each chart has an accessible summary. Charts are hidden in print. The demo workspace includes a generated, fixed-seed fictional history for January–October (about 40 orders and 70 payment requests, with holds, releases, payments and budget revisions) so the trends can be previewed; `demoState()` without history remains the test fixture.

Figures come from `kpiTrend` in `public/domain.js` (dated commitments and budget revisions only); see SPECIFICATION.md, Dashboard trends. REVIEW-1.md's tile rule was amended to allow the chart and period label.

---

# Navbar theme shortcut and icon refresh — 1 November 2026

The top navbar now has a sun/moon button that switches directly between Light and Dark. Its icon, action label and tooltip follow the current theme; clicking chooses and saves an explicit preference. The Appearance selector still offers System. Theme changes update in place without rebuilding forms, changing business data or losing keyboard focus.

All interface glyphs now use the local `public/icons.js` outline set: a shared 24px grid, 1.75px rounded strokes, and consistent navigation/action symbols. Icons are decorative to assistive technology; icon-only controls keep descriptive accessible names. No icon package or remote resource was added.

Validation: 76 tests and build pass. A regression test exercises SVG clicks, remembered appearance, focus retention, navigation and unchanged demo business state. Browser checks verify desktop and 390px mobile navigation, both theme directions and contained page width.

---

# Appearance themes — 1 November 2026

Use **Appearance → System / Light / Dark** on the sign-in screen or in the account menu. System is the default. The browser stores only the appearance preference under `ss-project-monitoring-appearance`; it is independent of users, roles and business records. Explicit choices persist across navigation/reloads and synchronize between tabs. Storage-disabled browsers can still switch themes during the current page session.

`public/theme.js` runs from a same-origin external script before styles load, applying the saved/system theme without a light flash. Switching changes root attributes and picker values without rebuilding forms or losing entered values. System changes affect the page only while System is selected.

`public/dark.css` adapts the glass theme, surfaces, inputs, menus, tables, status badges, focus rings and logo contrast. It retains solid fallbacks and reduced-transparency support. Dark tokens apply only to screens; print uses the existing light A4 styles, and printable request previews remain paper-like.

Validation: 75 tests and the production build pass, including preference persistence, OS changes, cross-tab updates, unavailable storage, retained form entries and dark text/status/focus contrast. Desktop and 390px mobile browser checks verify switching and page-width containment. Print media rules are preserved; physical printer pagination was not retested.

The existing package.json merge conflict was resolved to retain both self-hosted start and ExcelJS/vendor preparation, enabling verification. No new dependency or API/database/authentication/approval change was introduced for appearance themes.

---

# Interface redesign — 1 November 2026

This section describes the current interface. Earlier sections below are historical releases. The current redesign follows the written direction supplied in chat; no reference screenshot was attached.

## Audit and scope

The application is a static vanilla JavaScript frontend, one shared stylesheet, a Node API and PostgreSQL persistence. It has no React, Tailwind, client router, Prisma or lint/typecheck scripts. Existing inline SVG icons, local Inter/Inter Tight fonts, native dialogs and shared form/table helpers were reused. No packages were added for the redesign.

The audit found duplicate company selection in page filters, a prominent mobile navigation strip, repeated dashboard summaries with equal visual weight, sharp containers, heavy table headings and inconsistent action grouping. The implementation updates the shared foundations and shell first, then dashboard disclosure and all existing page surfaces. Existing CSV/XLSX import work is retained.


## Dashboard lower section

Explore the details and Recent activity follow the KPI cards: one glass card each, aligned to the main card and the right-hand column above (one column under 1100px), a quiet title row inside the card, hairline-divided rows and display-weight figures. Each breakdown row shows its title and description, a headline figure (companies, projects, currencies, percentage paid of utilized, categories) and a chevron; the table opens inside the row on a faint wash. Activity is a dated ledger, newest first: the day as the figure with month, year and time beneath, then a readable action name (stored audit codes such as request.pay are shown as "Payment recorded") and the user and detail.

## Current design system

- Warm neutral application canvas (`#F5F5F0`) and white surfaces. Dark forest/charcoal (`#273D30`) is the single action/selection accent, with a pale tint for selected navigation and available budget.
- Central tokens cover color, semantic success/info/warning/error states, typography, spacing, input boundaries, focus, shadows and one corner radius: `--radius` (12px) for every container, control, menu, chip and dialog. Only true circles (avatars, status dots, spinners) are round. Status text remains explicit; color is supplementary.
- Local Inter handles interface text; Inter Tight handles titles and financial amounts. Supporting labels, section titles and page titles have distinct sizes/weights. Financial amounts retain tabular alignment and original values.
- Short transitions, visible focus rings, reduced-motion overrides and touch-sized main controls. Checked text/background pairs meet 4.5:1 contrast; this is targeted verification, not a complete WCAG certification.

## Shared presentation

`public/ui.js` contains reusable shell, sidebar, header, property/company switcher, page header, stat card, form field, status badge, empty state, report disclosure and loading skeleton templates. Existing table-region, search, filter, tab, dialog and validation helpers are adapted rather than replaced with a new framework.

The compact sidebar separates operational pages from Admin-only configuration. Company selection lives once in the header on Dashboard and Requests, using only the server-provided accessible companies. The selected scope carries between those pages. Administration pages explicitly show Group administration and retain their original group-level scope. Role/team/company checks remain in the domain and API.

Mobile navigation uses a native modal drawer with focus containment, Escape support and a close button. Navigation returns focus to the destination heading. User/demo selectors use disclosure menus; Escape and outside interaction close them. The demo remains visibly labelled as fictional browser-local testing, and role switching is not secure login.

## Page changes

- Dashboard retains all seven budget/payment figures. Secondary payments share one surface; the full project financial overview is visible immediately below. Company/project summaries, currencies, category balances and payment-completion details are expandable. Disclosure choices survive filtering and refreshes within the session. My Actions includes existing child and amendment tasks.
- Requests retains all four views, expansion of parent/child records, search, date/status filters, sorting, import, financial details and independent approvals. The balance tab uses the concise label Balance to request. Mobile requests use labelled work items; other tables scroll inside focusable regions.
- Master Data, User Manager and Settings use the same tabs, search, table, surface and action styles. Existing master revisions, roles, numbering configuration, locks and audit remain available.
- Forms keep grouped fields, persistent labels, required markers, input values on validation failure, inline errors, PDF controls and sticky footer actions. Detail views keep their amounts prominent and retain the original approval progress, history, supporting files and available actions.
- Login, TOTP enrolment and password reset share the updated surfaces and typography. Authentication contracts and required factors are unchanged. Printable requests retain their print-specific A4 layout and monochrome styling.

## Verification and limits

`npm test` and `npm run build` pass. Tests cover existing workflows/imports plus one header company selector, scope continuity, dependent project options, drawer focus/navigation, role visibility in both navigations, persistent breakdown state, menu dismissal, responsive CSS and semantic color contrast. JavaScript syntax and whitespace checks also pass. There are no lint/typecheck commands configured.

Real-browser checks cover desktop, 1024px tablet and 390px mobile layouts, mobile drawer navigation, focus restoration, filters, master forms, details and loading of existing records. Tables contain their horizontal scrolling; tested viewports do not overflow the page. This UI-only work does not verify production PostgreSQL concurrency, email delivery, live TOTP or Vercel deployment; follow DEPLOYMENT.md for those acceptance checks. Print data and layout rules are preserved, but actual printer pagination still needs acceptance.

No database models, migrations, APIs, authentication, permissions, tenant/company isolation or finance transitions were changed for this redesign. Existing data is used without replacement or reset.

---

The sections below record the completed design and branding releases. Current workflow and verification details are in [REVIEW-1.md](REVIEW-1.md); its workflow changes supersede the earlier preservation-only scope.

# Interface system — October 2026

## Direction

Sun Siyam’s identity is black and white. Black typography, white surfaces and neutral grey dividers replace green and teal throughout the portal. The portfolio ledger is a white card with a black progress bar. Semantic warning and error colours are retained only for their existing states.

Cards and table containers use 4px corners, thin token-based borders and a soft neutral shadow. Table headers are uppercase on `#EAEAEA`; Total rows are bold on `#F2F2F2`, and financial amounts remain right-aligned. The previous interface treated most content as similar cards, used small supporting text and gave detail dialogs too little hierarchy. This revision separates portfolio totals, actionable operational figures, financial tables and record decisions.

## Shared foundations

`public/style.css` owns the design tokens: canvas/surfaces, ink/secondary/muted, accent, semantic colours, borders, radii, spacing and shadow. Inter and Inter Tight are self-hosted WOFF2 variable fonts from the google/fonts repository, with their OFL licences in `public/fonts/`. Inter is the body face; Inter Tight is used for h1 and KPI figures with −0.025em tracking. Financial values retain tabular numerals. The on-screen scale is 12, 13, 14, 16, 20, 28 and 36px; smaller type is confined to print. No external font request or CSP change is needed. The supplied `public/logo.svg` replaces the previous drawn mark and wordmark in navigation, login and printable payment requests; `public/icon.svg` is monochrome. Shared interface icons retain one stroke family.

`public/app.js` shares brand, page header, form sections/footer, row actions, amount formatting, status badges, label association and accessible table-region helpers. No UI framework or backend dependency has been added.

## Screen changes

- Dashboard: a single portfolio ledger for approved/available budget, a three-value commitment/payment strip, compact operational totals and actionable queue links. Project comparisons and category balances remain. Payment coverage uses a linear actual-payment proportion rather than a decorative ring.
- Requests: counted views, company/project scope, progressive date/status filters, search and date/number/USD-amount sorting. The Finance shortcut includes held requests, consistent with its KPI. The original Finance commitment view remains intact.
- Main request detail: full order and remaining-to-request amounts, core context, category allocations, downloadable evidence and independently approved children.
- Payment detail: requested instalment and terms first, approval progress, evidence entry points, a dedicated role-aware decision area, payment supporting and remarks. Category/review history is progressively disclosed. All original actions and permission checks remain.
- Forms: numbered, semantic fieldsets for account/order/budget/payment context. Persistent labels, linked hints, native validity plus inline error feedback, allocation readout and visible in-flight action state. Footer actions remain accessible in longer dialogs.
- Master Data: a consistent tab/search/table experience for all five master types, preserving approved budget revisions and currency editing.
- User Manager: identity, responsibility and company scope separated clearly. All original access controls remain.
- Settings: numbering standards and record locks separated from the complete audit list.
- Login/password reset/TOTP: a consistent, restrained entry experience. The monochrome abstract illustration contains no invented numeric data. Demo is still explicitly labelled and browser-local.
- Printable payment request: the existing data and approval document are preserved, styled with the same typography and a print-specific A4 layout.

## Accessibility and responsive behaviour

Visible focus rings, native dialog focus handling, focus restoration, skip navigation, current-page markers, labelled table regions, column scopes, textual statuses and accessible names for icon actions. Main text and primary/semantic control combinations meet the tested 4.5:1 contrast threshold. Reduced-motion preferences remove transitions/spinners. Authentication and form errors are announced; modal validation stays within the browser's top layer.

Desktop: persistent navigation and full financial tables. Tablet: compact navigation width, stacked analysis panels and adaptive form/grid layout. Mobile: navigation becomes a horizontal bar, forms become single-column and request/order tables become labelled work items. Other financial/audit tables remain keyboard-focusable horizontal scroll regions, preserving numeric comparison. No server data, permissions or approval sequencing changes for any viewport.

## Verification

- `npm test`: 34 passing checks, including all original 27 checks and seven additional UI/filter/accessibility/style regressions.
- `npm run build`: passed.
- UI tests exercise all five pages, master and user forms, login reset state, scoped user switching, request document, independent approvals, return/correction, immutable submitted details, inline errors, search, USD-aware sorting and grouped Finance queue.
- CSS/DOM checks at widths 1440, 1024, 768 and 390 confirm responsive rule selection, mobile table mode, form columns and hidden disclosure state. These are style/DOM checks, not a browser layout engine.
- Core foreground/background pairs are checked for WCAG AA contrast.

No browser-control capability was available in the execution environment. Actual screenshot review, clipping/overflow, browser-native focus/touch behaviour and A4 pagination still need visual acceptance in a real browser. Live PostgreSQL/email/authentication integration and Vercel production deployment were not exercised by this UI-only change.

## Preservation

`public/domain.js`, `public/demo.js`, `api/`, `lib/`, existing records, browser-local storage key, integration configuration and workflow tests are unchanged. Request sorting/filtering changes presentation only. No data migration or reset is performed. Only the designated GitHub repository is used.


## Black-and-white branding verification

The branding pass changes only stylesheet tokens/rules, branded presentation templates, theme metadata, favicon, supplied logo, local fonts/licences and this documentation. The financial overview’s Total row displays the existing KPI values without introducing new calculations. The existing contrast test accepts uppercase or lowercase CSS hexadecimal values. All workflow tests are retained, and byte-for-byte checks confirm `domain.js`, `demo.js`, `api/`, `lib/`, dependency manifests, `AGENTS.md` and CSP configuration are unchanged.

Font provenance and SHA-256 digests are recorded in `public/fonts/README.md`. FontTools verified that both bundled fonts decode as WOFF2 and preserve variable weight axes from 100 to 900. CSS audits verify the discrete screen type scale, centralized colours, exact requested brand tokens and retained responsive/print rules. Real-browser visual and print-pagination verification remains outstanding.

## First review working screens

Requests now groups independently approved payments under expandable order rows. Dashboard labels and totals follow REVIEW-1.md, with consolidated USD figures and original-currency statistics. The identity remains black and white.

The dashboard summary uses two aligned desktop rows: three equal budget tiles and four equal payment tiles. Headings and amounts stand alone without explanatory copy. On Hold is a separate payment bucket, excluded from Outstanding Payments.

## Projects

- The sidebar lists Dashboard, Projects, Requests. Finance also sees Master Data and Audit Log; User Manager and Settings stay Admin-only.
- Projects list: a quiet card per project in the company scope, with search. The project name with company and code beneath it, the progress percentage at the top right, the task progress bar, then one line: tasks done (and any overdue) on the left, available budget on the right. The whole card opens the project; its title button is the keyboard stop and shows the card's focus ring.
- Progress bar: Done is a solid segment in the trend-line ink, In progress uses the same 45° hatch as the main card's available area, and the empty track is To do. Counts and labels always accompany it, never colour alone.
- Project page: an "All projects" back link and the project name, then the Dashboard's KPI layout for that project. The budget card sits on the left; on the right a Project progress card (tinted glass, like the shortcuts card) sits above the payment card. Below: a Tasks card (inline status select, Edit and Delete for Finance and Admin; a read-only status label otherwise), a Requests card (each order with its total and what is left to request; New request opens the request form preset to this project, and each order with value left has a Payment request button for whoever may raise one), an Explore the details card (budget categories, payment requests) and Recent activity for this project.

- Every workspace page (not only the Dashboard) carries the faint spreadsheet-cell grid behind its content, with the same slow parallax as the page scrolls and the same smooth wheel scrolling. Reduced motion keeps the grid still; reduced transparency and print hide it.

## Sign-in page and no demo (December 2026)

- The demo workspace, its sidebar user selector and its banner are gone (SPECIFICATION.md, Revision 8). The sidebar foot holds only the account menu.
- The sign-in page is one surface in the main green (`bg-primary`), not two cards.
  - The message and the card sit in one centred row at most 1040px wide, the message on the left and the card at the row's right end, so on wide screens the green margins on both sides match instead of the two drifting apart.
  - On the left, only the large four-line message "Every commitment. / Every payment. / One clear picture / of every project." in the green's dark ink. "project." is marked as if selected (a `mark` in dark ink with green letters, the same inversion as a real selection on this page); it is hidden on phones. Selected text there is shown in dark ink with green letters, since the usual green selection would vanish on the green page.
  - On the right, a small white card (shadcn Card, at most 380px wide, no border, a soft shadow; 24px padding at the sides and bottom, 32px at the top) with the logo and PROJECT MONITORING label centred at its top, then "Welcome back" and one line of guidance aligned left and set 16px in from the button's edges, and the Sign in with Microsoft button. The button shows Microsoft's four-square logo in one colour (`public/microsoft.svg` used as a CSS mask over `bg-current`, so it takes the button's text colour) instead of an arrow. Once pressed, while the browser leaves for Microsoft, the button is disabled and shows a spinner with "Opening Microsoft sign-in…"; coming back from Microsoft with the browser's Back button makes it usable again. "Sun Siyam" in the guidance line never breaks across two lines.
  - The page has no appearance button. It is pinned to the light tokens (`data-theme="light"` on its root), so the green and the white card look the same whichever appearance the user chose. The `dark:` variant in globals.css skips any area pinned to light, and the light tokens apply to `:root` and `[data-theme="light"]`.
