# Cost Export API: hướng dẫn đấu nối

API trả **chi phí quảng cáo** của từng app trên Google Ads, Meta Ads và TikTok, giữ nguyên loại tiền gốc. Đơn vị đấu nối
gọi API theo lịch của mình; hệ thống không tự đẩy dữ liệu.

| API                          | Trả về                                           | Khi nào dùng                                    |
| ---------------------------- | ------------------------------------------------ | ----------------------------------------------- |
| `GET /api/export/cost/daily` | Chi phí **từng ngày**, kèm cảnh báo chất lượng   | Đồng bộ chi phí hằng ngày. **Nên dùng API này** |
| `GET /api/export/cost`       | Tổng chi phí **từng campaign** trong khoảng ngày | Cần xem chi tiết campaign                       |

Hai API dùng chung key, cách ký và cách báo lỗi. Tên tham số và tên nền tảng của chúng **khác nhau**, xem mục 2 và
mục 5.

_Cập nhật 29/12/2026: key đọc được mọi app, không cần đăng ký từng app; thêm API theo campaign; thêm Postman
collection._

## 1. Cần có trước khi gọi

Bên cung cấp gửi cho bạn:

| Thông tin             | Dùng để                                                                       |
| --------------------- | ----------------------------------------------------------------------------- |
| `BASE_URL`            | Địa chỉ gốc của API: `https://ads-analytics.lutech.vn`                        |
| `API_KEY`             | Định danh đơn vị gọi, gửi trong header                                        |
| `SIGNING_SECRET`      | Khoá bí mật để ký request. **Không bao giờ gửi kèm request**                  |
| Danh sách app         | `package_id` của các app. API không có đường lấy danh sách này                |
| Postman (2 file JSON) | Collection có sẵn phần ký và file environment, để gọi thử trước khi viết code |

Bạn gửi lại cho bên cung cấp **IP public** của server sẽ gọi API (có thể nhiều IP). IP chưa đăng ký sẽ bị từ chối. Chạy
`curl -4 https://ifconfig.me` trên server đó để biết IP.

Key đọc được **mọi app** trong hệ thống, kể cả app thêm sau này. Mỗi lần gọi lấy **một app**, nên muốn lấy hết thì gọi
lần lượt từng app.

Chỉ gọi API từ server. Không đặt `API_KEY` và `SIGNING_SECRET` trong app mobile hoặc trang web.

### Gọi thử bằng Postman

1. Import `ad-intel-cost-export.postman_collection.json` và `ad-intel-production.postman_environment.json`.
2. Chọn environment **Ad Intel - Production**, điền `api_key`, `signing_secret` và `package_id`.
3. Chạy request **Kiểm tra kết nối**. Collection tự ký từng request.

Postman gửi request từ máy đang mở nó, nên IP public của **máy đó** cũng phải được đăng ký, nếu không sẽ nhận
`IP_NOT_ALLOWED`.

## 2. API chi phí theo ngày: request

```
GET {BASE_URL}/api/export/cost/daily?package_id=com.example.app&from=2026-12-01&to=2026-12-07
```

### Tham số

| Tham số      | Bắt buộc | Ý nghĩa                                                                                                                                                |
| ------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `package_id` | có       | App cần lấy: package name (Android), số App Store hoặc bundle ID (iOS). Mỗi lần gọi một app                                                            |
| `from`, `to` | có       | Ngày đầu và ngày cuối, dạng `YYYY-MM-DD`, tính cả hai ngày, tối đa 92 ngày. Ngày tính theo giờ Việt Nam (UTC+7)                                        |
| `network`    | không    | `google-ads`, `meta-ads`, `tiktok-bussiness`. Nhiều giá trị thì ngăn bằng dấu phẩy. Không gửi tham số này là lấy tất cả; gửi `network=` rỗng sẽ bị lỗi |
| `os`         | không    | `android` hoặc `ios`. Chỉ cần khi app Android và app iOS trùng `package_id`                                                                            |

> `tiktok-bussiness` có hai chữ "s" ở giữa. Đây là giá trị đúng của API, hãy dùng nguyên như vậy.

### Header (dùng cho cả hai API)

| Header        | Giá trị                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------- |
| `X-Api-Key`   | `API_KEY` được cấp                                                                       |
| `X-Timestamp` | Thời điểm gọi, Unix time tính bằng **giây**. Lệch quá 5 phút so với server sẽ bị từ chối |
| `X-Signature` | Chữ ký của request, cách tạo ở mục 3                                                     |

## 3. Cách ký request

