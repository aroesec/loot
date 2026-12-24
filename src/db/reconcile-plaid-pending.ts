/** Explicit bank links only. Defaults to a read-only preview; never advances sync cursors. */
import { and, eq, gte, lte, isNotNull, sql } from "drizzle-orm";
import type { Transaction as PlaidTransaction } from "plaid";
import { db } from "@/db";
import { accounts, plaidItems, transactions } from "@/db/schema";
import { monthBounds } from "@/lib/dates";
import { incomeMonth } from "@/lib/income/logic";
import { decryptToken } from "@/lib/plaid/crypto";
import { plaidClient } from "@/lib/plaid/client";
import {
  settlePlaidPending,
  SettlementConflict,
} from "@/lib/plaid/settle-pending";
import { budgetPlanning, allocationPlanning } from "@/lib/planning";
import { incomeProjection } from "@/lib/income";
import { monthSummary } from "@/lib/ledger";

async function run() {
  const month = incomeMonth.parse(process.argv[2]);
  const apply = process.argv.includes("--apply");
  const { start, end } = monthBounds(month);
  const pending = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.status, "pending"),
        isNotNull(transactions.plaidTransactionId),
        gte(transactions.postedOn, start),
        lte(transactions.postedOn, end),
      ),
    );
  const linked = await db
    .select({ account: accounts, item: plaidItems })
    .from(accounts)
    .innerJoin(plaidItems, eq(accounts.plaidItemId, plaidItems.id));
  const candidates: { accountId: string; posted: PlaidTransaction }[] = [];
  const seen = new Set<string>();
  const items = [
    ...new Map(
      linked
        .filter(({ account }) =>
          pending.some((p) => p.accountId === account.id),
        )
        .map((row) => [row.item.id, row.item]),
    ).values(),
  ];
  for (const item of items) {
    const client = plaidClient();
    const accessToken = decryptToken(item.accessTokenEncrypted);
    const bankRows: PlaidTransaction[] = [];
    let total: number | undefined;
    do {
      const { data } = await client.transactionsGet({
        access_token: accessToken,
        start_date: start,
        end_date: end,
        options: { count: 500, offset: bankRows.length },
      });
      if (total !== undefined && data.total_transactions !== total)
        throw new Error(
          "Bank history changed during the audit; retry before applying.",
        );
      total = data.total_transactions;
      if (!data.transactions.length && bankRows.length < total)
        throw new Error("Incomplete bank history.");
      bankRows.push(...data.transactions);
    } while (bankRows.length < total);
    for (const posted of bankRows) {
      if (posted.pending || !posted.pending_transaction_id) continue;
      const account = linked.find(
        (row) =>
          row.item.id === item.id &&
          row.account.plaidAccountId === posted.account_id,
      )?.account;
      const prior = pending.find(
        (p) =>
          p.plaidTransactionId === posted.pending_transaction_id &&
          p.accountId === account?.id,
      );
      if (!account || !prior) continue;
      if (seen.has(prior.id))
        throw new Error(
          "More than one posted charge links to a pending record; no repair started.",
        );
      seen.add(prior.id);
      candidates.push({ accountId: account.id, posted });
    }
  }
  // Validate every pair before applying any repairs, and require the posted
  // version to already exist. This command repairs duplicates, not imports.
  const previews = [];
  for (const candidate of candidates)
    previews.push(
      await settlePlaidPending({
        ...candidate,
        apply: false,
        existingOnly: true,
      }),
    );
  const confirmed = previews.filter((result) => result.kind === "settled");
  console.log(
    JSON.stringify({
      phase: "preview",
      month,
      pendingRows: pending.length,
      bankLinkedPairs: confirmed.length,
      duplicateCents: confirmed.reduce((sum, r) => sum + r.removedCents, 0),
      manualCategoriesPreserved: confirmed.filter(
        (r) => r.preservedManualCategory,
      ).length,
      unmatchedPendingRows: pending.length - confirmed.length,
    }),
  );
  if (apply) {
    for (const candidate of candidates)
      await settlePlaidPending({
        ...candidate,
        apply: true,
        existingOnly: true,
      });
  }
  const [plan, funds, income, summary] = await Promise.all([
    budgetPlanning(month),
    allocationPlanning(month),
    incomeProjection(month),
    monthSummary(month),
  ]);
  const [raw] = await db
    .select({
      spending: sql<string>`coalesce(sum(case when ${transactions.amountCents} < 0 then -${transactions.amountCents} else 0 end), 0)`,
    })
    .from(transactions)
    .where(
      and(
        gte(transactions.postedOn, start),
        lte(transactions.postedOn, end),
        eq(transactions.isTransfer, false),
      ),
    );
  if (
    !raw ||
    Number(raw.spending) !== summary.spendCents ||
    summary.spendCents !== plan.spentCents
  )
    throw new Error("Spending reconciliation failed.");
  console.log(
    JSON.stringify({
      phase: apply ? "applied" : "unchanged",
      month,
      recordedExpenseCents: plan.spentCents,
      budgetCents: plan.budgetCents,
      plannedExpenseCents: plan.forecastCents,
      upcomingBillsCents: plan.remainingBillsCents,
      savingsCents: funds.savingsCents,
      investmentCents: funds.investmentCents,
      projectedIncomeCents: income.projectedIncomeCents,
      remainingCents:
        income.projectedIncomeCents === null
          ? null
          : income.projectedIncomeCents -
            plan.forecastCents -
            funds.forecastCents,
      categories: plan.lines
        .filter((line) => line.spentCents > 0)
        .map(({ name, spentCents, forecastCents }) => ({
          name,
          spentCents,
          forecastCents,
        })),
    }),
  );
}
run()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    // Plaid errors may contain credentials in the underlying request config.
    if (error instanceof SettlementConflict) console.error(error.message);
    console.error(
      "Pending-charge reconciliation did not complete. No amount-based matches were applied; inspect the ledger before retrying.",
    );
    process.exit(1);
  });
