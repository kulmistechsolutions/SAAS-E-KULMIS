"use client";

import { useSyncExternalStore } from "react";
import { ApiError } from "@/lib/api";
import {
  activeAcademicYear as getActiveAcademicYear,
  ensureAcademicsLoaded,
} from "@/lib/academics/store";
import { monthKey as buildMonthKey } from "@/lib/fees/format";
import { formatMoney } from "@/lib/settings/currency";
import { getTeachersState, refreshTeachers } from "@/lib/teachers/store";
import { ensureEmployeesLoaded, getEmployeesState } from "@/lib/employees/store";
import {
  apiCreateSalary,
  apiDeleteSalary,
  apiListSalaries,
  apiPaySalary,
  apiReverseSalaryPayment,
  apiSalaryPayments,
  mapApiSalary,
} from "./api";
import { monthKey, monthLabel } from "./format";
export { duplicatePeople } from "@ekulmis/shared";
import type {
  Employee,
  PaymentMethod,
  PaySalaryInput,
  PayrollRecord,
  PayrollRow,
  PayrollStatus,
  SalaryDashboardSummary,
  SalaryPayment,
  SalaryState,
} from "./types";
import { compareNames } from "@ekulmis/shared";

const EMPTY: SalaryState = {
  employees: [],
  payroll: [],
  payments: [],
  audit: [],
  employeeSeq: 0,
  activePayrollMonth: buildMonthKey(new Date().getFullYear(), new Date().getMonth() + 1),
  academicYear: "2024-2025",
};

let state: SalaryState | null = null;
let loaded = false;
const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function emit() {
  listeners.forEach((l) => l());
}

function setState(next: SalaryState) {
  state = next;
  emit();
}

