import { describe, expect, it } from "vitest";

import { readVelocity } from "./velocityVerdict";

import type { Schemas } from "../../../api/client";

const series = (velocities: readonly (number | null)[], roas = 0.8): Schemas["VelocityPoint"][] =>
  velocities.map((velocity, index) => {
    const previous = velocities[index - 1];
    return {
      date: `2026-12-${String(10 + index)}`,
      metric: "roas_d7",
      value: { value: roas.toFixed(4), pending: false },
      velocity: velocity === null ? null : velocity.toFixed(4),
      acceleration:
        velocity === null || previous === undefined || previous === null ? null : (velocity - previous).toFixed(4),
    };
  });

describe("readVelocity", () => {
  it("needs at least three days with a Velocity", () => {
    expect(readVelocity(series([null, 0.02, 0.03]))).toBeNull();
  });

  it("calls a rising, speeding-up ROAS D7 good", () => {
    const reading = readVelocity(series([null, 0.01, 0.02, 0.03, 0.05]));
    expect(reading?.verdict).toBe("accelerating");
    expect(reading?.tone).toBe("good");
    expect(reading?.upDays).toBe(4);
    expect(reading?.netChange).toBeCloseTo(0.11);
  });

  it("flags a rise that is slowing down", () => {
    expect(readVelocity(series([0.06, 0.05, 0.04, 0.02]))?.verdict).toBe("slowing");
  });

  it("calls a falling, speeding-up ROAS D7 bad and counts the negative Acceleration streak", () => {
    const reading = readVelocity(series([0, -0.01, -0.02, -0.04, -0.07]));
    expect(reading?.verdict).toBe("declining");
    expect(reading?.tone).toBe("bad");
    expect(reading?.fallingStreak).toBe(4);
  });

  it("sees a fall that is easing", () => {
    expect(readVelocity(series([-0.08, -0.06, -0.03, -0.02]))?.verdict).toBe("easing");
  });

  it("calls a jump on top of big daily swings noise, not a trend", () => {
    expect(readVelocity(series([0.2, -0.25, 0.3, -0.28, 0.22, -0.2, 0.05, 0.4]))?.verdict).toBe("volatile");
  });

  it("tells a choppy series from a flat one", () => {
    expect(readVelocity(series([0.1, -0.17, -0.03, -0.07, 0.16, -0.12]))?.verdict).toBe("volatile");
    expect(readVelocity(series([0.005, -0.004, 0.002, 0]))?.verdict).toBe("steady");
  });

  it("keeps the latest ROAS D7 and the day before it", () => {
    const reading = readVelocity(series([null, 0.02, 0.01, 0.03], 1.12));
    expect(reading?.latest.date).toBe("2026-12-13");
    expect(reading?.previousDate).toBe("2026-12-12");
    expect(reading?.latest.roas).toBeCloseTo(1.12);
  });
});
