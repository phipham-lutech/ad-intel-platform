import { expect, test } from "@playwright/test";

import { collectPageErrors, DEMO_PASSWORD, openSettings, signInAsAdmin } from "./support";

test("saving role permissions asks for Step-up, then saves", async ({ page }) => {
  const pageErrors = collectPageErrors(page);

  await signInAsAdmin(page);
  await openSettings(page, "Roles");
  const roles = page.getByRole("table", { name: "Danh sách role" });
  await roles.getByRole("row", { name: /viewer/ }).click();

  const editor = page.getByRole("dialog", { name: "viewer" });
  const save = editor.getByRole("button", { name: "Lưu" });
  await expect(save).toBeDisabled();

  const toggle = editor.getByRole("button", { name: /^campaigns\.request_recommendation, / });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await save.click();

  const stepUp = page.getByRole("dialog", { name: "Xác thực lại" });
  await expect(stepUp).toBeVisible();
  await stepUp.getByLabel("Mật khẩu").fill("wrong");
  await stepUp.getByRole("button", { name: "Xác nhận" }).click();
  await expect(stepUp.getByText("Mật khẩu hoặc mã 2FA không đúng")).toBeVisible();

  await stepUp.getByLabel("Mật khẩu").fill(DEMO_PASSWORD);
  await stepUp.getByRole("button", { name: "Xác nhận" }).click();
  await expect(stepUp).toHaveCount(0);
  await expect(page.getByText("Đã lưu role")).toBeVisible();
  await expect(editor.getByRole("button", { name: "Lưu" })).toBeDisabled();

  const second = editor.getByRole("button", { name: /^campaigns\.request_recommendation, / });
  await second.click();
  await expect(second).toHaveAttribute("aria-pressed", "false");
  await editor.getByRole("button", { name: "Lưu" }).click();
  await expect(page.getByText("Đã lưu role").first()).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Xác thực lại" })).toHaveCount(0);

  expect(pageErrors).toEqual([]);
});
