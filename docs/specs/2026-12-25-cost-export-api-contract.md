# Cost Export API: hướng dẫn đấu nối

API trả **chi phí quảng cáo theo ngày** của một app, tách theo từng nền tảng (Google Ads, Meta Ads, TikTok) và từng loại
tiền. Đơn vị đấu nối gọi API theo lịch của mình; hệ thống không tự đẩy dữ liệu.

## 1. Cần có trước khi gọi

Bên cung cấp gửi cho bạn:

| Thông tin        | Dùng để                                                      |
| ---------------- | ------------------------------------------------------------ |
| `BASE_URL`       | Địa chỉ gốc của API, dạng `https://...`                      |
| `API_KEY`        | Định danh đơn vị gọi, gửi trong header                       |
| `SIGNING_SECRET` | Khoá bí mật để ký request. **Không bao giờ gửi kèm request** |

Bạn gửi lại cho bên cung cấp:

- **IP tĩnh** của server sẽ gọi API. IP không đăng ký sẽ bị từ chối.
- **Danh sách app** cần lấy chi phí: package name (Android) hoặc số App Store (iOS).

Chỉ gọi API từ server. Không đặt `API_KEY` và `SIGNING_SECRET` trong app mobile hoặc trang web.

## 2. Request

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

### Header

| Header        | Giá trị                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------- |
| `X-Api-Key`   | `API_KEY` được cấp                                                                       |
| `X-Timestamp` | Thời điểm gọi, Unix time tính bằng **giây**. Lệch quá 5 phút so với server sẽ bị từ chối |
| `X-Signature` | Chữ ký của request, cách tạo ở mục 3                                                     |

## 3. Cách ký request

Chữ ký chứng minh request do bạn gửi và không bị sửa trên đường đi. Mỗi request phải ký lại.

**Bước 1.** Sắp xếp các cặp `key=value` của query theo thứ tự bảng chữ cái, nối bằng `&`. Dùng đúng chuỗi có trên URL,
kể cả phần đã URL-encode.

**Bước 2.** Ghép 4 dòng, ngăn bằng ký tự xuống dòng `\n`, không có xuống dòng ở cuối:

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

async function getDailyCost(params) {
  const path = "/api/export/cost/daily";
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

getDailyCost({ package_id: "com.example.app", from: "2026-12-01", to: "2026-12-07" }).then(console.log);
```

## 4. Response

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

- `status`: `ok` là không có vấn đề nào được phát hiện; `warning` là có ít nhất một cảnh báo. Cả hai đều trả `200` và có `data`.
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

## 5. Lỗi

Khi lỗi, response có `code`, và có thể có `params` để giải thích thêm:

```json
{ "code": "NETWORK_INVALID", "params": { "value": "facebook" } }
```

| HTTP | `code`                 | Nguyên nhân và cách xử lý                                              |
| ---- | ---------------------- | ---------------------------------------------------------------------- |
| 400  | `PACKAGE_ID_REQUIRED`  | Thiếu `package_id`                                                     |
| 400  | `NETWORK_INVALID`      | `network` sai giá trị                                                  |
| 400  | `OS_INVALID`           | `os` không phải `android` hoặc `ios`                                   |
| 400  | `EXPORT_RANGE_INVALID` | Ngày sai định dạng, `from` sau `to`, hoặc quá 92 ngày                  |
| 401  | `UNAUTHENTICATED`      | Thiếu `X-Api-Key`, key sai hoặc đã bị thu hồi                          |
| 401  | `TIMESTAMP_INVALID`    | `X-Timestamp` thiếu, sai hoặc lệch quá 5 phút. Kiểm tra đồng hồ server |
| 401  | `SIGNATURE_INVALID`    | Chữ ký thiếu hoặc sai. So lại với mục 3                                |
| 403  | `IP_NOT_ALLOWED`       | IP gọi chưa được đăng ký                                               |
| 403  | `PACKAGE_ID_FORBIDDEN` | App không tồn tại hoặc chưa được cấp quyền cho bạn                     |
| 409  | `PACKAGE_ID_AMBIGUOUS` | App Android và iOS trùng `package_id`. Gọi lại kèm `os`                |
| 500  | `INTERNAL_ERROR`       | Lỗi phía server. Thử lại sau, báo bên cung cấp nếu vẫn lỗi             |

Lỗi 4xx phải sửa request rồi mới gọi lại; gọi lại y nguyên sẽ vẫn lỗi.

## 6. Khuyến nghị khi đồng bộ

- **Số của ngày cũ có thể thay đổi**, vì nền tảng quảng cáo còn điều chỉnh. Mỗi ngày nên lấy lại cả 30 ngày gần nhất.
- **Ghi đè, không cộng dồn.** Mỗi lần lấy, thay toàn bộ dữ liệu cũ của app đó trong khoảng ngày và nền tảng vừa hỏi.
- **Số hôm nay chưa đủ ngày**, thường cập nhật khoảng 15 phút một lần, nên không cần gọi dày hơn.
- **Lưu cả `status` và `warnings`** để biết khoảng ngày nào cần lấy lại.
