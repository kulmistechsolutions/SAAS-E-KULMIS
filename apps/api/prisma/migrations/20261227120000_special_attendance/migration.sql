-- Special attendance: a named group of students from any classes, with its own
-- times, its own people and its own register. Nothing here touches the class
-- registers (student_attendance), their shifts or their percentages.

CREATE TABLE "special_groups" (
  "id"              TEXT NOT NULL,
  "schoolId"        TEXT NOT NULL,
  "name"            TEXT NOT NULL,
  "description"     TEXT,
  "status"          "EntityStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdByUserId" TEXT,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3) NOT NULL,
  CONSTRAINT "special_groups_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "special_groups_schoolId_name_key" ON "special_groups"("schoolId", "name");

-- When the group meets. One group may meet several times a day; each meeting
-- is its own register.
CREATE TABLE "special_group_sessions" (
  "id"         TEXT NOT NULL,
  "schoolId"   TEXT NOT NULL,
  "groupId"    TEXT NOT NULL,
  "name"       TEXT NOT NULL,
  -- 0 = Sunday … 6 = Saturday
  "days"       INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  "startTime"  TEXT,
  "endTime"    TEXT,
  "orderIndex" INTEGER NOT NULL DEFAULT 0,
  "status"     "EntityStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"  TIMESTAMP(3) NOT NULL,
  CONSTRAINT "special_group_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "special_group_sessions_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "special_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "special_group_sessions_schoolId_idx" ON "special_group_sessions"("schoolId");
CREATE INDEX "special_group_sessions_groupId_idx" ON "special_group_sessions"("groupId");

CREATE TABLE "special_group_members" (
  "id"        TEXT NOT NULL,
  "schoolId"  TEXT NOT NULL,
  "groupId"   TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "special_group_members_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "special_group_members_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "special_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "special_group_members_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "special_group_members_groupId_studentId_key" ON "special_group_members"("groupId", "studentId");
CREATE INDEX "special_group_members_schoolId_idx" ON "special_group_members"("schoolId");
CREATE INDEX "special_group_members_studentId_idx" ON "special_group_members"("studentId");

CREATE TABLE "special_group_staff" (
  "id"        TEXT NOT NULL,
  "schoolId"  TEXT NOT NULL,
  "groupId"   TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "special_group_staff_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "special_group_staff_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "special_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "special_group_staff_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "special_group_staff_groupId_userId_key" ON "special_group_staff"("groupId", "userId");
CREATE INDEX "special_group_staff_schoolId_idx" ON "special_group_staff"("schoolId");
CREATE INDEX "special_group_staff_userId_idx" ON "special_group_staff"("userId");

-- A group or a meeting that has marks cannot be deleted from under them
-- (RESTRICT); it is closed instead.
CREATE TABLE "special_attendance" (
  "id"             TEXT NOT NULL,
  "schoolId"       TEXT NOT NULL,
  "groupId"        TEXT NOT NULL,
  "sessionId"      TEXT NOT NULL,
  "studentId"      TEXT NOT NULL,
  "date"           DATE NOT NULL,
  "status"         "AttendanceStatus" NOT NULL,
  "markedByUserId" TEXT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL,
  CONSTRAINT "special_attendance_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "special_attendance_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "special_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "special_attendance_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "special_group_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "special_attendance_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "special_attendance_sessionId_studentId_date_key" ON "special_attendance"("sessionId", "studentId", "date");
CREATE INDEX "special_attendance_schoolId_date_idx" ON "special_attendance"("schoolId", "date");
CREATE INDEX "special_attendance_groupId_date_idx" ON "special_attendance"("groupId", "date");
CREATE INDEX "special_attendance_studentId_idx" ON "special_attendance"("studentId");

-- Tenant isolation goes in with the tables, not after somebody notices.
ALTER TABLE "special_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "special_groups" FORCE ROW LEVEL SECURITY;
CREATE POLICY "special_groups_tenant_isolation" ON "special_groups"
  USING ("schoolId" = current_setting('app.current_tenant', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON "special_groups" TO app_user;

ALTER TABLE "special_group_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "special_group_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "special_group_sessions_tenant_isolation" ON "special_group_sessions"
  USING ("schoolId" = current_setting('app.current_tenant', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON "special_group_sessions" TO app_user;

ALTER TABLE "special_group_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "special_group_members" FORCE ROW LEVEL SECURITY;
CREATE POLICY "special_group_members_tenant_isolation" ON "special_group_members"
  USING ("schoolId" = current_setting('app.current_tenant', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON "special_group_members" TO app_user;

ALTER TABLE "special_group_staff" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "special_group_staff" FORCE ROW LEVEL SECURITY;
CREATE POLICY "special_group_staff_tenant_isolation" ON "special_group_staff"
  USING ("schoolId" = current_setting('app.current_tenant', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON "special_group_staff" TO app_user;

ALTER TABLE "special_attendance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "special_attendance" FORCE ROW LEVEL SECURITY;
CREATE POLICY "special_attendance_tenant_isolation" ON "special_attendance"
  USING ("schoolId" = current_setting('app.current_tenant', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON "special_attendance" TO app_user;
