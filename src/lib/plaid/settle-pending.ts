import { and, eq, or, sql } from "drizzle-orm";
import type { Transaction as PlaidTransaction } from "plaid";
import { db } from "@/db";
import { transactions } from "@/db/schema";
import { dedupeHash, normalizeDescription } from "@/lib/classify/normalize";

type PostedTransaction = Pick<
  PlaidTransaction,
  | "transaction_id"
  | "pending_transaction_id"
  | "pending"
  | "date"
  | "amount"
  | "name"
  | "original_description"
  | "iso_currency_code"
>;

export class SettlementConflict extends Error {}

/** Only a bank-supplied link can merge charges. Similar amounts are not evidence. */
export async function settlePlaidPending({
  accountId,
  posted,
  apply,
  existingOnly = false,
}: {
  accountId: string;
  posted: PostedTransaction;
  apply: boolean;
  existingOnly?: boolean;
}) {
  const pendingId = posted.pending_transaction_id;
  if (posted.pending || !pendingId || pendingId === posted.transaction_id)
    return { kind: "unmatched" } as const;
  const amountCents = -Math.round(posted.amount * 100);
  const rawDescription = posted.original_description?.trim() || posted.name;
  const hash = await dedupeHash({
    accountId,
    postedOn: posted.date,
    amountCents,
    normalizedDescription: normalizeDescription(rawDescription),
  });
  return db.transaction(async (tx) => {
    // Serialize replayed settlement events before looking up either identity.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${posted.transaction_id}))`,
    );
    const rows = await tx
      .select()
      .from(transactions)
      .where(
        or(
          eq(transactions.plaidTransactionId, pendingId),
          eq(transactions.plaidTransactionId, posted.transaction_id),
          eq(transactions.dedupeHash, hash),
        ),
      )
      .for("update");
    const pending = rows.find((row) => row.plaidTransactionId === pendingId);
    if (!pending) return { kind: "unmatched" } as const;
    const existing = rows.find(
      (row) => row.plaidTransactionId === posted.transaction_id,
    );
    if (existingOnly && !existing)
      throw new SettlementConflict(
        "The settled charge is covered by an imported statement; review the pending charge before merging.",
      );
    if (
      pending.accountId !== accountId ||
      (existing && existing.accountId !== accountId)
    )
      throw new SettlementConflict(
        "Bank settlement account mismatch; no charges were merged.",
      );
    if (
      pending.status !== "pending" ||
      pending.splitGroupId ||
      existing?.splitGroupId
    )
      throw new SettlementConflict(
        "A bank-linked charge was split or already settled; review it before merging.",
      );
    if (rows.some((row) => row.id !== pending.id && row.id !== existing?.id))
      throw new SettlementConflict(
        "A settlement overlaps another imported charge; review it before merging.",
      );
    if (
      pending.classificationSource === "manual" &&
      existing?.classificationSource === "manual" &&
      (pending.categoryId !== existing.categoryId ||
        pending.fundId !== existing.fundId ||
        pending.incomeSourceId !== existing.incomeSourceId ||
        pending.isTransfer !== existing.isTransfer)
    )
      throw new SettlementConflict(
        "Both versions have different manual categories; no charges were merged.",
      );
    const survivor = existing ?? pending;
    const classification =
      pending.classificationSource === "manual" ? pending : survivor;
    const result = {
      kind: "settled",
      id: survivor.id,
      removedDuplicate: !!existing,
      removedCents: existing ? -pending.amountCents : 0,
      preservedManualCategory: classification.classificationSource === "manual",
      needsClassification:
        classification.classificationSource === "unclassified",
    } as const;
    if (!apply) return result;
    await tx
      .update(transactions)
      .set({
        postedOn: posted.date,
        amountCents,
        rawDescription,
        currency: posted.iso_currency_code ?? survivor.currency,
        status: "cleared",
        plaidTransactionId: posted.transaction_id,
        dedupeHash: hash,
        categoryId: classification.categoryId,
        fundId: classification.fundId,
        incomeSourceId: classification.incomeSourceId,
        isTransfer: classification.isTransfer,
        merchant: classification.merchant ?? survivor.merchant,
        classificationSource: classification.classificationSource,
        classificationConfidence: classification.classificationConfidence,
        classificationReason: classification.classificationReason,
        matchedRuleId: classification.matchedRuleId,
        notes:
          [
            ...new Set(
              [survivor.notes, pending.notes].filter(
                (note) => note !== null && note !== "",
              ),
            ),
          ].join("\n\n") || null,
        recurringSeriesId:
          survivor.recurringSeriesId ?? pending.recurringSeriesId,
        loggedAmountCents:
          survivor.loggedAmountCents ?? pending.loggedAmountCents,
        reconciledAt: new Date(),
        reconciliationNote: [
          ...new Set(
            [
              survivor.reconciliationNote,
              pending.reconciliationNote,
              `Bank linked this posted charge to the pending charge dated ${pending.postedOn}. ${result.preservedManualCategory ? "Manual category preserved." : "Category preserved."}`,
            ].filter(Boolean),
          ),
        ].join("\n"),
        updatedAt: new Date(),
      })
      .where(eq(transactions.id, survivor.id));
    if (existing)
      await tx
        .delete(transactions)
        .where(
          and(
            eq(transactions.id, pending.id),
            eq(transactions.status, "pending"),
          ),
        );
    return result;
  });
}
