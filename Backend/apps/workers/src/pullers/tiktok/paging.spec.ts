import { TiktokPlatformError } from "@adintel/platform-clients";

import { MAX_LIST_PAGES, listPages } from "./paging";

import type { TiktokRead } from "./ports";

function listOf(count: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { list: Array.from({ length: count }, (_, index) => ({ id: String(index) })), ...extra };
}

async function collect(read: TiktokRead, pageSize = 2): Promise<Record<string, unknown>[][]> {
  const pages: Record<string, unknown>[][] = [];
  for await (const page of listPages(read, "ad/get/", { advertiser_id: "9900000111001" }, pageSize)) {
    pages.push(page);
  }
  return pages;
}

describe("listPages", () => {
  it("asks for every page up to page_info.total_page and yields them in order", async () => {
    const asked: Record<string, string>[] = [];
    const read: TiktokRead = (_path, query) => {
      asked.push(query);
      return Promise.resolve(listOf(2, { page_info: { page: Number(query.page), total_page: 3 } }));
    };
    const pages = await collect(read);
    expect(pages).toHaveLength(3);
    expect(asked.map((query) => query.page)).toEqual(["1", "2", "3"]);
    expect(asked.every((query) => query.page_size === "2" && query.advertiser_id === "9900000111001")).toBe(true);
  });

  it("stops after one page when TikTok reports no further page", async () => {
    let calls = 0;
    const read: TiktokRead = () => {
      calls += 1;
      return Promise.resolve(listOf(1, { page_info: { page: 1, total_page: 1 } }));
    };
    expect(await collect(read)).toHaveLength(1);
    expect(calls).toBe(1);
  });

  it("treats total_page 0 as an empty result and still yields the empty first page", async () => {
    const read: TiktokRead = () => Promise.resolve(listOf(0, { page_info: { page: 1, total_page: 0 } }));
    expect(await collect(read)).toEqual([[]]);
  });

  it("follows a short page when page_info is missing", async () => {
    const sizes = [2, 2, 1];
    const read: TiktokRead = (_path, query) => Promise.resolve(listOf(sizes[Number(query.page) - 1] ?? 0));
    const pages = await collect(read);
    expect(pages.map((page) => page.length)).toEqual([2, 2, 1]);
  });

  it("rejects data that is not a list", async () => {
    const read: TiktokRead = () => Promise.resolve({ list: "nope" });
    await expect(collect(read)).rejects.toBeInstanceOf(TiktokPlatformError);
  });

  it("gives up when the pages never end", async () => {
    const read: TiktokRead = () => Promise.resolve(listOf(2, { page_info: { total_page: MAX_LIST_PAGES + 5 } }));
    await expect(collect(read)).rejects.toThrow(/more than/);
  });
});
