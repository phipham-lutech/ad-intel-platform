export const BLOCKS = 50;

// Splits the 50 blocks (2% each) over the shares so they always add up to 50. Any share above zero keeps at least one
// block; the largest remainders get the blocks left over, and the longest run gives back what the minimums added.
export const splitBlocks = (shares: readonly number[]): number[] => {
  const exact = shares.map((share) => share * BLOCKS);
  const blocks = exact.map((value) => (value > 0 ? Math.max(1, Math.floor(value)) : 0));
  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value - (blocks[index] ?? 0) }))
    .filter((item) => item.remainder > 0)
    .sort((a, b) => b.remainder - a.remainder);
  let left = blocks.some((count) => count > 0) ? BLOCKS - blocks.reduce((sum, count) => sum + count, 0) : 0;
  for (const { index } of byRemainder) {
    if (left <= 0) break;
    blocks[index] = (blocks[index] ?? 0) + 1;
    left -= 1;
  }
  if (left < 0) {
    const longest = blocks.indexOf(Math.max(...blocks));
    blocks[longest] = (blocks[longest] ?? 0) + left;
  }
  return blocks;
};
