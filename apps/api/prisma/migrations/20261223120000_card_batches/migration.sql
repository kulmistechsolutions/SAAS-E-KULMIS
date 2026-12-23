-- How each generated set of cards was made: the design, sheet and labels.
--
-- card_issues says WHO was given a card, but not what it looked like, so a set
-- could not be opened again after leaving the page. One row per Generate run;
-- student details and photos are read fresh, so nothing personal is copied.
CREATE TABLE "card_batches" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "card_batches_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "card_batches_schoolId_idx" ON "card_batches"("schoolId");

-- Same forced tenant isolation as every other school-scoped table.
ALTER TABLE "card_batches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "card_batches" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_card_batches ON "card_batches"
  USING ("schoolId" = current_setting('app.current_tenant', true))
  WITH CHECK ("schoolId" = current_setting('app.current_tenant', true));
