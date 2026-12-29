import { expect, test } from "@playwright/test";

import { collectPageErrors, signInAsOperator } from "./support";

const WINNER = "SM_AND_T1_tCPI_Satisfying_v3_2026-12-01";

test("login, overview, campaign detail and an accepted recommendation", async ({ page }) => {
  const pageErrors = collectPageErrors(page);

  await signInAsOperator(page);

  await expect(page.getByRole("heading", { name: "Tổng quan" })).toBeVisible();
  const kpis = page.getByRole("group", { name: "Chỉ số chính" });
  await expect(kpis).toContainText("Spend");
  await expect(kpis).toContainText("$412,860");
  await expect(kpis).toContainText("ROAS D7");
  await expect(page.getByRole("list", { name: "Spend theo nền tảng quảng cáo" })).toContainText("Meta");

  await page.getByRole("link", { name: "Chiến dịch", exact: true }).click();
  await expect(page).toHaveURL(/\/campaigns/);
  await page.getByRole("searchbox", { name: "Tìm campaign" }).fill("Satisfying_v3");
  const table = page.getByRole("table", { name: "Danh sách Campaign" });
  await table.getByRole("row", { name: new RegExp(WINNER) }).click();

  const drawer = page.getByRole("dialog", { name: WINNER });
  await expect(page).toHaveURL(/\/campaigns\?.*campaign=[0-9a-f-]+/);
  await expect(drawer.getByTestId("kpi-spend")).toBeVisible();
  await drawer.getByRole("link", { name: "Mở trang đầy đủ" }).click();

  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]+/);
  await expect(page.getByRole("heading", { name: WINNER })).toBeVisible();
  await expect(page.getByText("Gates", { exact: true })).toBeVisible();

  const reco = page.getByRole("region", { name: "Recommendation" });
  await reco.getByRole("button", { name: "Yêu cầu gợi ý" }).click();
  await expect(reco.getByText("Scale", { exact: true })).toBeVisible();
  await expect(reco.getByText("Đã kiểm chứng")).toBeVisible();
  await expect(reco.getByText("Chờ quyết định")).toBeVisible();

  await reco.getByRole("button", { name: "Chấp nhận" }).click();
  await expect(page.getByText("Đã ghi nhận chấp nhận gợi ý")).toBeVisible();
  await expect(reco.getByText("Đã chấp nhận")).toBeVisible();
  await expect(reco.getByRole("button", { name: "Chấp nhận" })).toHaveCount(0);

  expect(pageErrors).toEqual([]);
});
