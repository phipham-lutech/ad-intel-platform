import { expect, test } from "@playwright/test";

import { DEMO_EMAIL } from "./support";

test("the login form validates input and rejects a wrong password", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page.getByText("Nhập email")).toBeVisible();
  await expect(page.getByText("Nhập mật khẩu")).toBeVisible();

  await page.getByRole("textbox", { name: "Email" }).fill(DEMO_EMAIL);
  await page.getByRole("textbox", { name: "Mật khẩu" }).fill("not-the-password");
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page.getByText("Email hoặc mật khẩu chưa đúng")).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});
