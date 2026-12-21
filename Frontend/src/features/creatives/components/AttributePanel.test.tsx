import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { resolveRange } from "../../../components/filters";
import { uuid } from "../mocks/seed";
import { createCreativeStore } from "../mocks/store";
import { mount, server, setupMockServer } from "../testing";

import type { Schemas } from "../../../api/client";

setupMockServer();

const RICH_ID = uuid(1, 5);
const PATTERN = "*/api/v1/apps/:id/winning-pattern";

const detailOf = (id: string) => createCreativeStore().get(id, resolveRange("30d"));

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

const rowOf = async (name: string): Promise<HTMLElement> => {
  const table = await screen.findByRole("table", { name: "Attribute của creative" });
  return within(table).getByRole("row", { name: new RegExp(`^${name}`) });
};

describe("Attribute panel typical values", () => {
  const typicalFormat = (): Record<string, string> => {
    const format = detailOf(RICH_ID).attributes.find((attribute) => attribute.attribute === "format");
    return { format: format?.value ?? "" };
  };

  it("marks a value that is typical of the App Top Creatives", async () => {
    server.use(
      http.get(PATTERN, ({ params }) => HttpResponse.json(patternWith(String(params["id"]), typicalFormat()))),
    );
    await mount(`/creatives/${RICH_ID}`);
    const row = await rowOf("Format");
    expect(await within(row).findByText("Giá trị điển hình")).toBeInTheDocument();
    expect(within(await rowOf("Concept")).queryByText("Giá trị điển hình")).not.toBeInTheDocument();
  });

  it("ignores a failed Winning Pattern", async () => {
    let requested = false;
    server.use(
      http.get(PATTERN, () => {
        requested = true;
        return HttpResponse.json({ code: "INTERNAL", params: {} }, { status: 500 });
      }),
    );
    await mount(`/creatives/${RICH_ID}`);
    await rowOf("Format");
    await waitFor(() => {
      expect(requested).toBe(true);
    });
    expect(screen.queryByText("Giá trị điển hình")).not.toBeInTheDocument();
  });

  it("ignores an insufficient Winning Pattern", async () => {
    let requested = false;
    server.use(
      http.get(PATTERN, ({ params }) => {
        requested = true;
        return HttpResponse.json(patternWith(String(params["id"]), typicalFormat(), "insufficient"));
      }),
    );
    await mount(`/creatives/${RICH_ID}`);
    await rowOf("Format");
    await waitFor(() => {
      expect(requested).toBe(true);
    });
    expect(screen.queryByText("Giá trị điển hình")).not.toBeInTheDocument();
  });
});

describe("Attribute panel basis and evidence", () => {
  const THUMBNAIL_ID = uuid(1, 4);

  it("tags a value read from the video facts and shows its evidence with the moment", async () => {
    const user = userEvent.setup();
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