function apiErr(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

function activeAcademicYear(): string {
  return getActiveAcademicYear();
}

export async function refreshSalaries(year?: number, month?: number): Promise<void> {
  try {
    const [rows] = await Promise.all([
      apiListSalaries(year, month),
      // The rows are stamped with the year, so it has to be known first.
      ensureAcademicsLoaded(),
    ]);
    const academicYear = activeAcademicYear();
    const mapped = rows.map((row) => mapApiSalary(row, academicYear));

    // A year/month filter narrows what the API returns — merge those rows
    // into whatever payroll is already loaded instead of replacing the
    // whole list with just this filtered slice. Previously a filtered call
    // (made after paying or reversing a single payroll row) wholesale
    // overwrote `payroll`, so every OTHER month already on screen vanished
    // from Salary History until a full page reload brought them back.
    const isFiltered = year !== undefined || month !== undefined;
    const base = isFiltered ? ensure() : null;

    const employees = new Map(base ? base.employees.map((e) => [e.id, e]) : []);
    const payrollById = new Map(base ? base.payroll.map((p) => [p.id, p]) : []);
    for (const m of mapped) {
      employees.set(m.employee.id, m.employee);
      payrollById.set(m.payroll.id, m.payroll);
    }
    const payroll = [...payrollById.values()];

    // The month the school is in, not the last one it ran.
    //
    // This used to be the newest month that already had payroll, so a school
    // that ran August and came back in September opened on August, pressed
    // Generate, and was told payroll had "already been generated this month" —
    // about a month it was not in. Eight schools were sitting on a month
    // behind, reporting that payroll could not be created at all. The picker
    // still lists every month; only where it starts has changed.
    const activeMonth = buildMonthKey(
      new Date().getFullYear(),
      new Date().getMonth() + 1,
    );

    setState({
      employees: [...employees.values()],
      payroll,
      payments: state?.payments ?? [],
      audit: state?.audit ?? [],
      employeeSeq: employees.size,
      activePayrollMonth: activeMonth,
      academicYear,
    });
  } catch {
    /* keep cache */
  }
}

function ensure(): SalaryState {
  if (state) return state;
  if (typeof window === "undefined") return EMPTY;
  state = { ...EMPTY, academicYear: activeAcademicYear() };
  if (!loaded) {
    loaded = true;
    void refreshSalaries();
  }
  return state;
}

export function getSalaryState(): SalaryState {
  return ensure();
}

export function useSalaryState(): SalaryState {
  return useSyncExternalStore(subscribe, getSalaryState, () => EMPTY);
}

export function resetSalary() {
  void refreshSalaries();
}

function logAudit(
  action: string,
  employee?: string,
  detail?: string,
  user = "Admin User",
  role = "ADMINISTRATOR",
) {
  const s = ensure();
  setState({
    ...s,
    audit: [
      {
        id: `sal_${Date.now()}`,
        action,
        user,
        role,
        employee,
        at: new Date().toISOString(),
        detail,
      },
      ...s.audit,
    ].slice(0, 300),
  });
}

export function getEmployee(id: string): Employee | undefined {
  return ensure().employees.find((e) => e.id === id || e.code === id || e.teacherId === id);
}

export function getPayroll(id: string): PayrollRecord | undefined {
  return ensure().payroll.find((p) => p.id === id);
}

export function activePayrollMonth(): string {
  return ensure().activePayrollMonth;
}

export function availableMonths(): string[] {
  const s = ensure();
  const set = new Set(s.payroll.map((p) => p.payrollMonth));
  set.add(s.activePayrollMonth);
  // The twelve months before this one, even with no payroll yet: a month the
  // school paid by hand and never entered (October, written up in November)
  // has to be reachable to generate and settle it after the fact.
  const now = new Date();
  for (let i = 1; i <= 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    set.add(buildMonthKey(d.getFullYear(), d.getMonth() + 1));
  }
  return [...set].sort((a, b) => b.localeCompare(a));
}

export function totalSalariesForMonth(month?: string): number {
  const s = ensure();
  const m = month ?? s.activePayrollMonth;
  // Every row's `amountPaid` is money already handed over, so a PARTIAL row
  // counts too. Filtering to status === "PAID" made a month where nobody was
  // fully paid report $0 of salary outflow, inflating Net Income by exactly
  // what had been paid.
  return s.payroll
    .filter((p) => p.payrollMonth === m)
    .reduce((sum, p) => sum + p.amountPaid, 0);
}

export function totalPayrollDue(month?: string): number {
  const s = ensure();
  const m = month ?? s.activePayrollMonth;
  return s.payroll
    .filter((p) => p.payrollMonth === m)
    .reduce((sum, p) => sum + p.netSalary, 0);
}

export function dashboardSummary(month?: string): SalaryDashboardSummary {
  const s = ensure();
  const m = month ?? s.activePayrollMonth;
  const active = s.employees.filter((e) => e.employmentStatus === "ACTIVE");
  const monthPayroll = s.payroll.filter((p) => p.payrollMonth === m);

  const monthlyPayroll = monthPayroll.reduce((sum, p) => sum + p.netSalary, 0);
  const salariesPaid = monthPayroll.reduce((sum, p) => sum + p.amountPaid, 0);
  const pendingSalaries = monthPayroll.filter((p) => p.status === "PENDING").length;
  const partialPayments = monthPayroll.filter((p) => p.status === "PARTIAL").length;

  const payrollAllTime = s.payroll.reduce((sum, p) => sum + p.netSalary, 0);

  return {
    totalEmployees: active.length,
    totalTeachers: active.filter((e) => e.type === "TEACHER").length,
    totalStaff: active.filter((e) => e.type === "STAFF").length,
    monthlyPayroll,
    salariesPaid,
    // Never below zero: an overpaid month is a thing to investigate, not a
    // negative amount owed to a teacher.
    outstanding: Math.max(0, monthlyPayroll - salariesPaid),
    pendingSalaries,
    partialPayments,
    payrollAllTime,
  };
}

/**
 * The staff number a person is actually known by.
 *
 * A salary row carries only the teacher or employee id it belongs to, so the
 * payroll list was showing a database key — "cmst15kmq00syqq01fa1t5pfp" — under
 * every name, on screen and on the printed payslip. The real number is on the
 * teacher or employee record, so it is looked up there; when neither is loaded
 * or neither has one, this returns nothing at all, because a blank is honest
 * and a key pretending to be a staff number is not.
 */
export function staffCode(employeeId: string, teacherId?: string | null): string {
  if (teacherId) {
    const t = getTeachersState().teachers.find((x) => x.id === teacherId);
    if (t?.code) return t.code;
  }
  const e = getEmployeesState().employees.find((x) => x.id === employeeId);
  if (e?.code) return e.code;
  return "";
}

/** A cuid is a key, not a code — never show one as an identifier. */
function looksLikeKey(code: string): boolean {
  return /^c[a-z0-9]{20,}$/i.test(code);
}

export function payrollRows(opts?: {
  month?: string;
  position?: string;
  status?: PayrollStatus;
  search?: string;
  type?: string;
}): PayrollRow[] {
  const s = ensure();
  const m = opts?.month ?? s.activePayrollMonth;
  const empMap = new Map(s.employees.map((e) => [e.id, e]));
  const q = opts?.search?.trim().toLowerCase() ?? "";

  let rows = s.payroll.filter((p) => p.payrollMonth === m);

  if (opts?.status) rows = rows.filter((p) => p.status === opts.status);
  if (opts?.position) {
    rows = rows.filter((p) => empMap.get(p.employeeId)?.position === opts.position);
  }
  if (opts?.type) {
    rows = rows.filter((p) => empMap.get(p.employeeId)?.type === opts.type);
  }

  return rows
    .map((p) => {
      const emp = empMap.get(p.employeeId);
      if (!emp) return null;
      if (q) {
        const hay = `${emp.code} ${emp.fullName} ${emp.position}`.toLowerCase();
        if (!hay.includes(q)) return null;
      }
      const code = staffCode(emp.id, emp.teacherId);
      return {
        payrollId: p.id,
        employeeId: emp.id,
        employeeCode: code || (looksLikeKey(emp.code) ? "" : emp.code),
        employeeName: emp.fullName,
        position: emp.position,
        type: emp.type,
        payrollMonth: p.payrollMonth,
        netSalary: p.netSalary,
        amountPaid: p.amountPaid,
        remainingBalance: p.remainingBalance,
        status: p.status,
      };
    })
    .filter((r): r is PayrollRow => r !== null)
    .sort((a, b) => compareNames(a.employeeName, b.employeeName));
}

export function employeePayrollHistory(employeeId: string): PayrollRecord[] {
  const emp = getEmployee(employeeId);
  const id = emp?.id ?? employeeId;
  return ensure()
    .payroll.filter((p) => p.employeeId === id)
    .sort((a, b) => b.payrollMonth.localeCompare(a.payrollMonth));
}

export function paymentsForPayroll(payrollId: string): SalaryPayment[] {
  return ensure()
    .payments.filter((p) => p.payrollId === payrollId)
    .sort((a, b) => b.paidAt.localeCompare(a.paidAt));
}

export async function generatePayroll(
  month?: string,
): Promise<{ ok: boolean; error?: string; created: number }> {
  const s = ensure();
  const payrollMonth = month ?? s.activePayrollMonth;
  const { year, month: mo } = (() => {
    const [y, m] = payrollMonth.split("-").map(Number);
    return { year: y!, month: m! };
  })();

  // Both stores are lazily fetched on first read and may still be empty on a
  // cold tab (e.g. landing straight on /salary without visiting Teachers or
  // Employees first) — reading them synchronously here would silently skip
  // everyone instead of generating their payroll.
  await Promise.all([refreshTeachers(), ensureEmployeesLoaded()]);
  const teachers = getTeachersState().teachers.filter((t) => t.status === "ACTIVE");
  const staff = getEmployeesState().employees.filter((e) => e.status === "ACTIVE");
  const existing = new Set(
    s.payroll
      .filter((p) => p.payrollMonth === payrollMonth)
      .map((p) => p.employeeId),
  );

  // One person with a bad row (e.g. $0 salary, which the backend rejects as
  // not a positive amount) must never block payroll for everyone else — each
  // creation is independent, so a single failure is skipped and reported
  // rather than aborting the whole batch.
  let created = 0;
  const skipped: string[] = [];
  for (const t of teachers) {
    if (existing.has(t.id)) continue;
    try {
      await apiCreateSalary({
        teacherId: t.id,
        employeeName: t.fullName,
        position: "Teacher",
        amount: t.salary,
        year,
        month: mo,
        status: "PENDING",
      });
      created += 1;
    } catch (e) {
      skipped.push(`${t.fullName} (${apiErr(e, "unknown error")})`);
    }
  }
  for (const e of staff) {
    if (existing.has(e.id)) continue;
    try {
      await apiCreateSalary({
        employeeId: e.id,
        employeeName: e.fullName,
        position: e.position,
        amount: e.salary,
        year,
        month: mo,
        status: "PENDING",
      });
      created += 1;
    } catch (err) {
      skipped.push(`${e.fullName} (${apiErr(err, "unknown error")})`);
    }
  }

  if (created > 0) await refreshSalaries(year, mo);

  if (created === 0) {
    return {
      ok: false,
      // Named, never "this month". The page can be on a month the calendar
      // left behind, and a message that says "this month" about a different
      // one is how a school concludes the system is confused.
      error:
        skipped.length > 0
          ? `Could not generate payroll for ${monthLabel(payrollMonth)}: ${skipped.join("; ")}`
          : `Every active employee already has payroll for ${monthLabel(payrollMonth)}.`,
      created: 0,
    };
  }
  logAudit(
    "Salary Generated",
    undefined,
    `${created} records for ${monthLabel(payrollMonth)}` +
      (skipped.length > 0 ? ` (${skipped.length} skipped: ${skipped.join("; ")})` : ""),
  );
  return {
    ok: true,
    created,
    ...(skipped.length > 0
      ? { error: `Skipped ${skipped.length}: ${skipped.join("; ")}` }
      : {}),
  };
}

export async function paySalary(input: PaySalaryInput): Promise<{
  ok: boolean;
  error?: string;
  payment?: SalaryPayment;
}> {
  const s = ensure();
  const payroll = s.payroll.find((p) => p.id === input.payrollId);
  if (!payroll) return { ok: false, error: "Payroll record not found." };
  if (payroll.status === "PAID") {
    return { ok: false, error: "This payroll month is already fully paid." };
  }
  if (input.amount <= 0) return { ok: false, error: "Payment amount must be greater than zero." };
  if (input.amount > payroll.remainingBalance) {
    return { ok: false, error: "Payment cannot exceed the remaining balance." };
  }

  const emp = s.employees.find((e) => e.id === payroll.employeeId);

  try {
    const res = await apiPaySalary(payroll.id, {
      amount: input.amount,
      paymentMethod: input.paymentMethod,
      note: input.notes ?? undefined,
      ...(input.paidAt ? { paidAt: input.paidAt } : {}),
    });
    const { year, month: payrollMo } = (() => {
      const [y, m] = payroll.payrollMonth.split("-").map(Number);
      return { year: y!, month: m! };
    })();
    await refreshSalaries(year, payrollMo);

    const payment: SalaryPayment = {
      id: res.payment.id,
      payrollId: payroll.id,
      employeeId: payroll.employeeId,
      amount: res.payment.amount,
      paymentMethod: input.paymentMethod,
      paidAt: res.payment.paidAt,
      paidBy: input.paidBy ?? "Admin User",
      notes: res.payment.note,
      status: res.payment.status,
      isReversal: res.payment.isReversal,
      reversalReason: res.payment.reversalReason,
    };

    setState({
      ...ensure(),
      payments: [payment, ...ensure().payments],
    });

    logAudit(
      res.salary.status === "PAID" ? "Salary Paid" : "Partial Salary Paid",
      emp?.fullName,
      `${money(input.amount)} for ${monthLabel(payroll.payrollMonth)}`,
    );

    return { ok: true, payment };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to record salary payment.") };
  }
}

/** Loads the real payment history for one payroll row from the server —
 *  local `payments` state only ever holds what this session itself recorded. */
export async function loadPayrollPayments(payrollId: string): Promise<SalaryPayment[]> {
  try {
    const rows = await apiSalaryPayments(payrollId);
    const s = ensure();
    const payroll = s.payroll.find((p) => p.id === payrollId);
    return rows.map((r) => ({
      id: r.id,
      payrollId,
      employeeId: payroll?.employeeId ?? "",
      amount: r.amount,
      paymentMethod: (r.paymentMethod as PaymentMethod) ?? "BANK_TRANSFER",
      paidAt: r.paidAt,
      paidBy: "—",
      notes: r.note,
      status: r.status,
      isReversal: r.isReversal,
      reversalReason: r.reversalReason,
    }));
  } catch {
    return paymentsForPayroll(payrollId);
  }
}

/**
 * Reverse a salary payment recorded wrong — mirrors reversePayment in the
 * fees store. Never edits or deletes the original: the server marks it
 * REVERSED and creates a negative ledger row linked back to it.
 */
export async function reverseSalaryPayment(
  paymentId: string,
  reason: string,
  actorName?: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await apiReverseSalaryPayment(paymentId, reason);
    const s = ensure();
    const payroll = s.payroll.find((p) => p.id === res.salaryId);
    if (payroll) {
      const [year, month] = payroll.payrollMonth.split("-").map(Number);
      await refreshSalaries(year, month);
    }
    logAudit(
      "Salary Payment Reversed",
      actorName ?? "Admin User",
      `${money(res.amount)} for ${res.employeeName} — ${reason}`,
    );
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to reverse salary payment.") };
  }
}

