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
  UseGuards,
} from "@nestjs/common";
import {
  assignSchoolSubscriptionSchema,
  createSubscriptionPlanSchema,
  grantSubscriptionExtendSchema,
  previewSubscriptionExtendSchema,
  purchaseSubscriptionExtendSchema,
  purchaseSubscriptionPlanSchema,
  updateSubscriptionPlanSchema,
  UserRole,
} from "@ekulmis/shared";
import { SubscriptionsService } from "./subscriptions.service";
import { PlatformGuard } from "../platform/platform.guard";
import {
  PlatformRolesGuard,
  RequirePlatformRoles,
} from "../platform/platform-roles.guard";
import { Public } from "../auth/public.decorator";
import { Roles } from "../auth/roles.decorator";
import { BillingScope } from "../auth/billing-scope.decorator";
import { CurrentUser } from "../auth/current-user.decorator";
import { CurrentPlatformAdmin } from "../platform/current-platform-admin.decorator";
import type { AuthUser } from "../auth/auth.types";
import type { PlatformAdminCtx } from "../platform/platform.types";

/**
 * Platform subscriptions.
 * Read: any authenticated platform admin (SUPER_ADMIN or OPERATOR).
 * Mutate: SUPER_ADMIN only.
 */
@Public()
@UseGuards(PlatformGuard, PlatformRolesGuard)
@Controller("platform/subscriptions")
export class PlatformSubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get("dashboard")
  dashboard() {
    return this.subscriptions.getDashboard();
  }

  @Get("payments/unanswered")
  unansweredPayments() {
    return this.subscriptions.listUnansweredPayments();
  }

  @RequirePlatformRoles("SUPER_ADMIN")
  @Post("payments/:id/settle")
  settlePayment(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Param("id") id: string,
    @Body() body: { outcome?: unknown },
  ) {
    const outcome = body?.outcome;
    if (outcome !== "OPEN" && outcome !== "RECORD_ONLY" && outcome !== "NOT_RECEIVED") {
      throw new BadRequestException("Unknown outcome.");
    }
    return this.subscriptions.settleUnansweredPayment(id, outcome, {
      adminId: admin.adminId,
      username: admin.username,
    });
  }

  @Get("alerts")
  alerts() {
    return this.subscriptions.listExpiringAlerts();
  }

  @Get("history")
  history(
    @Query("search") search?: string,
    @Query("status") status?: string,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string,
  ) {
    return this.subscriptions.listHistory({
      search,
      status,
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 20,
    });
  }

  @Get("plans")
  listPlans() {
    return this.subscriptions.listPlans();
  }

  @RequirePlatformRoles("SUPER_ADMIN")
  @Post("plans")
  createPlan(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Body() body: unknown,
  ) {
    const parsed = createSubscriptionPlanSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.subscriptions.createPlan(parsed.data, {
      adminId: admin.adminId,
      username: admin.username,
    });
  }

  @RequirePlatformRoles("SUPER_ADMIN")
  @Patch("plans/:id")
  updatePlan(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = updateSubscriptionPlanSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.subscriptions.updatePlan(id, parsed.data, {
      adminId: admin.adminId,
      username: admin.username,
    });
  }

  @RequirePlatformRoles("SUPER_ADMIN")
  @Delete("plans/:id")
  deletePlan(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Param("id") id: string,
  ) {
    return this.subscriptions.deletePlan(id, {
      adminId: admin.adminId,
      username: admin.username,
    });
  }

  @Get("schools")
  listSchoolSubscriptions() {
    return this.subscriptions.listSchoolSubscriptions();
  }

  @Get("schools/:schoolId")
  schoolDetail(@Param("schoolId") schoolId: string) {
    return this.subscriptions.getSchoolSubscriptionDetail(schoolId);
  }

  @RequirePlatformRoles("SUPER_ADMIN")
  @Post("schools/:schoolId/assign")
  assign(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Param("schoolId") schoolId: string,
    @Body() body: unknown,
  ) {
    const parsed = assignSchoolSubscriptionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.subscriptions.assignSubscription(schoolId, parsed.data, {
      adminId: admin.adminId,
      username: admin.username,
    });
  }

  @RequirePlatformRoles("SUPER_ADMIN")
  @Post("schools/:schoolId/cancel")
  cancel(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Param("schoolId") schoolId: string,
  ) {
    return this.subscriptions.cancelSubscription(schoolId, {
      adminId: admin.adminId,
      username: admin.username,
    });
  }

  @RequirePlatformRoles("SUPER_ADMIN")
  @Post("schools/:schoolId/extend")
  grantExtend(
    @CurrentPlatformAdmin() admin: PlatformAdminCtx,
    @Param("schoolId") schoolId: string,
    @Body() body: unknown,
  ) {
    const parsed = grantSubscriptionExtendSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.subscriptions.grantExtension(
      schoolId,
      parsed.data.resource,
      parsed.data.quantity,
      { adminId: admin.adminId, username: admin.username },
    );
  }

  @RequirePlatformRoles("SUPER_ADMIN")
  @Post("jobs/expire")
  runExpire() {
    return this.subscriptions.expireDueSubscriptions().then((expired) => ({
      expired,
    }));
  }

  @RequirePlatformRoles("SUPER_ADMIN")
  @Post("jobs/notify")
  runNotify() {
    return this.subscriptions.sendExpiryNotices().then((notices) => ({
      notices,
    }));
  }
}

