import type { Prisma } from "@prisma/client";

/**
 * How to find the student somebody means by an ID they typed.
 *
 * A school that changes its ID letters leaves the old ID on cards already
 * handed out, so that one (kept as `altCode`) still finds the student. An ID in
 * use today always wins over another student's old one.
 */
export async function whereStudentCode(
  tx: Prisma.TransactionClient,
  typed: string,
): Promise<{ code: string } | { id: string }> {
  const code = typed.trim();
  const current = await tx.student.findFirst({ where: { code }, select: { id: true } });
  if (current) return { id: current.id };
  const former = await tx.student.findFirst({ where: { altCode: code }, select: { id: true } });
  return former ? { id: former.id } : { code };
}
