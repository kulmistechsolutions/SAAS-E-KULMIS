"use client";

import { useSyncExternalStore } from "react";
import { ApiError } from "@/lib/api";
import { isMoneyToCents, MONEY_CENTS_MESSAGE, compareNames } from "@ekulmis/shared";
import {
  activeAcademicYear as getActiveAcademicYear,
  ensureAcademicsLoaded,
} from "@/lib/academics/store";
import { apiFinanceDashboard, type ApiFinanceDashboard } from "@/lib/fees/api";
import {
  apiCreateCategory,
  apiCreateExpense,
  apiDeleteCategory,
  apiDeleteExpense,
  apiListCategories,
  apiListExpenses,
  apiUpdateExpense,
  mapApiExpense,
} from "./api";
import { monthKey } from "./format";
import type {
  CreateCategoryInput,
  CreateExpenseInput,
  Expense,
  ExpenseDashboardSummary,
  ExpenseRow,
  ExpenseSortDir,
  ExpenseSortKey,
  ExpensesState,
  UpdateExpenseInput,
} from "./types";

const EMPTY: ExpensesState = {
  categories: [],
  expenses: [],
  recurring: [],
  audit: [],
  expenseSeq: 0,
  academicYear: "2024-2025",
  maxAttachmentMb: 5,
};

let state: ExpensesState | null = null;
let loaded = false;
const listeners = new Set<() => void>();

/**
 * Income / salary / net-income totals come from the server, which sums the
 * school's whole ledger in SQL. They used to be added up here from the fee and
 * salary stores' caches — a list capped at the newest 200 payments, behind a
 * refresh that swallowed its errors — which is why the same month could read
 * differently on two machines, and a failed load showed a confident $0.
 */
let financeCache: { month: string; data: ApiFinanceDashboard } | null = null;

