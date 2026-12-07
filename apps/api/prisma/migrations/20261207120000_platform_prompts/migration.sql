-- Messages and questions from the platform owner to school staff, and what
-- each school did with them. New tables only; nothing existing changes.
CREATE TABLE "platform_prompts" (
  "id"          TEXT NOT NULL,
  "kind"        TEXT NOT NULL DEFAULT 'ANNOUNCEMENT',
  "tone"        TEXT NOT NULL DEFAULT 'INFO',
  "display"     TEXT NOT NULL DEFAULT 'MODAL',
  "title"       TEXT NOT NULL,
  "body"        TEXT NOT NULL,
  "choices"     TEXT[] DEFAULT ARRAY[]::TEXT[],
  "allowText"   BOOLEAN NOT NULL DEFAULT true,
  "ctaLabel"    TEXT,
  "ctaUrl"      TEXT,
  "pages"       TEXT[] DEFAULT ARRAY[]::TEXT[],
  "roles"       TEXT[] DEFAULT ARRAY['ADMINISTRATOR', 'SUPER_ADMINISTRATOR']::TEXT[],
  "schoolIds"   TEXT[] DEFAULT ARRAY[]::TEXT[],
  "maxViews"    INTEGER NOT NULL DEFAULT 3,
  "dismissible" BOOLEAN NOT NULL DEFAULT true,
  "status"      TEXT NOT NULL DEFAULT 'ACTIVE',
  "startsAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endsAt"      TIMESTAMP(3),
  "createdBy"   TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL,
  CONSTRAINT "platform_prompts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "platform_prompts_status_startsAt_idx" ON "platform_prompts"("status", "startsAt");
-- Read by every school (it carries no school's data); written only by the platform.
GRANT SELECT ON "platform_prompts" TO app_user;

CREATE TABLE "platform_prompt_views" (
  "id"          TEXT NOT NULL,
  "promptId"    TEXT NOT NULL,
  "schoolId"    TEXT NOT NULL,
  "userId"      TEXT NOT NULL,
  "views"       INTEGER NOT NULL DEFAULT 0,
  "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "dismissedAt" TIMESTAMP(3),
  CONSTRAINT "platform_prompt_views_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_prompt_views_promptId_fkey" FOREIGN KEY ("promptId") REFERENCES "platform_prompts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "platform_prompt_views_promptId_userId_key" ON "platform_prompt_views"("promptId", "userId");
CREATE INDEX "platform_prompt_views_schoolId_idx" ON "platform_prompt_views"("schoolId");

CREATE TABLE "platform_prompt_responses" (
  "id"        TEXT NOT NULL,
  "promptId"  TEXT NOT NULL,
  "schoolId"  TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "username"  TEXT,
  "choice"    TEXT,
  "text"      TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "platform_prompt_responses_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_prompt_responses_promptId_fkey" FOREIGN KEY ("promptId") REFERENCES "platform_prompts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "platform_prompt_responses_promptId_userId_key" ON "platform_prompt_responses"("promptId", "userId");
CREATE INDEX "platform_prompt_responses_schoolId_idx" ON "platform_prompt_responses"("schoolId");

-- A school sees and writes only its own rows; the platform reads them all.
ALTER TABLE "platform_prompt_views" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_prompt_views" FORCE ROW LEVEL SECURITY;
CREATE POLICY "platform_prompt_views_tenant_isolation" ON "platform_prompt_views"
  USING ("schoolId" = current_setting('app.current_tenant', true));
GRANT SELECT, INSERT, UPDATE ON "platform_prompt_views" TO app_user;

ALTER TABLE "platform_prompt_responses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_prompt_responses" FORCE ROW LEVEL SECURITY;
CREATE POLICY "platform_prompt_responses_tenant_isolation" ON "platform_prompt_responses"
  USING ("schoolId" = current_setting('app.current_tenant', true));
GRANT SELECT, INSERT, UPDATE ON "platform_prompt_responses" TO app_user;
