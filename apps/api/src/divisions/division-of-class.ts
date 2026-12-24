import type { Prisma } from "@prisma/client";

/**
 * The division a class of this name already belongs to, from any year, so a
 * class made for a new year lands where last year's did.
 */
export async function divisionForClassName(
  tx: Prisma.TransactionClient,
  name: string,
): Promise<string | null> {
  const known = await tx.class.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, divisionId: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { divisionId: true },
  });
  return known?.divisionId ?? null;
}