export async function refreshFinanceForMonth(month: string): Promise<void> {
  const key = month.slice(0, 7);
  try {
    const data = await apiFinanceDashboard(key);
    financeCache = { month: key, data };
  } catch {
    // Drop the stale month rather than showing another month's totals as
    // though they were this one's; the card renders "—" until it loads.
    financeCache = null;
  }
  // A new state identity, not just a notification. The cache lives outside
  // the state object, so emitting on its own left useSyncExternalStore
  // comparing the same snapshot to itself and bailing out of the render —
  // which is why Net Income and the financial summary stayed on "—" long
  // after the server had answered.
  setState({ ...ensure() });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function emit() {
  listeners.forEach((l) => l());
}

function activeAcademicYear(): string {
  return getActiveAcademicYear();
}

function apiErr(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

export async function refreshExpenses(): Promise<void> {
  try {
    const [categories, expenseRows] = await Promise.all([
      apiListCategories(),
      apiListExpenses(),
      // The rows are stamped with the year, so it has to be known first.
      ensureAcademicsLoaded(),
    ]);
    const academicYear = activeAcademicYear();
    const expenses = expenseRows.map((e) => mapApiExpense(e, academicYear));
    setState({
      categories,
      expenses,
      recurring: state?.recurring ?? [],
      audit: state?.audit ?? [],
      expenseSeq: expenses.length,
      academicYear,
      maxAttachmentMb: state?.maxAttachmentMb ?? 5,
    });
  } catch {
    /* keep cache */
  }
}

function ensure(): ExpensesState {
  if (state) return state;
  if (typeof window === "undefined") return EMPTY;
  state = { ...EMPTY, academicYear: activeAcademicYear() };
  if (!loaded) {
    loaded = true;
    void refreshExpenses();
  }
  return state;
}

function setState(next: ExpensesState) {
  state = next;
  emit();
}

export function getExpensesState(): ExpensesState {
  return ensure();
}

export function useExpensesState(): ExpensesState {
  return useSyncExternalStore(subscribe, getExpensesState, () => EMPTY);
}

export function resetExpenses() {
  void refreshExpenses();
}

function logAudit(
  action: string,
  referenceNo?: string,
  detail?: string,
  user = "Admin User",
  role = "ADMINISTRATOR",
) {
  const s = ensure();
  setState({
    ...s,
    audit: [
      {
        id: `exp_audit_${Date.now()}`,
        action,
        user,
        role,
        referenceNo,
        at: new Date().toISOString(),
        detail,
      },
      ...s.audit,
    ].slice(0, 300),
  });
}

function activeExpenses(year?: string): Expense[] {
  const y = year ?? ensure().academicYear;
  return ensure().expenses.filter(
    (e) => e.status !== "DELETED" && e.academicYear === y,
  );
}

export function getExpense(id: string): Expense | undefined {
  return ensure().expenses.find((e) => e.id === id || e.referenceNo === id);
}

export function getCategory(id: string) {
  return ensure().categories.find((c) => c.id === id);
}

export function categoryName(id: string): string {
  return getCategory(id)?.name ?? "—";
}

export function totalExpenses(opts?: {
  academicYear?: string;
  month?: string;
  dateFrom?: string;
  dateTo?: string;
}): number {
  let list = activeExpenses(opts?.academicYear);
  if (opts?.month) {
    list = list.filter((e) => e.expenseDate.slice(0, 7) === opts.month);
  }
  if (opts?.dateFrom) {
    list = list.filter((e) => e.expenseDate >= opts.dateFrom!);
  }
  if (opts?.dateTo) {
    list = list.filter((e) => e.expenseDate <= opts.dateTo!);
  }
  return list.reduce((sum, e) => sum + e.amount, 0);
}

export function dashboardSummary(opts?: {
  academicYear?: string;
  month?: string;
}): ExpenseDashboardSummary {
  const s = ensure();
  const year = opts?.academicYear ?? s.academicYear;
  const month = opts?.month ?? monthKey();
  const today = new Date().toISOString().slice(0, 10);

  const yearExpenses = activeExpenses(year);
  const monthExpenses = yearExpenses.filter(
    (e) => e.expenseDate.slice(0, 7) === month.slice(0, 7),
  );
  const todayExpenses = yearExpenses.filter((e) => e.expenseDate === today);

  const catTotals = new Map<string, number>();
  for (const e of monthExpenses) {
    const name = categoryName(e.categoryId);
    catTotals.set(name, (catTotals.get(name) ?? 0) + e.amount);
  }
  let highest = "—";
  let highestAmt = 0;
  for (const [name, amt] of catTotals) {
    if (amt > highestAmt) {
      highestAmt = amt;
      highest = name;
    }
  }

  const totalExp = monthExpenses.reduce((sum, e) => sum + e.amount, 0);
  const finance =
    financeCache && financeCache.month === month.slice(0, 7)
      ? financeCache.data
      : null;
  const totalIncome = finance?.totalIncome ?? 0;
  const feeIncome = finance?.feeIncome ?? 0;
  const otherIncome = finance?.otherIncome ?? 0;
  const totalSalaries = finance?.totalSalaries ?? 0;
  const netIncome = finance?.netIncome ?? 0;

  const activeCats = s.categories.filter((c) => c.status === "ACTIVE");

  return {
    totalExpensesToday: todayExpenses.reduce((sum, e) => sum + e.amount, 0),
    totalExpensesThisMonth: totalExp,
    totalExpensesThisYear: yearExpenses.reduce((sum, e) => sum + e.amount, 0),
    totalCategories: activeCats.length,
    highestExpenseCategory: highest,
    pendingExpenses: yearExpenses.filter((e) => e.status === "PENDING").length,
    netIncome,
    totalFinancialOutflow: finance?.totalFinancialOutflow ?? 0,
    totalIncome,
    feeIncome,
    otherIncome,
    totalSalaries,
    // False while the server totals are still loading (or failed), so the
    // card can say "—" instead of asserting a wrong $0.
    financeLoaded: !!finance,
  };
}

/**
 * Every month of the academic year that has spending, oldest first.
 *
 * The dashboard could say what this month cost and what the year cost, but
 * not whether the month was normal — which is the question anyone looking at
 * an expense figure is actually asking. The whole year's expenses are already
 * loaded here, so the shape of the year costs nothing extra to draw.
 */
export function expensesByMonth(year?: string): {
  month: string;
  amount: number;
  count: number;
}[] {
  const map = new Map<string, { amount: number; count: number }>();
  for (const e of activeExpenses(year)) {
    const m = e.expenseDate.slice(0, 7);
    const cur = map.get(m) ?? { amount: 0, count: 0 };
    cur.amount += e.amount;
    cur.count += 1;
    map.set(m, cur);
  }
  return [...map.entries()]
    .map(([month, v]) => ({ month, ...v }))
    .sort((a, b) => a.month.localeCompare(b.month));
}

export function expensesByCategory(month?: string, year?: string) {
  const y = year ?? ensure().academicYear;
  const m = month ?? monthKey();
  const map = new Map<string, number>();
  for (const e of activeExpenses(y)) {
    if (e.expenseDate.slice(0, 7) !== m.slice(0, 7)) continue;
    const name = categoryName(e.categoryId);
    map.set(name, (map.get(name) ?? 0) + e.amount);
  }
  return [...map.entries()]
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount);
}

export function listExpenses(opts?: {
  academicYear?: string;
  categoryId?: string;
  paymentMethod?: string;
  dateFrom?: string;
  dateTo?: string;
  recordedBy?: string;
  search?: string;
  sortKey?: ExpenseSortKey;
  sortDir?: ExpenseSortDir;
}): ExpenseRow[] {
  const q = opts?.search?.trim().toLowerCase() ?? "";
  let list = activeExpenses(opts?.academicYear);

  if (opts?.categoryId) list = list.filter((e) => e.categoryId === opts.categoryId);
  if (opts?.paymentMethod) {
    list = list.filter((e) => e.paymentMethod === opts.paymentMethod);
  }
  if (opts?.dateFrom) list = list.filter((e) => e.expenseDate >= opts.dateFrom!);
  if (opts?.dateTo) list = list.filter((e) => e.expenseDate <= opts.dateTo!);
  if (opts?.recordedBy) {
    list = list.filter((e) =>
      e.recordedBy.toLowerCase().includes(opts.recordedBy!.toLowerCase()),
    );
  }

  const rows: ExpenseRow[] = list
    .filter((e) => {
      if (!q) return true;
      const cat = categoryName(e.categoryId);
      const hay = `${e.referenceNo} ${e.title} ${cat} ${e.paidTo}`.toLowerCase();
      return hay.includes(q);
    })
    .map((e, i) => ({
      id: e.id,
      serial: i + 1,
      referenceNo: e.referenceNo,
      title: e.title,
      categoryName: categoryName(e.categoryId),
      amount: e.amount,
      paymentMethod: e.paymentMethod,
      expenseDate: e.expenseDate,
      recordedBy: e.recordedBy,
      paidTo: e.paidTo,
      status: e.status,
    }));

  const key = opts?.sortKey ?? "expenseDate";
  const dir = opts?.sortDir ?? "desc";
  rows.sort((a, b) => {
    let cmp = 0;
    if (key === "amount") cmp = a.amount - b.amount;
    else if (key === "category") cmp = compareNames(a.categoryName, b.categoryName);
    else if (key === "title") cmp = a.title.localeCompare(b.title);
    else cmp = a.expenseDate.localeCompare(b.expenseDate);
    return dir === "asc" ? cmp : -cmp;
  });

  return rows.map((r, i) => ({ ...r, serial: i + 1 }));
}

export function recentExpenses(limit = 8): ExpenseRow[] {
  return listExpenses({ sortKey: "expenseDate", sortDir: "desc" }).slice(0, limit);
}

export async function createExpense(
  input: CreateExpenseInput,
): Promise<{ ok: boolean; error?: string; expense?: Expense }> {
  const s = ensure();
  if (!input.title.trim()) return { ok: false, error: "Expense title is required." };
  if (!input.categoryId) return { ok: false, error: "Category is required." };
  const cat = getCategory(input.categoryId);
  if (!cat) return { ok: false, error: "Invalid category." };
  if (cat.status === "INACTIVE") {
    return { ok: false, error: "Cannot use an inactive category." };
  }
  if (!input.amount || input.amount <= 0) {
    return { ok: false, error: "Amount must be greater than zero." };
  }
  if (!isMoneyToCents(input.amount)) {
    return { ok: false, error: MONEY_CENTS_MESSAGE + "." };
  }
  if (!input.paymentMethod) return { ok: false, error: "Payment method is required." };

  try {
    const expense = await apiCreateExpense(input, input.academicYear ?? s.academicYear);
    await refreshExpenses();
    logAudit("Expense Created", expense.referenceNo, expense.title);
    if (input.attachment) logAudit("Attachment Uploaded", expense.referenceNo);
    return { ok: true, expense };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to create expense.") };
  }
}

export async function updateExpense(
  input: UpdateExpenseInput,
): Promise<{ ok: boolean; error?: string; expense?: Expense }> {
  const s = ensure();
  const existing = s.expenses.find((e) => e.id === input.id);
  if (!existing || existing.status === "DELETED") {
    return { ok: false, error: "Expense not found." };
  }
  if (input.amount !== undefined && input.amount <= 0) {
    return { ok: false, error: "Amount must be greater than zero." };
  }
  if (input.amount !== undefined && !isMoneyToCents(input.amount)) {
    return { ok: false, error: MONEY_CENTS_MESSAGE + "." };
  }
  if (input.categoryId) {
    const cat = getCategory(input.categoryId);
    if (!cat) return { ok: false, error: "Invalid category." };
    if (cat.status === "INACTIVE") {
      return { ok: false, error: "Cannot use an inactive category." };
    }
  }

  const merged = {
    title: input.title?.trim() ?? existing.title,
    categoryId: input.categoryId ?? existing.categoryId,
    amount: input.amount ?? existing.amount,
    expenseDate: input.expenseDate ?? existing.expenseDate,
    paymentMethod: input.paymentMethod ?? existing.paymentMethod,
    paidTo: input.paidTo?.trim() ?? existing.paidTo,
    description: input.description !== undefined ? input.description : existing.description,
  };

  try {
    const expense = await apiUpdateExpense(existing.id, merged, existing.academicYear ?? s.academicYear);
    await refreshExpenses();
    logAudit("Expense Updated", expense.referenceNo);
    return { ok: true, expense };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to update expense.") };
  }
}

export async function deleteExpense(id: string): Promise<{ ok: boolean; error?: string }> {
  const s = ensure();
  const existing = s.expenses.find((e) => e.id === id);
  if (!existing || existing.status === "DELETED") {
    return { ok: false, error: "Expense not found." };
  }
  try {
    await apiDeleteExpense(id);
    await refreshExpenses();
    logAudit("Expense Deleted", existing.referenceNo);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to delete expense.") };
  }
}

export async function createCategory(
  input: CreateCategoryInput,
): Promise<{ ok: boolean; error?: string }> {
  const s = ensure();
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Category name is required." };
  if (s.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: "Category already exists." };
  }
  try {
    await apiCreateCategory(input);
    await refreshExpenses();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to create category.") };
  }
}

