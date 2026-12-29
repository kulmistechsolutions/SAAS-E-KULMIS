-- Names sort A–Z the way people read them.
--
-- The database compared names byte by byte, so every capital came before every
-- small letter: "Samiro" was listed above "abdi", and "Grade 10" above
-- "Grade 2". Only the order changes. No name is altered, and two names are
-- equal exactly when they were equal before.
CREATE COLLATION IF NOT EXISTS "a_to_z" (provider = icu, locale = 'und-u-kn-true');

ALTER TABLE "students"    ALTER COLUMN "fullName"    TYPE TEXT COLLATE "a_to_z";
ALTER TABLE "teachers"    ALTER COLUMN "fullName"    TYPE TEXT COLLATE "a_to_z";
ALTER TABLE "employees"   ALTER COLUMN "fullName"    TYPE TEXT COLLATE "a_to_z";
ALTER TABLE "users"       ALTER COLUMN "fullName"    TYPE TEXT COLLATE "a_to_z";
ALTER TABLE "parents"     ALTER COLUMN "name"        TYPE TEXT COLLATE "a_to_z";
ALTER TABLE "classes"     ALTER COLUMN "name"        TYPE TEXT COLLATE "a_to_z";
ALTER TABLE "sections"    ALTER COLUMN "name"        TYPE TEXT COLLATE "a_to_z";
ALTER TABLE "subjects"    ALTER COLUMN "name"        TYPE TEXT COLLATE "a_to_z";
ALTER TABLE "villages"    ALTER COLUMN "name"        TYPE TEXT COLLATE "a_to_z";
ALTER TABLE "districts"   ALTER COLUMN "name"        TYPE TEXT COLLATE "a_to_z";
ALTER TABLE "card_issues" ALTER COLUMN "studentName" TYPE TEXT COLLATE "a_to_z";
