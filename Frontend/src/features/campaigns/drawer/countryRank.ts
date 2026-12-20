import { numberOf } from "./figures";

import type { CountryReport } from "../api";

type CountryRow = CountryReport["rows"][number];

// The order both country blocks share, so the top five of the overview are the first five of the table: Spend high to
// low, then Installs high to low. A country whose Spend is still pending goes after those that have one, ranked by its
// Installs, because Adjust already reports them.
export const rankCountries = (rows: readonly CountryRow[]): CountryRow[] =>
  [...rows].sort((left, right) => {
    const leftSpend = numberOf(left.spend);
    const rightSpend = numberOf(right.spend);
    if (leftSpend !== rightSpend) {
      if (leftSpend === null) return 1;
      if (rightSpend === null) return -1;
      return rightSpend - leftSpend;
    }
    return (numberOf(right.installs) ?? 0) - (numberOf(left.installs) ?? 0);
  });
