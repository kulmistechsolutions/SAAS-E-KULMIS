-- A readable copy of the password a parent, a student or a teacher chose, so
-- the school's Super Administrator can tell them what it is.
--
-- Signing in still uses the one-way hash and nothing else. The copy is
-- encrypted with a key that is not in the database, and it lives in a table
-- of its own so that no query on students or users can carry it out by
-- accident.
CREATE TABLE "chosen_passwords" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "userId" TEXT,
    "studentId" TEXT,
    "cipher" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chosen_passwords_pkey" PRIMARY KEY ("id"),
    -- One owner, never none and never two.
    CONSTRAINT "chosen_passwords_one_owner" CHECK (("userId" IS NULL) <> ("studentId" IS NULL)),
    CONSTRAINT "chosen_passwords_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "chosen_passwords_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "chosen_passwords_userId_key" ON "chosen_passwords"("userId");
CREATE UNIQUE INDEX "chosen_passwords_studentId_key" ON "chosen_passwords"("studentId");
CREATE INDEX "chosen_passwords_schoolId_idx" ON "chosen_passwords"("schoolId");

-- Same forced tenant isolation as every other school-scoped table.
ALTER TABLE "chosen_passwords" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "chosen_passwords" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_chosen_passwords ON "chosen_passwords"
  USING ("schoolId" = current_setting('app.current_tenant', true))
  WITH CHECK ("schoolId" = current_setting('app.current_tenant', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON "chosen_passwords" TO app_user;
