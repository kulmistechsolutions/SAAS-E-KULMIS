/**
 * Names in A–Z order, the way a person reads them.
 *
 * Capitals are not letters of their own: "abdi" comes before "Samiro", and
 * neither a stray space nor a second one moves anybody. The database sorts the
 * same way (see the names_a_to_z migration), so a list ordered there and one
 * ordered here never disagree.
 */
const AZ = new Intl.Collator("en", { numeric: true });
const tidy = (s: string) => s.trim().replace(/\s+/g, " ");

export function compareNames(a: string, b: string): number {
  return AZ.compare(tidy(a), tidy(b));
}
