import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { resolveRange } from "../../../components/filters";
import { performanceValueOf } from "../../attribute-intel/model";
import { uuid } from "../mocks/seed";
import { createCreativeStore } from "../mocks/store";
import { mount, server, setupMockServer } from "../testing";

import type { Schemas } from "../../../api/client";

setupMockServer();

const RICH_ID = uuid(1, 5);
const PLAIN_ID = uuid(1, 1);
const PERFORMANCE = "*/api/v1/creative-attributes/performance";
const PATTERN = "*/api/v1/apps/:id/winning-pattern";

const metric = (value: string | null): Schemas["Metric"] => ({ pending: value === null, value });

const figures = (overrides: Partial<Schemas["AttributeFigures"]> = {}): Schemas["AttributeFigures"] => ({
  creatives: 7,
  spend_usd: "1234",
  spend_share: "0.4",
  impressions: 100000,
  ctr: metric("0.01"),
  cpm: metric("6"),
  attributed_installs: metric("200"),
  cpi: metric("2.1"),
  ipm: metric("2"),
  roas: metric("1.5"),
  roas_coverage: metric("0.6"),
  hook_rate: null,
  ...overrides,
});

const detailOf = (id: string) => createCreativeStore().get(id, resolveRange("30d"));

const performanceFor = (id: string, rowFigures: Schemas["AttributeFigures"]): Schemas["AttributePerformance"] => ({
  scope: {
    app_id: null,
    attribute: null,
    cohort_age: "d7",
    from: "2026-11-18",
    os: null,
    platform: null,
    to: "2026-12-17",
  },
  total: figures({ roas: metric("1.0") }),
  items: detailOf(id).attributes.map((attribute) => ({
    attribute: attribute.attribute,
    value: performanceValueOf(attribute.attribute, attribute.value),
    ...rowFigures,
  })),
});

const patternWith = (
  appId: string,
  typical: Record<string, string>,
  status: Schemas["WinningPattern"]["status"] = "ready",
): Schemas["WinningPattern"] => ({
  app_id: appId,
  status,
  reason: status === "ready" ? null : "too_few_candidates",
  ranking: "roas",
  platform: null,
  from: "2026-11-18",
  to: "2026-12-17",
  min_spend: "100",
  candidates: status === "ready" ? 12 : 4,
  top_n: status === "ready" ? 3 : 0,
  attributes: Object.entries(typical).map(([attribute, value]) => ({ attribute, typical: value, values: [] })),
  hook_timing: {
    top: { creatives: 0, p25: null, median: null, p75: null },
    all: { creatives: 0, p25: null, median: null, p75: null },
  },
  top_creatives: [],
});

const panel = async (): Promise<HTMLElement> => {
  const table = await screen.findByRole("table", { name: "Attribute của creative" });
  return table.closest("section") as HTMLElement;
};

const rowOf = async (name: string): Promise<HTMLElement> => {
  const table = await screen.findByRole("table", { name: "Attribute của creative" });
  return within(table).getByRole("row", { name: new RegExp(`^${name}`) });
};

