import { z } from "zod";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  chargeMonthSchema,
  createExtraFeeSchema,
  createPaymentPromiseSchema,
  payFamilySchema,
  payFeeSchema,
  reversePaymentSchema,
  setupAcademicYearFeesSchema,
  setupMonthSchema,
  updateExtraFeeSchema,
  updatePaymentPromiseSchema,
  UserRole,
  feeAdjustmentSchema,
  feeChangeSchema,
} from "@ekulmis/shared";
import { FeesService } from "./fees.service";
import { BalanceEngineService, parseMonthKey } from "./balance-engine.service";
import { FeeAdjustmentsService } from "./fee-adjustments.service";
import { Roles } from "../auth/roles.decorator";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";
import { RequirePermission } from "../auth/require-permission.decorator";
import { ScopeService } from "../scope/scope.service";

/** The month a screen asked about; nothing asked means the live month. */
function atMonth(key?: string) {
  if (!key) return undefined;
  const at = parseMonthKey(key);
  if (!at) throw new BadRequestException("month must look like 2026-12");
  return at;
}

@Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER)
@Controller("fees")
export class FeesController {
  constructor(private readonly fees: FeesService,
    private readonly balances: BalanceEngineService,
    private readonly adjustments: FeeAdjustmentsService,
    private readonly scope: ScopeService,
  ) {}

  @RequirePermission("fees.view")
  @Get("settings")
  settings(@CurrentUser() me: AuthUser) {
    return this.fees.getSettings(me.schoolId);
  }

  @RequirePermission("fees.create")
  @Post("setup-academic-year")
  setupAcademicYear(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = setupAcademicYearFeesSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.fees.setupAcademicYear(me.schoolId, parsed.data);
  }

  @RequirePermission("fees.create")
  @Post("charge")
  charge(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = chargeMonthSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.fees.chargeMonth(me.schoolId, parsed.data);
  }

  /** Bill one student for one month (a missed or wrongly voided month). */
  @RequirePermission("fees.create")
  @Post("student-month")
  billStudentMonth(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = z
      .object({
        studentId: z.string().min(1),
        year: z.number().int().min(2000).max(2100),
        month: z.number().int().min(1).max(12),
      })
      .safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.fees.billStudentMonth(me.schoolId, parsed.data);
  }

  /** Monthly fee setup — turn billing on for a month, all or chosen classes. */
  @RequirePermission("fees.create")
  @Post("setup-month")
  setupMonth(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = setupMonthSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.fees.setupMonth(me.schoolId, parsed.data);
  }