Chữ ký chứng minh request do bạn gửi và không bị sửa trên đường đi. Mỗi request phải ký lại. Hai API ký giống nhau, chỉ
khác đường dẫn ở dòng thứ hai.

**Bước 1.** Sắp xếp các cặp `key=value` của query theo thứ tự bảng chữ cái, nối bằng `&`. Dùng đúng chuỗi có trên URL,
kể cả phần đã URL-encode.

**Bước 2.** Ghép 4 dòng (method, đường dẫn, query đã sắp xếp, timestamp), ngăn bằng ký tự xuống dòng `\n`, không có
xuống dòng ở cuối:

```
GET
/api/export/cost/daily
from=2026-12-01&package_id=com.example.app&to=2026-12-07
1800000000
```

**Bước 3.** Tính HMAC-SHA256 của chuỗi trên với `SIGNING_SECRET`, ghi kết quả dạng hex chữ thường (64 ký tự).

Để kiểm tra code ký của bạn: với chuỗi trên và secret `test-signing-secret`, kết quả phải là

```
94cd92644dcf2d275c4eebfe20071ab60c7db3e6844e2660cec5e61cfbfa6904
```

### Code mẫu (Node.js 18 trở lên)

```js
const { createHmac } = require("node:crypto");

const { BASE_URL, API_KEY, SIGNING_SECRET } = process.env;

async function getCost(path, params) {
  const query = new URLSearchParams(params).toString().split("&").sort().join("&");
  const timestamp = String(Math.floor(Date.now() / 1000));
  const text = ["GET", path, query, timestamp].join("\n");
  const signature = createHmac("sha256", SIGNING_SECRET).update(text).digest("hex");

  const response = await fetch(`${BASE_URL}${path}?${query}`, {
    headers: { "X-Api-Key": API_KEY, "X-Timestamp": timestamp, "X-Signature": signature },
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(`${response.status} ${body.code}`);
  }
  return body;
}

getCost("/api/export/cost/daily", {
  package_id: "com.example.app",
  from: "2026-12-01",
  to: "2026-12-07",
}).then((body) => console.log(JSON.stringify(body, null, 2)));
```

### Code mẫu (Python 3, không cần cài thêm thư viện)

```python
import hashlib, hmac, json, os, time
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def get_cost(path, params):
    query = "&".join(sorted(urlencode(params).split("&")))
    timestamp = str(int(time.time()))
    text = "\n".join(["GET", path, query, timestamp])
    signature = hmac.new(os.environ["SIGNING_SECRET"].encode(), text.encode(), hashlib.sha256).hexdigest()
    headers = {"X-Api-Key": os.environ["API_KEY"], "X-Timestamp": timestamp, "X-Signature": signature}
    try:
        with urlopen(Request(f"{os.environ['BASE_URL']}{path}?{query}", headers=headers), timeout=60) as response:
            return json.load(response)
    except HTTPError as error:
        raise RuntimeError(f"{error.code} {error.read().decode()}") from error


print(get_cost("/api/export/cost/daily", {"package_id": "com.example.app", "from": "2026-12-01", "to": "2026-12-07"}))
```

### Gọi thử bằng `curl` trên server

```bash
export BASE_URL="https://ads-analytics.lutech.vn" API_KEY="..." SIGNING_SECRET="..."

P="/api/export/cost/daily"
Q="from=2026-12-01&package_id=com.example.app&to=2026-12-07" # các tham số phải theo thứ tự bảng chữ cái
T=$(date +%s)
S=$(printf 'GET\n%s\n%s\n%s' "$P" "$Q" "$T" | openssl dgst -sha256 -hmac "$SIGNING_SECRET" | awk '{print $NF}')
curl -sS "$BASE_URL$P?$Q" -H "X-Api-Key: $API_KEY" -H "X-Timestamp: $T" -H "X-Signature: $S"
```

## 4. API chi phí theo ngày: response

Thành công trả `200`:

```json
{
  "status": "warning",
  "freshness": [{ "network": "meta-ads", "synced_at": "2026-12-07T02:16:40Z" }],
  "warnings": [
    {
      "code": "DATA_STALE",
      "network": "meta-ads",
      "from": "2026-12-07",
      "to": "2026-12-07",
      "message": "The latest data has not arrived yet, so ad_spend may be too low."
    }
  ],
  "data": [
    {
      "package_id": "com.example.app",
      "os": "android",
      "package_name": "com.example.app",
      "bundle_id": null,
      "network": "meta-ads",
      "date": "2026-12-05",
      "ad_spend": "2.5",
      "currency": "USD"
    }
  ]
}
```