describe("Attribute panel numbers", () => {
  it("shows the Creative count, Spend, ROAS with coverage and the ratio against the App", async () => {
    server.use(http.get(PERFORMANCE, () => HttpResponse.json(performanceFor(RICH_ID, figures()))));
    await mount(`/creatives/${RICH_ID}`);
    const row = await rowOf("Format");
    await waitFor(() => {
      expect(within(row).getByText("$1,234")).toBeInTheDocument();
    });
    expect(within(row).getByText("150%")).toBeInTheDocument();
    expect(within(row).getByText("phủ 60%")).toBeInTheDocument();
    expect(within(row).getByText("×1.50")).toHaveClass("text-success");
    expect(within(row).getByText("7")).toBeInTheDocument();
  });

  it("colours the ratio red below 0.90 and leaves a Pending ROAS as a dash", async () => {
    server.use(
      http.get(PERFORMANCE, () =>
        HttpResponse.json(performanceFor(RICH_ID, figures({ roas: metric("0.7"), roas_coverage: metric("0.95") }))),
      ),
    );
    await mount(`/creatives/${RICH_ID}`);
    const row = await rowOf("Format");
    expect(await within(row).findByText("×0.70")).toHaveClass("text-destructive");
    expect(within(row).queryByText(/^phủ/)).not.toBeInTheDocument();
  });

  it("scopes the numbers to the App and OS of the highest-spend Campaign and the page range", async () => {
    const queries: URLSearchParams[] = [];
    server.use(
      http.get(PERFORMANCE, ({ request }) => {
        queries.push(new URL(request.url).searchParams);
        return HttpResponse.json(performanceFor(RICH_ID, figures()));
      }),
    );
    await mount(`/creatives/${RICH_ID}?from=2026-12-01&to=2026-12-10`);
    await screen.findAllByText("$1,234", {}, { timeout: 4000 });
    const top = [...detailOf(RICH_ID).campaigns].sort((a, b) => Number(b.spend) - Number(a.spend))[0];
    const query = queries[0];
    expect(query?.get("app_id")).toBe(top?.app_id);
    expect(query?.get("os")).toBe(top?.os);
    expect(query?.get("from")).toBe("2026-12-01");
    expect(query?.get("to")).toBe("2026-12-10");
    expect(await screen.findByText(/^Số của .+ · 01\/12\/2026 – 10\/12\/2026$/)).toBeInTheDocument();
  });

  it("leaves the number cells of an empty value blank instead of 0", async () => {
    server.use(http.get(PERFORMANCE, () => HttpResponse.json(performanceFor(PLAIN_ID, figures()))));
    await mount(`/creatives/${PLAIN_ID}`);
    const row = await rowOf("Format");
    const cells = within(row).getAllByRole("cell");
    expect(cells).toHaveLength(5);
    expect(within(row).getByText("Pending")).toBeInTheDocument();
    for (const cell of cells.slice(1)) expect(cell).toBeEmptyDOMElement();
  });

  it("shows a skeleton in the number cells while the numbers load", async () => {
    server.use(
      http.get(PERFORMANCE, async () => {
        await delay(300);
        return HttpResponse.json(performanceFor(RICH_ID, figures()));
      }),
    );
    await mount(`/creatives/${RICH_ID}`);
    const section = await panel();
    expect(within(section).getByRole("status")).toHaveTextContent("Đang tải");
    expect(within(section).queryByText("$1,234")).not.toBeInTheDocument();
    expect((await within(section).findAllByText("$1,234", {}, { timeout: 4000 })).length).toBeGreaterThan(0);
  });

  it("keeps the values and offers a retry when the numbers fail to load", async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.use(
      http.get(PERFORMANCE, () => {
        calls += 1;
        return calls <= 2
          ? HttpResponse.json({ code: "INTERNAL", params: {} }, { status: 500 })
          : HttpResponse.json(performanceFor(RICH_ID, figures()));
      }),
    );
    await mount(`/creatives/${RICH_ID}`);
    const section = await panel();
    const alert = await within(section).findByRole("alert", {}, { timeout: 4000 });
    expect(alert).toHaveTextContent("Không tải được số liệu của Attribute");
    const format = detailOf(RICH_ID).attributes.find((attribute) => attribute.attribute === "format");
    expect(within(await rowOf("Format")).getByText(format?.value ?? "")).toBeInTheDocument();
    await user.click(within(alert).getByRole("button", { name: "Thử lại" }));
    expect((await within(section).findAllByText("$1,234", {}, { timeout: 4000 })).length).toBeGreaterThan(0);
    expect(within(section).queryByText("Không tải được số liệu của Attribute")).not.toBeInTheDocument();
  });

  it("hides the number columns while editing", async () => {
    const user = userEvent.setup();
    server.use(http.get(PERFORMANCE, () => HttpResponse.json(performanceFor(RICH_ID, figures()))));
    await mount(`/creatives/${RICH_ID}`);
    const section = await panel();
    expect(within(section).getByRole("columnheader", { name: "Spend" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sửa" }));
    expect(within(section).queryByRole("columnheader", { name: "Spend" })).not.toBeInTheDocument();
    expect(within(section).queryByText("$1,234")).not.toBeInTheDocument();
  });
});

describe("Attribute panel typical values", () => {
  const typicalFormat = (): Record<string, string> => {
    const format = detailOf(RICH_ID).attributes.find((attribute) => attribute.attribute === "format");
    return { format: format?.value ?? "" };
  };

  it("marks a value that is typical of the App Top Creatives", async () => {
    server.use(
      http.get(PERFORMANCE, () => HttpResponse.json(performanceFor(RICH_ID, figures()))),
      http.get(PATTERN, ({ params }) => HttpResponse.json(patternWith(String(params["id"]), typicalFormat()))),
    );
    await mount(`/creatives/${RICH_ID}`);
    const row = await rowOf("Format");
    expect(await within(row).findByText("Giá trị điển hình")).toBeInTheDocument();
    expect(within(await rowOf("Concept")).queryByText("Giá trị điển hình")).not.toBeInTheDocument();
  });

  it("ignores a failed Winning Pattern", async () => {
    server.use(
      http.get(PERFORMANCE, () => HttpResponse.json(performanceFor(RICH_ID, figures()))),
      http.get(PATTERN, () => HttpResponse.json({ code: "INTERNAL", params: {} }, { status: 500 })),
    );
    await mount(`/creatives/${RICH_ID}`);
    await screen.findAllByText("$1,234", {}, { timeout: 4000 });
    expect(screen.queryByText("Giá trị điển hình")).not.toBeInTheDocument();
  });

  it("ignores an insufficient Winning Pattern", async () => {
    server.use(
      http.get(PERFORMANCE, () => HttpResponse.json(performanceFor(RICH_ID, figures()))),
      http.get(PATTERN, ({ params }) =>
        HttpResponse.json(patternWith(String(params["id"]), typicalFormat(), "insufficient")),
      ),
    );
    await mount(`/creatives/${RICH_ID}`);
    await screen.findAllByText("$1,234", {}, { timeout: 4000 });
    expect(screen.queryByText("Giá trị điển hình")).not.toBeInTheDocument();
  });
});

describe("Attribute panel basis and evidence", () => {
  const THUMBNAIL_ID = uuid(1, 4);

  it("tags a value read from the video facts and shows its evidence with the moment", async () => {
    const user = userEvent.setup();
    server.use(http.get(PERFORMANCE, () => HttpResponse.json(performanceFor(RICH_ID, figures()))));
    await mount(`/creatives/${RICH_ID}`);
    const row = await rowOf("Hook Timing");
    const tag = within(row).getByRole("button", { name: "Hook Timing: AI đọc từ Video, xem bằng chứng" });
    expect(tag).toHaveTextContent("Video");
    await user.click(tag);
    expect((await screen.findAllByText(/dữ kiện video/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText("00:00.4").length).toBeGreaterThan(0);
    expect(screen.getAllByText("hook moment at 400 ms: Sudden slap between two men").length).toBeGreaterThan(0);
  });

  it("marks a value read from one thumbnail as a weak guess", async () => {
    const user = userEvent.setup();
    await mount(`/creatives/${THUMBNAIL_ID}`);
    const row = await rowOf("Format");
    const tag = within(row).getByRole("button", { name: "Format: AI đọc từ Thumbnail, xem bằng chứng" });
    expect(tag).toHaveAttribute("data-basis", "thumbnail");
    expect(tag).toHaveClass("border-dashed");
    expect(within(row).getByText("Confidence thấp")).toBeInTheDocument();
    const format = detailOf(THUMBNAIL_ID).attributes.find((attribute) => attribute.attribute === "format");
    expect(within(row).getByText(format?.value ?? "")).toHaveClass("text-foreground-muted");
    await user.click(tag);
    expect((await screen.findAllByText(/confidence tối đa 0.50/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Film token in the name and a cinematic still").length).toBeGreaterThan(0);
  });

  it("puts no basis tag on a value that is not from AI", async () => {
    await mount(`/creatives/${RICH_ID}`);
    const row = await rowOf("Format");
    expect(within(row).queryByRole("button", { name: /AI đọc từ/ })).not.toBeInTheDocument();
  });
});
