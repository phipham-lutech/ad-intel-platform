import { safeRequestIdOf } from "./http";

describe("safeRequestIdOf", () => {
  it.each(["hl3wIYxrgQPG0x9TS1rgRQ", "a_b-C9", "x".repeat(64)])("accepts %s", (value) => {
    expect(safeRequestIdOf(value)).toBe(value);
  });

  it.each([null, undefined, "", " ", "has space", "line\nbreak", "x".repeat(65), "a;b", 12, {}])(
    "rejects %p",
    (value) => {
      expect(safeRequestIdOf(value)).toBeNull();
    },
  );
});
