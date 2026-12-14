import { expect } from "@playwright/test";

import type { Page } from "@playwright/test";

export const DEMO_EMAIL = "minh.tran@lutech.vn";
export const DEMO_PASSWORD = "adintel-demo-password";

export const signIn = async (page: Page, email = DEMO_EMAIL, password = DEMO_PASSWORD): Promise<void> => {
  await page.goto("/login");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("textbox", { name: "Mật khẩu" }).fill(password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page).toHaveURL(/\/$/);
};

export const collectPageErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  return errors;
};

export const signInAsOperator = (page: Page): Promise<void> => signIn(page, "operator@lutech.vn");
