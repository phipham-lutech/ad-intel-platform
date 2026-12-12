import { RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it } from "vitest";

import { i18n } from "../i18n";

import { createAppRouter } from "./router";

describe("app router", () => {
  it("renders the Overview route with translated navigation", async () => {
    const router = createAppRouter({ initialEntries: ["/"] });
    render(
      <I18nextProvider i18n={i18n}>
        <RouterProvider router={router} />
      </I18nextProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Tổng quan" })).toBeInTheDocument();
  });
});
