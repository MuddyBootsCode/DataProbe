/** True when a name starts with an upper-case letter (a relationship table by the common Lance convention). */
export function isCapitalised(name: string): boolean {
  const first = name.charAt(0);
  return first !== first.toLowerCase();
}

/** Lowercase names first, then capitalised ones; A–Z within each group. Names are never changed. */
export function sortByCase<T extends { name: string }>(items: T[]): T[] {
  return [...items].sort(
    (a, b) =>
      Number(isCapitalised(a.name)) - Number(isCapitalised(b.name)) ||
      a.name.localeCompare(b.name),
  );
}
