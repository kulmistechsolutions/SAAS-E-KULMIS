-- The reason a student was excused. Empty on every register already taken.
ALTER TABLE "student_attendance" ADD COLUMN "note" TEXT;
ALTER TABLE "special_attendance" ADD COLUMN "note" TEXT;