### `data`: số chi phí

Mỗi dòng là chi phí của **một ngày, một nền tảng, một loại tiền**.

| Trường         | Kiểu           | Ý nghĩa                                                         |
| -------------- | -------------- | --------------------------------------------------------------- |
| `package_id`   | string         | Package name (Android) hoặc số App Store (iOS)                  |
| `os`           | string         | `android` hoặc `ios`                                            |
| `package_name` | string \| null | Package name; `null` với app iOS                                |
| `bundle_id`    | string \| null | Bundle ID; `null` với app Android, hoặc app iOS chưa tra được   |
| `network`      | string         | Nền tảng quảng cáo                                              |
| `date`         | string         | Ngày phát sinh chi phí, theo giờ Việt Nam                       |
| `ad_spend`     | string         | Chi phí. Là chuỗi để không mất số lẻ, hãy đọc bằng kiểu decimal |
| `currency`     | string         | Loại tiền gốc của tài khoản quảng cáo, ví dụ `USD`, `VND`       |

- API **không quy đổi tiền**. Một ngày có cả USD và VND thì ra hai dòng; đừng cộng thẳng hai dòng này với nhau.
- Ngày không có chi phí có thể không có dòng nào.

### `status`, `freshness`, `warnings`: số đã đủ tin chưa

- `status`: `ok` là không có vấn đề nào được phát hiện; `warning` là có ít nhất một cảnh báo. Cả hai đều trả `200` và có
  `data`.
- `freshness`: lần cập nhật gần nhất của từng nền tảng (giờ UTC). `null` là có tài khoản chưa có dữ liệu.
- `warnings`: nền tảng nào, từ ngày nào đến ngày nào đang có vấn đề.

| `code`          | Nghĩa                                                                  | Nên làm                      |
| --------------- | ---------------------------------------------------------------------- | ---------------------------- |
| `DATA_STALE`    | Chưa có số mới nhất, chi phí có thể thấp hơn thực tế                   | Gọi lại sau                  |
| `DATA_MISSING`  | Thiếu dữ liệu của một số giờ, chi phí có thể thấp hoặc không có dòng   | Gọi lại sau                  |
| `DATA_MISMATCH` | Số đang lưu khác số của nền tảng, đang được sửa                        | Gọi lại sau                  |
| `DATA_HELD`     | Một số giờ đang chờ kiểm tra, chưa tính vào chi phí                    | Gọi lại sau                  |
| `DATA_SUSPECT`  | Chi phí tăng bất thường, chưa được xác nhận nhưng vẫn nằm trong `data` | Dùng thận trọng, gọi lại sau |
| `DATA_UNMAPPED` | Có chiến dịch chưa gán app, chi phí của app có thể thiếu               | Báo bên cung cấp nếu kéo dài |

## 5. API chi phí theo campaign

```
GET {BASE_URL}/api/export/cost?store_id=com.example.app&platform=meta,google&from=2026-12-01&to=2026-12-07
```

| Tham số      | Bắt buộc | Ý nghĩa                                                                  |
| ------------ | -------- | ------------------------------------------------------------------------ |
| `store_id`   | có       | Package name (Android) hoặc số App Store (iOS). **Không nhận bundle ID** |
| `platform`   | có       | `google`, `meta`, `tiktok`. Nhiều giá trị thì ngăn bằng dấu phẩy         |
| `from`, `to` | có       | Như API theo ngày                                                        |

Header và cách ký như mục 2 và mục 3. Thành công trả `200`:

```json
{
  "store_id": "com.example.app",
  "from": "2026-12-01",
  "to": "2026-12-07",
  "timezone": "Asia/Ho_Chi_Minh",
  "platform_filter": ["google", "meta"],
  "by_platform": [
    { "platform": "google", "campaigns": [] },
    {
      "platform": "meta",
      "campaigns": [
        {
          "campaign_id": "7d3f2a10-5b1c-4e8e-9a51-0c6f3f1f2b77",
          "name": "Example campaign",
          "currency": "USD",
          "cost": "12.5000"
        }
      ]
    }
  ],
  "data_as_of": "2026-12-07T02:16:40Z"
}
```

