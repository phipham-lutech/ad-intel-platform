import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mountSettings, setupSettingsServer, SLOW_QUERY_MS } from "../mocks/test-support";

const harness = setupSettingsServer();

const REGION = { name: "Tổng hợp Ad Account" };

const readFigures = (): Record<string, string> => {
  const region = screen.getByRole("region", REGION);
  const values = within(region).getAllByRole("definition");
  return Object.fromEntries(
    within(region)
      .getAllByRole("term")
      .map((term, index) => [term.textContent, values[index]?.textContent ?? ""]),
  );
};

const SEEDED = {
  "Tổng Ad Account": "5",
  "Đang hoạt động": "3",
  "Ngừng hoạt động": "1",
  "Chưa kiểm tra": "1",
  "Đang theo dõi": "2",
};

describe("Ad Account summary", () => {
  it("counts every Ad Account by status and tracking, and ignores the list filters", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    await waitFor(() => {
      expect(readFigures()).toEqual(SEEDED);
    });

    await user.selectOptions(screen.getByLabelText("Lọc theo nền tảng"), "google");

    expect(await screen.findByText("1 Ad Account khớp bộ lọc")).toBeInTheDocument();
    expect(readFigures()).toEqual(SEEDED);
  });

  it("updates the tracked count when an account is tracked", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    await user.click(await screen.findByRole("switch", { name: "Theo dõi LT Games SEA 02" }));

    await waitFor(() => {
      expect(readFigures()).toEqual({ ...SEEDED, "Đang theo dõi": "3" });
    });
  });

  it("leaves out the unchecked count when every account has a status", async () => {
    harness.server.use(
      http.get("*/api/v1/ad-accounts/summary", () =>
        HttpResponse.json({ total: 1200, active: 1000, inactive: 200, unknown: 0, tracked: 38 }),
      ),
    );
    await mountSettings("/settings/connections");

    await waitFor(() => {
      expect(readFigures()["Đang theo dõi"]).toBe("38");
    });
    expect(Object.keys(readFigures())).toEqual([
      "Tổng Ad Account",
      "Đang hoạt động",
      "Ngừng hoạt động",
      "Đang theo dõi",
    ]);
  });

  it("offers a retry when the counts fail, and keeps the list usable", async () => {
    let broken = true;
    harness.server.use(
      http.get("*/api/v1/ad-accounts/summary", () =>
        broken ? HttpResponse.json({ code: "BOOM", params: {} }, { status: 500 }) : undefined,
      ),
    );
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const alert = await screen.findByRole("alert", {}, { timeout: SLOW_QUERY_MS });
    expect(alert).toHaveTextContent("Không tải được số tổng hợp Ad Account.");
    expect(await screen.findByRole("switch", { name: "Theo dõi LT Games SEA 02" })).toBeInTheDocument();

    broken = false;
    await user.click(within(alert).getByRole("button", { name: "Thử lại" }));

    await waitFor(() => {
      expect(readFigures()).toEqual(SEEDED);
    });
  });
});
