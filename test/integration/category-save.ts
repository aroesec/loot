/** Run against a disposable local database after migrations and seeding. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { categories, transactions, merchantRules } from "@/db/schema";
import { applyCorrection } from "@/lib/classify/correct";
import { reapplyAllRules } from "@/lib/classify/rules";
if (!["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL ?? "http://invalid").hostname)) throw new Error("Use a disposable local database.");
const id = randomUUID();
const description = `Category save fixture ${randomUUID()}`;
async function run() {
  const cats = await db.select().from(categories).where(inArray(categories.slug, ["general-merchandise", "personal-care"]));
  const original = cats.find(c => c.slug === "general-merchandise");
  const target = cats.find(c => c.slug === "personal-care");
  assert.ok(original && target);
  await db.insert(transactions).values({id, rawDescription: description, merchant: description, postedOn: "2099-01-01", amountCents: -1234, dedupeHash: randomUUID(), categoryId: original.id, classificationSource: "rule", status: "cleared"});
  for (const learn of [false, true]) {
    assert.equal((await applyCorrection({transactionId:id, categoryId:target.id, learn})).ok, true);
    await reapplyAllRules();
    const [saved] = await db.select().from(transactions).where(eq(transactions.id,id));
    assert.equal(saved?.categoryId,target.id);
    assert.equal(saved?.classificationSource,"manual");
    assert.equal(saved?.isTransfer,false);
  }
  assert.deepEqual(await applyCorrection({transactionId:randomUUID(),categoryId:target.id,learn:false}),{ok:false,reason:"not-found"});
  assert.deepEqual(await applyCorrection({transactionId:id,categoryId:randomUUID(),learn:false}),{ok:false,reason:"not-found"});
  console.log("PASS: category corrections persist with learning off/on, survive rule processing, and report missing records.");
}
run().finally(async()=>{
  await db.delete(transactions).where(eq(transactions.id,id));
  await db.delete(merchantRules).where(eq(merchantRules.merchantName,description));
}).then(()=>process.exit(0)).catch(error=>{console.error(error);process.exit(1);});
