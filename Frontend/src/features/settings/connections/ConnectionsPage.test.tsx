import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { confirmStepUp, mountSettings, setupSettingsServer, SLOW_QUERY_MS } from "../mocks/test-support";

const harness = setupSettingsServer();

const openAddDrawer = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole("button", { name: "Thêm credential" }));
  return screen.findByRole("dialog", { name: "Thêm credential" });
};

describe("settings connections", () => {
  it("says since when a credential is broken, why, and with which code", async () => {
    await mountSettings("/settings/connections");
    const table = await screen.findByRole("table", { name: "Danh sách credential" });
    expect(within(table).getByText("Meta system user VN")).toBeInTheDocument();
    const broken = within(table).getByRole("row", { name: /Google Ads MCC/ });
    expect(within(broken).getByText("Lỗi")).toBeInTheDocument();
    expect(within(broken).getByText("từ 19/12/2026 08:15")).toBeInTheDocument();
    expect(within(broken).getByText(/Google từ chối cấp quyền bằng khoá service account này/)).toBeInTheDocument();
    expect(within(broken).getByText("GOOGLE_KEY_REJECTED")).toBeInTheDocument();
    expect(within(table).getAllByText(/^từ /)).toHaveLength(1);
  });

  it("tells why a credential cannot be turned on when its secret does not decrypt", async () => {
    harness.server.use(
      http.patch("*/api/v1/credentials/:id", () =>
        HttpResponse.json(
          { code: "CREDENTIAL_INVALID", params: { platform: "google", platform_error_code: "SECRET_UNREADABLE" } },
          { status: 422 },
        ),
      ),
    );
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    await user.click(await screen.findByRole("button", { name: "Kết nối lại Google Ads MCC" }));
    expect(await screen.findByText(/Không giải mã được secret đã lưu/)).toBeInTheDocument();
    const row = screen.getByRole("row", { name: /Google Ads MCC/ });
    expect(within(row).getByText("Lỗi")).toBeInTheDocument();
  });

  it("shows a loading state, then an error state with retry when credentials fail", async () => {
    harness.server.use(
      http.get("*/api/v1/credentials", () => HttpResponse.json({ code: "BOOM", params: {} }, { status: 500 })),
    );
    await mountSettings("/settings/connections");
    const alert = await screen.findByRole("alert", {}, { timeout: SLOW_QUERY_MS });
    expect(within(alert).getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });

  it("shows an empty state when no credential exists", async () => {
    harness.server.use(http.get("*/api/v1/credentials", () => HttpResponse.json({ items: [] })));
    await mountSettings("/settings/connections");
    expect(await screen.findByText("Chưa có credential nào")).toBeInTheDocument();
  });

  it("validates secret fields inline before calling the API", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const drawer = await openAddDrawer(user);
    await user.click(within(drawer).getByRole("button", { name: "Kiểm tra và lưu" }));
    expect(within(drawer).getByText("Nhập tên gợi nhớ")).toBeInTheDocument();
    expect(within(drawer).getAllByText("Bắt buộc nhập")).toHaveLength(3);
  });

  it("asks for step-up, then stores a Meta credential and lists it without echoing the secret", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const drawer = await openAddDrawer(user);
    await user.type(within(drawer).getByLabelText("Tên gợi nhớ"), "Meta system user SEA");
    await user.type(within(drawer).getByLabelText("System User token"), "EAAB-secret");
    await user.type(within(drawer).getByLabelText("App ID"), "1234567890");
    // Matches the Meta act_ id, the Google customer 123-456-7890 (dashes ignored) and the TikTok advertiser id.
    await user.type(within(drawer).getByLabelText("App secret"), "shh");
    await user.click(within(drawer).getByRole("button", { name: "Kiểm tra và lưu" }));

    await confirmStepUp(user);

    expect(await screen.findByText("Đã lưu credential")).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Danh sách credential" });
    expect(await within(table).findByText("Meta system user SEA")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("EAAB-secret");
  });

  it("does not store anything when the user cancels the step-up dialog", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const drawer = await openAddDrawer(user);
    await user.type(within(drawer).getByLabelText("Tên gợi nhớ"), "Adjust ws 2");
    await user.selectOptions(within(drawer).getByLabelText("Nền tảng"), "adjust");
    await user.type(within(drawer).getByLabelText("Adjust API token"), "tok");
    await user.click(within(drawer).getByRole("button", { name: "Kiểm tra và lưu" }));
    const stepUp = await screen.findByRole("dialog", { name: "Xác thực lại" });
    await user.click(within(stepUp).getByRole("button", { name: "Hủy" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Xác thực lại" })).not.toBeInTheDocument();
    });
    expect(screen.queryByText("Đã lưu credential")).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("Adjust ws 2");
    expect(within(drawer).getByRole("button", { name: "Kiểm tra và lưu" })).toBeEnabled();
  });

  it("surfaces CREDENTIAL_INVALID with the platform error code and keeps the form open", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const drawer = await openAddDrawer(user);
    await user.type(within(drawer).getByLabelText("Tên gợi nhớ"), "Bad token");
    await user.type(within(drawer).getByLabelText("System User token"), "invalid-token");
    await user.type(within(drawer).getByLabelText("App ID"), "1234567890");
    // Matches the Meta act_ id, the Google customer 123-456-7890 (dashes ignored) and the TikTok advertiser id.
    await user.type(within(drawer).getByLabelText("App secret"), "s");
    await user.click(within(drawer).getByRole("button", { name: "Kiểm tra và lưu" }));
    await confirmStepUp(user);
    const alert = await within(drawer).findByRole("alert");
    expect(alert).toHaveTextContent("Nền tảng từ chối credential này");
    expect(alert).toHaveTextContent("Mã lỗi nền tảng: META_190");
  });

  it("explains why the platform refused the credential when it names a known reason", async () => {
    harness.server.use(
      http.post("*/api/v1/credentials", () =>
        HttpResponse.json(
          {
            code: "CREDENTIAL_INVALID",
            params: { platform: "google", platform_error_code: "GOOGLE_MCC_NOT_ACCESSIBLE" },
          },
          { status: 422 },
        ),
      ),
    );
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const drawer = await openAddDrawer(user);
    await user.type(within(drawer).getByLabelText("Tên gợi nhớ"), "Meta VN");
    await user.type(within(drawer).getByLabelText("System User token"), "EAAB-secret");
    await user.type(within(drawer).getByLabelText("App ID"), "1234567890");
    // Matches the Meta act_ id, the Google customer 123-456-7890 (dashes ignored) and the TikTok advertiser id.
    await user.type(within(drawer).getByLabelText("App secret"), "s");
    await user.click(within(drawer).getByRole("button", { name: "Kiểm tra và lưu" }));
    await confirmStepUp(user);
    const alert = await within(drawer).findByRole("alert");
    expect(alert).toHaveTextContent("thêm email service account vào MCC");
    expect(alert).toHaveTextContent("Mã lỗi nền tảng: GOOGLE_MCC_NOT_ACCESSIBLE");
  });

  it("lets TikTok take a pasted access token instead of an auth code and saves it as that kind", async () => {
    let sent: { kind?: string; secret?: Record<string, string> } = {};
    harness.server.use(
      http.post("*/api/v1/credentials", async ({ request }) => {
        sent = (await request.json()) as typeof sent;
        return HttpResponse.json(
          {
            id: "c-tt",
            provider: "tiktok",
            kind: "access_token",
            label: "TT",
            status: "active",
            last_error_code: null,
            last_error_at: null,
            rotated_at: null,
            created_at: "2026-12-22T00:00:00Z",
          },
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const drawer = await openAddDrawer(user);
    await user.selectOptions(within(drawer).getByLabelText("Nền tảng"), "tiktok");
    expect(within(drawer).getByLabelText("auth_code")).toBeInTheDocument();
    await user.selectOptions(within(drawer).getByLabelText("Cách cấp quyền"), "access_token");
    expect(within(drawer).queryByLabelText("auth_code")).not.toBeInTheDocument();
    await user.type(within(drawer).getByLabelText("Tên gợi nhớ"), "TT token");
    await user.type(within(drawer).getByLabelText("App ID"), "77");
    await user.type(within(drawer).getByLabelText("App secret"), "s");
    await user.type(within(drawer).getByLabelText("Access token TikTok"), "long-lived");
    await user.click(within(drawer).getByRole("button", { name: "Kiểm tra và lưu" }));
    await confirmStepUp(user);

    expect(await screen.findByText("Đã lưu credential")).toBeInTheDocument();
    expect(sent.kind).toBe("access_token");
    expect(sent.secret).toEqual({ app_id: "77", app_secret: "s", access_token: "long-lived" });
  });

  it("marks the field the API rejects instead of only showing a generic banner", async () => {
    harness.server.use(
      http.post("*/api/v1/credentials", () =>
        HttpResponse.json({ code: "VALIDATION_FAILED", params: { field: "secret.app_id" } }, { status: 400 }),
      ),
    );
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const drawer = await openAddDrawer(user);
    await user.type(within(drawer).getByLabelText("Tên gợi nhớ"), "Meta VN");
    await user.type(within(drawer).getByLabelText("System User token"), "EAAB-secret");
    await user.type(within(drawer).getByLabelText("App ID"), "123");
    await user.type(within(drawer).getByLabelText("App secret"), "shh");
    await user.click(within(drawer).getByRole("button", { name: "Kiểm tra và lưu" }));
    await confirmStepUp(user);
    expect(await within(drawer).findByRole("alert")).toHaveTextContent("Dữ liệu chưa hợp lệ");
    expect(within(drawer).getByLabelText("App ID")).toHaveAccessibleDescription(/Hệ thống không chấp nhận giá trị này/);
  });

  it("turns a connection off and connects it again with the same button", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    await user.click(await screen.findByRole("button", { name: "Tắt kết nối Meta system user VN" }));

    expect(await screen.findByText("Đã tắt kết nối")).toBeInTheDocument();
    const row = screen.getByRole("row", { name: /Meta system user VN/ });
    expect(within(row).getByText("Đã tắt")).toBeInTheDocument();

    expect(within(row).getByRole("button", { name: "Kết nối lại Meta system user VN" })).toHaveFocus();
    await user.click(within(row).getByRole("button", { name: "Kết nối lại Meta system user VN" }));
    expect(await screen.findByText("Đã kết nối lại")).toBeInTheDocument();
    expect(await within(row).findByText("Đang hoạt động")).toBeInTheDocument();
  });

  it("deletes a connection only after a confirmation and a step-up", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    await user.click(await screen.findByRole("button", { name: "Xoá kết nối Meta system user VN" }));
    const dialog = await screen.findByRole("dialog", { name: "Xoá kết nối Meta system user VN?" });
    expect(dialog).toHaveTextContent("Dữ liệu đã có, các Ad Account và lựa chọn theo dõi vẫn được giữ");
    await user.click(within(dialog).getByRole("button", { name: "Xoá kết nối" }));
    await confirmStepUp(user);

    expect(await screen.findByText("Đã xoá kết nối")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Danh sách credential" });
    expect(within(table).queryByText("Meta system user VN")).not.toBeInTheDocument();
  });

  it("replaces the secret of an existing credential", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    await user.click(await screen.findByRole("button", { name: "Thay secret của Meta system user VN" }));
    const drawer = await screen.findByRole("dialog", { name: "Thay secret" });
    expect(within(drawer).getByLabelText("Nền tảng")).toBeDisabled();
    await user.type(within(drawer).getByLabelText("System User token"), "new-token");
    await user.type(within(drawer).getByLabelText("App ID"), "1234567890");
    // Matches the Meta act_ id, the Google customer 123-456-7890 (dashes ignored) and the TikTok advertiser id.
    await user.type(within(drawer).getByLabelText("App secret"), "new-secret");
    await user.click(within(drawer).getByRole("button", { name: "Kiểm tra và lưu" }));
    await confirmStepUp(user);
    expect(await screen.findByText("Đã lưu credential")).toBeInTheDocument();
  });

  it("filters Ad Accounts, flags untracked accounts with Spend and toggles tracking", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const table = await screen.findByRole("table", { name: "Danh sách Ad Account" });
    expect(await within(table).findByText("LT Games SEA 02")).toBeInTheDocument();
    expect(within(table).getByText("Chưa theo dõi nhưng đang có Spend")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Lọc theo nền tảng"), "google");
    await waitFor(() => {
      expect(
        within(screen.getByRole("table", { name: "Danh sách Ad Account" })).queryByText("LT Games SEA 02"),
      ).toBeNull();
    });
    await user.selectOptions(screen.getByLabelText("Lọc theo nền tảng"), "all");
    const toggle = await screen.findByRole("switch", { name: "Theo dõi LT Games SEA 02" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    expect(await screen.findByText("Đã bật theo dõi")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("switch", { name: "Theo dõi LT Games SEA 02" })).toBeChecked();
    });
  });

  it("lists tracked Ad Accounts first and the inactive ones last", async () => {
    await mountSettings("/settings/connections");
    const table = await screen.findByRole("table", { name: "Danh sách Ad Account" });
    await within(table).findByText("LT Games SEA 02");

    const switches = within(table).getAllByRole("switch");
    expect(switches.map((item) => (item as HTMLInputElement).checked)).toEqual([true, true, false, false, false]);
    expect(switches.at(-1)).toHaveAccessibleName("Theo dõi LT Games Old 03");
  });

  it("confirms tracking even when the account leaves the filtered list", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const tableName = { name: "Danh sách Ad Account" };
    await within(await screen.findByRole("table", tableName)).findByText("LT Games SEA 02");

    await user.selectOptions(screen.getByLabelText("Lọc theo trạng thái theo dõi"), "untracked");
    await user.click(await screen.findByRole("switch", { name: "Theo dõi LT Games SEA 02" }));

    await waitFor(() => {
      expect(within(screen.getByRole("table", tableName)).queryByText("LT Games SEA 02")).toBeNull();
    });
    expect(await screen.findByText("Đã bật theo dõi")).toBeInTheDocument();
  });

  it("searches Ad Accounts by name or platform id and tracks everything that matches the filter", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const tableName = { name: "Danh sách Ad Account" };
    await within(await screen.findByRole("table", tableName)).findByText("LT Games SEA 02");

    await user.type(screen.getByRole("searchbox", { name: /Tìm Ad Account/ }), "1234567890");
    // Matches the Meta act_ id, the Google customer 123-456-7890 (dashes ignored) and the TikTok advertiser id.
    await waitFor(() => {
      expect(within(screen.getByRole("table", tableName)).queryByText("LT Games SEA 02")).toBeNull();
    });
    expect(await screen.findByText("3 Ad Account khớp bộ lọc")).toBeInTheDocument();

    await user.clear(screen.getByRole("searchbox", { name: /Tìm Ad Account/ }));
    await user.type(screen.getByRole("searchbox", { name: /Tìm Ad Account/ }), "zzz");
    expect(await screen.findByText("Không có Ad Account nào khớp bộ lọc")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Theo dõi tất cả" })).toBeDisabled();

    await user.clear(screen.getByRole("searchbox", { name: /Tìm Ad Account/ }));
    await user.selectOptions(screen.getByLabelText("Lọc theo nền tảng"), "meta");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Theo dõi tất cả" })).toBeEnabled();
    });
    await user.click(screen.getByRole("button", { name: "Theo dõi tất cả" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/3 Ad Account khớp bộ lọc hiện tại \(Meta\)/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Theo dõi tất cả" }));

    expect(await screen.findByText("Đã bật theo dõi cho 1 Ad Account")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("switch", { name: "Theo dõi LT Games SEA 02" })).toBeChecked();
    });
    // The account the platform reports inactive is left out of "track all".
    expect(screen.getByRole("switch", { name: "Theo dõi LT Games Old 03" })).not.toBeChecked();
  });

  it("marks an Ad Account the platform reports inactive, with the reason on hover", async () => {
    await mountSettings("/settings/connections");
    const table = await screen.findByRole("table", { name: "Danh sách Ad Account" });

    const row = (await within(table).findByText("LT Games Old 03")).closest("tr");

    expect(row).not.toBeNull();
    const pill = within(row as HTMLElement).getByText("Ngừng hoạt động");
    expect(pill.closest("[title]")?.getAttribute("title")).toContain("META_ACCOUNT_STATUS_2");
    expect(within(table).getAllByText(/Ngừng hoạt động/)).toHaveLength(1);
  });

  it("shows a status for every Ad Account, not only the inactive ones", async () => {
    await mountSettings("/settings/connections");
    const table = await screen.findByRole("table", { name: "Danh sách Ad Account" });
    await within(table).findByText("LT Games Old 03");

    expect(within(table).getAllByText("Hoạt động")).toHaveLength(3);
    expect(within(table).getAllByText("Chưa kiểm tra")).toHaveLength(1);
    expect(within(table).getAllByText("Ngừng hoạt động")).toHaveLength(1);
  });

  it("hides write controls and explains the read-only state without connections.manage", async () => {
    harness.server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({
          csrf_token: "t",
          user: {
            id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01",
            email: "a@lutech.vn",
            display_name: "A",
            roles: ["analyst"],
            permissions: ["connections.view"],
            app_scope: { all: true, app_ids: [] },
            step_up_expires_at: null,
            two_factor_enabled: false,
            two_factor_required: false,
          },
        }),
      ),
    );
    await mountSettings("/settings/connections");
    expect(await screen.findByText("Bạn chỉ có quyền xem mục này.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Thêm credential" })).not.toBeInTheDocument();
    const toggle = await screen.findByRole("switch", { name: "Theo dõi LT Games VN 01" });
    expect(toggle).toBeDisabled();
  });
});
