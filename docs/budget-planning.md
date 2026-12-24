# Category budgets and approved recurring bills

Budgets lists every leaf spending category in the active ledger, including those
with no activity or allocation. Parent categories are section headings rather
than separately counted budgets. Every row has its own monthly allocation,
spending progress, share of the allocated budget, and optional rollover. Totals
at the bottom include all recorded spending, including spending that cannot yet
be allocated to a leaf category. Savings/investment transfers stay separate.

In-page alerts begin at 75% of available budget; reaching and exceeding the limit
have distinct messages. These are dashboard alerts, not new email/SMS/push sends.
Saving applies to the selected month onward until the next existing budget
revision. Zero clears the allocation without reviving an earlier budget. Past
and future revisions are preserved, including edits made out of chronological
order. Rollover retains the existing opt-in semantics.

Recurring expenses shows proposals from two consecutive recent months. It looks
at the selected month and its two preceding months so a bill due later this
month can be proposed from the previous two completed months. Proposals require
one cleared outflow in each observed month, matching account, merchant, and
category; a 24–38 day gap; and amounts within a 1.5 ratio. Transfers, income,
frequent merchant purchases, and pending observations do not generate proposals.
Two observations are evidence to review, not proof of a recurring obligation.

Nothing enters the expense forecast without explicit approval. A proposed bill
shows the observed dates and amounts; users can edit its name and monthly amount
before approval or dismiss it. Dismissals can be reversed. Approvals and pauses
are month-effective revisions. Automatic scans never update these decisions.
This workflow currently supports monthly bills; quarterly/annual bills and
multiple distinct bills with the same account/merchant/category need separate
future scheduling support. Existing legacy subscription records are retained.

For each category, forecast spending is max(available budget, recorded spending
+ approved bills not yet recorded). Summing those categories avoids adding a
bill on top of the budget intended to cover it. A matching recorded outflow
replaces the estimate even when its actual amount differs. Pending outflows
already count in the ledger's spending total, so they also replace the estimate
and are labeled recorded, not paid. Unbudgeted future purchases remain unknown.

Overview separates recorded expenses (including pending charges, excluding transfers) from approved recurring expenses not yet recorded. The upcoming tile excludes budget allowances and already recorded bills. Budget watch lists categories at or above 75% of their available monthly budget, sorted by utilization, with explicit approaching/at/over-limit labels. Income and allocation forecasts remain on Budgets. No transaction is created by a budget, suggestion, or approval; no payments are scheduled.

Apply generated migration 0021 before code. JSON export version 7 includes all
expense-plan revisions. No user's recurring bills or budgets are pre-approved or
seeded. Unit tests and test/integration/planning.ts verify approval, replacement,
month-effective revisions, removal, and category budget overlap.


## Cash allocation and automatic budgets

Budgets shows projected expenses, savings, and investments separately. Income is unchanged; left to spend subtracts all three. A negative result has an explicit shortfall warning.

The explicit “Budget detected recurring bills” action includes the currently detected monthly bills and creates budgets only for categories without an effective budget. Existing budgets (including deliberate zero budgets) and excluded bills are preserved. Retrying does not duplicate bills or budgets. Recorded charges replace bill estimates.

Fund estimates use each fund’s gross contributions in the previous two complete calendar months. Both must be positive and within 50% of one another; the most recent month supplies the estimate. Current contributions replace that estimate, and withdrawals reduce the net allocation. Only the configured funding account is counted, so the receiving side does not double count. One-off and changing contributions have no inferred future amount. Estimates are explicitly labeled and are not a bank balance or a guarantee of future transfers.


Saved weekly fund schedules override the inferred monthly contribution for that fund. Set an amount and weekday on Budgets. Revisions apply from the selected month forward. Each calendar occurrence reserves one transfer; a same-amount funding-account transfer in the selected month within three days replaces it, once. Extra one-off contributions remain recorded contributions and do not consume weekly occurrences. Pausing a schedule keeps recorded contributions and removes future reservations. No bank transfer is scheduled or changed. Reconcile transfers posted across month boundaries or with changed amounts manually before relying on the forecast.


## Monthly actuals

Overview shows a compact Month-end summary only for completed months. It uses only cleared transactions in the selected month: actual income, non-transfer expenses, and net transfers on each configured fund’s funding account. The receiving side is excluded. Further savings is max(0, received income minus expenses minus net fund contributions); negative cash flow is explained separately rather than presented as money available to save. Budgets, schedules, forecast income, untracked payroll deductions, and investment gains do not enter these totals. Pending movements and unlinked card data are flagged, and closed-month totals continue to update as statements arrive. This is a month’s cash flow, not a bank balance or confirmation of data completeness.

The current-month Overview also shows cleared income received and separate net savings/investment contributions. Its income-stream panel displays the full configured salary plan, independent of received business payments or refunds, and per-stream receipt progress. An expandable deposit list uses the exact same cleared, positive, non-transfer rows as the received-income total, so its footer reconciles without estimates. Savings and investment figures are monthly contributions, not holdings balances; no untracked payroll savings are added.

Overview places Total money out beside Expenses to date: recorded expenses plus gross funding-side savings and investment contributions, including pending records. Fund withdrawals do not reduce this outflow total, receiving-side transfers are excluded, and it is not labeled as a checking balance. Approved recurring bills not yet recorded appear in a separate card beneath the two totals, with each bill and its outstanding estimate listed.


## Editable savings and investment allocations

Each fund on Budgets exposes its source and an editable plan: a monthly target,
a weekly schedule, or an estimate from past transfers. The inclusion switch
controls future planned transfers only. Recorded net transfers always count,
including when the plan is off or set to zero. Monthly targets reserve only
`max(0, target - gross contributions)` in addition to recorded net transfers;
withdrawals reduce the allocation but do not recreate a contribution obligation.
The plan replaces, rather than adds to, historical estimates. Savings and
investments reduce Left after the plan alongside expenses, without becoming
expenses or changing received income. Actuals on Overview remain ledger-based.

Saves are month-effective and preserve later revisions. Existing weekly plans
and automatic estimates retain their behavior until edited. Apply generated
migration 0023 before deploying the code. Export format 9 includes the plan mode.

## Pending charges settling at the bank

Plaid's explicit `pending_transaction_id` connects a cleared charge to its
pending version. Sync settles that row before processing removals, keeping the
manual category, fund/transfer classification, and notes while updating the bank
amount and posting date. If an earlier sync already imported both versions, the
cleared row inherits the manual correction and the extra pending row is removed
atomically. Conflicting manual categories, split rows, cross-account links, and
statement overlaps stop reconciliation instead of guessing.

`pnpm tsx --env-file=.env.local src/db/reconcile-plaid-pending.ts YYYY-MM`
previews historical duplicates using the bank's explicit links. Add `--apply`
to reconcile confirmed pairs. It never pairs by amount or merchant, imports new
transactions, or advances bank sync cursors. Keep a JSON export before repair.
The command reports before/after totals and checks raw spending against the
ledger and budget calculations. A second run makes no further changes.
