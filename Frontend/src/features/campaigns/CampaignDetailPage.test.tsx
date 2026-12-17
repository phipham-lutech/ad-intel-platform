import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mountApp, setupMockServer } from "../testing/mountApp";

import { buildCampaignDetail, findCampaign } from "./mocks/detail";

const server = setupMockServer();

const WINNER = "/campaigns/5e9d0c00-0000-4000-8000-000000000001";
const LEARNING = "/campaigns/5e9d0c00-0000-4000-8000-000000000005";

const heading = (name: string): Promise<HTMLElement> => screen.findByRole("heading", { level: 2, name });

describe("CampaignDetailPage", () => {
  it("shows the campaign header, KPIs, five Gates and the Score breakdown", async () => {
    await mountApp(WINNER);
    expect(await screen.findByRole("heading", { level: 1, name: /BJ_AND_US_ROAS_Fail-Hook_v2/ })).toBeInTheDocument();
    const gates = await screen.findByRole("list", { name: "Gates" });
    expect(within(gates).getAllByRole("listitem")).toHaveLength(5);
    expect(within(gates).getByText("38 / 7")).toBeInTheDocument();
    const scorePanel = (await heading("Score")).closest("section") as HTMLElement;
    expect(within(scorePanel).getByText("91")).toBeInTheDocument();
    expect(within(scorePanel).getAllByRole("listitem")).toHaveLength(6);
    expect(within(scorePanel).getByText("Revenue")).toBeInTheDocument();
    expect(within(scorePanel).getByText("Peer Group 23")).toBeInTheDocument();
  });

  it("shows a dash, never zero, when the Evaluation has no Data Trust", async () => {
    const row = findCampaign(WINNER.slice("/campaigns/".length));
    if (row === undefined) throw new Error("missing fixture campaign");
    const detail = buildCampaignDetail(row);
    if (detail.evaluation === null) throw new Error("fixture campaign has no Evaluation");
    server.use(
      http.get("*/api/v1/campaigns/:id", () =>
        HttpResponse.json({ ...detail, evaluation: { ...detail.evaluation, data_trust: null } }),
      ),
    );
    await mountApp(WINNER);
    const trust = await screen.findByTestId("kpi-trust");
    expect(within(trust).getByText("—")).toBeInTheDocument();
    expect(trust).not.toHaveTextContent(/\b0\b/);
  });

  it("draws the Cohort curve and the Velocity chart with table alternatives", async () => {
    await mountApp(WINNER);
    const cohort = await screen.findByRole("table", { name: "Cohort ROAS theo tuổi Cohort từ D0 đến D30" });
    expect(within(cohort).getAllByRole("row")).toHaveLength(7);
    expect(screen.getByTestId("line-roas")).toBeInTheDocument();
    const velocity = screen.getByRole("table", { name: "Velocity và Acceleration của ROAS D7 theo ngày" });
    expect(within(velocity).getAllByRole("row").length).toBeGreaterThan(10);
  });

  it("reads the Velocity chart out loud on request", async () => {
    const user = userEvent.setup();
    await mountApp(WINNER);
    const read = await screen.findByRole("button", { name: "Đánh giá" });
    expect(screen.queryByRole("region", { name: "Đọc số Velocity · ROAS D7" })).not.toBeInTheDocument();
    await user.click(read);
    const reading = screen.getByRole("region", { name: "Đọc số Velocity · ROAS D7" });
    expect(reading).toHaveTextContent(/break-even/);
    expect(reading).toHaveTextContent(/Acceleration/);
    expect(screen.getByRole("button", { name: "Ẩn đánh giá" })).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps cohort ages the campaign has not reached as Pending instead of zero", async () => {
    await mountApp("/campaigns/5e9d0c00-0000-4000-8000-000000000003");
    const cohort = await screen.findByRole("table", { name: "Cohort ROAS theo tuổi Cohort từ D0 đến D30" });
    const rows = within(cohort).getAllByRole("row");
    expect(rows[6]).toHaveTextContent("D30");
    expect(rows[6]).toHaveTextContent("Pending");
  });

  it("lists the child creatives", async () => {
    await mountApp(WINNER);
    const table = await screen.findByRole("table", { name: "Creative thuộc Campaign" });
    expect(within(table).getByText("UGC hook question 9x16 v2")).toBeInTheDocument();
    expect(within(table).getAllByText("—").length).toBeGreaterThan(0);
  });

  it("explains why a Campaign without an Evaluation cannot get a Recommendation", async () => {
    await mountApp(LEARNING);
    expect(await screen.findByText("Chưa đủ dữ liệu", { selector: "p" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Yêu cầu gợi ý" })).not.toBeInTheDocument();
  });

  it("requests a Recommendation, shows verdict, claims with evidence and counter evidence", async () => {
    const user = userEvent.setup();
    await mountApp(WINNER);
    await user.click(await screen.findByRole("button", { name: "Yêu cầu gợi ý" }));
    expect(await screen.findByText("Scale")).toBeInTheDocument();
    expect(screen.getByText("Căn cứ")).toBeInTheDocument();
    expect(screen.getByText("Ngược chiều")).toBeInTheDocument();
    expect(screen.getAllByText("E2").length).toBeGreaterThan(0);
    expect(screen.getByText("Tăng ngân sách 20%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Chấp nhận" })).toBeInTheDocument();
  });

  it("accepts a Recommendation and shows the decided status", async () => {
    const user = userEvent.setup();
    await mountApp(WINNER);
    await user.click(await screen.findByRole("button", { name: "Yêu cầu gợi ý" }));
    await user.click(await screen.findByRole("button", { name: "Chấp nhận" }));
    expect(await screen.findByText("Đã chấp nhận")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Chấp nhận" })).not.toBeInTheDocument();
  });

  it("rejects a Recommendation", async () => {
    const user = userEvent.setup();
    await mountApp(WINNER);
    await user.click(await screen.findByRole("button", { name: "Yêu cầu gợi ý" }));
    await user.click(await screen.findByRole("button", { name: "Bỏ qua" }));
    expect(await screen.findByText("Đã bỏ qua")).toBeInTheDocument();
  });

  it("shows Không đủ căn cứ when the verifier rejected the Recommendation", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("*/api/v1/recommendations", () =>
        HttpResponse.json(
          {
            id: "a1c00000-0000-4000-8000-000000000099",
            evaluation_id: "e7a10000-0000-4000-8000-000000000001",
            verdict: "insufficient_evidence",
            verifier_result: "rejected",
            claims: [],
            counter_evidence: [],
            actions: [],
            status: "shown",
            decided_by: null,
            created_at: "2026-12-13T09:15:00+07:00",
          },
          { status: 201 },
        ),
      ),
    );
    await mountApp(WINNER);
    await user.click(await screen.findByRole("button", { name: "Yêu cầu gợi ý" }));
    expect(await screen.findByText("Không đủ căn cứ")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Chấp nhận" })).not.toBeInTheDocument();
  });

  it("shows that AI is temporarily unavailable on a 503 and lets the user retry", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("*/api/v1/recommendations", () =>
        HttpResponse.json({ code: "AI_UNAVAILABLE", params: {} }, { status: 503 }),
      ),
    );
    await mountApp(WINNER);
    await user.click(await screen.findByRole("button", { name: "Yêu cầu gợi ý" }));
    expect(await screen.findByText("AI tạm không khả dụng")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });

  it("disables the request button for users without the permission", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({
          csrf_token: "t",
          user: {
            id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01",
            email: "v@lutech.vn",
            display_name: "Viewer",
            roles: ["viewer"],
            permissions: ["campaigns.view"],
            app_scope: { all: true, app_ids: [] },
            step_up_expires_at: null,
            two_factor_enabled: false,
            two_factor_required: false,
          },
        }),
      ),
    );
    await mountApp(WINNER);
    const button = await screen.findByRole("button", { name: "Yêu cầu gợi ý" });
    await waitFor(() => {
      expect(button).toBeDisabled();
    });
  });

  it("shows a not-found state for an unknown campaign", async () => {
    await mountApp("/campaigns/00000000-0000-4000-8000-000000000000");
    expect(await screen.findByText("Không tìm thấy Campaign")).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByRole("link", { name: "Chiến dịch" })).toBeInTheDocument();
  });

  it("shows an error state with retry when the request fails", async () => {
    server.use(
      http.get("*/api/v1/campaigns/:id", () =>
        HttpResponse.json({ code: "ANALYTICS_UNAVAILABLE", params: {} }, { status: 503 }),
      ),
    );
    await mountApp(WINNER);
    expect(await screen.findByRole("button", { name: "Thử lại" }, { timeout: 4000 })).toBeInTheDocument();
  });

  it("links back to the campaign list keeping the global filters", async () => {
    const user = userEvent.setup();
    const router = await mountApp(`${WINNER}?os=android`);
    await screen.findByRole("heading", { level: 1, name: /BJ_AND_US/ });
    await user.click(within(screen.getByRole("main")).getByRole("link", { name: "Chiến dịch" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/campaigns");
    });
    expect(router.state.location.search).toMatchObject({ os: "android" });
  });
});
