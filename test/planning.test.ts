import { calculateActuals } from "@/lib/planning/actuals-logic";
import {
  plannedFundForecast,
  weeklyFundForecast,
} from "@/lib/planning/fund-schedule";
import { describe, it, expect } from "vitest";
import {
  fundForecast,
  suggestExpenses,
  projectExpenses,
  categoryForecast,
  budgetAlert,
  latestExpensePlans,
} from "@/lib/planning/logic";
const row = {
  id: "first",
  accountId: "checking",
  categoryId: "phone",
  merchant: "Example phone",
  amountCents: -9000,
  postedOn: "2026-08-15",
  isTransfer: false,
  status: "cleared",
};
const second = {
  ...row,
  id: "second",
  postedOn: "2026-09-15",
  amountCents: -9500,
};
const plan = {
  accountId: "checking",
  categoryId: "phone",
  merchant: "Example phone",
  name: "Phone bill",
  amountCents: 9500,
  effectiveMonth: "2026-10",
  enabled: true,
};
describe("expense approval and budget forecasts", () => {
  it("suggests two recent monthly charges before this month's charge arrives", () => {
    const suggestions = suggestExpenses({
      month: "2026-10",
      rows: [row, second],
    });
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]?.amountCents).toBe(9500);
    expect(
      projectExpenses({ month: "2026-10", plans: [], rows: [row, second] }),
    ).toEqual([]);
  });
  it("does not merge accounts or categories, include transfers, income or pending charges, or suggest frequent shopping", () => {
    for (const changed of [
      { accountId: "other" },
      { categoryId: "other" },
      { isTransfer: true },
      { amountCents: 9000 },
      { status: "pending" },
      { postedOn: "2026-09-01" },
    ])
      expect(
        suggestExpenses({
          month: "2026-10",
          rows: [row, { ...second, ...changed }],
        }),
      ).toEqual([]);
    expect(
      suggestExpenses({
        month: "2026-10",
        rows: [row, second, { ...second, id: "third", postedOn: "2026-09-20" }],
      }),
    ).toEqual([]);
  });
  it("replaces an approved estimate with the actual recorded charge, including pending ledger spending", () => {
    expect(
      projectExpenses({ month: "2026-10", plans: [plan], rows: [] })[0]
        ?.remainingCents,
    ).toBe(9500);
    const payment = {
      ...second,
      postedOn: "2026-10-16",
      amountCents: -8800,
      status: "pending",
    };
    const [projection] = projectExpenses({
      month: "2026-10",
      plans: [plan],
      rows: [payment, payment],
    });
    expect(projection?.remainingCents).toBe(0);
    expect(projection?.recordedCents).toBe(8800);
    expect(
      projectExpenses({ month: "2026-11", plans: [plan], rows: [payment] })[0]
        ?.remainingCents,
    ).toBe(9500);
  });
  it("counts a shortened merchant once when the statement confirms the full biller", () => {
    const payment = { ...second, postedOn: "2026-10-15", merchant: "Example",
      rawDescription: "ACH EXAMPLE PHONE 10/14" };
    const project = (plans: typeof plan[]) =>
      projectExpenses({ month: "2026-10", plans, rows: [payment] });
    expect(project([plan])[0]).toMatchObject({ recordedCents: 9500, remainingCents: 0 });
    const exact = { ...plan, merchant: "Example" };
    expect(project([plan, exact]).map((bill) => bill.remainingCents)).toEqual([9500, 0]);
  });
  it("keeps estimates when a shortened label lacks unique supporting evidence", () => {
    const payment = { ...second, postedOn: "2026-10-15", merchant: "Example",
      rawDescription: "Example Phone Plus" };
    const plans = [plan, { ...plan, merchant: "Example Phone Plus" }];
    const bills = projectExpenses({ month: "2026-10", plans, rows: [payment] });
    expect(bills.map((bill) => bill.remainingCents)).toEqual([9500, 9500]);
    const unrelated = { ...payment, rawDescription: "Example Phonebook" };
    expect(projectExpenses({ month: "2026-10", plans: [plan], rows: [unrelated] })[0]?.remainingCents).toBe(9500);
  });
  it("preserves month-effective approvals and dismissals", () => {
    const paused = { ...plan, effectiveMonth: "2026-11", enabled: false };
    expect(
      latestExpensePlans({ month: "2026-10", plans: [plan, paused] })[0]
        ?.enabled,
    ).toBe(true);
    expect(
      projectExpenses({ month: "2026-11", plans: [plan, paused], rows: [] }),
    ).toEqual([]);
  });
  it("includes approved bills inside the category budget without adding both", () => {
    expect(
      categoryForecast({
        spentCents: 90000,
        availableCents: 120000,
        recurringRemainingCents: 10000,
      }),
    ).toBe(120000);
    expect(
      categoryForecast({
        spentCents: 90000,
        availableCents: 95000,
        recurringRemainingCents: 10000,
      }),
    ).toBe(100000);
    expect(
      categoryForecast({
        spentCents: 3000,
        availableCents: 0,
        recurringRemainingCents: 9000,
      }),
    ).toBe(12000);
  });
  it("warns at 75 percent and distinguishes no budget, limit and overspending", () => {
    expect(
      budgetAlert({
        spentCents: 90000,
        availableCents: 120000,
        hasBudget: true,
      }),
    ).toBe("Approaching the limit");
    expect(
      budgetAlert({
        spentCents: 120000,
        availableCents: 120000,
        hasBudget: true,
      }),
    ).toBe("At the limit");
    expect(
      budgetAlert({
        spentCents: 120001,
        availableCents: 120000,
        hasBudget: true,
      }),
    ).toBe("Over budget");
    expect(
      budgetAlert({ spentCents: 100, availableCents: 0, hasBudget: false }),
    ).toBe("No budget set");
  });
});

