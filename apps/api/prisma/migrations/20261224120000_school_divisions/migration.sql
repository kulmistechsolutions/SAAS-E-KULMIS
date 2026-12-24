-- The parts one school is run in ("waaxyo"): a primary school beside a Quran
-- school, a morning faculty beside an evening one. One school, one set of
-- logins, one ledger; a division only says which part a class belongs to, so
-- every screen can be narrowed to it.
--
-- Not tied to an academic year. A school that makes none sees no change.
CREATE TABLE "school_divisions" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "orderIndex" INTEGER NOT NULL DEFAULT 0,
    "status" "EntityStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "school_divisions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "school_divisions_schoolId_name_key" ON "school_divisions"("schoolId", "name");
CREATE INDEX "school_divisions_schoolId_idx" ON "school_divisions"("schoolId");

ALTER TABLE "school_divisions" ADD CONSTRAINT "school_divisions_schoolId_fkey"
  FOREIGN KEY ("schoolId") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Removing a division leaves its classes, and everything in them, untouched.
ALTER TABLE "classes" ADD COLUMN "divisionId" TEXT;
CREATE INDEX "classes_divisionId_idx" ON "classes"("divisionId");
ALTER TABLE "classes" ADD CONSTRAINT "classes_divisionId_fkey"
  FOREIGN KEY ("divisionId") REFERENCES "school_divisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Same forced tenant isolation as every other school-scoped table.
ALTER TABLE "school_divisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "school_divisions" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_school_divisions ON "school_divisions"
  USING ("schoolId" = current_setting('app.current_tenant', true))
  WITH CHECK ("schoolId" = current_setting('app.current_tenant', true));