export async function toggleCategoryStatus(
  id: string,
): Promise<{ ok: boolean; error?: string }> {
  const s = ensure();
  const cat = s.categories.find((c) => c.id === id);
  if (!cat) return { ok: false, error: "Category not found." };
  if (cat.status === "INACTIVE") {
    setState({
      ...s,
      categories: s.categories.map((c) =>
        c.id === id ? { ...c, status: "ACTIVE" as const } : c,
      ),
    });
    return { ok: true };
  }
  try {
    await apiDeleteCategory(id);
    await refreshExpenses();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to deactivate category.") };
  }
}

export function generateRecurringDue(): number {
  const s = ensure();
  const today = new Date().toISOString().slice(0, 10);
  let created = 0;

  for (const rec of s.recurring.filter((r) => r.active)) {
    if (rec.nextDueDate > today) continue;
    void createExpense({
      title: rec.title,
      categoryId: rec.categoryId,
      amount: rec.amount,
      expenseDate: rec.nextDueDate,
      academicYear: rec.academicYear,
      paymentMethod: rec.paymentMethod,
      paidTo: rec.paidTo,
      description: rec.description ?? `Auto-generated recurring expense (${rec.frequency})`,
      recordedBy: "System",
    }).then((res) => {
      if (res.ok) {
        created += 1;
        const next = new Date(rec.nextDueDate);
        if (rec.frequency === "MONTHLY") next.setMonth(next.getMonth() + 1);
        else if (rec.frequency === "QUARTERLY") next.setMonth(next.getMonth() + 3);
        else next.setFullYear(next.getFullYear() + 1);
        setState({
          ...getExpensesState(),
          recurring: getExpensesState().recurring.map((r) =>
            r.id === rec.id ? { ...r, nextDueDate: next.toISOString().slice(0, 10) } : r,
          ),
        });
      }
    });
  }
  return created;
}