describe("savings and investment cash allocation", () => {
  it("reserves remaining repeat contributions and replaces estimates with actual transfers", () => {
    expect(
      fundForecast({
        contributedCents: 20000,
        withdrawnCents: 3000,
        previousCents: 50000,
        earlierCents: 50000,
      }),
    ).toEqual({
      recurringCents: 50000,
      remainingCents: 30000,
      recordedCents: 17000,
      forecastCents: 47000,
    });
    expect(
      fundForecast({
        contributedCents: 60000,
        withdrawnCents: 0,
        previousCents: 50000,
        earlierCents: 50000,
      }).forecastCents,
    ).toBe(60000);
  });
  it("does not infer a schedule from one-off or widely varying contributions", () => {
    for (const earlierCents of [0, 10000]) {
      expect(
        fundForecast({
          contributedCents: 20000,
          withdrawnCents: 25000,
          previousCents: 50000,
          earlierCents,
        }),
      ).toEqual({
        recurringCents: 0,
        remainingCents: 0,
        recordedCents: -5000,
        forecastCents: -5000,
      });
    }
  });
});

describe("weekly fund plans", () => {
  const schedule = {
    fundId: "test-fund",
    effectiveMonth: "2026-10",
    amountCents: 20000,
    weekday: 2,
    enabled: true,
  };
  it("keeps weekly transfers reserved despite a large one-off deposit and matches a delayed posting once", () => {
    const rows = [6, 14, 20].map((day) => ({
      id: String(day),
      postedOn: `2026-10-${String(day).padStart(2, "0")}`,
      amountCents: -20000,
    }));
    const result = weeklyFundForecast({
      month: "2026-10",
      schedule,
      contributedCents: 160000,
      withdrawnCents: 10000,
      rows: [
        ...rows,
        rows[0]!,
        { id: "extra", postedOn: "2026-10-16", amountCents: -100000 },
      ],
    });
    expect(result.remainingCents).toBe(20000);
    expect(result.forecastCents).toBe(170000);
  });
  it("counts five-week months and stops reserving when paused", () => {
    expect(
      weeklyFundForecast({
        month: "2026-12",
        schedule,
        contributedCents: 0,
        withdrawnCents: 0,
        rows: [],
      }).remainingCents,
    ).toBe(100000);
    expect(
      weeklyFundForecast({
        month: "2026-12",
        schedule: { ...schedule, enabled: false },
        contributedCents: 20000,
        withdrawnCents: 0,
        rows: [],
      }).forecastCents,
    ).toBe(20000);
  });
});

