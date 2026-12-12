import { z } from "zod";

import { UpstreamError } from "../errors";
import { GraphApiError } from "./graph-error";
import { paginate } from "./paginate";
import { fakeCredential } from "./test-support";

import type { MetaCredential } from "./credential";

const item = z.object({ id: z.string() });
const tooLarge = () => new GraphApiError("reduce the amount of data", "PAYLOAD_TOO_LARGE", 1, undefined, 500);
const base = { path: "act_1/adsets", fields: ["id"], item, credential: fakeCredential(), maxPages: 10 };

function client(...responses: unknown[]) {
  const get = jest.fn<Promise<unknown>, [string, Record<string, string>, MetaCredential]>();
  for (const r of responses) {
    if (r instanceof Error) get.mockRejectedValueOnce(r);
    else get.mockResolvedValueOnce(r);
  }
  return { get };
}

describe("paginate", () => {
  it("đi hết paging.next, truyền cursor after", async () => {
    const c = client(
      { data: [{ id: "1" }], paging: { cursors: { after: "C1" }, next: "https://next" } },
      { data: [{ id: "2" }], paging: {} },
    );
    await expect(paginate(c as never, base)).resolves.toEqual([{ id: "1" }, { id: "2" }]);
    expect(c.get).toHaveBeenLastCalledWith("act_1/adsets", expect.objectContaining({ after: "C1" }), fakeCredential());
  });

  // `advideos` lọc theo id qua `filtering` — mất tham số ở trang `after` là trang sau trả video ngoài lô.
  it("params thêm vào có mặt ở trang đầu lẫn trang after", async () => {
    const c = client(
      { data: [{ id: "1" }], paging: { cursors: { after: "C1" }, next: "https://next" } },
      { data: [{ id: "2" }], paging: {} },
    );
    await paginate(c as never, { ...base, params: { filtering: "X" } });
    expect(c.get.mock.calls[0]?.[1]).toMatchObject({ filtering: "X", fields: "id", limit: "100" });
    expect(c.get.mock.calls[1]?.[1]).toMatchObject({ filtering: "X", after: "C1" });
  });

  it("Meta báo payload quá nặng ⇒ chia đôi limit, gọi lại CÙNG cursor, không tính là một trang", async () => {
    const c = client({ data: [{ id: "1" }], paging: { cursors: { after: "C1" }, next: "https://next" } }, tooLarge(), {
      data: [{ id: "2" }],
      paging: {},
    });
    await expect(paginate(c as never, { ...base, maxPages: 2 })).resolves.toHaveLength(2);
    expect(c.get.mock.calls[1]?.[1]).toMatchObject({ limit: "100", after: "C1" });
    expect(c.get.mock.calls[2]?.[1]).toMatchObject({ limit: "50", after: "C1" });
  });

  it("dừng giảm ở MIN_PAGE_LIMIT rồi ném lỗi", async () => {
    const c = client(tooLarge(), tooLarge(), tooLarge(), tooLarge(), tooLarge(), tooLarge());
    await expect(paginate(c as never, base)).rejects.toBeInstanceOf(GraphApiError);
    const limits = c.get.mock.calls.map((call) => call[1].limit);
    expect(limits).toEqual(["100", "50", "25", "12", "6", "5"]);
  });

  it("lỗi khác đi thẳng ra ngoài", async () => {
    const auth = new GraphApiError("token chết", "AUTH", 190, undefined, 400);
    await expect(paginate(client(auth) as never, base)).rejects.toBe(auth);
  });

  it("chạm maxPages khi Meta vẫn còn trang ⇒ warn — không cắt dữ liệu âm thầm", async () => {
    const warn = jest.fn();
    const logger = { info: jest.fn(), warn };
    const page = { data: [{ id: "1" }], paging: { cursors: { after: "C" }, next: "https://next" } };
    await paginate(client(page, page) as never, { ...base, maxPages: 2 }, logger);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("META_MAX_PAGES"));
  });

  it("trang cuối đúng bằng maxPages thì KHÔNG warn", async () => {
    const warn = jest.fn();
    const logger = { info: jest.fn(), warn };
    await paginate(client({ data: [{ id: "1" }], paging: {} }) as never, { ...base, maxPages: 1 }, logger);
    expect(warn).not.toHaveBeenCalled();
  });

  it("onTruncate: throw ⇒ chạm maxPages khi còn trang thì ném UpstreamError", async () => {
    const page = { data: [{ id: "1" }], paging: { cursors: { after: "C" }, next: "https://next" } };
    const c = client(page, page);
    await expect(paginate(c as never, { ...base, maxPages: 2, onTruncate: "throw" })).rejects.toBeInstanceOf(
      UpstreamError,
    );
  });

  it("onTruncate: throw nhưng trang cuối đúng bằng maxPages ⇒ trả đủ, không ném", async () => {
    const c = client({ data: [{ id: "1" }], paging: {} });
    await expect(paginate(c as never, { ...base, maxPages: 1, onTruncate: "throw" })).resolves.toEqual([{ id: "1" }]);
  });
});
