-- ID card designs a school keeps by name.
--
-- Until now a layout belonged to one template, one shape and, in a school with
-- divisions, to the one division it was drawn in; its colour and wording were
-- not kept at all. A saved design is the whole card, can be used by any
-- division, and can be locked so that nobody changes it.
CREATE TABLE "saved_card_designs" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "cardType" TEXT NOT NULL,
    "styleId" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "divisionIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "lockedAt" TIMESTAMP(3),
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_card_designs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "saved_card_designs_schoolId_name_key" ON "saved_card_designs"("schoolId", "name");

-- Same forced tenant isolation as every other school-scoped table.
ALTER TABLE "saved_card_designs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "saved_card_designs" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_saved_card_designs ON "saved_card_designs"
  USING ("schoolId" = current_setting('app.current_tenant', true))
  WITH CHECK ("schoolId" = current_setting('app.current_tenant', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON "saved_card_designs" TO app_user;
