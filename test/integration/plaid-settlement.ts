import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { accounts, categories, transactions } from "@/db/schema";
import { settlePlaidPending } from "@/lib/plaid/settle-pending";

if (
  !["localhost", "127.0.0.1"].includes(
    new URL(process.env.DATABASE_URL ?? "http://invalid").hostname,
  )
)
  throw new Error("Use a disposable local database.");
const accountId = randomUUID();
const prefix = randomUUID();
async function run() {
  await db
    .insert(accounts)
    .values({ id: accountId, name: "Settlement test", kind: "checking" });
  const cats = await db
    .select()
    .from(categories)
    .where(inArray(categories.slug, ["personal-care", "general-merchandise"]));
  const personal = cats.find((c) => c.slug === "personal-care")!;
  const general = cats.find((c) => c.slug === "general-merchandise")!;
  const pending = async (key: string) => {
    const [row] = await db
      .insert(transactions)
      .values({
        accountId,
        postedOn: "2096-12-01",
        amountCents: -1234,
        rawDescription: "Pending test purchase",
        merchant: "Test merchant",
        categoryId: personal.id,
        classificationSource: "manual",
        classificationReason: "Set by you",
        classificationConfidence: 1,
        notes: "User note",
        status: "pending",
        plaidTransactionId: `${prefix}-pending-${key}`,
        dedupeHash: randomUUID(),
      })
      .returning();
    assert.ok(row);
    return row;
  };
  const bank = (key: string) => ({
    transaction_id: `${prefix}-posted-${key}`,
    pending_transaction_id: `${prefix}-pending-${key}`,
    pending: false,
    date: "2096-12-03",
    amount: 15.34,
    name: `Posted test purchase ${key}`,
    original_description: null,
    iso_currency_code: "USD",
  });
  // A new posted ID must settle the original row, even with changed amount/date.
  const original = await pending("new");
  await settlePlaidPending({ accountId, posted: bank("new"), apply: true });
  const [settled] = await db
    .select()
    .from(transactions)
    .where(eq(transactions.id, original.id));
  assert.ok(settled);
  assert.equal(settled.amountCents, -1534);
  assert.equal(settled.status, "cleared");
  assert.equal(settled.categoryId, personal.id);
  assert.equal(settled.notes, "User note");
  assert.equal(
    (await settlePlaidPending({ accountId, posted: bank("new"), apply: true }))
      .kind,
    "unmatched",
  );

  // Repair a previously imported duplicate; preview is inert, both notes survive.
  const stale = await pending("old");
  const [duplicate] = await db
    .insert(transactions)
    .values({
      accountId,
      postedOn: "2096-12-03",
      amountCents: -1534,
      rawDescription: "Posted test purchase old",
      merchant: "Test merchant",
      categoryId: general.id,
      classificationSource: "rule",
      notes: "Posted note",
      plaidTransactionId: bank("old").transaction_id,
      dedupeHash: randomUUID(),
    })
    .returning();
  assert.ok(duplicate);
  const preview = await settlePlaidPending({
    accountId,
    posted: bank("old"),
    apply: false,
    existingOnly: true,
  });
  assert.equal(preview.kind, "settled");
  assert.equal(
    (await db.select().from(transactions).where(eq(transactions.id, stale.id)))
      .length,
    1,
  );
  await settlePlaidPending({
    accountId,
    posted: bank("old"),
    apply: true,
    existingOnly: true,
  });
  const [repaired] = await db
    .select()
    .from(transactions)
    .where(eq(transactions.id, duplicate.id));
  assert.ok(repaired);
  assert.equal(repaired.categoryId, personal.id);
  assert.equal(repaired.classificationSource, "manual");
  assert.equal(repaired.notes, "Posted note\n\nUser note");
  assert.equal(
    (await db.select().from(transactions).where(eq(transactions.id, stale.id)))
      .length,
    0,
  );

  // Similar charges without a bank link must stay separate; conflicting manual
  // decisions and split transactions are never silently overwritten.
  const conflict = await pending("conflict");
  await db
    .insert(transactions)
    .values({
      accountId,
      postedOn: "2096-12-03",
      amountCents: -1534,
      rawDescription: "Posted test purchase conflict",
      categoryId: general.id,
      classificationSource: "manual",
      plaidTransactionId: bank("conflict").transaction_id,
      dedupeHash: randomUUID(),
    });
  assert.equal(
    (
      await settlePlaidPending({
        accountId,
        posted: { ...bank("conflict"), pending_transaction_id: null },
        apply: true,
      })
    ).kind,
    "unmatched",
  );
  await assert.rejects(
    settlePlaidPending({ accountId, posted: bank("conflict"), apply: true }),
    /different manual categories/,
  );
  assert.equal(
    (
      await db
        .select()
        .from(transactions)
        .where(eq(transactions.id, conflict.id))
    ).length,
    1,
  );
  await assert.rejects(
    settlePlaidPending({
      accountId: randomUUID(),
      posted: bank("conflict"),
      apply: true,
    }),
    /account mismatch/,
  );
  const split = await pending("split");
  await db
    .update(transactions)
    .set({ splitGroupId: randomUUID(), splitOriginalCents: -1234 })
    .where(eq(transactions.id, split.id));
  await assert.rejects(
    settlePlaidPending({ accountId, posted: bank("split"), apply: true }),
    /split or already settled/,
  );
  const covered = await pending("covered");
  await assert.rejects(
    settlePlaidPending({
      accountId,
      posted: bank("covered"),
      apply: true,
      existingOnly: true,
    }),
    /covered by an imported statement/,
  );
  assert.equal(
    (
      await db
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.id, covered.id),
            eq(transactions.status, "pending"),
          ),
        )
    ).length,
    1,
  );
  console.log(
    "PASS: settlement, changed amounts, manual categories, notes, duplicate repair, dry run, retries, missing links, conflicts, account isolation, splits, and statement coverage.",
  );
}
run()
  .finally(async () => {
    await db.delete(transactions).where(eq(transactions.accountId, accountId));
    await db.delete(accounts).where(eq(accounts.id, accountId));
  })
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
