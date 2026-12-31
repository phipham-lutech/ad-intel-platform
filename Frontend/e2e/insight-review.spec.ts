import { expect, test } from "@playwright/test";

import { collectPageErrors, signInAsOperator } from "./support";

test("an operator reviews proposed Insights: confirm one and dismiss another", async ({ page }) => {
  const pageErrors = collectPageErrors(page);

  await signInAsOperator(page);
  await page.getByRole("link", { name: "Insight" }).click();
  await expect(page).toHaveURL(/\/insights/);
  await expect(page.getByRole("heading", { name: "Insight", exact: true })).toBeVisible();
  // The page opens on the kinds of Creative to make; the review queue lives under Insight & Lift.
  await page.getByRole("tab", { name: "Insight & Lift" }).click();

  const queue = (status: string) =>
    page.getByRole("list", { name: `Danh sách Insight ${status}` }).getByRole("listitem");
  const proposed = queue("Chờ duyệt");
  await expect(proposed.first()).toBeVisible();
  const before = await proposed.count();
  expect(before).toBeGreaterThan(2);

  const toConfirm = proposed.first();
  const confirmedStatement = (await toConfirm.locator("p").first().innerText()).trim();
  await toConfirm.getByRole("button", { name: /^Xem bằng chứng/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await toConfirm.getByRole("button", { name: /^Duyệt Insight/ }).click();
  await expect(page.getByText("Đã duyệt Insight", { exact: true })).toBeVisible();
  await expect(proposed).toHaveCount(before - 1);
  await expect(proposed.filter({ hasText: confirmedStatement })).toHaveCount(0);

  const toDismiss = proposed.first();
  const dismissedStatement = (await toDismiss.locator("p").first().innerText()).trim();
  await toDismiss.getByRole("button", { name: /^Bỏ Insight/ }).click();
  const confirmation = page.getByRole("dialog", { name: "Bỏ Insight này?" });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "Bỏ Insight" }).click();
  await expect(proposed).toHaveCount(before - 2);

  await page.getByRole("tab", { name: /^Đã duyệt/ }).click();
  await expect(queue("Đã duyệt").filter({ hasText: confirmedStatement })).toHaveCount(1);
  await page.getByRole("tab", { name: /^Đã bỏ/ }).click();
  await expect(queue("Đã bỏ").filter({ hasText: dismissedStatement })).toHaveCount(1);

  expect(pageErrors).toEqual([]);
});