  /** Which classes are set up (activated) for a given month. */
  @RequirePermission("fees.view")
  @Get("month-status")
  monthStatus(
    @CurrentUser() me: AuthUser,
    @Query("year") year: string,
    @Query("month") month: string,
  ) {
    const y = Number(year);
    const m = Number(month);
    if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
      throw new BadRequestException("Valid year and month are required");
    }
    return this.fees.monthSetupStatus(me.schoolId, y, m);
  }

  /**
   * Every distinct (year, month) that has ever been activated (a real
   * Setup This/Next Month click) — the source of truth for "the school's
   * current billing month" and the Billing History list. Deliberately NOT
   * derived from FeeCharge dates: a registration fee posts to whatever the
   * real calendar month is, and an advance payment can create real MONTHLY
   * charges for a future month a family paid ahead into — neither means
   * that month was ever actually set up.
   */
  @RequirePermission("fees.view")
  @Get("activated-months")
  activatedMonths(@CurrentUser() me: AuthUser) {
    return this.fees.activatedMonths(me.schoolId);
  }

  @RequirePermission("fees.create")
  @Post("pay")
  pay(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = payFeeSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.fees.pay(me.schoolId, parsed.data, me.userId);
  }

  @RequirePermission("fees.create")
  @Post("pay-family")
  payFamily(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = payFamilySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.fees.payFamily(me.schoolId, parsed.data, me.userId);
  }

  /**
   * The one authoritative answer for a student's money — what is expected,
   * paid, owed, paid ahead and credited. Every screen that shows a balance
   * should read this rather than adding charges up for itself.
   */
  @RequirePermission("fees.view")
  @Get("position/:studentId")
  studentPosition(@CurrentUser() me: AuthUser, @Param("studentId") studentId: string) {
    return this.balances.studentPosition(me.schoolId, studentId);
  }

  /** The same, for the whole school — the numbers behind the fee dashboard. */
  @RequirePermission("fees.view")
  @Get("position")
  async schoolPosition(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId?: string,
    @Query("sectionId") sectionId?: string,
    @Query("divisionId") divisionId?: string,
    @Query("month") month?: string,
  ) {
    // A filter chosen on screen narrows the question; it can never widen it
    // past what this person is allowed to see. So the class asked for is
    // honoured only if it is one of theirs, and a class outside their scope
    // returns their own scope rather than the school.
    const scoped = await this.narrowToScope(me, classId, sectionId, divisionId);
    return this.balances.schoolPosition(me.schoolId, scoped, atMonth(month));
  }

  /** The filter this person may actually have, given what they cover. */
  private async narrowToScope(
    me: AuthUser,
    classId?: string,
    sectionId?: string,
    divisionId?: string,
  ) {
    const [mine, division] = await Promise.all([
      this.scope.visibleClassIds(me.schoolId, me.userId, me.permissionRole),
      this.scope.divisionClassIds(me.schoolId, divisionId),
    ]);
    return narrowFilterToScope(
      this.scope.bothScopes(mine, division),
      classId,
      sectionId,
    );
  }

  /** How collection has moved, by month and by class — the dashboard charts. */
  @RequirePermission("fees.view")
  @Get("analytics")
  async analytics(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId?: string,
    @Query("sectionId") sectionId?: string,
    @Query("divisionId") divisionId?: string,
    @Query("month") month?: string,
  ) {
    const within = await this.narrowToScope(me, classId, sectionId, divisionId);
    return this.balances.analytics(me.schoolId, within, atMonth(month));
  }

  /** Every active student's position in one call, for the collection lists. */
  /**
   * Every student's position, held to the classes this person covers.
   *
   * A permission says what someone may do; their assignments say to whom. A
   * school that scopes a clerk to Grade 8 means the collection list too — not
   * only the register — and this list is the whole school's money, so it is
   * the one that most needs asking.
   */
  @RequirePermission("fees.view")
  @Get("positions")
  async allPositions(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId?: string,
    @Query("sectionId") sectionId?: string,
    @Query("divisionId") divisionId?: string,
    @Query("month") month?: string,
  ) {
    // Same narrowing the cards get, so a filtered card opens a filtered list.
    const within = await this.narrowToScope(me, classId, sectionId, divisionId);
    const all = await this.balances.allPositions(me.schoolId, within, atMonth(month));
    const classIds = await this.scope.visibleClassIds(
      me.schoolId,
      me.userId,
      me.permissionRole,
    );
    if (classIds === null) return all;
    const names = await this.classNamesFor(me.schoolId, classIds);
    return all.filter((p) => p.className !== null && names.has(p.className));
  }

  /** Class names for a set of ids — positions carry the name, not the id. */
  private async classNamesFor(schoolId: string, classIds: string[]) {
    if (classIds.length === 0) return new Set<string>();
    const rows = await this.fees.classNames(schoolId, classIds);
    return new Set(rows);
  }

  // ── Adjustments and fee changes ──────────────────────────────────────────

  /** Take an amount off one month, leaving the student's own fee alone. */
  @RequirePermission("fees.create")
  @Post("adjustments")
  adjust(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = feeAdjustmentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.adjustments.adjust(me.schoolId, parsed.data, {
      userId: me.userId,
      username: me.username,
      role: me.role,
    });
  }

  @RequirePermission("fees.view")
  @Get("adjustments/:studentId")
  listAdjustments(@CurrentUser() me: AuthUser, @Param("studentId") studentId: string) {
    return this.adjustments.listForStudent(me.schoolId, studentId);
  }

  /**
   * Change a student's monthly fee and say how far the change reaches.
   *
   * Separate from the general student update because a fee change is a
   * financial act: it needs a scope, a reason, and a record of both.
   */
  @RequirePermission("fees.update")
  @Post("fee-change")
  async changeFee(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = feeChangeSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.fees.changeMonthlyFee(me.schoolId, parsed.data, {
      userId: me.userId,
      username: me.username,
      role: me.role,
    });
  }

  @RequirePermission("fees.view")
  @Get("fee-change/:studentId")
  feeHistory(@CurrentUser() me: AuthUser, @Param("studentId") studentId: string) {
    return this.adjustments.feeHistory(me.schoolId, studentId);
  }

  @RequirePermission("fees.view")
  @Get("ledger/:studentId")
  ledger(@CurrentUser() me: AuthUser, @Param("studentId") studentId: string) {
    return this.fees.ledger(me.schoolId, studentId);
  }

  @RequirePermission("fees.view")
  @Get("outstanding")
  outstanding(
    @CurrentUser() me: AuthUser,
    @Query("classId") classId?: string,
    @Query("sectionId") sectionId?: string,
  ) {
    return this.fees.outstanding(me.schoolId, classId, sectionId);
  }

  @RequirePermission("fees.view")
  @Get("payments")
  payments(
    @CurrentUser() me: AuthUser,
    @Query("limit") limit?: string,
    @Query("studentId") studentId?: string,
  ) {
    return this.fees.listPayments(
      me.schoolId,
      limit ? Number(limit) : 100,
      studentId,
    );
  }

  /** Reverse a payment recorded wrong — never edits/deletes, creates a linked undo entry. */
  @RequirePermission("fees.delete")
  @Post("payments/:id/reverse")
  reversePayment(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = reversePaymentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.fees.reversePayment(me.schoolId, id, parsed.data.reason, {
      userId: me.userId,
      username: me.username,
      role: me.role,
    });
  }

  /** Records that a receipt was printed, so the school can count how many actually were. */
  @RequirePermission("fees.print")
  @Post("payments/:id/print")
  recordPrint(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.fees.recordPrint(me.schoolId, id, me.userId, me.username);
  }

  /** How many receipts were printed, filterable by date range and payment type. */
  @RequirePermission("fees.view")
  @Get("print-history")
  printHistory(
    @CurrentUser() me: AuthUser,
    @Query("dateFrom") dateFrom?: string,
    @Query("dateTo") dateTo?: string,
    @Query("type") type?: "THIS_MONTH" | "PARTIAL" | "ADVANCE",
  ) {
    return this.fees.printHistory(me.schoolId, { dateFrom, dateTo, type });
  }

  @RequirePermission("fees.view")
  @Get("charges")
  charges(
    @CurrentUser() me: AuthUser,
    @Query("year") year?: string,
    @Query("month") month?: string,
  ) {
    return this.fees.listCharges(
      me.schoolId,
      year ? Number(year) : undefined,
      month ? Number(month) : undefined,
    );
  }

  // ── Extra fees ──
  @RequirePermission("fees.view")
  @Get("extra")
  listExtraFees(@CurrentUser() me: AuthUser) {
    return this.fees.listExtraFees(me.schoolId);
  }

  @RequirePermission("fees.create")
  @Post("extra")
  createExtraFee(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = createExtraFeeSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.fees.createExtraFee(me.schoolId, parsed.data, me.userId);
  }

  @RequirePermission("fees.update")
  @Patch("extra/:id")
  updateExtraFee(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = updateExtraFeeSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.fees.updateExtraFee(me.schoolId, id, parsed.data);
  }

  @RequirePermission("fees.delete")
  @Delete("extra/:id")
  deleteExtraFee(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.fees.deleteExtraFee(me.schoolId, id);
  }

  /** Who would be charged and how much, before actually billing it. */
  @RequirePermission("fees.view")
  @Get("extra/:id/preview")
  previewExtraFee(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.fees.previewExtraFee(me.schoolId, id);
  }

  @RequirePermission("fees.approve")
  @Post("extra/:id/apply")
  applyExtraFee(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.fees.applyExtraFee(me.schoolId, id);
  }

  // ── Payment promises ──
  // "Parent says they'll pay on [date]" — recorded when collection isn't
  // possible today, surfaced back as a reminder on the Finance pages.

  @RequirePermission("fees.create")
  @Post("payment-promises")
  createPaymentPromise(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = createPaymentPromiseSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.fees.createPaymentPromise(me.schoolId, parsed.data, me.userId);
  }

  /** Overdue or due-soon promises, for the Finance banner. */
  @RequirePermission("fees.view")
  @Get("payment-promises/due")
  listDuePaymentPromises(@CurrentUser() me: AuthUser) {
    return this.fees.listDuePaymentPromises(me.schoolId);
  }

  /** Every still-open promise, no date horizon — badges rows on Collect Fees. */
  @RequirePermission("fees.view")
  @Get("payment-promises/active")
  listActivePaymentPromises(@CurrentUser() me: AuthUser) {
    return this.fees.listActivePaymentPromises(me.schoolId);
  }

  @RequirePermission("fees.view")
  @Get("payment-promises/student/:studentId")
  listPaymentPromisesForStudent(
    @CurrentUser() me: AuthUser,
    @Param("studentId") studentId: string,
  ) {
    return this.fees.listPaymentPromisesForStudent(me.schoolId, studentId);
  }

  @RequirePermission("fees.update")
  @Patch("payment-promises/:id")
  updatePaymentPromise(
    @CurrentUser() me: AuthUser,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = updatePaymentPromiseSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.fees.updatePaymentPromise(me.schoolId, id, parsed.data);
  }
}

/**
 * A requested fee filter, held inside the classes a person covers.
 *
 * Separated from the controller so it can be tested, because getting it wrong
 * is not a display bug. Three cases and each has an opposite:
 *
 *  - Covers the school (`null`): whatever was asked for.
 *  - Covers some classes and asks for one of them: that one.
 *  - Covers some classes and asks for one that is not: **nothing**, expressed
 *    as `classIds: []`. Returning no filter here would answer with the whole
 *    school — a filter widening someone's reach past their scope is the exact
 *    inversion this exists to prevent.
 *  - Covers some classes and asks for nothing in particular: their own
 *    classes, not everyone's. `/fees/position` used to answer with the school
 *    for anyone holding `fees.view`, whatever they were scoped to.
 */
export function narrowFilterToScope(
  covers: string[] | null,
  classId?: string,
  sectionId?: string,
): { classId?: string; sectionId?: string; classIds?: string[] } {
  if (covers === null) return { classId, sectionId };
  if (classId) {
    return covers.includes(classId) ? { classId, sectionId } : { classIds: [] };
  }
  return { classIds: covers, sectionId };
}