/**
 * Take a payroll row off a month it should never have been on.
 *
 * NUURULYAQIIN paid Kaamil for August under a name that carried no staff id,
 * registered him as an employee in September, and Generate Payroll — matching
 * on ids alone — added him to August a second time. The month then read
 * $3,380 against a real $2,930, and there was nothing on the screen that could
 * say so: the API has had DELETE /salaries/:id all along, the payroll page
 * simply never offered it, so a stray row was permanent.
 *
 * Only a row with nothing paid against it can go. A settled row is an account
 * of money that left the school and deleting it would take its payment history
 * with it; those are reversed, which leaves the trail intact.
 */
export async function removePayroll(
  row: PayrollRow,
  actorName?: string,
): Promise<{ ok: boolean; error?: string }> {
  if (row.amountPaid > 0) {
    return {
      ok: false,
      error: `${row.employeeName} has ${money(row.amountPaid)} paid against this row. Reverse the payment first.`,
    };
  }
  try {
    await apiDeleteSalary(row.payrollId);
    const [year, month] = row.payrollMonth.split("-").map(Number);
    await refreshSalaries(year, month);
    logAudit(
      "Payroll Row Removed",
      actorName ?? "Admin User",
      `${row.employeeName} — ${monthLabel(row.payrollMonth)} (${money(row.netSalary)})`,
    );
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiErr(e, "Failed to remove the payroll row.") };
  }
}

