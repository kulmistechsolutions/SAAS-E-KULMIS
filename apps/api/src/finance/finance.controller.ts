import { Controller, Get, Query } from "@nestjs/common";
import { UserRole } from "@ekulmis/shared";
import { FinanceService } from "./finance.service";
import { ScopeService } from "../scope/scope.service";
import { Roles } from "../auth/roles.decorator";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";
import { RequirePermission } from "../auth/require-permission.decorator";

@Roles(UserRole.ADMINISTRATOR, UserRole.FINANCE_OFFICER)
@Controller("finance")
export class FinanceController {
  constructor(
    private readonly finance: FinanceService,
    private readonly scope: ScopeService,
  ) {}

  /** `?month=YYYY-MM` scopes every total to that month; omit it for all time. */
  @RequirePermission("finance.view")
  @Get("dashboard")
  dashboard(@CurrentUser() me: AuthUser, @Query("month") month?: string) {
    return this.finance.dashboard(me.schoolId, month);
  }

  /**
   * Fees taken in a month and today, for one division when it is named. Its own
   * answer rather than a filter on the dashboard above: expenses and salaries
   * belong to the whole school, and one division's fees less those would be a
   * net income nobody earned.
   */
  @RequirePermission("finance.view")
  @Get("fee-income")
  async feeIncome(
    @CurrentUser() me: AuthUser,
    @Query("month") month?: string,
    @Query("divisionId") divisionId?: string,
  ) {
    return this.finance.feeIncome(
      me.schoolId,
      month,
      await this.scope.divisionClassIds(me.schoolId, divisionId),
    );
  }

  /** Month-by-month money in and out, for the Financial Reports overview. */
  @RequirePermission("finance.view")
  @Get("trend")
  trend(@CurrentUser() me: AuthUser, @Query("months") months?: string) {
    return this.finance.trend(me.schoolId, months ? Number(months) || 24 : 24);
  }
}