describe("monthly actuals", () => {
  it("reconciles real income, expenses, and net fund transfers without counting both sides or pending money", () => {
    const row = {
      id: "base",
      amountCents: 100000,
      status: "cleared",
      isTransfer: false,
      fundingSide: false,
      fundKind: null,
    };
    const saved = {
      ...row,
      id: "saved",
      amountCents: -20000,
      isTransfer: true,
      fundingSide: true,
      fundKind: "savings" as const,
    };
    const totals = calculateActuals([
      row,
      { ...row, id: "expense", amountCents: -30000 },
      saved,
      saved,
      {
        ...saved,
        id: "receiving-side",
        amountCents: 20000,
        fundingSide: false,
      },
      { ...saved, id: "withdrawal", amountCents: 5000 },
      { ...row, id: "pending-pay", amountCents: 90000, status: "pending" },
      { ...saved, id: "pending-save", status: "pending" },
    ]);
    expect(totals.incomeCents).toBe(100000);
    expect(totals.spentCents).toBe(30000);
    expect(totals.savedCents).toBe(15000);
    expect(totals.furtherSavingsCents).toBe(55000);
    expect(totals.pendingCount).toBe(2);
  });
  it("does not call a negative monthly cash flow money available to save", () => {
    const totals = calculateActuals([
      {
        id: "saving-from-prior-cash",
        amountCents: -20000,
        status: "cleared",
        isTransfer: true,
        fundingSide: true,
        fundKind: "investment",
      },
    ]);
    expect(totals.savedCents).toBe(20000);
    expect(totals.leftCents).toBe(-20000);
    expect(totals.furtherSavingsCents).toBe(0);
    expect(calculateActuals([]).furtherSavingsCents).toBe(0);
  });
});

describe("editable fund allocations", () => {
  const base = {
    month: "2026-12",
    contributedCents: 30000,
    withdrawnCents: 5000,
    previousCents: 90000,
    earlierCents: 90000,
    rows: [],
  };
  const schedule = {
    fundId: "test",
    effectiveMonth: "2026-12",
    amountCents: 80000,
    weekday: 2,
    enabled: true,
    mode: "monthly" as const,
  };
  it("replaces historical estimates with the monthly target without adding recorded transfers twice", () => {
    expect(plannedFundForecast({ ...base, schedule })).toMatchObject({
      remainingCents: 50000,
      forecastCents: 75000,
    });
    expect(
      plannedFundForecast({ ...base, contributedCents: 100000, schedule }),
    ).toMatchObject({ remainingCents: 0, forecastCents: 95000 });
  });
  it("keeps actual transfers when off or zero and restores history only when explicitly selected", () => {
    expect(
      plannedFundForecast({
        ...base,
        schedule: { ...schedule, enabled: false },
      }).forecastCents,
    ).toBe(25000);
    expect(
      plannedFundForecast({
        ...base,
        schedule: { ...schedule, amountCents: 0 },
      }).forecastCents,
    ).toBe(25000);
    expect(
      plannedFundForecast({
        ...base,
        schedule: { ...schedule, mode: "automatic" },
      }).forecastCents,
    ).toBe(85000);
    expect(
      plannedFundForecast({
        ...base,
        schedule: { ...schedule, mode: "automatic", enabled: false },
      }).forecastCents,
    ).toBe(25000);
  });
});
