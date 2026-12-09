"use client";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
} from "react";
import { fundScheduleAction } from "@/app/budgets/planning-actions";
import type { FundSchedule } from "@/lib/planning/fund-schedule";
import { formatCents } from "@/lib/money";

export function FundScheduleForm({
  fundId,
  name,
  month,
  schedule,
  estimateCents,
}: {
  fundId: string;
  name: string;
  month: string;
  schedule: FundSchedule | null;
  estimateCents: number;
}) {
  const [state, action, pending] = useActionState(fundScheduleAction, {});
  const [mode, setMode] = useState(schedule?.mode ?? "automatic");
  const [enabled, setEnabled] = useState(schedule?.enabled ?? true);
  const [amount, setAmount] = useState(
    ((schedule?.amountCents ?? estimateCents) / 100).toFixed(2),
  );
  const [weekday, setWeekday] = useState(schedule?.weekday ?? 2);
  const [dirty, setDirty] = useState(false);
  const feedback = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state.error) feedback.current?.focus();
    if (state.message) setDirty(false);
  }, [state]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  return (
    <form
      action={action}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => action(data));
      }}
      onChange={() => setDirty(true)}
      className="mt-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4"
    >
      <input type="hidden" name="fundId" value={fundId} />
      <input type="hidden" name="month" value={month} />
      <fieldset disabled={pending} className="min-w-0 space-y-3">
        <legend className="sr-only">{name} budget allocation</legend>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 font-medium">
          <input
            name="enabled"
            type="checkbox"
            role="switch"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
            aria-label={`Include ${name} planned transfers in budget`}
            className="h-5 w-5"
          />
          Include planned transfers in budget
        </label>
        <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="min-w-0">
            Plan source
            <select
              name="mode"
              className="field mt-1"
              value={mode}
              aria-label={`${name} plan source`}
              onChange={(event) => {
                const value = event.target.value;
                if (
                  value === "monthly" ||
                  value === "weekly" ||
                  value === "automatic"
                )
                  setMode(value);
              }}
            >
              <option value="monthly">Set monthly amount</option>
              <option value="weekly">Weekly transfers</option>
              <option value="automatic">Estimate from past transfers</option>
            </select>
          </label>
          {mode !== "automatic" && (
            <label className="min-w-0">
              {mode === "monthly"
                ? "Monthly allocation ($)"
                : "Weekly amount ($)"}
              <input
                className="field mt-1"
                name="amount"
                inputMode="decimal"
                autoComplete="off"
                required
                pattern="[0-9]+(\.[0-9]{1,2})?"
                aria-label={`${name} ${mode} amount`}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
          )}
          {mode === "weekly" && (
            <label className="min-w-0">
              Transfer day
              <select
                className="field mt-1"
                name="weekday"
                aria-label={`${name} transfer day`}
                value={weekday}
                onChange={(event) => setWeekday(Number(event.target.value))}
              >
                {[
                  "Sunday",
                  "Monday",
                  "Tuesday",
                  "Wednesday",
                  "Thursday",
                  "Friday",
                  "Saturday",
                ].map((day, index) => (
                  <option key={day} value={index}>
                    {day}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p className="text-xs text-[var(--color-ink-muted)]">
          {!enabled
            ? "Future transfers are excluded. Recorded transfers still reduce your available budget."
            : mode === "monthly"
              ? "Transfers already recorded count toward this monthly amount, so they are not counted twice. Transfers above the plan still count."
              : mode === "weekly"
                ? "Matching transfers within three days replace scheduled occurrences. Extra deposits do not cancel future weekly transfers."
                : `Current estimate: ${formatCents(estimateCents)} per month. Uses the last full month only when both previous months had similar contributions; otherwise the estimate is $0.`}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn" disabled={pending}>
            {pending ? "Saving…" : `Save ${name} allocation`}
          </button>
          {dirty && (
            <span className="text-xs text-[var(--color-ink-muted)]">
              Unsaved changes
            </span>
          )}
        </div>
      </fieldset>
      <p
        ref={feedback}
        tabIndex={-1}
        role={state.error ? "alert" : "status"}
        className={`mt-2 text-sm ${state.error ? "text-negative" : "text-positive"}`}
      >
        {dirty ? state.error : (state.error ?? state.message)}
      </p>
      <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
        Applies from {month} until the next saved revision. Updates your budget
        only; no bank transfers are scheduled.
      </p>
    </form>
  );
}