function money(n: number) {
  return formatMoney(n, { decimals: 0 });
}

export function recentPayments(
  limit = 8,
): (SalaryPayment & { employeeName: string; employeeCode: string; month: string })[] {
  const s = ensure();
  const empMap = new Map(s.employees.map((e) => [e.id, e]));
  const payrollMap = new Map(s.payroll.map((p) => [p.id, p]));
  return s.payments.slice(0, limit).map((p) => {
    const emp = empMap.get(p.employeeId);
    const pr = payrollMap.get(p.payrollId);
    return {
      ...p,
      employeeName: emp?.fullName ?? "—",
      employeeCode: emp?.code ?? "—",
      month: pr ? monthLabel(pr.payrollMonth) : "—",
    };
  });
}

export function exportPayrollCsv(rows: PayrollRow[]) {
  const header = "Employee ID,Name,Position,Month,Net Salary,Paid,Balance,Status\n";
  const body = rows
    .map((r) =>
      [
        r.employeeCode,
        r.employeeName,
        r.position,
        r.payrollMonth,
        r.netSalary,
        r.amountPaid,
        r.remainingBalance,
        r.status,
      ].join(","),
    )
    .join("\n");
  const blob = new Blob([header + body], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "payroll.csv";
  a.click();
  URL.revokeObjectURL(url);
}
