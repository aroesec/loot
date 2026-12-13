# Monthly income plan

In personal mode, Settings → Monthly income plan creates an expectation from an
imported Salary & Wages deposit. Confirm the take-home amount, receiving account,
and distinctive description. Two payments per month is the default. Set the
first month to include. No artificial ledger transactions are created.

Overview shows cleared income received plus the remaining expected payments.
Each matching positive, cleared, non-transfer deposit fulfills one expected
payment. Pending deposits do not count as received. Extra payments and differing
actual amounts are included once at their actual value. Refunds, reimbursements
and reversals do not fulfill payroll expectations. Income plans should describe
one payroll deposit per payment; split payroll should use separate account plans.

Progress resets each calendar month. New monthly expectations exist without a
cron job or an import. Editing or pausing a source creates a month-effective
revision; earlier months retain their previous assumptions. Edit the same source
when pay changes. Unchecking Include in monthly plan pauses it from the chosen
month. A missing receipt is still expected until the plan is corrected; a
forecast is not a bank balance and excludes future unrecorded expenses.

Receipt tracking follows the ledger: import or record the real deposit once,
and do not add a second receipt just to mark the expected payment paid. Deleting
or correcting a deposit updates receipt progress on the next page load.

Deploy the additive 0020 migration before deploying code. The income plan builds
on the funds feature (0019). Source amounts are private configuration and are
never seeded in migrations. Configure payroll sources in Settings after deploy.
JSON exports include all month-effective income plan revisions (format 6).

Validation: `npm test`, `npm run typecheck`, `npm run build`. Integration:
`node --env-file=.env.local --import tsx test/integration/income.ts`, against a
migrated, seeded, disposable local database only. CI runs the integration test.

Business receipts such as incoming BILL payments are income. An onward transfer
into a configured savings fund is a contribution, not an expense. If the savings
account is imported too, its matching receipt is excluded so the original income
is counted once. Outgoing BILL payments do not use the incoming-income rule.
Income settings can select deposits from any income category; only add a monthly
expectation when the payment frequency is known. Irregular business receipts
already count toward received income without an expected-payment plan.

### Manual assignments and partial receipts

Expand a transaction and choose an income source or fund from the category
selector. These choices affect only that transaction and survive rule reapplication
and bank settlement. A source must be active for the transaction month and use the
same deposit account. Debits cannot be assigned as income. Choosing an ordinary
category removes the explicit income-source assignment.

Income plans can track paycheck counts (the default) or a monthly total. Monthly
totals subtract cleared matching deposits, including partial receipts, from the
planned amount, never below zero. Pending deposits do not count as received.
Use stable business names in matching descriptions, not changing bank references.
Fund assignments remain transfers, excluded from income and expense totals, and
contribute to the configured savings/investment fund. They do not move actual money.
