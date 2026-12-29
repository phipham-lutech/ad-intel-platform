import { describe, expect, it } from "vitest";

import { BLOCKS, splitBlocks } from "./platformBlocks";

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

describe("splitBlocks", () => {
  it("rounds by the largest remainder so the blocks add up", () => {
    expect(splitBlocks([0.749, 0.153, 0.098])).toEqual([37, 8, 5]);
  });

  it("keeps one block for a tiny share and still adds up", () => {
    const blocks = splitBlocks([0.998, 0.001, 0.001]);
    expect(blocks).toEqual([48, 1, 1]);
    expect(sum(blocks)).toBe(BLOCKS);
  });

  it("fills the whole bar for a single platform", () => {
    expect(splitBlocks([1])).toEqual([BLOCKS]);
  });

  it("gives no block to a share of zero", () => {
    expect(splitBlocks([1, 0])).toEqual([BLOCKS, 0]);
    expect(splitBlocks([0, 0])).toEqual([0, 0]);
  });
});
