/**
 * Names in A–Z order, the way a person reads them.
 *
 * Capitals are not letters of their own: "abdi" comes before "Samiro", and
 * neither a stray space nor a second one moves anybody. Shared by the server and
 * the pages, so a paper printed from one and a form filled on the other hold
 * the children in the same order whatever language the browser is in.
 */
const AZ = new Intl.Collator("en", { numeric: true });
const tidy = (s: string) => s.trim().replace(/\s+/g, " ");

export function compareNames(a: string, b: string): number {
  return AZ.compare(tidy(a), tidy(b));
}

/** A–Z, and two people with one name by their ID, so they never trade places. */
export function comparePeople(
  a: { fullName: string; code?: string | null },
  b: { fullName: string; code?: string | null },
): number {
  return compareNames(a.fullName, b.fullName) || compareNames(a.code ?? "", b.code ?? "");
}

/**
 * A list A–Z by name; rows that carry an ID settle a shared name by it.
 *
 * For lists that come from the database: it counts a doubled or leading space
 * in a name as a letter before "a", so on its own it would put that child in a
 * different place from the register, which is ordered here.
 */
export function byName<T>(rows: readonly T[], name: (row: T) => string): T[] {
  const id = (row: T) => {
    const code = (row as { code?: unknown } | null)?.code;
    return typeof code === "string" ? code : "";
  };
  return [...rows].sort(
    (a, b) => compareNames(name(a), name(b)) || compareNames(id(a), id(b)),
  );
}
