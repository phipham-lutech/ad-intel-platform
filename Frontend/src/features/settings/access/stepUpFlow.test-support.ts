import { screen, within } from "@testing-library/react";

import type userEvent from "@testing-library/user-event";

export type User = ReturnType<typeof userEvent.setup>;

export const confirmStepUp = async (user: User, password = "secret"): Promise<void> => {
  const dialog = await screen.findByRole("dialog", { name: "Xác thực lại" });
  await user.type(within(dialog).getByLabelText("Mật khẩu"), password);
  await user.click(within(dialog).getByRole("button", { name: "Xác nhận" }));
};