| Trường            | Kiểu           | Ý nghĩa                                                                             |
| ----------------- | -------------- | ----------------------------------------------------------------------------------- |
| `platform_filter` | string[]       | Các nền tảng đã hỏi                                                                 |
| `by_platform`     | object[]       | Mỗi nền tảng đã hỏi có một phần tử; `campaigns` rỗng là không có chi phí            |
| `campaign_id`     | string         | Mã campaign trong hệ thống này, **không phải** ID trên Google, Meta hay TikTok      |
| `name`            | string         | Tên campaign, có thể đổi theo thời gian                                             |
| `currency`        | string         | Loại tiền gốc. Một campaign có hai loại tiền thì ra hai dòng                        |
| `cost`            | string         | Tổng chi phí cả khoảng ngày, luôn có 4 số lẻ                                        |
| `data_as_of`      | string \| null | Thời điểm của số mới nhất trong kết quả (giờ UTC); `null` khi không có campaign nào |

- API này **không có** `status` và `warnings`. Muốn biết số đã đủ tin chưa thì xem API theo ngày.
- `store_id` sai hoặc không tồn tại vẫn trả `200` với `campaigns` rỗng, không báo lỗi. Hãy kiểm tra lại mã app nếu kết
  quả rỗng ngoài dự kiến.

## 6. Lỗi

Khi lỗi, response có `code`, và có thể có `params` để giải thích thêm:

```json
{ "code": "NETWORK_INVALID", "params": { "value": "facebook" } }
```

| HTTP | `code`                 | API      | Nguyên nhân và cách xử lý                                              |
| ---- | ---------------------- | -------- | ---------------------------------------------------------------------- |
| 400  | `PACKAGE_ID_REQUIRED`  | ngày     | Thiếu `package_id`                                                     |
| 400  | `NETWORK_INVALID`      | ngày     | `network` sai giá trị                                                  |
| 400  | `OS_INVALID`           | ngày     | `os` không phải `android` hoặc `ios`                                   |
| 400  | `STORE_ID_REQUIRED`    | campaign | Thiếu `store_id`                                                       |
| 400  | `PLATFORM_REQUIRED`    | campaign | Thiếu `platform`                                                       |
| 400  | `PLATFORM_INVALID`     | campaign | `platform` sai giá trị                                                 |
| 400  | `EXPORT_RANGE_INVALID` | cả hai   | Ngày sai định dạng, `from` sau `to`, hoặc quá 92 ngày                  |
| 401  | `UNAUTHENTICATED`      | cả hai   | Thiếu `X-Api-Key`, key sai hoặc đã được thay                           |
| 401  | `TIMESTAMP_INVALID`    | cả hai   | `X-Timestamp` thiếu, sai hoặc lệch quá 5 phút. Kiểm tra đồng hồ server |
| 401  | `SIGNATURE_INVALID`    | cả hai   | Chữ ký thiếu hoặc sai. So lại với mục 3                                |
| 403  | `IP_NOT_ALLOWED`       | cả hai   | IP gọi chưa được đăng ký                                               |
| 403  | `PACKAGE_ID_FORBIDDEN` | ngày     | Không có app này trong hệ thống. Kiểm tra lại `package_id`             |
| 409  | `PACKAGE_ID_AMBIGUOUS` | ngày     | App Android và iOS trùng `package_id`. Gọi lại kèm `os`                |
| 500  | `INTERNAL_ERROR`       | cả hai   | Lỗi phía server. Thử lại sau, báo bên cung cấp nếu vẫn lỗi             |

Server kiểm tra lần lượt: key, IP, timestamp, chữ ký, rồi mới đến tham số. Vì vậy khi đã nhận lỗi 400 nghĩa là key, IP
và chữ ký đều đúng. Khi server bảo trì, bạn có thể nhận `502` hoặc `504` không kèm JSON; hãy thử lại sau.

Lỗi 4xx phải sửa request rồi mới gọi lại; gọi lại y nguyên sẽ vẫn lỗi.

## 7. Khuyến nghị khi đồng bộ

- **Số của ngày cũ có thể thay đổi**, vì nền tảng quảng cáo còn điều chỉnh. Mỗi ngày nên lấy lại cả 30 ngày gần nhất.
- **Lấy nhiều app thì gọi lần lượt**, đừng gọi hàng trăm request cùng lúc. Một app lỗi thì ghi lại và đi tiếp.
- **Ghi đè, không cộng dồn.** Mỗi lần lấy, thay toàn bộ dữ liệu cũ của app đó trong khoảng ngày và nền tảng vừa hỏi.
- **Số hôm nay chưa đủ ngày**, thường cập nhật khoảng 15 phút một lần, nên không cần gọi dày hơn.
- **Lưu cả `status` và `warnings`** để biết khoảng ngày nào cần lấy lại.
