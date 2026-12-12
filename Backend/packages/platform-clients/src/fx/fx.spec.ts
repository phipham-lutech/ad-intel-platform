import { FxSourceError } from "./errors";
import { OpenErApiClient } from "./open-er-api";
import { VietcombankClient } from "./vietcombank";

type FetchMock = jest.Mock<Promise<Response>, [string, (RequestInit | undefined)?]>;

function respond(make: () => Response): FetchMock {
  return jest.fn<Promise<Response>, [string, (RequestInit | undefined)?]>(() => Promise.resolve(make()));
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("phải bị từ chối");
}

function vcb(data: unknown): unknown {
  return { Count: 3, Date: "2026-12-13T00:00:00", UpdatedDate: "2026-12-13T08:30:12+07:00", Data: data };
}

const VCB_OK = vcb([
  { currencyName: "US DOLLAR", currencyCode: "USD", cash: "26,100.00", transfer: "26,130.00", sell: "26,170.00" },
  { currencyName: "EURO", currencyCode: "EUR", cash: "29,000.00", transfer: "29,300.00", sell: "30,500.00" },
  { currencyName: "KUWAITI DINAR", currencyCode: "KWD", cash: "-", transfer: "-", sell: "-" },
]);

describe("VietcombankClient", () => {
  it("lấy tỷ giá BÁN, VND→USD = 1 / bán USD, trả chuỗi thập phân", async () => {
    const fetchMock = respond(() => json(VCB_OK));
    const quote = await new VietcombankClient({ fetch: fetchMock }).fetchRateToUsd("VND", "2026-12-13");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://www.vietcombank.com.vn/api/exchangerates?date=2026-12-13");
    expect(quote).toEqual({
      source: "vietcombank",
      basis: "sell",
      currency: "VND",
      units_per_usd: "26170.00",
      rate_to_usd: "0.00003821169277799",
      as_of: "2026-12-13T08:30:12+07:00",
    });
  });

  it("ngoại tệ khác: rate_to_usd = bán(cur) / bán(USD), units_per_usd = bán(USD) / bán(cur)", async () => {
    const client = new VietcombankClient({ fetch: respond(() => json(VCB_OK)) });
    const eur = await client.fetchRateToUsd("EUR", "2026-12-13");
    expect(eur.rate_to_usd).toBe("1.165456629728696981");
    expect(eur.units_per_usd).toBe("0.858032786885245902");
    const usd = await client.fetchRateToUsd("USD", "2026-12-13");
    expect(usd.rate_to_usd).toBe("1");
    expect(usd.units_per_usd).toBe("1");
  });

  it("bảng trả về khác ngày yêu cầu ⇒ FX_SOURCE_INVALID, không lặng lẽ dùng tỷ giá ngày khác", async () => {
    const client = new VietcombankClient({
      fetch: respond(() => json({ ...(VCB_OK as object), Date: "2026-12-14T00:00:00" })),
    });
    const error = await rejection(client.fetchRateToUsd("VND", "2026-12-13"));
    expect(error).toBeInstanceOf(FxSourceError);
    expect(error).toMatchObject({ reason: "FX_SOURCE_INVALID" });
  });

  it("bảng không có trường Date thì vẫn nhận", async () => {
    const withoutDate = { ...(VCB_OK as Record<string, unknown>) };
    delete withoutDate.Date;
    const quote = await new VietcombankClient({ fetch: respond(() => json(withoutDate)) }).fetchRateToUsd(
      "VND",
      "2026-12-13",
    );
    expect(quote.units_per_usd).toBe("26170.00");
  });

  it("tiền không có trong bảng hoặc bán là '-' ⇒ FX_CURRENCY_NOT_LISTED", async () => {
    const client = new VietcombankClient({ fetch: respond(() => json(VCB_OK)) });
    for (const currency of ["KWD", "THB"]) {
      const error = await rejection(client.fetchRateToUsd(currency, "2026-12-13"));
      expect(error).toBeInstanceOf(FxSourceError);
      expect(error).toMatchObject({ reason: "FX_CURRENCY_NOT_LISTED" });
    }
  });

  it.each([
    ["Data không phải mảng", { Data: "x" }],
    ["thiếu Data", {}],
    ["body null", null],
    ["Data rỗng", vcb([])],
    ["thiếu dòng USD", vcb([{ currencyCode: "EUR", sell: "30,500.00" }])],
    ["bán USD không phải số", vcb([{ currencyCode: "USD", sell: "abc" }])],
    ["bán USD bằng 0", vcb([{ currencyCode: "USD", sell: "0" }])],
    ["bán USD là '-'", vcb([{ currencyCode: "USD", sell: "-" }])],
    ["bán USD âm", vcb([{ currencyCode: "USD", sell: "-26170" }])],
    ["bán USD vô lý", vcb([{ currencyCode: "USD", sell: "261" }])],
    [
      "bán ngoại tệ khác dạng rác",
      vcb([
        { currencyCode: "USD", sell: "26,170.00" },
        { currencyCode: "EUR", sell: "12x" },
      ]),
    ],
    ["thiếu trường sell", vcb([{ currencyCode: "USD", transfer: "26,130.00" }])],
  ])("lỗi định dạng (%s) ⇒ FX_SOURCE_INVALID, không trả số", async (_name, body) => {
    const client = new VietcombankClient({ fetch: respond(() => json(body)) });
    const error = await rejection(client.fetchRateToUsd("VND", "2026-12-13"));
    expect(error).toBeInstanceOf(FxSourceError);
    expect(error).toMatchObject({ reason: "FX_SOURCE_INVALID", code: "UPSTREAM" });
  });

  it("body không phải JSON ⇒ FX_SOURCE_INVALID", async () => {
    const client = new VietcombankClient({ fetch: respond(() => new Response("<html>", { status: 200 })) });
    expect(await rejection(client.fetchRateToUsd("VND", "2026-12-13"))).toMatchObject({ reason: "FX_SOURCE_INVALID" });
  });

  it("HTTP lỗi hoặc mạng đứt ⇒ FX_SOURCE_UNAVAILABLE", async () => {
    const http = new VietcombankClient({ fetch: respond(() => json({}, 503)) });
    expect(await rejection(http.fetchRateToUsd("VND", "2026-12-13"))).toMatchObject({
      reason: "FX_SOURCE_UNAVAILABLE",
    });
    const net = new VietcombankClient({ fetch: jest.fn(() => Promise.reject(new TypeError("boom"))) });
    expect(await rejection(net.fetchRateToUsd("VND", "2026-12-13"))).toMatchObject({ reason: "FX_SOURCE_UNAVAILABLE" });
  });

  it("ngày sai dạng bị từ chối trước khi gọi mạng", async () => {
    const fetchMock = respond(() => json(VCB_OK));
    await expect(new VietcombankClient({ fetch: fetchMock }).fetchRateToUsd("VND", "13/12/2026")).rejects.toThrow(
      RangeError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

const ER_OK = {
  result: "success",
  base_code: "USD",
  time_last_update_unix: 1_796_000_000,
  time_last_update_utc: "Sat, 13 Dec 2026 00:00:01 +0000",
  rates: { USD: 1, VND: 26_150.5, EUR: 0.86 },
};

describe("OpenErApiClient", () => {
  it("units_per_usd = rates[currency] nguyên văn, rate_to_usd = 1 / rates[currency]", async () => {
    const fetchMock = respond(() => json(ER_OK));
    const quote = await new OpenErApiClient({ fetch: fetchMock }).fetchRateToUsd("VND");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://open.er-api.com/v6/latest/USD");
    expect(quote).toMatchObject({ source: "open_er_api", basis: "mid", currency: "VND" });
    expect(quote.units_per_usd).toBe("26150.5");
    expect(quote.rate_to_usd).toBe("0.000038240186612111");
  });

  it("USD ⇒ 1", async () => {
    const quote = await new OpenErApiClient({ fetch: respond(() => json(ER_OK)) }).fetchRateToUsd("USD");
    expect(quote.rate_to_usd).toBe("1");
    expect(quote.units_per_usd).toBe("1");
  });

  it("tiền không có trong bảng ⇒ FX_CURRENCY_NOT_LISTED", async () => {
    const error = await rejection(new OpenErApiClient({ fetch: respond(() => json(ER_OK)) }).fetchRateToUsd("XXX"));
    expect(error).toMatchObject({ reason: "FX_CURRENCY_NOT_LISTED" });
  });

  it.each([
    ["result không phải success", { ...ER_OK, result: "error" }],
    ["base không phải USD", { ...ER_OK, base_code: "EUR" }],
    ["thiếu rates", { result: "success", base_code: "USD" }],
    ["rate không phải số", { ...ER_OK, rates: { VND: "abc" } }],
    ["rate âm", { ...ER_OK, rates: { VND: -1 } }],
    ["rate bằng 0", { ...ER_OK, rates: { VND: 0 } }],
  ])("lỗi định dạng (%s) ⇒ FX_SOURCE_INVALID", async (_name, body) => {
    const error = await rejection(new OpenErApiClient({ fetch: respond(() => json(body)) }).fetchRateToUsd("VND"));
    expect(error).toMatchObject({ reason: "FX_SOURCE_INVALID" });
  });

  it("HTTP lỗi ⇒ FX_SOURCE_UNAVAILABLE", async () => {
    const error = await rejection(new OpenErApiClient({ fetch: respond(() => json({}, 500)) }).fetchRateToUsd("VND"));
    expect(error).toMatchObject({ reason: "FX_SOURCE_UNAVAILABLE" });
  });
});
