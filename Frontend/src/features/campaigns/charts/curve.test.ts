import { describe, expect, it } from "vitest";

import { areaPath, barPath, blocksPath, runsOf, smoothPath } from "./curve";

const numbersIn = (path: string): number[] => (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

describe("smoothPath", () => {
  it("passes through every point with cubic segments", () => {
    const path = smoothPath([
      { x: 0, y: 10 },
      { x: 10, y: 30 },
      { x: 20, y: 20 },
    ]);
    expect(path.startsWith("M0.0,10.0")).toBe(true);
    expect(path).toContain("10.0,30.0C");
    expect(path.endsWith("20.0,20.0")).toBe(true);
  });

  it("never overshoots a peak, so the curve cannot invent a higher value", () => {
    const points = [
      { x: 0, y: 50 },
      { x: 10, y: 10 },
      { x: 20, y: 50 },
      { x: 30, y: 50 },
    ];
    const ys = numbersIn(smoothPath(points)).filter((_, index) => index % 2 === 1);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...ys)).toBeLessThanOrEqual(50);
  });

  it("draws a straight segment for two points and nothing for one", () => {
    expect(
      smoothPath([
        { x: 0, y: 0 },
        { x: 5, y: 5 },
      ]),
    ).toBe("M0.0,0.0L5.0,5.0");
    expect(smoothPath([{ x: 0, y: 0 }])).toBe("");
  });
});

describe("areaPath", () => {
  it("closes the curve down to the baseline", () => {
    const path = areaPath(
      [
        { x: 0, y: 10 },
        { x: 10, y: 20 },
      ],
      100,
    );
    expect(path.endsWith("L10.0,100.0L0.0,100.0Z")).toBe(true);
  });
});

describe("runsOf", () => {
  it("breaks the line at Pending values instead of bridging them", () => {
    const runs = runsOf(
      [1, 2, null, 4],
      (index) => index,
      (value) => value,
    );
    expect(runs).toHaveLength(2);
    expect(runs[1]).toEqual([{ x: 3, y: 4 }]);
  });
});

describe("barPath", () => {
  it("rounds only the data end of a positive bar", () => {
    expect(barPath(0, 10, 20, 100, 3)).toBe("M0.0,100.0V23.0Q0.0,20.0,3.0,20.0H7.0Q10.0,20.0,10.0,23.0V100.0Z");
  });

  it("grows a negative bar downward from the baseline", () => {
    expect(barPath(0, 10, 140, 100, 3)).toBe("M0.0,100.0V137.0Q0.0,140.0,3.0,140.0H7.0Q10.0,140.0,10.0,137.0V100.0Z");
  });
});

describe("blocksPath", () => {
  const y = (value: number): number => 100 - value;

  it("draws one shape for every block started and nothing for zero", () => {
    expect(blocksPath(0, 10, 45, 20, y).match(/Z/g)).toHaveLength(3);
    expect(blocksPath(0, 10, 40, 20, y).match(/Z/g)).toHaveLength(2);
    expect(blocksPath(0, 10, 0, 20, y)).toBe("");
  });

  it("ends the stack exactly at the value", () => {
    const top = Math.min(...[...blocksPath(0, 10, 45, 20, y).matchAll(/M[\d.]+,([\d.]+)/g)].map((m) => Number(m[1])));
    expect(top).toBeCloseTo(55);
  });
});
