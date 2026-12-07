-- A picture on a quiz question (and on a question kept in the bank).
-- Nullable: every existing question simply has none.
ALTER TABLE "quiz_questions" ADD COLUMN "imageKey" TEXT;
ALTER TABLE "question_bank_items" ADD COLUMN "imageKey" TEXT;
