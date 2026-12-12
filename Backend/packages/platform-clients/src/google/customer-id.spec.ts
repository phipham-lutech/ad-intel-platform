import { normalizeCustomerId } from "./customer-id";

describe("normalizeCustomerId", () => {
  it.each([
    ["783-784-3880", "7837843880"],
    ["7837843880", "7837843880"],
    ["  783 784 3880  ", "7837843880"],
  ])("chuẩn hoá %j thành %j", (raw, expected) => {
    expect(normalizeCustomerId(raw)).toBe(expected);
  });

  it.each([["783784388"], ["78378438801"], ["abc-def-ghij"], [""], ["783-784-388x"], ["7837843880; DROP"]])(
    "từ chối %j",
    (raw) => {
      expect(normalizeCustomerId(raw)).toBeNull();
    },
  );
});
