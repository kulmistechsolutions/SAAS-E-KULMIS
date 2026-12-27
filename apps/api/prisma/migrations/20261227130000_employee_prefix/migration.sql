-- Staff IDs were always EMP0001; a school can now choose its own letters.
ALTER TABLE "schools" ADD COLUMN "employeePrefix" TEXT NOT NULL DEFAULT 'EMP';
