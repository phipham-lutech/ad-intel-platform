import { describe, expect, it } from "vitest";

import { EDGE_PADDING, growMinimum, MIN_COLUMN_GAP, planEvenColumns } from "./useEvenColumns";

const contentOf = (plan: ReturnType<typeof planEvenColumns>, index: number): number => {
  const inset = plan.insets[index] ?? { left: 0, right: 0 };
  return (plan.widths[index] ?? 0) - inset.left - inset.right;
};

describe("planEvenColumns", () => {
  it("keeps the same inset on the left and right edge and splits the rest into equal gaps", () => {
    const plan = planEvenColumns([400, 60, 50, 40], 1200, 0);
    expect(plan.gap).toBe((1200 - 550 - 2 * EDGE_PADDING) / 3);
    expect(plan.insets[0]?.left).toBe(EDGE_PADDING);
    expect(plan.insets[3]?.right).toBe(EDGE_PADDING);
    for (let index = 0; index < 3; index += 1) {
      expect((plan.insets[index]?.right ?? 0) + (plan.insets[index + 1]?.left ?? 0)).toBe(plan.gap);
    }
    expect(plan.widths.reduce((total, width) => total + width, 0)).toBeCloseTo(1200);
    expect(contentOf(plan, 3)).toBeCloseTo(40);
  });

  it("keeps a minimum gap and shrinks the grow column when space runs out", () => {
    const plan = planEvenColumns([400, 60, 50, 40], 500, 0);
    expect(plan.gap).toBe(MIN_COLUMN_GAP);
    expect(plan.widths.slice(1)).toEqual([84, 74, 64]);
    expect(plan.widths[0]).toBe(500 - 84 - 74 - 64);
    expect(plan.tableWidth).toBe(500);
  });

  it("never shrinks the grow column below its minimum, so the table scrolls instead", () => {
    const plan = planEvenColumns([400, 60, 50, 40], 300, 0, 180);
    expect(plan.widths[0]).toBe(180);
    expect(plan.tableWidth).toBe(180 + 84 + 74 + 64);
  });

  it("skips hidden columns when it places the edges and gaps", () => {
    const plan = planEvenColumns([100, 80, -1], 300, 0);
    expect(plan.widths[2]).toBe(0);
    expect(plan.insets[1]?.right).toBe(EDGE_PADDING);
    expect(plan.gap).toBe(300 - 180 - 2 * EDGE_PADDING);
  });
});

describe("growMinimum", () => {
  it("gives a wide table the minimum it asked for and narrows it on small screens, never under 180", () => {
    expect(growMinimum(260, 1136)).toBe(260);
    expect(growMinimum(260, 700)).toBe(210);
    expect(growMinimum(260, 340)).toBe(180);
  });
});
