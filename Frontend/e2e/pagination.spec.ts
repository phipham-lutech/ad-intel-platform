import { expect, test } from "@playwright/test";

import { signInAsAdmin } from "./support";

const SCREENS = [
  { name: "campaigns", path: "/campaigns" },
  { name: "creatives table", path: "/creatives" },
  { name: "creatives grid", path: "/creatives?view=grid" },
  { name: "audit log", path: "/settings/audit" },
];

for (const { name, path } of SCREENS) {
  test(`the pagination bar is fully in view on ${name}`, async ({ page }) => {
    await signInAsAdmin(page);
    await page.evaluate((target) => {
      history.pushState({}, "", target);
      dispatchEvent(new PopStateEvent("popstate"));
    }, path);

    for (const height of [700, 900, 1080]) {
      await page.setViewportSize({ width: 1440, height });
      const next = page.getByRole("main").getByRole("button", { name: "Sau", exact: true });
      await expect(next).toBeInViewport({ ratio: 1 });
      // The page is the only thing that scrolls down.
      const inner = await page
        .getByRole("main")
        .evaluate(
          (main) =>
            [...main.querySelectorAll("*")].filter(
              (element) =>
                /auto|scroll/.test(getComputedStyle(element).overflowY) &&
                element.scrollHeight > element.clientHeight + 1,
            ).length,
        );
      expect(inner).toBe(0);
    }
  });
}
