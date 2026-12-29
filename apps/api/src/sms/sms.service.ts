import { byName } from "../common/names";
import { SmsCategory, SmsDeliveryStatus } from "@prisma/client";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import type {
  AssignSmsPackageInput,
  CreateSmsCampaignInput,
  CreateSmsPackageInput,
  CreateSmsTemplateInput,
  GrantSmsGatewayLicenseInput,
  PreviewAudienceInput,
  SchoolSmsGatewayInput,
  SendAudienceSmsInput,
  SendSmsInput,
  TestSmsConnectionInput,
  UpdateSmsGlobalConfigInput,
  UpdateSmsPackageInput,
} from "@ekulmis/shared";
import { formatMoney } from "@ekulmis/shared";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { BalanceEngineService } from "../finance/balance-engine.service";
import { resolveSendingName } from "./sender-id-feature";
import {
  clearHormuudTokenCache,
  estimateSmsCredits,
  hormuudCheckBalance,
  hormuudFetchToken,
  hormuudSendSms,
  hormuudTestConnection,
  normalizeSomaliPhone,
  type HormuudConnectionTestResult,
} from "./hormuud.client";
import { dhambaalSendSms, dhambaalTestConnection } from "./dhambaal.client";
import { DEFAULT_TEMPLATES, renderSmsTemplate } from "./sms-template.util";

import { smsAccountNo, smsSendBlock } from "./sms-send-gate";
import {
  parseProviderBalance,
  smsBalanceHealth,
} from "./sms-balance-health";
type Recipient = {
  phone: string;
  name?: string | null;
  type?: string | null;
  refId?: string | null;
  /** The selectable entity id (studentId for parent recipients, teacherId for teachers) — used for preview/exclude checkboxes. */
  recordId?: string | null;
  variables?: Record<string, string>;
};

