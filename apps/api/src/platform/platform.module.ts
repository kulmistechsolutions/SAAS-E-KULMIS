import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { PlatformAuthController } from "./platform-auth.controller";
import { PlatformAuthService } from "./platform-auth.service";
import { SchoolsController } from "./schools.controller";
import { SchoolsService } from "./schools.service";
import { SchoolSignInService } from "./school-sign-in.service";
import { PlatformDashboardController } from "./platform-dashboard.controller";
import { PlatformService } from "./platform.service";
import { DataHealthService } from "./data-health.service";
import { SystemHealthService } from "./system-health.service";
import { PlatformGuard } from "./platform.guard";
import { LoginAttemptsService } from "../auth/login-attempts.service";
import { PlatformRolesGuard } from "./platform-roles.guard";
import { PlatformPromptsService } from "../platform-prompts/platform-prompts.service";
import {
  PlatformPromptsAdminController,
  PlatformPromptsSchoolController,
} from "../platform-prompts/platform-prompts.controller";

/** Platform (Super Admin) layer — manages all tenants, separate from schools. */
@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>("JWT_ACCESS_SECRET"),
        signOptions: {
          expiresIn: (config.get<string>("JWT_ACCESS_TTL") ?? "15m") as unknown as number,
        },
      }),
    }),
  ],
  controllers: [
    PlatformAuthController,
    SchoolsController,
    PlatformDashboardController,
    PlatformPromptsAdminController,
    PlatformPromptsSchoolController,
  ],
  providers: [DataHealthService, SystemHealthService, 
    PlatformAuthService,
    LoginAttemptsService,
    SchoolsService,
    SchoolSignInService,
    PlatformService,
    PlatformGuard,
    PlatformRolesGuard,
    PlatformPromptsService,
  ],
})
export class PlatformModule {}
