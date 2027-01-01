import { SetMetadata } from "@nestjs/common";
import type { AgentPermission } from "@ekulmis/shared";

export const AGENT_ROUTE_KEY = "platform_agent_route";

/**
 * Opens a platform route to an agent — and only the routes marked with it.
 *
 * PlatformGuard refuses an agent everywhere else, so a console route written
 * tomorrow is closed to them until somebody decides otherwise here.
 */
export const AgentRoute = (...permissions: AgentPermission[]) =>
  SetMetadata(AGENT_ROUTE_KEY, permissions);
