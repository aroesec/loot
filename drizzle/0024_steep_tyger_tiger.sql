ALTER TABLE "income_plans" ADD COLUMN "receipt_mode" text DEFAULT 'payments' NOT NULL;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "income_source_id" uuid;