/** Expense rows as a table any export format can carry. */
export function expensesExportSpec(rows: ExpenseRow[]): import("@/lib/export/table-export").ExportSpec {
  const total = rows.reduce((a, r) => a + Number(r.amount || 0), 0);
  return {
    title: "Expenses",
    fileName: "expenses",
    subtitle: [`${rows.length} expense(s) · Total ${total.toLocaleString(undefined, { maximumFractionDigits: 2 })}`],
    columns: [
      { key: "referenceNo", label: "Reference" },
      { key: "title", label: "Title" },
      { key: "categoryName", label: "Category" },
      { key: "amount", label: "Amount", align: "right" },
      { key: "paymentMethod", label: "Payment Method" },
      { key: "expenseDate", label: "Date" },
      { key: "paidTo", label: "Vendor" },
      { key: "recordedBy", label: "Recorded By" },
      { key: "status", label: "Status" },
    ],
    rows: rows.map((r) => ({
      referenceNo: r.referenceNo,
      title: r.title,
      categoryName: r.categoryName,
      amount: Number(r.amount),
      paymentMethod: r.paymentMethod,
      expenseDate: r.expenseDate,
      paidTo: r.paidTo,
      recordedBy: r.recordedBy,
      status: r.status,
    })),
  };
}

export function exportExpensesCsv(rows: ExpenseRow[]) {
  const header =
    "Reference,Title,Category,Amount,Payment Method,Date,Vendor,Recorded By,Status\n";
  const body = rows
    .map((r) =>
      [
        r.referenceNo,
        `"${r.title}"`,
        r.categoryName,
        r.amount,
        r.paymentMethod,
        r.expenseDate,
        `"${r.paidTo}"`,
        r.recordedBy,
        r.status,
      ].join(","),
    )
    .join("\n");
  const blob = new Blob([header + body], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "expenses.csv";
  a.click();
  URL.revokeObjectURL(url);
  logAudit("Expense Exported", undefined, `${rows.length} rows`);
}