/**
 * School Administrator: view the school's own subscription, browse plans,
 * and self-purchase/renew via WaafiPay (mirrors the SMS package flow).
 */
@Controller("subscriptions")
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Roles(UserRole.ADMINISTRATOR)
  // ── Reachable with a renewal-only token ──────────────────────────────
  //
  // A school whose plan has lapsed cannot sign in, so these four are the whole
  // of what it can do: see where it stands, read the plans, pay for one, and
  // have that payment checked. Everything else refuses the token outright.
  // Marking a route here is a decision about what a school with no live plan
  // may do, and it is meant to stay this short.

  @BillingScope()
  @Get("me")
  getMine(@CurrentUser() me: AuthUser) {
    return this.subscriptions.getMySubscription(me.schoolId);
  }

  @BillingScope()
  @Roles(UserRole.ADMINISTRATOR)
  @Get("plans")
  listPlans(@CurrentUser() me: AuthUser) {
    return this.subscriptions.listAvailablePlans(me.schoolId);
  }

  @BillingScope()
  @Roles(UserRole.ADMINISTRATOR)
  @Post("purchase")
  purchase(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = purchaseSubscriptionPlanSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.subscriptions.initiateSubscriptionPurchase(
      me.schoolId,
      me.userId,
      parsed.data,
    );
  }

  @Roles(UserRole.ADMINISTRATOR)
  @Get("payments")
  listPayments(@CurrentUser() me: AuthUser) {
    return this.subscriptions.listSchoolSubscriptionOrders(me.schoolId);
  }

  @BillingScope()
  @Roles(UserRole.ADMINISTRATOR)
  @Get("payments/:id")
  paymentReceipt(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.subscriptions.getSubscriptionOrderReceipt(me.schoolId, id);
  }

  @BillingScope()
  @Roles(UserRole.ADMINISTRATOR)
  @Post("payments/:id/verify")
  verifyPayment(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.subscriptions.verifyAndActivateSubscriptionPayment(id, me.schoolId);
  }

  /** Waafi callbacks — public; activation still verifies with Waafi inquiry. */
  @Public()
  @Post("payments/waafi/callback/success")
  successCallback(@Body() body: Record<string, unknown>) {
    return this.subscriptions.handleSubscriptionCallback("success", body ?? {});
  }

  @Public()
  @Get("payments/waafi/callback/success")
  successCallbackGet(@Query() query: Record<string, unknown>) {
    return this.subscriptions.handleSubscriptionCallback("success", query ?? {});
  }

  @Public()
  @Post("payments/waafi/callback/failure")
  failureCallback(@Body() body: Record<string, unknown>) {
    return this.subscriptions.handleSubscriptionCallback("failure", body ?? {});
  }

  @Public()
  @Get("payments/waafi/callback/failure")
  failureCallbackGet(@Query() query: Record<string, unknown>) {
    return this.subscriptions.handleSubscriptionCallback("failure", query ?? {});
  }

  // ── Extend — self-service mid-cycle capacity top-up ──────────────────

  @Roles(UserRole.ADMINISTRATOR)
  @Post("extend/preview")
  previewExtend(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = previewSubscriptionExtendSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.subscriptions.previewSubscriptionExtension(me.schoolId, parsed.data);
  }

  @Roles(UserRole.ADMINISTRATOR)
  @Post("extend")
  extend(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const parsed = purchaseSubscriptionExtendSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.subscriptions.initiateSubscriptionExtension(
      me.schoolId,
      me.userId,
      parsed.data,
    );
  }

  @Roles(UserRole.ADMINISTRATOR)
  @Get("extensions")
  listExtensions(@CurrentUser() me: AuthUser) {
    return this.subscriptions.listSchoolExtensionOrders(me.schoolId);
  }

  @Roles(UserRole.ADMINISTRATOR)
  @Get("extensions/:id")
  extensionReceipt(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.subscriptions.getExtensionOrderReceipt(me.schoolId, id);
  }

  @Roles(UserRole.ADMINISTRATOR)
  @Post("extensions/:id/verify")
  verifyExtension(@CurrentUser() me: AuthUser, @Param("id") id: string) {
    return this.subscriptions.verifyAndActivateExtension(id, me.schoolId);
  }

  @Public()
  @Post("extensions/waafi/callback/success")
  extensionSuccessCallback(@Body() body: Record<string, unknown>) {
    return this.subscriptions.handleExtensionCallback("success", body ?? {});
  }

  @Public()
  @Get("extensions/waafi/callback/success")
  extensionSuccessCallbackGet(@Query() query: Record<string, unknown>) {
    return this.subscriptions.handleExtensionCallback("success", query ?? {});
  }

  @Public()
  @Post("extensions/waafi/callback/failure")
  extensionFailureCallback(@Body() body: Record<string, unknown>) {
    return this.subscriptions.handleExtensionCallback("failure", body ?? {});
  }

  @Public()
  @Get("extensions/waafi/callback/failure")
  extensionFailureCallbackGet(@Query() query: Record<string, unknown>) {
    return this.subscriptions.handleExtensionCallback("failure", query ?? {});
  }
}
