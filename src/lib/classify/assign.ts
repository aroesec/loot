import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { categories, funds, incomePlans, transactions } from "@/db/schema";
import { activeIncomePlans } from "@/lib/income/logic";
import { refreshFundClassificationsInTransaction } from "@/lib/funds";
import { loadRules } from "@/lib/classify/rules";
import { ledgerMode } from "@/lib/mode";

export class AssignmentError extends Error {}
const assignmentInput = z.object({ transactionId: z.uuid(), kind: z.enum(["fund", "income"]), id: z.uuid() });

/** Explicit assignments are protected manual choices, never merchant-wide rules. */
export async function assignTransaction(input: z.infer<typeof assignmentInput>) {
  const assignment = assignmentInput.parse(input);
  if (await ledgerMode() !== "personal") throw new AssignmentError("Income sources and funds are available in personal mode.");
  const rules = await loadRules();
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local lock_timeout = '10s'`);
    await tx.execute(sql`select pg_advisory_xact_lock(${71_839_211})`);
    const [row] = await tx.select().from(transactions).where(eq(transactions.id, assignment.transactionId)).for("update");
    if (!row) throw new AssignmentError("This transaction no longer exists. Reload the page.");
    let categorySlug: string;
    let name: string;
    if (assignment.kind === "income") {
      if (row.amountCents <= 0) throw new AssignmentError("Only money received can be assigned to an income source.");
      const plans = await tx.select().from(incomePlans);
      const plan = activeIncomePlans({ month: row.postedOn.slice(0, 7), plans }).find((p) => p.sourceId === assignment.id && p.accountId === row.accountId);
      if (!plan) throw new AssignmentError("Choose an active income source for this account and month in Manage income.");
      categorySlug = "other-income";
      name = plan.name;
    } else {
      const [fund] = await tx.select().from(funds).where(eq(funds.id, assignment.id));
      if (!fund || fund.fundingAccountId !== row.accountId || row.amountCents === 0) throw new AssignmentError("Choose a fund linked to this transaction’s funding account.");
      categorySlug = fund.kind === "savings" ? "fund-savings" : "fund-investment";
      name = fund.name;
    }
    const [category] = await tx.select().from(categories).where(eq(categories.slug, categorySlug));
    if (!category) throw new AssignmentError("The category is unavailable. Save the fund or contact the app operator.");
    // Keep a more specific income category if one was already chosen.
    const [currentCategory] = row.categoryId ? await tx.select().from(categories).where(eq(categories.id, row.categoryId)) : [];
    await tx.update(transactions).set({
      categoryId: assignment.kind === "income" && currentCategory?.kind === "income" ? currentCategory.id : category.id,
      incomeSourceId: assignment.kind === "income" ? assignment.id : null,
      fundId: assignment.kind === "fund" ? assignment.id : null,
      isTransfer: assignment.kind === "fund",
      classificationSource: "manual", classificationConfidence: 1,
      classificationReason: `Assigned by you to ${name}`, matchedRuleId: null, updatedAt: new Date(),
    }).where(eq(transactions.id, row.id));
    await refreshFundClassificationsInTransaction(tx, rules);
    return name;
  });
}
