export const sharesOf = (amounts: readonly number[], fractionDigits = 1): number[] | null => {
  const total = amounts.reduce((sum, amount) => sum + Math.max(amount, 0), 0);
  if (total <= 0) return null;
  const scale = 100 * 10 ** fractionDigits;
  const exact = amounts.map((amount) => (Math.max(amount, 0) / total) * scale);
  const floored = exact.map(Math.floor);
  let missing = scale - floored.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder);
  for (const { index } of order) {
    if (missing <= 0) break;
    floored[index] = (floored[index] ?? 0) + 1;
    missing -= 1;
  }
  return floored.map((value) => value / 10 ** fractionDigits);
};
