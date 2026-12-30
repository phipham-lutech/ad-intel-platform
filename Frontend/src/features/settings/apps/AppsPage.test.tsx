import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mountSettings, setupSettingsServer, SLOW_QUERY_MS } from "../mocks/test-support";

const harness = setupSettingsServer();

describe("settings apps and mapping", () => {
  it("lists apps with their Adjust token state", async () => {
    await mountSettings("/settings/apps");
    const table = await screen.findByRole("table", { name: "Danh sách App" });
    expect(await within(table).findByText("Block Jewel Puzzle")).toBeInTheDocument();
    expect(within(table).getAllByText("Chưa khớp")).toHaveLength(3);
  });

  it("lists the Apps without an Adjust token first and counts them next to the title", async () => {
    const app = (id: number, name: string) => ({
      id: `00000000-0000-4000-8000-0000000000d${String(id)}`,
      store_id: `com.lutech.${name.toLowerCase()}`,
      os: "android",
      name,
      monetization: "iaa",
      cohort_primary_age: "d7",
      adjust_app_token: null,
      adjust_token_source: null,
      campaign_count: 1,
      ad_accounts: [],
    });
    const mapping = { app_id: app(1, "Alpha").id, app_name: "Alpha", os: "android" };
    let token: string | null = null;
    harness.server.use(
      http.get("*/api/v1/apps", () =>
        HttpResponse.json({
          items: [app(1, "Alpha"), { ...app(2, "Beta"), adjust_app_token: "b2" }, app(3, "Gamma")],
          next_cursor: null,
        }),
      ),
      http.get("*/api/v1/adjust-mappings", () =>
        HttpResponse.json({ items: [{ ...mapping, adjust_app_token: token, adjust_token_source: null }] }),
      ),
      http.put("*/api/v1/adjust-mappings/:id", () => {
        token = "a1";
        return HttpResponse.json({ ...mapping, adjust_app_token: token, adjust_token_source: "manual" });
      }),
    );
    const user = userEvent.setup();
    await mountSettings("/settings/apps");
    const table = await screen.findByRole("table", { name: "Danh sách App" });
    const names = () =>
      within(table)
        .getAllByRole("button", { name: /^Sửa / })
        .map((button) => button.getAttribute("aria-label"));

    expect(await screen.findByText("2 App chưa mapping")).toBeInTheDocument();
    expect(names()).toEqual(["Sửa Alpha", "Sửa Gamma", "Sửa Beta"]);

    await user.click(within(table).getByRole("button", { name: "Adjust app token của Alpha (Android)" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Adjust app token"), "a1");
    await user.click(within(dialog).getByRole("button", { name: "Lưu" }));

    expect(await screen.findByText("1 App chưa mapping")).toBeInTheDocument();
    expect(names()).toEqual(["Sửa Gamma", "Sửa Alpha", "Sửa Beta"]);
  });

  it("shows which Ad accounts run each App and what it still needs before Evaluation", async () => {
    harness.server.use(
      http.get("*/api/v1/adjust-mappings", () => HttpResponse.json({ items: [] })),
      http.get("*/api/v1/apps", () =>
        HttpResponse.json({
          items: [
            {
              id: "00000000-0000-4000-8000-0000000000d1",
              store_id: "com.ts.movies.xdrama",
              os: "android",
              name: "XDrama",
              monetization: "iaa",
              cohort_primary_age: "d7",
              adjust_app_token: "27om3ac3widc",
              adjust_token_source: "auto",
              campaign_count: 74,
              ad_accounts: [
                {
                  id: "00000000-0000-4000-8000-0000000000a1",
                  platform: "meta",
                  external_id: "act_1",
                  name: "Drama 1",
                  is_tracked: true,
                  campaign_count: 50,
                },
                {
                  id: "00000000-0000-4000-8000-0000000000a2",
                  platform: "meta",
                  external_id: "act_2",
                  name: "Drama 2",
                  is_tracked: false,
                  campaign_count: 20,
                },
                {
                  id: "00000000-0000-4000-8000-0000000000a3",
                  platform: "meta",
                  external_id: "act_3",
                  name: "Drama 3",
                  is_tracked: true,
                  campaign_count: 4,
                },
              ],
            },
            {
              id: "00000000-0000-4000-8000-0000000000d2",
              store_id: "com.watch.short.dramas",
              os: "android",
              name: "com.watch.short.dramas",
              monetization: null,
              cohort_primary_age: "d7",
              adjust_app_token: null,
              adjust_token_source: null,
              campaign_count: 0,
              ad_accounts: [],
            },
          ],
          next_cursor: null,
        }),
      ),
    );
    await mountSettings("/settings/apps");
    const table = await screen.findByRole("table", { name: "Danh sách App" });
    const ready = (await within(table).findByText("XDrama")).closest("tr") as HTMLElement;
    expect(within(ready).getByText("Drama 1")).toBeInTheDocument();
    expect(within(ready).queryByText("Drama 2")).not.toBeInTheDocument();
    expect(within(ready).getByText("+2 ad account khác")).toBeInTheDocument();
    expect(within(ready).getByText(/Drama 2 \(act_2\): 20 Campaign\. Đang tắt theo dõi/)).toBeInTheDocument();
    expect(within(ready).getByText("74")).toBeInTheDocument();
    expect(within(ready).getByText("Sẵn sàng")).toBeInTheDocument();

    const pending = within(table).getByText("com.watch.short.dramas", { selector: "div" }).closest("tr") as HTMLElement;
    expect(within(pending).getByText("Cần thiết lập")).toBeInTheDocument();
    expect(within(pending).getByText(". Thiếu Monetization, Adjust token, Campaign")).toBeInTheDocument();
  });

  it("labels a token the system matched from Adjust", async () => {
    harness.server.use(
      http.get("*/api/v1/adjust-mappings", () =>
        HttpResponse.json({
          items: [
            {
              app_id: "00000000-0000-4000-8000-0000000000d1",
              app_name: "XDrama",
              os: "android",
              adjust_app_token: "27om3ac3widc",
              adjust_token_source: "auto",
            },
          ],
        }),
      ),
      http.get("*/api/v1/apps", () =>
        HttpResponse.json({
          items: [
            {
              id: "00000000-0000-4000-8000-0000000000d1",
              store_id: "com.ts.movies.xdrama",
              os: "android",
              name: "XDrama",
              monetization: "iaa",
              cohort_primary_age: "d7",
              adjust_app_token: "27om3ac3widc",
              adjust_token_source: "auto",
              campaign_count: 0,
              ad_accounts: [],
            },
          ],
          next_cursor: null,
        }),
      ),
    );
    await mountSettings("/settings/apps");
    const table = await screen.findByRole("table", { name: "Danh sách App" });
    expect(await within(table).findByText("27om3ac3widc")).toBeInTheDocument();
    expect(within(table).getByText("Tự khớp")).toBeInTheDocument();
    expect(within(table).getByRole("button", { name: "Adjust app token của XDrama (Android)" })).toHaveTextContent(
      "Đổi",
    );
  });

  it("marks an App discovered from a Campaign until its monetization is set", async () => {
    const user = userEvent.setup();
    harness.server.use(
      http.get("*/api/v1/apps", () =>
        HttpResponse.json({
          items: [
            {
              id: "00000000-0000-4000-8000-0000000000d1",
              store_id: "com.ts.movies.xdrama",
              os: "android",
              name: "com.ts.movies.xdrama",
              monetization: null,
              cohort_primary_age: "d7",
              adjust_app_token: null,
              adjust_token_source: null,
              campaign_count: 0,
              ad_accounts: [],
            },
          ],
          next_cursor: null,
        }),
      ),
    );
    await mountSettings("/settings/apps");
    const table = await screen.findByRole("table", { name: "Danh sách App" });
    expect(await within(table).findByText("Chưa đặt")).toBeInTheDocument();

    await user.click(within(table).getByRole("button", { name: "Sửa com.ts.movies.xdrama" }));
    const drawer = await screen.findByRole("dialog", { name: "Sửa App" });
    expect(within(drawer).getByText(/Chọn Monetization đúng để bắt đầu Evaluation/)).toBeInTheDocument();
  });

  it("shows an error state with retry when apps fail to load", async () => {
    harness.server.use(
      http.get("*/api/v1/apps", () => HttpResponse.json({ code: "BOOM", params: {} }, { status: 500 })),
    );
    await mountSettings("/settings/apps");
    const alerts = await screen.findAllByRole("alert", {}, { timeout: SLOW_QUERY_MS });
    expect(within(alerts[0] as HTMLElement).getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });

  it("creates an App from the drawer after inline validation", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/apps");
    await user.click(await screen.findByRole("button", { name: "Thêm App" }));
    const drawer = await screen.findByRole("dialog", { name: "Thêm App" });
    await user.click(within(drawer).getByRole("button", { name: "Lưu App" }));
    expect(within(drawer).getByText("Nhập tên App")).toBeInTheDocument();
    expect(within(drawer).getByText(/Store ID gồm chữ/)).toBeInTheDocument();

    await user.type(within(drawer).getByLabelText("Tên App"), "Tile Match");
    await user.type(within(drawer).getByLabelText("Store ID"), "com.lutech.tilematch");
    await user.selectOptions(within(drawer).getByLabelText("OS"), "ios");
    await user.click(within(drawer).getByRole("button", { name: "Lưu App" }));
    expect(await screen.findByText("Đã lưu App")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Danh sách App" });
    expect(await within(table).findByText("Tile Match")).toBeInTheDocument();
  });

  it("finds missing Adjust tokens on demand, shows how, and lets an admin choose among the unclear ones", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/apps");
    expect(await screen.findByText("3 App chưa mapping")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Tự tìm token" }));

    const dialog = await screen.findByRole("dialog", { name: "Kết quả tự tìm Adjust app token" });
    expect(within(dialog).getByText("Đã khớp 1 App, còn 2 App chưa khớp.")).toBeInTheDocument();
    const matched = within(dialog).getByRole("region", { name: "Đã khớp và lưu (1)" });
    expect(within(matched).getByText("22 Campaign, 8,599 install")).toBeInTheDocument();
    expect(within(dialog).getByRole("region", { name: "Không tìm thấy (1)" })).toBeInTheDocument();

    const choose = within(dialog).getByRole("region", { name: "Cần bạn chọn (1)" });
    await user.click(within(choose).getByRole("button", { name: /^Dùng token choice000002 cho / }));
    expect(await within(choose).findByText("Đã lưu")).toBeInTheDocument();
    expect(within(choose).getByRole("button", { name: /^Dùng token choice000001 cho / })).toBeDisabled();

    await user.click(within(dialog).getAllByRole("button", { name: "Đóng" }).at(-1) as HTMLElement);
    expect(await screen.findByText("1 App chưa mapping")).toBeInTheDocument();
  });

  it("says when a chosen token already belongs to another App", async () => {
    const user = userEvent.setup();
    harness.server.use(
      http.put("*/api/v1/adjust-mappings/:id", () =>
        HttpResponse.json({ code: "ADJUST_TOKEN_IN_USE", params: {} }, { status: 409 }),
      ),
    );
    await mountSettings("/settings/apps");
    await user.click(await screen.findByRole("button", { name: "Tự tìm token" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /^Dùng token choice000001 cho / }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Token này đang được một App khác dùng.");
    expect(within(dialog).getByRole("button", { name: /^Dùng token choice000002 cho / })).toBeEnabled();
  });

  it("explains why the search could not run", async () => {
    const user = userEvent.setup();
    harness.server.use(
      http.post("*/api/v1/adjust-mappings/sync", () =>
        HttpResponse.json({ code: "ADJUST_CREDENTIAL_MISSING", params: {} }, { status: 409 }),
      ),
    );
    await mountSettings("/settings/apps");
    await user.click(await screen.findByRole("button", { name: "Tự tìm token" }));
    expect(await screen.findByText(/Chưa có credential Adjust nào đang bật/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("sets the Adjust app token of an App + OS and rejects invalid tokens", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/apps");
    const trigger = await screen.findByRole("button", { name: "Adjust app token của Block Jewel Puzzle (Android)" });
    await user.click(trigger);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Adjust app token"), "bad token!");
    await user.click(within(dialog).getByRole("button", { name: "Lưu" }));
    expect(within(dialog).getByText("Token chỉ gồm chữ và số")).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText("Adjust app token"));
    await user.type(within(dialog).getByLabelText("Adjust app token"), "a1b2c3d4e5f6");
    await user.click(within(dialog).getByRole("button", { name: "Lưu" }));
    expect(await screen.findByText("Đã lưu Adjust token")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Danh sách App" });
    expect(await within(table).findByText("a1b2c3d4e5f6")).toBeInTheDocument();
    expect(within(table).queryByText("Tự khớp")).not.toBeInTheDocument();
  });

  it("assigns an App to an unmapped campaign and removes it from the list", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/apps");
    const table = await screen.findByRole("table", { name: "Campaign chưa gán App" });
    expect(await within(table).findByText("BS_AND_VN_AEO_1212")).toBeInTheDocument();
    const select = await screen.findByLabelText("Gán App cho BS_AND_VN_AEO_1212");
    const row = within(table).getByText("BS_AND_VN_AEO_1212").closest("tr") as HTMLElement;
    expect(within(row).getByRole("button", { name: "Gán" })).toBeDisabled();
    await user.selectOptions(select, await within(select).findByRole("option", { name: "Sort Master 3D · Android" }));
    await user.click(within(row).getByRole("button", { name: "Gán" }));
    expect(await screen.findByText("Đã gán BS_AND_VN_AEO_1212 cho App")).toBeInTheDocument();
    await waitFor(() => {
      expect(
        within(screen.getByRole("table", { name: "Campaign chưa gán App" })).queryByText("BS_AND_VN_AEO_1212"),
      ).not.toBeInTheDocument();
    });
  });

  it("sets the counted revenue of a sub App and previews the share it keeps", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/apps");
    await user.click(await screen.findByRole("button", { name: "Doanh thu tính tiền của FitPlan: Home Workout" }));
    const drawer = await screen.findByRole("dialog", { name: "Doanh thu tính tiền: FitPlan: Home Workout" });
    const preview = await within(drawer).findByRole("region", { name: "Tỷ lệ giữ lại hôm nay" });
    expect(within(preview).getByText("85.00%")).toBeInTheDocument();
    expect(within(preview).getByText(/Monetization của App không có nguồn này/)).toBeInTheDocument();

    await user.clear(within(drawer).getByLabelText("Thuế bình quân (%)"));
    await user.type(within(drawer).getByLabelText("Thuế bình quân (%)"), "10");
    expect(within(preview).getByText("77.27%")).toBeInTheDocument();

    await user.click(within(drawer).getByRole("button", { name: "Thêm mức phí" }));
    const fee = within(drawer).getByRole("group", { name: "Mức phí 1" });
    await user.click(within(drawer).getByRole("button", { name: "Lưu cấu hình" }));
    expect(within(fee).getByText("Nhập số từ 0 đến 99.99")).toBeInTheDocument();

    await user.type(within(fee).getByLabelText("Phí (%)"), "30");
    expect(within(preview).getByText("63.64%")).toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "Lưu cấu hình" }));
    expect(await screen.findByText("Đã lưu cấu hình doanh thu của FitPlan: Home Workout")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Doanh thu tính tiền của FitPlan: Home Workout" }));
    const reopened = await screen.findByRole("dialog", { name: "Doanh thu tính tiền: FitPlan: Home Workout" });
    expect(await within(reopened).findByLabelText("Thuế bình quân (%)")).toHaveValue("10");
    expect(within(within(reopened).getByRole("group", { name: "Mức phí 1" })).getByLabelText("Phí (%)")).toHaveValue(
      "30",
    );
  });

  it("rejects two fees for the same stream and day", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/apps");
    await user.click(await screen.findByRole("button", { name: "Doanh thu tính tiền của Block Jewel Puzzle" }));
    const drawer = await screen.findByRole("dialog", { name: "Doanh thu tính tiền: Block Jewel Puzzle" });
    await user.click(await within(drawer).findByRole("button", { name: "Thêm mức phí" }));
    await user.click(within(drawer).getByRole("button", { name: "Thêm mức phí" }));
    for (const name of ["Mức phí 1", "Mức phí 2"]) {
      await user.type(within(within(drawer).getByRole("group", { name })).getByLabelText("Phí (%)"), "15");
    }
    await user.click(within(drawer).getByRole("button", { name: "Lưu cấu hình" }));
    const second = within(drawer).getByRole("group", { name: "Mức phí 2" });
    expect(within(second).getByText("Trùng nguồn và ngày với mức phí khác")).toBeInTheDocument();
    expect(screen.queryByText(/Đã lưu cấu hình doanh thu/)).not.toBeInTheDocument();

    await user.click(within(drawer).getByRole("button", { name: "Xoá mức phí 2" }));
    expect(within(drawer).queryByRole("group", { name: "Mức phí 2" })).not.toBeInTheDocument();
  });

  it("offers a retry when the revenue settings fail to load", async () => {
    const user = userEvent.setup();
    harness.server.use(
      http.get("*/api/v1/apps/:id/revenue-settings", () =>
        HttpResponse.json({ code: "BOOM", params: {} }, { status: 500 }),
      ),
    );
    await mountSettings("/settings/apps");
    await user.click(await screen.findByRole("button", { name: "Doanh thu tính tiền của Sort Master 3D" }));
    const drawer = await screen.findByRole("dialog", { name: "Doanh thu tính tiền: Sort Master 3D" });
    expect(
      await within(drawer).findByText("Không tải được cấu hình doanh thu", {}, { timeout: SLOW_QUERY_MS }),
    ).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: "Lưu cấu hình" })).toBeDisabled();
  });

  it("loads the unmapped campaigns page by page and says how many there are", async () => {
    const user = userEvent.setup();
    const row = (index: number) => ({
      id: `5d9e0a31-7b2c-4e8f-a1c4-9f3b6d2e41${String(index).padStart(2, "0")}`,
      name: `UNMAPPED_${String(index)}`,
      platform: "tiktok",
      ad_account_name: "TikTok TH 01",
    });
    const cursors: (string | null)[] = [];
    harness.server.use(
      http.get("*/api/v1/unmapped-campaigns", ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        cursors.push(cursor);
        return HttpResponse.json({
          items: [row(cursor === null ? 1 : 2)],
          next_cursor: cursor ? null : "p2",
          total: 2,
        });
      }),
    );
    await mountSettings("/settings/apps");
    expect(await screen.findByText("UNMAPPED_1")).toBeInTheDocument();
    expect(screen.getByText(/^2 Campaign trong 90 ngày/)).toBeInTheDocument();
    expect(cursors).toEqual([null]);
    await user.click(screen.getByRole("button", { name: "Tải thêm" }));
    expect(await screen.findByText("UNMAPPED_2")).toBeInTheDocument();
    expect(screen.getByText("UNMAPPED_1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tải thêm" })).not.toBeInTheDocument();
  });

  it("shows an empty state when every campaign has an App", async () => {
    harness.server.use(
      http.get("*/api/v1/unmapped-campaigns", () => HttpResponse.json({ items: [], next_cursor: null, total: 0 })),
    );
    await mountSettings("/settings/apps");
    expect(await screen.findByText("Mọi Campaign đã có App")).toBeInTheDocument();
  });
});