@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);
  /** Guards against a slow batch overlapping with the next cron tick. */
  private scheduledRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly balances: BalanceEngineService,
  ) {}

  // ── Platform: global config ──────────────────────────────────────────────

  async getGlobalConfig() {
    const row = await this.ensureGlobalConfig();
    return this.mapConfig(row);
  }

  private mapConfig(row: {
    id: string;
    enabled: boolean;
    baseUrl: string;
    username: string;
    password: string;
    defaultSenderId: string | null;
    connectionStatus: string;
    connectionMessage: string | null;
    lastTestedAt: Date | null;
    lastSuccessAt: Date | null;
    providerBalance: string | null;
    connectionVerified: boolean;
    customPricePerSms: Prisma.Decimal | null;
    customMinSms: number;
    customMaxSms: number;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      enabled: row.enabled,
      baseUrl: row.baseUrl,
      username: row.username,
      hasPassword: Boolean(row.password),
      defaultSenderId: row.defaultSenderId,
      connectionStatus: row.connectionStatus as
        "CONNECTED" | "DISCONNECTED" | "ERROR",
      connectionMessage: row.connectionMessage,
      lastTestedAt: row.lastTestedAt,
      lastSuccessAt: row.lastSuccessAt,
      providerBalance: row.providerBalance,
      connectionVerified: row.connectionVerified,
      packagesUnlocked: row.connectionVerified && row.enabled,
      // What a school pays per SMS when it names its own quantity. Null means
      // custom amounts are not on sale and only packages can be bought.
      customPricePerSms: row.customPricePerSms
        ? Number(row.customPricePerSms)
        : null,
      customMinSms: row.customMinSms,
      customMaxSms: row.customMaxSms,
      updatedAt: row.updatedAt,
    };
  }

  /**
   * Test Hormuud credentials. Optionally persist + enable only after success.
   * Packages remain locked until connectionVerified is true.
   */
  async testConnection(
    input: TestSmsConnectionInput,
    adminId?: string,
  ): Promise<{
    config: ReturnType<SmsService["mapConfig"]>;
    test: HormuudConnectionTestResult;
  }> {
    const existing = await this.ensureGlobalConfig();
    const baseUrl = input.baseUrl?.trim() || existing.baseUrl;
    const username = input.username?.trim() || existing.username;
    const password =
      input.password && input.password.length > 0
        ? input.password
        : existing.password;

    const test = await hormuudTestConnection({ baseUrl, username, password });

    await this.prisma.smsConnectionLog.create({
      data: {
        action: "TEST",
        success: test.ok,
        status: test.status,
        message: test.message,
        details: test.steps as unknown as Prisma.InputJsonValue,
        adminId: adminId ?? null,
      },
    });

    if (!test.ok) {
      const updated = await this.prisma.smsGlobalConfig.update({
        where: { id: existing.id },
        data: {
          connectionStatus: test.status,
          connectionMessage: test.message,
          lastTestedAt: new Date(test.testedAt),
          connectionVerified: false,
          // Keep enabled as-is unless they asked to save — never enable on failure
        },
      });
      return { config: this.mapConfig(updated), test };
    }

    // Success path
    const saveOnSuccess = input.saveOnSuccess !== false;
    const data: Prisma.SmsGlobalConfigUpdateInput = {
      connectionStatus: "CONNECTED",
      connectionMessage: test.message,
      lastTestedAt: new Date(test.testedAt),
      lastSuccessAt: new Date(test.testedAt),
      providerBalance: test.providerBalance ?? null,
      // Stamped with the balance it came from. Without this, a figure read
      // during a connection test months ago sat on the platform page reading
      // as current, which is the one thing a reconciliation cannot tolerate.
      providerBalanceAt: test.providerBalance ? new Date(test.testedAt) : null,
      connectionVerified: true,
    };

    if (saveOnSuccess) {
      data.baseUrl = baseUrl;
      data.username = username;
      if (input.password && input.password.length > 0) {
        data.password = input.password;
      }
      if (input.defaultSenderId !== undefined) {
        data.defaultSenderId = input.defaultSenderId;
      }
      if (input.enabled !== undefined) {
        data.enabled = input.enabled;
      } else if (!existing.enabled) {
        // First successful verification enables the service by default
        data.enabled = true;
      }
      clearHormuudTokenCache();
    }

    const updated = await this.prisma.smsGlobalConfig.update({
      where: { id: existing.id },
      data,
    });

    if (saveOnSuccess) {
      await this.prisma.smsConnectionLog.create({
        data: {
          action: "SAVE",
          success: true,
          status: "CONNECTED",
          message: "Configuration saved after successful connection test.",
          adminId: adminId ?? null,
        },
      });
    }

    return { config: this.mapConfig(updated), test };
  }

  async listConnectionLogs(take = 50) {
    return this.prisma.smsConnectionLog.findMany({
      orderBy: { createdAt: "desc" },
      take,
    });
  }

  async updateGlobalConfig(
    input: UpdateSmsGlobalConfigInput,
    adminId?: string,
  ) {
    const existing = await this.ensureGlobalConfig();

    // Enabling or changing credentials requires a verified connection.
    const changingCreds =
      (input.username !== undefined && input.username !== existing.username) ||
      (input.password !== undefined && input.password !== "") ||
      (input.baseUrl !== undefined && input.baseUrl !== existing.baseUrl);

    if (changingCreds) {
      throw new BadRequestException(
        "API credentials can only be saved through Test Connection. Use “Test & Save” so Hormuud is verified first.",
      );
    }

    if (input.enabled === true && !existing.connectionVerified) {
      throw new BadRequestException(
        "Cannot enable SMS until Hormuud connection is tested successfully.",
      );
    }

    const data: Prisma.SmsGlobalConfigUpdateInput = {};
    if (input.enabled !== undefined) data.enabled = input.enabled;
    if (input.defaultSenderId !== undefined) {
      data.defaultSenderId = input.defaultSenderId;
    }
    if (input.customPricePerSms !== undefined) {
      data.customPricePerSms =
        input.customPricePerSms === null
          ? null
          : new Prisma.Decimal(input.customPricePerSms);
    }
    if (input.customMinSms !== undefined) data.customMinSms = input.customMinSms;
    if (input.customMaxSms !== undefined) data.customMaxSms = input.customMaxSms;
    // A floor above the ceiling would take every custom order off sale while
    // still looking configured.
    const min = input.customMinSms ?? existing.customMinSms;
    const max = input.customMaxSms ?? existing.customMaxSms;
    if (min > max) {
      throw new BadRequestException(
        "The smallest custom amount cannot be larger than the largest.",
      );
    }

    const updated = await this.prisma.smsGlobalConfig.update({
      where: { id: existing.id },
      data,
    });

    await this.prisma.smsConnectionLog.create({
      data: {
        action:
          input.enabled === false
            ? "DISABLE"
            : input.enabled === true
              ? "ENABLE"
              : "SAVE",
        success: true,
        status: updated.connectionStatus,
        message:
          input.enabled === false
            ? "SMS service disabled by Super Admin."
            : input.enabled === true
              ? "SMS service enabled by Super Admin."
              : "SMS settings updated.",
        adminId: adminId ?? null,
      },
    });

    return this.mapConfig(updated);
  }

  private async ensureGlobalConfig() {
    const existing = await this.prisma.smsGlobalConfig.findFirst();
    if (existing) return existing;
    return this.prisma.smsGlobalConfig.create({
      data: {
        id: "sms_global_default",
        enabled: false,
        baseUrl: "https://smsapi.hormuud.com",
        username: "",
        password: "",
        connectionStatus: "DISCONNECTED",
        connectionVerified: false,
      },
    });
  }

  private async requireProvider() {
    const cfg = await this.ensureGlobalConfig();
    if (!cfg.connectionVerified) {
      throw new ServiceUnavailableException(
        "Hormuud SMS API has not been verified. Super Admin must complete Test Connection first.",
      );
    }
    if (!cfg.enabled) {
      throw new ServiceUnavailableException(
        "SMS service is disabled by the platform administrator.",
      );
    }
    if (!cfg.username || !cfg.password) {
      throw new ServiceUnavailableException(
        "Hormuud SMS credentials are not configured.",
      );
    }
    if (cfg.connectionStatus !== "CONNECTED") {
      throw new ServiceUnavailableException(
        `Hormuud connection status is ${cfg.connectionStatus}. Re-test the connection in Platform SMS Settings.`,
      );
    }
    return cfg;
  }

  // ── School's own gateway (paid add-on) ───────────────────────────────────

  private async ensureSchoolGateway(schoolId: string) {
    const existing = await this.prisma.schoolSmsGateway.findUnique({
      where: { schoolId },
    });
    if (existing) return existing;
    return this.prisma.schoolSmsGateway.create({ data: { schoolId } });
  }

  /**
   * The school's current gateway licence, or null. Expired ACTIVE rows are
   * flipped to EXPIRED here so the status is correct without a cron.
   */
  private async activeGatewayLicense(schoolId: string) {
    const now = new Date();
    const license = await this.prisma.smsGatewayLicense.findFirst({
      where: { schoolId, status: "ACTIVE" },
      orderBy: { endDate: "desc" },
    });
    if (!license) return null;
    if (license.endDate < now) {
      await this.prisma.smsGatewayLicense.update({
        where: { id: license.id },
        data: { status: "EXPIRED" },
      });
      return null;
    }
    return license;
  }

  /**
   * Decide which Hormuud account a school's SMS goes through.
   *
   * Own gateway requires all three: a live licence, the school switched it on,
   * and a verified connection. If any is missing we fall back to the platform
   * account + credit system rather than failing — an expired licence should
   * never silently stop a school's SMS.
   */
  private async resolveGateway(schoolId: string): Promise<{
    ownGateway: boolean;
    provider: "HORMUUD" | "DHAMBAAL";
    config: { baseUrl: string; username: string; password: string; apiToken: string };
    senderId: string | null;
    /** Why own-gateway was not used, for the settings UI. */
    reason?: string;
  }> {
    const gateway = await this.prisma.schoolSmsGateway.findUnique({
      where: { schoolId },
    });

    if (gateway?.enabled) {
      const license = await this.activeGatewayLicense(schoolId);
      const provider = gateway.provider === "DHAMBAAL" ? "DHAMBAAL" : "HORMUUD";
      const hasCreds =
        provider === "DHAMBAAL"
          ? Boolean(gateway.apiToken)
          : Boolean(gateway.username && gateway.password);
      if (!license) {
        // fall through to platform
      } else if (
        gateway.connectionVerified &&
        gateway.connectionStatus === "CONNECTED" &&
        hasCreds
      ) {
        return {
          ownGateway: true,
          provider,
          config: {
            baseUrl: gateway.baseUrl,
            username: gateway.username,
            password: gateway.password,
            apiToken: gateway.apiToken,
          },
          senderId: gateway.senderId,
        };
      }
    }

    const cfg = await this.requireProvider();
    return {
      ownGateway: false,
      provider: "HORMUUD",
      config: {
        baseUrl: cfg.baseUrl,
        username: cfg.username,
        password: cfg.password,
        apiToken: "",
      },
      senderId: cfg.defaultSenderId,
    };
  }

  /**
   * Send one real SMS with a candidate sender ID through the school's actual
   * gateway and report whether Hormuud accepted it.
   *
   * Our own "approve this sender ID" decision only ever updated our
   * database — it has no bearing on whether Hormuud has registered that name
   * against the account being used to send, so an approved-but-unregistered
   * name silently failed every message until someone noticed the delivery
   * logs. Called from the approval flow so that gap surfaces immediately, to
   * the person approving, instead of to the school days later.
   */
  async testSenderIdWithRealSend(
    schoolId: string,
    senderId: string,
    testPhone: string,
  ): Promise<{ ok: boolean; message: string }> {
    const { provider, config } = await this.resolveGateway(schoolId);
    const result =
      provider === "DHAMBAAL"
        ? await dhambaalSendSms(config, {
            mobile: testPhone,
            message: `"${senderId}" sender ID verification test.`,
            senderid: senderId,
          })
        : await hormuudSendSms(config, {
            mobile: testPhone,
            message: `"${senderId}" sender ID verification test.`,
            senderid: senderId,
          });
    if (result.ok) {
      return { ok: true, message: `${provider === "DHAMBAAL" ? "Dhambaal" : "Hormuud"} accepted this sender ID.` };
    }
    return {
      ok: false,
      message:
        result.error ??
        result.responseMessage ??
        `${provider === "DHAMBAAL" ? "Dhambaal" : "Hormuud"} rejected this sender ID.`,
    };
  }

  /** School-facing gateway state. Never returns the stored password. */
  async getSchoolGateway(schoolId: string) {
    const gateway = await this.ensureSchoolGateway(schoolId);
    const license = await this.activeGatewayLicense(schoolId);
    const history = await this.prisma.smsGatewayLicense.findMany({
      where: { schoolId },
      orderBy: { createdAt: "desc" },
      take: 10,
    });
    return {
      licensed: !!license,
      license,
      history,
      enabled: gateway.enabled,
      provider: gateway.provider === "DHAMBAAL" ? "DHAMBAAL" : "HORMUUD",
      baseUrl: gateway.baseUrl,
      username: gateway.username,
      hasPassword: Boolean(gateway.password),
      hasApiToken: Boolean(gateway.apiToken),
      senderId: gateway.senderId,
      connectionStatus: gateway.connectionStatus as
        "CONNECTED" | "DISCONNECTED" | "ERROR",
      connectionMessage: gateway.connectionMessage,
      connectionVerified: gateway.connectionVerified,
      lastTestedAt: gateway.lastTestedAt,
      lastSuccessAt: gateway.lastSuccessAt,
      providerBalance: gateway.providerBalance,
      /** True when SMS actually routes through the school's own account. */
      active:
        !!license &&
        gateway.enabled &&
        gateway.connectionVerified &&
        gateway.connectionStatus === "CONNECTED",
    };
  }

  /**
   * Test the school's own credentials and, on success, persist them. Mirrors
   * the platform testConnection: credentials are only ever saved through a
   * successful test, so a broken config can't be stored.
   */
  async testSchoolGateway(schoolId: string, input: SchoolSmsGatewayInput) {
    const license = await this.activeGatewayLicense(schoolId);
    if (!license) {
      throw new ForbiddenException(
        "Your own SMS gateway is not licensed. Contact the platform administrator to activate it.",
      );
    }

    const existing = await this.ensureSchoolGateway(schoolId);
    const provider =
      input.provider ?? (existing.provider === "DHAMBAAL" ? "DHAMBAAL" : "HORMUUD");
    const baseUrl =
      input.baseUrl?.trim() ||
      (provider !== existing.provider
        ? provider === "DHAMBAAL"
          ? "https://dhambaal.golis.so"
          : "https://smsapi.hormuud.com"
        : existing.baseUrl);

    let test: { ok: boolean; status: "CONNECTED" | "DISCONNECTED" | "ERROR"; message: string; providerBalance?: string; testedAt: string };
    let username = "";
    let password = "";
    let apiToken = "";

    if (provider === "DHAMBAAL") {
      apiToken = input.apiToken && input.apiToken.length > 0 ? input.apiToken : existing.apiToken;
      if (!apiToken) {
        throw new BadRequestException("Enter the Dhambaal API token.");
      }
      test = await dhambaalTestConnection({ baseUrl, apiToken });
    } else {
      username = input.username?.trim() || existing.username;
      password = input.password && input.password.length > 0 ? input.password : existing.password;
      if (!username || !password) {
        throw new BadRequestException("Enter your Hormuud username and API password.");
      }
      test = await hormuudTestConnection({ baseUrl, username, password });
    }

    if (!test.ok) {
      const updated = await this.prisma.schoolSmsGateway.update({
        where: { schoolId },
        data: {
          connectionStatus: test.status,
          connectionMessage: test.message,
          lastTestedAt: new Date(test.testedAt),
          connectionVerified: false,
        },
      });
      return { gateway: await this.getSchoolGateway(updated.schoolId), test };
    }

    const saveOnSuccess = input.saveOnSuccess !== false;
    const data: Prisma.SchoolSmsGatewayUpdateInput = {
      connectionStatus: "CONNECTED",
      connectionMessage: test.message,
      lastTestedAt: new Date(test.testedAt),
      lastSuccessAt: new Date(test.testedAt),
      providerBalance: test.providerBalance ?? null,
      connectionVerified: true,
    };
    if (saveOnSuccess) {
      data.provider = provider;
      data.baseUrl = baseUrl;
      if (provider === "DHAMBAAL") {
        data.apiToken = apiToken;
        data.username = "";
        data.password = "";
      } else {
        data.username = username;
        if (password) data.password = password;
        data.apiToken = "";
      }
      if (input.senderId !== undefined) data.senderId = input.senderId;
      // First successful verification turns it on, matching the platform flow.
      data.enabled = input.enabled ?? (existing.enabled || true);
    }

    await this.prisma.schoolSmsGateway.update({ where: { schoolId }, data });
    return { gateway: await this.getSchoolGateway(schoolId), test };
  }

  /** Toggle own-gateway on/off without re-testing. */
  async setSchoolGatewayEnabled(schoolId: string, enabled: boolean) {
    const gateway = await this.ensureSchoolGateway(schoolId);
    if (enabled) {
      const license = await this.activeGatewayLicense(schoolId);
      if (!license) {
        throw new ForbiddenException(
          "Your own SMS gateway is not licensed. Contact the platform administrator.",
        );
      }
      if (!gateway.connectionVerified) {
        throw new BadRequestException(
          "Test the connection successfully before switching it on.",
        );
      }
    }
    await this.prisma.schoolSmsGateway.update({
      where: { schoolId },
      data: { enabled },
    });
    return this.getSchoolGateway(schoolId);
  }

  // ── Platform: gateway licences ───────────────────────────────────────────

  async grantGatewayLicense(
    input: GrantSmsGatewayLicenseInput,
    adminId?: string,
  ) {
    const school = await this.prisma.school.findUnique({
      where: { id: input.schoolId },
      select: { id: true },
    });
    if (!school) throw new NotFoundException("School not found.");

    // A renewal extends from the current expiry, not from today, so a school
    // renewing early doesn't lose the time it already paid for.
    const current = await this.activeGatewayLicense(input.schoolId);
    const startDate = current ? current.endDate : new Date();
    const endDate = new Date(startDate);
    endDate.setMonth(endDate.getMonth() + input.durationMonths);

    if (current) {
      await this.prisma.smsGatewayLicense.update({
        where: { id: current.id },
        data: { status: "CANCELLED", note: "Superseded by renewal" },
      });
    }

    return this.prisma.smsGatewayLicense.create({
      data: {
        schoolId: input.schoolId,
        startDate,
        endDate,
        durationMonths: input.durationMonths,
        price: input.price != null ? new Prisma.Decimal(input.price) : null,
        currency: input.currency ?? "USD",
        note: input.note ?? null,
        createdByAdminId: adminId ?? null,
      },
    });
  }

  async revokeGatewayLicense(id: string) {
    const existing = await this.prisma.smsGatewayLicense.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException("Licence not found.");
    const license = await this.prisma.smsGatewayLicense.update({
      where: { id },
      data: { status: "CANCELLED" },
    });
    // Revoking must actually stop the routing, not just mark the row.
    await this.prisma.schoolSmsGateway
      .update({
        where: { schoolId: existing.schoolId },
        data: { enabled: false },
      })
      .catch(() => undefined);
    return license;
  }

  listGatewayLicenses() {
    return this.prisma.smsGatewayLicense.findMany({
      include: {
        school: { select: { id: true, name: true, subdomain: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  }

  /** Packages / assign / adjust require a verified + enabled Hormuud connection. */
  private async requirePackagesUnlocked() {
    const cfg = await this.ensureGlobalConfig();
    if (!cfg.connectionVerified || cfg.connectionStatus !== "CONNECTED") {
      throw new ForbiddenException(
        "SMS packages are locked until Hormuud API connection is tested and verified by Super Admin.",
      );
    }
    if (!cfg.enabled) {
      throw new ForbiddenException(
        "SMS service is disabled. Enable it in SMS Settings after a successful connection test.",
      );
    }
    return cfg;
  }

  // ── Platform: packages ───────────────────────────────────────────────────

  listPackages(activeOnly = false) {
    return this.prisma.smsPackage.findMany({
      where: activeOnly ? { isActive: true } : undefined,
      orderBy: [{ sortOrder: "asc" }, { credits: "asc" }],
    });
  }

  async createPackage(input: CreateSmsPackageInput) {
    await this.requirePackagesUnlocked();
    return this.prisma.smsPackage.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        credits: input.credits,
        price: new Prisma.Decimal(input.price),
        currency: input.currency ?? "USD",
        isActive: input.isActive ?? true,
        sortOrder: input.sortOrder ?? 0,
      },
    });
  }

  async updatePackage(id: string, input: UpdateSmsPackageInput) {
    await this.requirePackagesUnlocked();
    const existing = await this.prisma.smsPackage.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("SMS package not found.");
    return this.prisma.smsPackage.update({
      where: { id },
      data: {
        name: input.name,
        description:
          input.description === undefined ? undefined : input.description,
        credits: input.credits,
        price:
          input.price !== undefined
            ? new Prisma.Decimal(input.price)
            : undefined,
        currency: input.currency,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
      },
    });
  }

  async setPackageActive(id: string, isActive: boolean) {
    await this.requirePackagesUnlocked();
    const existing = await this.prisma.smsPackage.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("SMS package not found.");
    return this.prisma.smsPackage.update({ where: { id }, data: { isActive } });
  }

  async deletePackage(id: string) {
    await this.requirePackagesUnlocked();
    const existing = await this.prisma.smsPackage.findUnique({
      where: { id },
      include: { _count: { select: { purchases: true, paymentOrders: true } } },
    });
    if (!existing) throw new NotFoundException("SMS package not found.");
    if (existing._count.purchases > 0 || existing._count.paymentOrders > 0) {
      // Soft-delete: deactivate instead of hard delete when referenced
      return this.prisma.smsPackage.update({
        where: { id },
        data: { isActive: false },
      });
    }
    return this.prisma.smsPackage.delete({ where: { id } });
  }

  // ── Platform: assign package to school ───────────────────────────────────

  async assignPackage(input: AssignSmsPackageInput, adminId?: string) {
    await this.requirePackagesUnlocked();
    const school = await this.prisma.school.findUnique({
      where: { id: input.schoolId },
    });
    if (!school) throw new NotFoundException("School not found.");
    const pkg = await this.prisma.smsPackage.findUnique({
      where: { id: input.packageId },
    });
    if (!pkg) throw new NotFoundException("SMS package not found.");
    if (!pkg.isActive) {
      throw new BadRequestException("This SMS package is inactive.");
    }

    return this.prisma.$transaction(async (tx) => {
      const purchase = await tx.smsPurchase.create({
        data: {
          schoolId: school.id,
          packageId: pkg.id,
          creditsTotal: pkg.credits,
          creditsRemaining: pkg.credits,
          amountPaid: pkg.price,
          currency: pkg.currency,
          status: "ACTIVE",
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
          note: input.note ?? null,
          createdByAdminId: adminId ?? null,
        },
        include: {
          package: true,
          school: { select: { id: true, name: true, subdomain: true } },
        },
      });

      const balance = await this.sumRemaining(tx, school.id);
      await tx.smsTransaction.create({
        data: {
          schoolId: school.id,
          purchaseId: purchase.id,
          type: "PURCHASE",
          credits: pkg.credits,
          balanceAfter: balance,
          description: `Purchased package "${pkg.name}" (${pkg.credits} credits)`,
        },
      });

      return purchase;
    });
  }

  async platformOverview() {
    const [config, packages, purchases, messages, bySchool] = await Promise.all(
      [
        this.getGlobalConfig(),
        this.listPackages(),
        this.prisma.smsPurchase.findMany({
          include: {
            school: { select: { id: true, name: true, subdomain: true } },
            package: true,
          },
          orderBy: { purchasedAt: "desc" },
          take: 50,
        }),
        this.prisma.smsMessage.groupBy({
          by: ["status"],
          _count: { _all: true },
          _sum: { creditsUsed: true },
        }),
        this.prisma.smsPurchase.groupBy({
          by: ["schoolId"],
          where: { status: "ACTIVE" },
          _sum: { creditsRemaining: true, creditsTotal: true },
        }),
      ],
    );

    const schools = await this.prisma.school.findMany({
      select: {
        id: true,
        name: true,
        subdomain: true,
        smsEnabled: true,
        smsSenderName: true,
        status: true,
        smsSuspended: true,
        smsSuspendedReason: true,
        smsDailyLimit: true,
        smsMonthlyLimit: true,
      },
      orderBy: { name: "asc" },
    });

    const balanceMap = new Map(
      bySchool.map((b) => [b.schoolId, b._sum.creditsRemaining ?? 0]),
    );

    // What schools still hold against what the provider can actually cover.
    // Neither number alarms on its own; the pair is the whole point.
    const creditsOutstanding = bySchool.reduce(
      (n, b) => n + (b._sum.creditsRemaining ?? 0),
      0,
    );
    const checkedAt = (await this.ensureGlobalConfig()).providerBalanceAt;
    const health = smsBalanceHealth({
      providerBalance: parseProviderBalance(config.providerBalance),
      creditsOutstanding,
      checkedAt,
    });

    return {
      config,
      packages,
      balanceHealth: {
        ...health,
        creditsOutstanding,
        providerBalance: parseProviderBalance(config.providerBalance),
        checkedAt,
      },
      recentPurchases: purchases,
      deliveryStats: messages.map((m) => ({
        status: m.status,
        count: m._count._all,
        credits: m._sum.creditsUsed ?? 0,
      })),
      schools: schools.map((s) => ({
        ...s,
        accountNo: smsAccountNo(s.id),
        creditsRemaining: balanceMap.get(s.id) ?? 0,
      })),
    };
  }

  /**
   * The platform owner's controls over one school's SMS service.
   *
   * Suspension, and the daily and monthly ceilings. No school-facing route
   * writes any of these — that is the whole point of them living here — so a
   * school cannot undo a suspension, and cannot raise a limit set for it.
   */
  async setSchoolSmsGovernance(
    schoolId: string,
    input: {
      smsSuspended?: boolean;
      smsSuspendedReason?: string | null;
      smsDailyLimit?: number;
      smsMonthlyLimit?: number;
    },
  ) {
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
      select: { id: true },
    });
    if (!school) throw new NotFoundException("School not found.");

    // Lifting a suspension clears the reason with it; a school left showing
    // "suspended: no" beside last month's reason reads as still suspended.
    const clearing = input.smsSuspended === false;

    return this.prisma.school.update({
      where: { id: schoolId },
      data: {
        ...(input.smsSuspended !== undefined && {
          smsSuspended: input.smsSuspended,
        }),
        ...(clearing
          ? { smsSuspendedReason: null }
          : input.smsSuspendedReason !== undefined && {
              smsSuspendedReason: input.smsSuspendedReason,
            }),
        ...(input.smsDailyLimit !== undefined && {
          smsDailyLimit: input.smsDailyLimit,
        }),
        ...(input.smsMonthlyLimit !== undefined && {
          smsMonthlyLimit: input.smsMonthlyLimit,
        }),
      },
      select: {
        id: true,
        name: true,
        smsEnabled: true,
        smsSuspended: true,
        smsSuspendedReason: true,
        smsDailyLimit: true,
        smsMonthlyLimit: true,
      },
    });
  }

  async platformMessages(opts: {
    schoolId?: string;
    status?: string;
    q?: string;
    from?: string;
    to?: string;
    take?: number;
    skip?: number;
  }) {
    // `to` is a date the operator picked, meaning the whole of that day. Used
    // as given it would be midnight, and a search ending "today" would return
    // nothing sent today — the single most likely thing to be looking for.
    const to = opts.to ? new Date(opts.to) : undefined;
    if (to) to.setUTCHours(23, 59, 59, 999);

    const where = {
      schoolId: opts.schoolId,
      status: opts.status as never,
      ...((opts.from || to) && {
        createdAt: {
          ...(opts.from && { gte: new Date(opts.from) }),
          ...(to && { lte: to }),
        },
      }),
      OR: opts.q
        ? [
            { recipientPhone: { contains: opts.q } },
            { recipientName: { contains: opts.q, mode: "insensitive" as const } },
            { body: { contains: opts.q, mode: "insensitive" as const } },
          ]
        : undefined,
    };

    const take = Math.min(Math.max(opts.take ?? 100, 1), 500);
    const skip = Math.max(opts.skip ?? 0, 0);

    const [items, total] = await Promise.all([
      this.prisma.smsMessage.findMany({
        where,
        include: {
          school: { select: { id: true, name: true, subdomain: true } },
        },
        orderBy: { createdAt: "desc" },
        take,
        skip,
      }),
      this.prisma.smsMessage.count({ where }),
    ]);

    return { items, total, take, skip };
  }

  /**
   * Who is actually sending, across the platform.
   *
   * Credits rather than message counts, because that is what a school is
   * billed in and what the provider account is drawn down by — a hundred long
   * messages and a hundred short ones are the same row otherwise, and they are
   * not the same cost.
   *
   * Failed messages are counted separately and never as spend: the provider
   * does not charge for what it did not send, so folding them into the totals
   * would make every reconciliation on this page disagree with the invoice.
   */
  async platformUsage(days = 30) {
    const window = Math.min(Math.max(days, 1), 365);
    const from = new Date();
    from.setUTCHours(0, 0, 0, 0);
    from.setUTCDate(from.getUTCDate() - (window - 1));

    const spent = { status: { not: "FAILED" as const } };

    const [bySchool, failedBySchool, schools, byStatus] = await Promise.all([
      this.prisma.smsMessage.groupBy({
        by: ["schoolId"],
        where: { ...spent, createdAt: { gte: from } },
        _sum: { creditsUsed: true },
        _count: { _all: true },
      }),
      this.prisma.smsMessage.groupBy({
        by: ["schoolId"],
        where: { status: "FAILED", createdAt: { gte: from } },
        _count: { _all: true },
      }),
      this.prisma.school.findMany({
        select: { id: true, name: true, subdomain: true },
      }),
      this.prisma.smsMessage.groupBy({
        by: ["status"],
        where: { createdAt: { gte: from } },
        _count: { _all: true },
        _sum: { creditsUsed: true },
      }),
    ]);

    const failedMap = new Map(
      failedBySchool.map((f) => [f.schoolId, f._count._all]),
    );
    const nameMap = new Map(schools.map((s) => [s.id, s]));

    const rows = bySchool
      .map((b) => ({
        schoolId: b.schoolId,
        name: nameMap.get(b.schoolId)?.name ?? "—",
        subdomain: nameMap.get(b.schoolId)?.subdomain ?? "",
        credits: b._sum.creditsUsed ?? 0,
        messages: b._count._all,
        failed: failedMap.get(b.schoolId) ?? 0,
      }))
      // Busiest first: the question this page answers is "who is spending".
      .sort((a, b) => b.credits - a.credits);

    return {
      days: window,
      from: from.toISOString(),
      rows,
      totals: {
        credits: rows.reduce((n, r) => n + r.credits, 0),
        messages: rows.reduce((n, r) => n + r.messages, 0),
        failed: [...failedMap.values()].reduce((n, f) => n + f, 0),
        schoolsSending: rows.length,
      },
      byStatus: byStatus.map((s) => ({
        status: s.status,
        count: s._count._all,
        credits: s._sum.creditsUsed ?? 0,
      })),
    };
  }

  async adjustCredits(
    schoolId: string,
    credits: number,
    description?: string,
    purchaseId?: string,
  ) {
    await this.requirePackagesUnlocked();
    if (credits === 0)
      throw new BadRequestException("Credits delta cannot be zero.");
    return this.prisma.$transaction(async (tx) => {
      let purchase = purchaseId
        ? await tx.smsPurchase.findFirst({
            where: { id: purchaseId, schoolId },
          })
        : await tx.smsPurchase.findFirst({
            where: { schoolId, status: "ACTIVE" },
            orderBy: { purchasedAt: "asc" },
          });

      if (!purchase && credits > 0) {
        throw new BadRequestException(
          "No purchase wallet found. Assign a package first.",
        );
      }
      if (!purchase) {
        throw new BadRequestException("No active SMS purchase to adjust.");
      }

      const next = purchase.creditsRemaining + credits;
      if (next < 0) {
        throw new BadRequestException(
          "Adjustment would make balance negative.",
        );
      }

      purchase = await tx.smsPurchase.update({
        where: { id: purchase.id },
        data: {
          creditsRemaining: next,
          status: next === 0 ? "EXHAUSTED" : "ACTIVE",
        },
      });

      const balance = await this.sumRemaining(tx, schoolId);
      await tx.smsTransaction.create({
        data: {
          schoolId,
          purchaseId: purchase.id,
          type: "ADJUSTMENT",
          credits,
          balanceAfter: balance,
          description: description ?? "Manual credit adjustment",
        },
      });

      return purchase;
    });
  }

  // ── School: balance & settings ───────────────────────────────────────────

  async schoolBalance(schoolId: string) {
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
      select: {
        id: true,
        name: true,
        smsSenderName: true,
        smsEnabled: true,
        smsAutoFee: true,
        smsAutoRegistration: true,
        smsAutoAttendance: true,
        smsAutoResult: true,
        smsSuspended: true,
        smsSuspendedReason: true,
        smsDailyLimit: true,
        smsMonthlyLimit: true,
      },
    });
    if (!school) throw new NotFoundException("School not found.");

    const gateway = await this.getSchoolGateway(schoolId);
    const providerCfg = await this.ensureGlobalConfig();

    // On its own gateway the school's readiness depends on its own connection,
    // not the platform's — and it spends its own provider balance, not credits.
    const provider = gateway.active
      ? {
          enabled: true,
          connected: true,
          status: "CONNECTED",
          message: `Sending through your own ${gateway.provider === "DHAMBAAL" ? "Dhambaal" : "Hormuud"} account.`,
          canSend: school.smsEnabled && !school.smsSuspended,
        }
      : {
          enabled: providerCfg.enabled,
          connected:
            providerCfg.connectionVerified &&
            providerCfg.connectionStatus === "CONNECTED",
          status: providerCfg.connectionStatus,
          message: providerCfg.connectionVerified
            ? providerCfg.connectionStatus === "CONNECTED"
              ? "Hormuud SMS is ready. You can send messages."
              : (providerCfg.connectionMessage ??
                "Hormuud connection needs attention.")
            : "Platform admin must verify Hormuud SMS in Platform → SMS Settings.",
          canSend:
            providerCfg.enabled &&
            providerCfg.connectionVerified &&
            providerCfg.connectionStatus === "CONNECTED" &&
            school.smsEnabled &&
            !school.smsSuspended,
        };

    return this.prisma.forTenant(schoolId, async (tx) => {
      const purchases = await tx.smsPurchase.findMany({
        where: { schoolId },
        include: { package: true },
        orderBy: { purchasedAt: "desc" },
      });
      const remaining = purchases
        .filter((p) => p.status === "ACTIVE")
        .reduce((s, p) => s + p.creditsRemaining, 0);
      const stats = await tx.smsMessage.groupBy({
        by: ["status"],
        where: { schoolId },
        _count: { _all: true },
        _sum: { creditsUsed: true },
      });
      return {
        // sendingName is the name messages actually go out under. The page
        // used to show smsSenderName, which the send path may ignore, so a
        // school could be told one name and send under another.
        school: {
          ...school,
          sendingName: resolveSendingName(school, gateway.senderId),
        },
        provider,
        // What the school is allowed to know about its own SMS service: who
        // it is to the platform, what name it sends under, whether it may
        // send, and any ceiling set for it. No endpoint, no key, no secret —
        // a school uses SMS, it does not configure it.
        account: {
          accountNo: smsAccountNo(school.id),
          senderId: resolveSendingName(school, gateway.senderId),
          status: school.smsSuspended
            ? "SUSPENDED"
            : school.smsEnabled
              ? "ACTIVE"
              : "INACTIVE",
          suspendedReason: school.smsSuspended
            ? school.smsSuspendedReason
            : null,
          // Named, never described by endpoint or credential.
          provider: gateway.active
            ? "Your school's own account"
            : "Managed by the school system",
          dailyLimit: school.smsDailyLimit,
          monthlyLimit: school.smsMonthlyLimit,
        },
        creditsRemaining: remaining,
        purchases,
        gateway: {
          licensed: gateway.licensed,
          active: gateway.active,
          enabled: gateway.enabled,
          provider: gateway.provider,
          connectionStatus: gateway.connectionStatus,
          expiresAt: gateway.license?.endDate ?? null,
        },
        deliveryStats: stats.map((s) => ({
          status: s.status,
          count: s._count._all,
          credits: s._sum.creditsUsed ?? 0,
        })),
      };
    });
  }

  /**
   * How much SMS this school has actually used, and when.
   *
   * The balance call already answers "how many credits are left" and "how did
   * the messages end up", but not "how many today" or "how has this moved" —
   * so a dashboard wanting those had only two choices: invent them, or not
   * show them. Counted here from the message rows themselves, which are the
   * only record of a send that exists.
   *
   * Credits, not messages, is the figure that matters: a long message costs
   * several per recipient, and a school budgeting by message count would run
   * out halfway through a term it thought it had paid for.
   */
  async usage(schoolId: string, days = 30) {
    const now = new Date();
    const dayStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );
    const from = new Date(dayStart);
    from.setUTCDate(from.getUTCDate() - (Math.max(1, Math.min(days, 90)) - 1));

    return this.prisma.forTenant(schoolId, async (tx) => {
      const credits = async (where: object) =>
        (await tx.smsMessage.aggregate({ _sum: { creditsUsed: true }, where }))
          ._sum.creditsUsed ?? 0;

      // A message that failed cost nothing and must not be counted as spent.
      const spent = { status: { not: "FAILED" as const } };

      const [today, thisMonth, allTime, failed, pending, rows] =
        await Promise.all([
          credits({ ...spent, createdAt: { gte: dayStart } }),
          credits({ ...spent, createdAt: { gte: monthStart } }),
          credits(spent),
          tx.smsMessage.count({ where: { status: "FAILED" } }),
          tx.smsMessage.count({ where: { status: "PENDING" } }),
          tx.smsMessage.findMany({
            where: { ...spent, createdAt: { gte: from } },
            select: { createdAt: true, creditsUsed: true },
          }),
        ]);

      // Bucketed here rather than in SQL so the series has a row for every
      // day, including the quiet ones. A chart that simply omits a day it has
      // no rows for draws a smooth line through a gap and shows a school a
      // trend that did not happen.
      const byDay = new Map<string, number>();
      for (let i = 0; i < Math.max(1, Math.min(days, 90)); i += 1) {
        const d = new Date(from);
        d.setUTCDate(d.getUTCDate() + i);
        byDay.set(d.toISOString().slice(0, 10), 0);
      }
      for (const r of rows) {
        const key = r.createdAt.toISOString().slice(0, 10);
        if (byDay.has(key)) byDay.set(key, (byDay.get(key) ?? 0) + r.creditsUsed);
      }

      return {
        today,
        thisMonth,
        allTime,
        failed,
        pending,
        daily: [...byDay.entries()].map(([date, credits]) => ({ date, credits })),
      };
    });
  }

  /**
   * What a school may change about its own SMS. `smsSenderName` is absent on
   * purpose — the sending name is registered with the operator against a
   * licensed organisation, so it is granted through a sender ID application
   * (see SmsSenderIdService) and written only on approval.
   */
  async updateSchoolSettings(
    schoolId: string,
    input: {
      smsEnabled?: boolean;
      smsAutoFee?: boolean;
      smsAutoRegistration?: boolean;
      smsAutoAttendance?: boolean;
      smsAutoResult?: boolean;
    },
  ) {
    // Spread deliberately absent: only the fields the school actually sent are
    // written, so saving one toggle cannot silently clear the other four.
    return this.prisma.school.update({
      where: { id: schoolId },
      data: {
        ...(input.smsEnabled !== undefined && { smsEnabled: input.smsEnabled }),
        ...(input.smsAutoFee !== undefined && { smsAutoFee: input.smsAutoFee }),
        ...(input.smsAutoRegistration !== undefined && {
          smsAutoRegistration: input.smsAutoRegistration,
        }),
        ...(input.smsAutoAttendance !== undefined && {
          smsAutoAttendance: input.smsAutoAttendance,
        }),
        ...(input.smsAutoResult !== undefined && {
          smsAutoResult: input.smsAutoResult,
        }),
      },
      select: {
        id: true,
        name: true,
        smsSenderName: true,
        smsEnabled: true,
        smsAutoFee: true,
        smsAutoRegistration: true,
        smsAutoAttendance: true,
        smsAutoResult: true,
      },
    });
  }

  // ── Templates ────────────────────────────────────────────────────────────

  listTemplates(schoolId: string) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.smsTemplate.findMany({
        where: { schoolId },
        orderBy: { name: "asc" },
      }),
    );
  }

  async ensureDefaultTemplates(schoolId: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const existing = await tx.smsTemplate.findMany({
        where: { schoolId },
        orderBy: { name: "asc" },
      });
      if (existing.length > 0) return existing;
      await tx.smsTemplate.createMany({
        data: DEFAULT_TEMPLATES.map((t) => ({
          schoolId,
          name: t.name,
          category: t.category as never,
          body: t.body,
        })),
      });
      return tx.smsTemplate.findMany({
        where: { schoolId },
        orderBy: { name: "asc" },
      });
    });
  }

  /**
   * Delete all of this school's templates and reseed the built-in defaults.
   * Used when the built-in wording changes (e.g. a translation fix) after a
   * school already seeded templates, since ensureDefaultTemplates only seeds
   * once. This is a destructive, explicit admin action — it also removes any
   * custom templates the school created.
   */
  async resetTemplatesToDefaults(schoolId: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      await tx.smsTemplate.deleteMany({ where: { schoolId } });
      await tx.smsTemplate.createMany({
        data: DEFAULT_TEMPLATES.map((t) => ({
          schoolId,
          name: t.name,
          category: t.category as never,
          body: t.body,
        })),
      });
      return tx.smsTemplate.findMany({
        where: { schoolId },
        orderBy: { name: "asc" },
      });
    });
  }

  createTemplate(schoolId: string, input: CreateSmsTemplateInput) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.smsTemplate.create({
        data: {
          schoolId,
          name: input.name,
          category: input.category,
          body: input.body,
          isActive: input.isActive ?? true,
        },
      }),
    );
  }

  async updateTemplate(
    schoolId: string,
    id: string,
    input: Partial<CreateSmsTemplateInput>,
  ) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const existing = await tx.smsTemplate.findFirst({
        where: { id, schoolId },
      });
      if (!existing) throw new NotFoundException("Template not found.");
      return tx.smsTemplate.update({
        where: { id },
        data: {
          name: input.name,
          category: input.category,
          body: input.body,
          isActive: input.isActive,
        },
      });
    });
  }

  async deleteTemplate(schoolId: string, id: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const existing = await tx.smsTemplate.findFirst({
        where: { id, schoolId },
      });
      if (!existing) throw new NotFoundException("Template not found.");
      await tx.smsTemplate.delete({ where: { id } });
      return { ok: true };
    });
  }

  // ── Custom SMS contacts & groups ────────────────────────────────────────
  // People who are not students, parents or teachers — a committee, a
  // supplier, a landlord — kept in named groups so the whole group can be
  // picked as one send audience instead of pasting numbers in by hand every
  // time (PRD-style request: "Custom Contacts").

  async listContactGroups(schoolId: string) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.smsContactGroup.findMany({
        orderBy: { name: "asc" },
        include: { _count: { select: { contacts: true } } },
      }),
    );
  }

  async createContactGroup(schoolId: string, name: string) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.smsContactGroup.create({ data: { schoolId, name } }),
    );
  }

  async renameContactGroup(schoolId: string, id: string, name: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const existing = await tx.smsContactGroup.findFirst({ where: { id, schoolId } });
      if (!existing) throw new NotFoundException("Group not found.");
      return tx.smsContactGroup.update({ where: { id }, data: { name } });
    });
  }

  async deleteContactGroup(schoolId: string, id: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const existing = await tx.smsContactGroup.findFirst({ where: { id, schoolId } });
      if (!existing) throw new NotFoundException("Group not found.");
      // Contacts survive the group's deletion (groupId → null), same as
      // deleting a class doesn't delete its students — a school shouldn't
      // lose people's names and numbers because it renamed/removed a team.
      await tx.smsContactGroup.delete({ where: { id } });
      return { ok: true };
    });
  }

  async listContacts(schoolId: string, groupId?: string) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.smsContact.findMany({
        where: { ...(groupId ? { groupId } : {}) },
        orderBy: { name: "asc" },
        include: { group: { select: { id: true, name: true } } },
      }),
    );
  }

  async createContact(
    schoolId: string,
    input: { name: string; phone: string; groupId?: string | null; note?: string | null },
  ) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.smsContact.create({
        data: {
          schoolId,
          name: input.name,
          phone: normalizeSomaliPhone(input.phone),
          groupId: input.groupId ?? null,
          note: input.note ?? null,
        },
      }),
    );
  }

  async updateContact(
    schoolId: string,
    id: string,
    input: { name?: string; phone?: string; groupId?: string | null; note?: string | null },
  ) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const existing = await tx.smsContact.findFirst({ where: { id, schoolId } });
      if (!existing) throw new NotFoundException("Contact not found.");
      return tx.smsContact.update({
        where: { id },
        data: {
          name: input.name,
          phone: input.phone ? normalizeSomaliPhone(input.phone) : undefined,
          groupId: input.groupId,
          note: input.note,
        },
      });
    });
  }

  async deleteContact(schoolId: string, id: string) {
    return this.prisma.forTenant(schoolId, async (tx) => {
      const existing = await tx.smsContact.findFirst({ where: { id, schoolId } });
      if (!existing) throw new NotFoundException("Contact not found.");
      await tx.smsContact.delete({ where: { id } });
      return { ok: true };
    });
  }

  // ── Logs / transactions ──────────────────────────────────────────────────

  /**
   * The send log, filtered and counted.
   *
   * A history page needs three things this did not return: a date range, a
   * total, and a page beyond the first hundred. Without the total a school
   * cannot tell "the newest hundred" from "all of them", which is the
   * difference between a log and a sample of one.
   */
  async listMessages(
    schoolId: string,
    opts: {
      status?: string;
      category?: string;
      q?: string;
      from?: string;
      to?: string;
      take?: number;
      skip?: number;
    } = {},
  ) {
    const take = Math.min(Math.max(opts.take ?? 100, 1), 500);
    const skip = Math.max(opts.skip ?? 0, 0);

    const createdAt: { gte?: Date; lte?: Date } = {};
    const from = opts.from ? new Date(opts.from) : null;
    const to = opts.to ? new Date(opts.to) : null;
    if (from && !Number.isNaN(from.getTime())) createdAt.gte = from;
    if (to && !Number.isNaN(to.getTime())) {
      // A date with no time means the whole of that day, which is what a
      // person picking "to: 30 September" means by it.
      if (opts.to && opts.to.length <= 10) to.setUTCHours(23, 59, 59, 999);
      createdAt.lte = to;
    }

    // An unknown filter (an old bookmark, "REJECTED") is no filter, not a 500.
    const status =
      opts.status && (Object.values(SmsDeliveryStatus) as string[]).includes(opts.status)
        ? opts.status
        : undefined;
    const category =
      opts.category && (Object.values(SmsCategory) as string[]).includes(opts.category)
        ? opts.category
        : undefined;
    const where = {
      schoolId,
      status: status as never,
      category: category as never,
      ...(createdAt.gte || createdAt.lte ? { createdAt } : {}),
      OR: opts.q
        ? [
            { recipientPhone: { contains: opts.q } },
            { recipientName: { contains: opts.q, mode: "insensitive" as const } },
            { body: { contains: opts.q, mode: "insensitive" as const } },
          ]
        : undefined,
    };

    return this.prisma.forTenant(schoolId, async (tx) => {
      const [items, total, spent] = await Promise.all([
        tx.smsMessage.findMany({ where, orderBy: { createdAt: "desc" }, take, skip }),
        tx.smsMessage.count({ where }),
        // What this filtered view actually cost, so the number under the
        // table answers the question the filter was asked to answer.
        tx.smsMessage.aggregate({
          _sum: { creditsUsed: true },
          where: { ...where, status: { not: "FAILED" as never } },
        }),
      ]);
      return { items, total, take, skip, credits: spent._sum.creditsUsed ?? 0 };
    });
  }

  /** Clears the send-history log (optionally just one status), leaving the
   *  credit/transaction ledger untouched — this is a log of what was
   *  attempted, not the financial record of what was charged. */
  async clearMessages(schoolId: string, status?: string) {
    // A filter that matches nothing must never widen into "delete everything".
    if (status && !(Object.values(SmsDeliveryStatus) as string[]).includes(status)) {
      throw new BadRequestException(`Unknown SMS status "${status}"`);
    }
    const result = await this.prisma.forTenant(schoolId, (tx) =>
      tx.smsMessage.deleteMany({
        where: {
          schoolId,
          ...(status ? { status: status as never } : {}),
        },
      }),
    );
    return { cleared: result.count };
  }

  listTransactions(schoolId: string, take = 100) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.smsTransaction.findMany({
        where: { schoolId },
        orderBy: { createdAt: "desc" },
        take,
        include: { purchase: { include: { package: true } } },
      }),
    );
  }

  // ── Send ─────────────────────────────────────────────────────────────────

  async sendDirect(
    schoolId: string,
    userId: string | undefined,
    input: SendSmsInput,
  ) {
    const recipients: Recipient[] = input.recipients.map((r) => ({
      phone: r.phone,
      name: r.name,
      type: r.type,
      refId: r.refId,
      variables: r.variables,
    }));
    return this.dispatch(schoolId, userId, {
      category: input.category,
      body: input.body,
      templateId: input.templateId,
      recipients,
      scheduledAt: input.scheduledAt,
      providerRefId: (input as { providerRefId?: string }).providerRefId,
    });
  }

  /** Credits a school has left across its active packages. */
  async creditBalance(schoolId: string): Promise<number> {
    return this.sumRemaining(this.prisma, schoolId);
  }

  /** Resolve who would receive a message for the given audience, without sending. */
  async previewAudience(schoolId: string, input: PreviewAudienceInput) {
    const recipients = await this.resolveAudience(schoolId, {
      ...input,
      category: "CUSTOM",
      body: "",
    } as SendAudienceSmsInput);
    return recipients.map((r) => ({
      recordId: r.recordId ?? r.refId ?? r.phone,
      refId: r.refId ?? null,
      phone: r.phone,
      name: r.name ?? null,
      type: r.type ?? null,
      variables: r.variables ?? {},
    }));
  }

  async sendToAudience(
    schoolId: string,
    userId: string | undefined,
    input: SendAudienceSmsInput,
  ) {
    const recipients = await this.resolveAudience(schoolId, input);
    if (recipients.length === 0) {
      throw new BadRequestException(
        "No recipients matched the selected audience.",
      );
    }

    let campaignId: string | undefined;
    if (input.campaignName || recipients.length > 1) {
      const campaign = await this.prisma.forTenant(schoolId, (tx) =>
        tx.smsCampaign.create({
          data: {
            schoolId,
            name:
              input.campaignName ??
              `${input.category} ${new Date().toISOString().slice(0, 10)}`,
            category: input.category,
            body: input.body,
            status: input.scheduledAt ? "SCHEDULED" : "RUNNING",
            audience: input.audience,
            classId: input.classId ?? null,
            sectionId: input.sectionId ?? null,
            scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
            totalRecipients: recipients.length,
            createdByUserId: userId ?? null,
            startedAt: input.scheduledAt ? null : new Date(),
          },
        }),
      );
      campaignId = campaign.id;
    }

    const result = await this.dispatch(schoolId, userId, {
      category: input.category,
      body: input.body,
      templateId: input.templateId,
      recipients,
      scheduledAt: input.scheduledAt,
      campaignId,
    });

    if (campaignId) {
      await this.prisma.forTenant(schoolId, (tx) =>
        tx.smsCampaign.update({
          where: { id: campaignId },
          data: {
            status: input.scheduledAt ? "SCHEDULED" : "COMPLETED",
            sentCount: result.sent,
            failedCount: result.failed,
            creditsUsed: result.creditsUsed,
            completedAt: input.scheduledAt ? null : new Date(),
          },
        }),
      );
    }

    return { ...result, campaignId };
  }

  async createCampaign(
    schoolId: string,
    userId: string | undefined,
    input: CreateSmsCampaignInput,
  ) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.smsCampaign.create({
        data: {
          schoolId,
          name: input.name,
          category: input.category,
          body: input.body,
          status: input.scheduledAt ? "SCHEDULED" : "DRAFT",
          audience: input.audience,
          classId: input.classId ?? null,
          sectionId: input.sectionId ?? null,
          scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
          reminderIntervalDays: input.reminderIntervalDays ?? null,
          createdByUserId: userId ?? null,
        },
      }),
    );
  }

  listCampaigns(schoolId: string) {
    return this.prisma.forTenant(schoolId, (tx) =>
      tx.smsCampaign.findMany({
        where: { schoolId },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    );
  }

  async runFeeReminders(
    schoolId: string,
    userId?: string,
    body?: string,
    divisionId?: string | null,
  ) {
    const message =
      body ??
      "Dear {{Parent Name}}, {{Student Name}} ({{Class}}) has an outstanding balance of {{Outstanding Balance}} at {{School Name}}. Please settle soon.";
    return this.sendToAudience(schoolId, userId, {
      category: "FEE_REMINDER",
      body: message,
      audience: "OUTSTANDING",
      divisionId,
      campaignName: `Fee reminders ${new Date().toISOString().slice(0, 10)}`,
    });
  }

  /**
   * Deliver any scheduled message whose time has come. Runs every minute so a
   * message goes out within ~60s of the time the school picked.
   *
   * Cross-tenant by design: this uses the privileged base client (not
   * forTenant) because it sweeps queued messages for every school at once,
   * the same way the daily subscription job does.
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async runScheduledSmsJob(): Promise<void> {
    if (this.scheduledRunning) return;
    this.scheduledRunning = true;
    try {
      const res = await this.processScheduled();
      if (res.processed > 0) {
        this.logger.log(
          `Scheduled SMS batch — sent=${res.sent}, failed=${res.failed}`,
        );
      }
    } catch (e) {
      this.logger.error(
        `Scheduled SMS job failed: ${e instanceof Error ? e.message : e}`,
      );
    } finally {
      this.scheduledRunning = false;
    }
  }

  /**
   * Read the provider's own balance and write it down with the time.
   *
   * Six-hourly rather than by the minute: this is a reconciliation figure, not
   * a gate on sending, and every reading costs a round trip to the provider.
   * It is deliberately independent of Test Connection — a platform whose last
   * balance came from a connection test someone ran in July has no idea what
   * it is holding today.
   */
  @Cron(CronExpression.EVERY_6_HOURS)
  async syncProviderBalanceJob(): Promise<void> {
    try {
      const updated = await this.syncProviderBalance();
      if (updated !== null) {
        this.logger.log(`Provider SMS balance synced: ${updated}`);
      }
    } catch (e) {
      // A provider that will not answer is not an outage of this system.
      this.logger.warn(
        `Provider SMS balance sync skipped: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  /**
   * Fetch and store the provider balance. Returns what was read, or null when
   * there was nothing to read — no configuration, or a reply with no number in
   * it. Null is never written over a figure that was readable before: a failed
   * reading should leave yesterday's number and its timestamp standing, so the
   * staleness is visible rather than the value silently becoming unknown.
   */
  async syncProviderBalance(): Promise<string | null> {
    // The raw row, not the redacted one the platform page reads: this needs
    // the password to authenticate with.
    const config = await this.ensureGlobalConfig();
    if (!config.enabled || !config.username || !config.password) return null;

    const creds = {
      baseUrl: config.baseUrl,
      username: config.username,
      password: config.password,
    };
    const token = await hormuudFetchToken(creds);
    if (!token.accessToken) return null;

    const res = await hormuudCheckBalance(creds, token.accessToken);
    if (!res.ok || !res.balance) return null;

    await this.prisma.smsGlobalConfig.update({
      where: { id: config.id },
      data: { providerBalance: res.balance, providerBalanceAt: new Date() },
    });
    return res.balance;
  }

  /** Process due scheduled messages (called from the cron above). */
  async processScheduled(limit = 50) {
    const due = await this.prisma.smsMessage.findMany({
      where: {
        status: "QUEUED",
        scheduledAt: { lte: new Date() },
      },
      take: limit,
      orderBy: { scheduledAt: "asc" },
    });
    if (due.length === 0) return { processed: 0, sent: 0, failed: 0 };

    // Resolved per school (and cached for the batch) rather than once overall,
    // because a school on its own gateway must not go out through the
    // platform account. If a school's provider is unavailable its messages
    // stay QUEUED for a later tick instead of being burned.
    const gatewayCache = new Map<
      string,
      Awaited<ReturnType<SmsService["resolveGateway"]>> | null
    >();
    const gatewayFor = async (schoolId: string) => {
      if (gatewayCache.has(schoolId)) return gatewayCache.get(schoolId)!;
      try {
        const g = await this.resolveGateway(schoolId);
        gatewayCache.set(schoolId, g);
        return g;
      } catch (e) {
        this.logger.warn(
          `Scheduled SMS for school ${schoolId} deferred — provider unavailable: ${
            e instanceof Error ? e.message : e
          }`,
        );
        gatewayCache.set(schoolId, null);
        return null;
      }
    };

    let sent = 0;
    let failed = 0;
    for (const msg of due) {
      try {
        const gateway = await gatewayFor(msg.schoolId);
        if (!gateway) continue; // stays QUEUED for a later tick
        const delivered = await this.deliverStoredMessage(
          msg.id,
          gateway.config,
          gateway.provider,
        );
        if (delivered.status === "SENT" || delivered.status === "DELIVERED") {
          sent++;
        } else {
          failed++;
          // Match the immediate-send path: a hard failure returns the credits.
          await this.refundCredits(
            msg.schoolId,
            msg.id,
            msg.purchaseId,
            msg.creditsUsed,
          );
        }
      } catch (e) {
        failed++;
        this.logger.error(
          `Scheduled SMS ${msg.id} failed: ${e instanceof Error ? e.message : e}`,
        );
      }
    }
    return { processed: due.length, sent, failed };
  }

  // ── Internals ────────────────────────────────────────────────────────────

  private async sumRemaining(
    tx: Prisma.TransactionClient | PrismaService,
    schoolId: string,
  ) {
    const rows = await tx.smsPurchase.findMany({
      where: { schoolId, status: "ACTIVE" },
      select: { creditsRemaining: true },
    });
    return rows.reduce((s, r) => s + r.creditsRemaining, 0);
  }

  private async resolveAudience(
    schoolId: string,
    input: SendAudienceSmsInput,
  ): Promise<Recipient[]> {
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
    });
    const schoolName = school?.name ?? "School";

    // Before the transaction below, not inside it: the engine opens its own.
    const positions =
      input.audience === "OUTSTANDING"
        ? await this.balances.allPositions(schoolId)
        : [];

    return this.prisma.forTenant(schoolId, async (tx) => {
      const year = await tx.academicYear.findFirst({
        where: { schoolId, isActive: true },
      });

      if (input.audience === "CONTACT_GROUP") {
        if (!input.groupId) return [];
        const contacts = await tx.smsContact.findMany({
          where: {
            schoolId,
            groupId: input.groupId,
            ...(input.contactIds?.length ? { id: { in: input.contactIds } } : {}),
          },
        });
        // Defensive de-dupe by phone: two contacts entered with the same
        // number in the same group would otherwise send twice, exactly the
        // bug this whole change set exists to stop happening anywhere else.
        const seenPhones = new Set<string>();
        const out: Recipient[] = [];
        for (const c of contacts) {
          const key = normalizeSomaliPhone(c.phone);
          if (seenPhones.has(key)) continue;
          seenPhones.add(key);
          out.push({
            phone: c.phone,
            name: c.name,
            type: "CUSTOM",
            refId: c.id,
            recordId: c.id,
            variables: {
              parentName: c.name,
              studentName: c.name,
              schoolName,
              academicYear: year?.name ?? "",
            },
          });
        }
        return out;
      }

      if (input.audience === "TEACHERS" || input.teacherIds?.length) {
        const teachers = await tx.teacher.findMany({
          where: {
            schoolId,
            status: "ACTIVE",
            phone: { not: null },
            ...(input.divisionId
              ? { assignments: { some: { class: { divisionId: input.divisionId } } } }
              : {}),
            ...(input.teacherIds?.length
              ? { id: { in: input.teacherIds } }
              : {}),
          },
        });
        return teachers
          .filter((t) => t.phone)
          .map((t) => ({
            phone: t.phone!,
            name: t.fullName,
            type: "TEACHER",
            refId: t.id,
            recordId: t.id,
            variables: {
              schoolName,
              academicYear: year?.name ?? "",
              parentName: t.fullName,
              studentName: t.fullName,
            },
          }));
      }

      if (input.audience === "OUTSTANDING") {
        // What each student owes comes from the engine, not from reading
        // charges here. `status != PAID` swept in withdrawn charges and months
        // that have not arrived yet, so a parent could be texted about a fee
        // the school had voided, or one for a month still ahead of them.
        const owing = new Map(
          positions
            .filter((p) => p.outstanding > 0)
            .map((p) => [p.studentId, p.outstanding]),
        );
        const charges = (
          owing.size === 0
            ? []
            : await tx.student.findMany({
                where: {
                  id: { in: [...owing.keys()] },
                  status: "ACTIVE",
                  ...(input.classId ? { classId: input.classId } : {}),
                  ...(input.divisionId
                    ? { class: { divisionId: input.divisionId } }
                    : {}),
                  ...(input.sectionId ? { sectionId: input.sectionId } : {}),
                },
                include: { parent: true, class: true, section: true },
              })
        ).map((student) => ({ student, owed: owing.get(student.id) ?? 0 }));

        // One recipient per PARENT (not per child, and not per charge) —
        // grouping by `${parent.id}:${student.id}` sent one SMS per owing
        // child, so a parent with two children behind on fees got the
        // reminder twice. The running total is also kept as a raw number
        // here and formatted only once at the end: the previous version
        // re-parsed its own formatted string ("$50.00") back into a number
        // on every second charge, which is NaN, so a student with more than
        // one unpaid month silently reset the balance shown to $0.00.
        const byParent = new Map<
          string,
          {
            studentIds: Set<string>;
            names: string[];
            total: number;
            parent: NonNullable<(typeof charges)[number]["student"]["parent"]>;
          }
        >();
        for (const c of charges) {
          const st = c.student;
          const parent = st.parent;
          if (!parent?.phone) continue;
          const outstanding = c.owed;
          const key = normalizeSomaliPhone(parent.phone);
          const entry = byParent.get(key);
          if (entry) {
            entry.total += outstanding;
            if (!entry.studentIds.has(st.id)) {
              entry.studentIds.add(st.id);
              entry.names.push(st.fullName);
            }
          } else {
            byParent.set(key, {
              studentIds: new Set([st.id]),
              names: [st.fullName],
              total: outstanding,
              parent,
            });
          }
        }

        let entries = byName([...byParent.values()], (e) => e.parent.name);
        if (input.studentIds?.length) {
          const allow = new Set(input.studentIds);
          entries = entries.filter((e) => [...e.studentIds].some((id) => allow.has(id)));
        } else if (input.parentIds?.length) {
          const allow = new Set(input.parentIds);
          entries = entries.filter((e) => allow.has(e.parent.id));
        }

        return entries.map((e) => ({
          phone: e.parent.phone,
          name: e.parent.name,
          type: "PARENT",
          refId: e.parent.id,
          recordId: e.parent.id,
          variables: {
            parentName: e.parent.name,
            studentName: e.names.join(", "),
            studentCount: String(e.names.length),
            schoolName,
            academicYear: year?.name ?? "",
            outstandingBalance: formatMoney(e.total, school?.currency),
          },
        }));
      }

      const students = await tx.student.findMany({
        where: {
          schoolId,
          status: "ACTIVE",
          ...(input.divisionId ? { class: { divisionId: input.divisionId } } : {}),
          ...(input.audience === "CLASS" && input.classId
            ? { classId: input.classId }
            : {}),
          ...(input.audience === "SECTION" && input.sectionId
            ? { sectionId: input.sectionId }
            : {}),
          ...(input.studentIds?.length ? { id: { in: input.studentIds } } : {}),
          ...(input.parentIds?.length
            ? { parentId: { in: input.parentIds } }
            : {}),
        },
        include: { parent: true, class: true, section: true },
      });

      // One recipient PER PARENT, not per child. Deduping only on
      // `${phone}:${studentId}` let a parent with several children at the
      // school through once per child — the same phone number received the
      // same SMS two or three times in a row, which is what "duplicate
      // sends" actually was: not a delivery glitch, a parent counted once
      // per kid. `recordId` is now the parent's id, so the recipient picker
      // and the exclude-list both operate at the parent level.
      const byParent = new Map<
        string,
        { parent: (typeof students)[number]["parent"]; names: string[] }
      >();
      for (const st of students) {
        const parent = st.parent;
        if (!parent?.phone) continue;
        const key = normalizeSomaliPhone(parent.phone);
        const entry = byParent.get(key);
        if (entry) entry.names.push(st.fullName);
        else byParent.set(key, { parent, names: [st.fullName] });
      }

      const out: Recipient[] = [];
      for (const { parent, names } of byParent.values()) {
        if (!parent) continue;
        out.push({
          phone: parent.phone,
          name: parent.name,
          type: "PARENT",
          refId: parent.id,
          recordId: parent.id,
          variables: {
            parentName: parent.name,
            studentName: names.join(", "),
            studentCount: String(names.length),
            schoolName,
            academicYear: year?.name ?? "",
          },
        });
      }
      return byName(out, (r) => r.name ?? "");
    });
  }

  private async dispatch(
    schoolId: string,
    userId: string | undefined,
    opts: {
      category: string;
      body: string;
      templateId?: string;
      recipients: Recipient[];
      scheduledAt?: string | null;
      campaignId?: string;
      /**
       * What this batch is about, in the sender's own terms — an exam id for
       * an exam-result send. The column was written `undefined` and read
       * nowhere, and having it carry the subject of the batch is what lets a
       * school be told "this parent has already had this result" rather than
       * "this parent has had an exam result at some point".
       */
      providerRefId?: string;
    },
  ) {
    const gateway = await this.resolveGateway(schoolId);

    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
    });
    if (!school) throw new NotFoundException("School not found.");
    // Suspension and the school's own switch are known before any work is
    // done; the ceilings need the credit count, so they are checked once the
    // messages have been prepared, below.
    const closed = smsSendBlock({
      suspended: school.smsSuspended,
      suspendedReason: school.smsSuspendedReason,
      enabled: school.smsEnabled,
      dailyLimit: 0,
      monthlyLimit: 0,
      sentToday: 0,
      sentThisMonth: 0,
      wanted: 0,
    });
    if (closed) throw new ForbiddenException(closed);

    const senderId = resolveSendingName(school, gateway.senderId);

    let templateBody = opts.body;
    if (opts.templateId) {
      const tpl = await this.prisma.forTenant(schoolId, (tx) =>
        tx.smsTemplate.findFirst({
          where: { id: opts.templateId, schoolId, isActive: true },
        }),
      );
      if (!tpl) throw new NotFoundException("SMS template not found.");
      templateBody = tpl.body;
    }

    const scheduledAt = opts.scheduledAt ? new Date(opts.scheduledAt) : null;
    const isScheduled = scheduledAt && scheduledAt.getTime() > Date.now();

    // Pre-estimate credits
    let estimatedCredits = 0;
    const prepared = opts.recipients.map((r) => {
      const body = renderSmsTemplate(templateBody, {
        schoolName: school.name,
        ...(r.variables ?? {}),
        parentName: r.variables?.parentName ?? r.name ?? "",
      });
      const credits = estimateSmsCredits(body);
      estimatedCredits += credits;
      return { ...r, body, credits };
    });

    // Ceilings the platform owner set. Measured in credits, the same unit the
    // school is billed in, so a long message counts for what it costs rather
    // than as one message. Checked even on a school's own gateway: a limit is
    // the owner's cap on volume, not on the platform's wallet.
    if (school.smsDailyLimit > 0 || school.smsMonthlyLimit > 0) {
      const used = await this.usage(schoolId, 1);
      const overLimit = smsSendBlock({
        suspended: false,
        suspendedReason: null,
        enabled: true,
        dailyLimit: school.smsDailyLimit,
        monthlyLimit: school.smsMonthlyLimit,
        sentToday: used.today,
        sentThisMonth: used.thisMonth,
        wanted: estimatedCredits,
      });
      if (overLimit) throw new ForbiddenException(overLimit);
    }

    // On its own gateway the school pays Hormuud directly, so the platform
    // credit wallet is bypassed entirely — no balance check, no reservation.
    if (!gateway.ownGateway) {
      const balance = await this.prisma.forTenant(schoolId, (tx) =>
        this.sumRemaining(tx, schoolId),
      );
      if (balance < estimatedCredits) {
        throw new BadRequestException(
          `Insufficient SMS credits. Need ${estimatedCredits}, have ${balance}. Purchase a package from the platform administrator.`,
        );
      }
    }

    let sent = 0;
    let failed = 0;
    let queued = 0;
    let creditsUsed = 0;
    const messages: unknown[] = [];

    for (const r of prepared) {
      const created = await this.prisma.forTenant(schoolId, async (tx) => {
        let purchaseId: string | null = null;

        if (!gateway.ownGateway) {
          const purchase = await tx.smsPurchase.findFirst({
            where: {
              schoolId,
              status: "ACTIVE",
              creditsRemaining: { gte: r.credits },
            },
            orderBy: { purchasedAt: "asc" },
          });
          if (!purchase) {
            throw new BadRequestException(
              "Insufficient SMS credits on an active package.",
            );
          }
          purchaseId = purchase.id;

          // Reserve credits up-front
          const remaining = purchase.creditsRemaining - r.credits;
          await tx.smsPurchase.update({
            where: { id: purchase.id },
            data: {
              creditsRemaining: remaining,
              status: remaining === 0 ? "EXHAUSTED" : "ACTIVE",
            },
          });
          const bal = await this.sumRemaining(tx, schoolId);
          await tx.smsTransaction.create({
            data: {
              schoolId,
              purchaseId: purchase.id,
              type: "DEDUCTION",
              credits: -r.credits,
              balanceAfter: bal,
              description: `Reserved for SMS to ${r.phone}`,
              createdByUserId: userId ?? null,
            },
          });
        }

        return tx.smsMessage.create({
          data: {
            schoolId,
            purchaseId,
            campaignId: opts.campaignId ?? null,
            category: opts.category as never,
            recipientPhone: normalizeSomaliPhone(r.phone),
            recipientName: r.name ?? null,
            recipientType: r.type ?? null,
            recipientRefId: r.refId ?? null,
            senderId,
            body: r.body,
            creditsUsed: r.credits,
            status: isScheduled ? "QUEUED" : "PENDING",
            scheduledAt,
            providerRefId: opts.providerRefId,
            createdByUserId: userId ?? null,
          },
        });
      });

      if (isScheduled) {
        queued++;
        messages.push(created);
        continue;
      }

      const delivered = await this.deliverStoredMessage(
        created.id,
        gateway.config,
        gateway.provider,
      );
      if (delivered.status === "SENT" || delivered.status === "DELIVERED") {
        sent++;
        creditsUsed += delivered.creditsUsed;
      } else {
        failed++;
        // Refund on hard failure. No-ops on own gateway — purchaseId is null
        // because nothing was reserved in the first place.
        await this.refundCredits(
          schoolId,
          created.id,
          created.purchaseId,
          created.creditsUsed,
        );
      }
      messages.push(delivered);
    }

    return {
      sent,
      failed,
      queued,
      // Own-gateway sends are billed by Hormuud, not from the wallet.
      creditsUsed: isScheduled || gateway.ownGateway ? 0 : creditsUsed,
      estimatedCredits: gateway.ownGateway ? 0 : estimatedCredits,
      ownGateway: gateway.ownGateway,
      messages,
    };
  }

  private async refundCredits(
    schoolId: string,
    messageId: string,
    purchaseId: string | null,
    credits: number,
  ) {
    if (!purchaseId || credits <= 0) return;
    await this.prisma.forTenant(schoolId, async (tx) => {
      const purchase = await tx.smsPurchase.findFirst({
        where: { id: purchaseId, schoolId },
      });
      if (!purchase) return;
      await tx.smsPurchase.update({
        where: { id: purchase.id },
        data: {
          creditsRemaining: purchase.creditsRemaining + credits,
          status: "ACTIVE",
        },
      });
      const bal = await this.sumRemaining(tx, schoolId);
      await tx.smsTransaction.create({
        data: {
          schoolId,
          purchaseId,
          type: "REFUND",
          credits,
          balanceAfter: bal,
          description: `Refund for failed SMS ${messageId}`,
          messageId,
        },
      });
      await tx.smsMessage.update({
        where: { id: messageId },
        data: { creditsUsed: 0 },
      });
    });
  }

  private async deliverStoredMessage(
    messageId: string,
    providerCfg?: { baseUrl: string; username: string; password: string; apiToken: string },
    providerName?: "HORMUUD" | "DHAMBAAL",
  ) {
    const msg = await this.prisma.smsMessage.findUnique({
      where: { id: messageId },
    });
    if (!msg) throw new NotFoundException("SMS message not found.");
    if (msg.status === "SENT" || msg.status === "DELIVERED") return msg;

    // Resolve per-message when not supplied (the scheduled-SMS cron sweeps
    // rows across schools, so each must use its own school's gateway).
    let provider = providerCfg;
    let name = providerName;
    if (!provider) {
      const resolved = await this.resolveGateway(msg.schoolId);
      provider = resolved.config;
      name = resolved.provider;
    }
    const sendSms = name === "DHAMBAAL" ? dhambaalSendSms : hormuudSendSms;

    let lastError = "";
    let result = await sendSms(
      {
        baseUrl: provider.baseUrl,
        username: provider.username,
        password: provider.password,
        apiToken: provider.apiToken,
      },
      {
        mobile: msg.recipientPhone,
        message: msg.body,
        senderid: msg.senderId,
        refid: msg.id,
      },
    );

    // One retry on transient failure
    if (!result.ok) {
      lastError = result.error ?? result.responseMessage ?? "Send failed";
      await new Promise((r) => setTimeout(r, 500));
      result = await sendSms(
        {
          baseUrl: provider.baseUrl,
          username: provider.username,
          password: provider.password,
          apiToken: provider.apiToken,
        },
        {
          mobile: msg.recipientPhone,
          message: msg.body,
          senderid: msg.senderId,
          refid: msg.id,
        },
      );
    }

    const credits =
      result.ok && result.totalSms && result.totalSms > 0
        ? result.totalSms
        : msg.creditsUsed;

    // Hormuud's refusals say only "Failed.", and the reason has twice been
    // guessed wrong from that. The full body is the only place any detail
    // could be, so keep it where it can be read after the fact.
    if (!result.ok) {
      this.logger.warn(
        `Hormuud refused message ${messageId}: code=${result.responseCode} ` +
          `sender=${JSON.stringify(msg.senderId)} to=${msg.recipientPhone} ` +
          `raw=${JSON.stringify(result.raw ?? null)}`,
      );
    }

    return this.prisma.smsMessage.update({
      where: { id: messageId },
      data: result.ok
        ? {
            status: "SENT",
            providerMessageId: result.messageId,
            providerCode: result.responseCode,
            providerMessage: result.responseMessage,
            creditsUsed: credits,
            sentAt: new Date(),
            retryCount: { increment: result.ok ? 0 : 1 },
            error: null,
          }
        : {
            status: "FAILED",
            providerCode: result.responseCode,
            providerMessage: result.responseMessage,
            error: result.error ?? lastError ?? "Send failed",
            retryCount: { increment: 1 },
          },
    });
  }
}
