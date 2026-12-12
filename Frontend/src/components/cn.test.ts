import { describe, expect, it } from "vitest";

import { cn } from "./cn";

describe("cn", () => {
  it.each(["page", "section", "kpi", "body", "table", "label", "caption"])(
    "keeps the %s type size next to a text color",
    (size) => {
      expect(cn(`text-${size}`, "text-foreground-muted")).toBe(`text-${size} text-foreground-muted`);
      expect(cn("text-foreground", `text-${size}`)).toBe(`text-foreground text-${size}`);
    },
  );

  it("lets a later type size replace an earlier one", () => {
    expect(cn("text-body", "text-label")).toBe("text-label");
  });

  it("still lets a later color replace an earlier color", () => {
    expect(cn("text-foreground", "text-primary")).toBe("text-primary");
  });

  it("merges ordinary utilities and drops falsy values", () => {
    expect(cn("px-2", false, undefined, "px-4")).toBe("px-4");
  });
});
