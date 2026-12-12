# Độ song song & rủi ro

## Số liệu DAG

| Chỉ số | Giá trị |
|---|---|
| Task (không tính epic) | 68 |
| Epic | 14 |
| Tổng điểm tương đối | 252 |
| Đường găng (phụ thuộc cứng, theo điểm) | 33: FND-005 → CTR-001 → CTR-002 → CORE-001 → CORE-004 → CORE-005 → CORE-007 |
| Độ song song lý thuyết (tổng / găng) | ≈ 7.6 |
| Số wave | 8 (W0–W7) |
| Wave rộng nhất | W2, W3: 12 task |

Điểm là ước lượng tương đối, chưa có dữ liệu năng lực đội, nên **không** quy ra ngày. Song song thực tế bị giới hạn bởi
`max_parallel_tasks` (5), băng thông review và việc chủ dự án cung cấp credential cho spike.

## Vì sao đường găng nằm ở data-core

Mọi số liệu dashboard đi qua Rust (ADR 0001). Chuỗi migration fact → consumer → writer → rollup → analytics HTTP là
tuần tự thật: mỗi bước cần dữ liệu thật do bước trước ghi. Những gì đã tách ra khỏi đường găng:

- Frontend bắt đầu từ W2 nhờ CTR-006 khai báo sẵn toàn bộ endpoint dạng stub; dùng MSW mock.
- API-001 chỉ phụ thuộc mềm vào CORE-007: proxy viết trên contract `analytics-*.v1` với data-core giả.
- AI-003 phụ thuộc mềm vào AI-002: verifier test bằng Evidence Pack fixture.
- Thư viện công thức CORE-006 thuần, chạy từ W1 song song với migration.
- Puller (ING-003..006) chỉ cần runtime + client, không cần data-core; test bằng fixture.

## Rủi ro

| # | Rủi ro | Ảnh hưởng | Giảm thiểu |
|---|---|---|---|
| R1 | **Máy dev chưa có Rust toolchain** (`cargo` không tìm thấy) | Chặn FND-003 và toàn bộ nhánh data-core | Chủ dự án cài rustup (stable) trước W0; CI dùng `dtolnay/rust-toolchain` |
| R2 | Spike cần credential thật Meta/Google/TikTok/Adjust | Puller và normalizer viết theo giả định sai | Spike ở W0; CON/ING/CORE chỉ phụ thuộc mềm để không chặn, nhưng review mapping sau spike |
| R3 | Adjust không có số liệu cấp creative khớp ad | Creative Evaluation chỉ chạy platform-only | Đã có chế độ platform-only trong spec; SPK-002 chốt sớm |
| R4 | Contract đổi sau W1 | Nhiều task làm lại | Khóa contract sau checkpoint W1, đổi phải qua review kiến trúc |
| R5 | Xung đột file sinh (openapi.yaml, lockfile) khi chạy song song | Merge conflict liên tục | Quy tắc "gen lại, không sửa tay" trong manifest |
| R6 | Meta async insights cấp ad theo giờ chậm ở ~4,500 campaign | Hot tier trễ SLA 30 phút | SPK-003 đo thực tế; nếu chậm, Hot tier lấy cấp campaign/giờ và ad/ngày |
| R7 | EXT-001 sửa repo khác | Phụ thuộc người duy trì ads-management | Chỉ là nguồn enrichment, phụ thuộc mềm; AdIntel chạy đủ khi thiếu |
| R8 | Eval set AI cần ≥30 Evaluation lịch sử | AI-003 chưa đo được chất lượng | Chạy eval sau khi backfill 90 ngày của 1 App; trước đó dùng ca tự dựng |
| R9 | Floci thiếu API S3 cần dùng | Dev không giả lập được R2 | Giả định ghi trong FND-005; fallback container S3-compatible khác chỉ cho dev |
| R10 | Vietcombank đổi định dạng/điều khoản | FX sai | SPK-004 + validate định dạng, lỗi thì Provisional, không ghi số sai |

## Điểm va chạm đã xử lý

- Migration: chỉ CTR-001..003 tạo file, mỗi task một dải timestamp.
- Permission catalog: IAM-003 ghi đủ catalog spec §11 một lần; task khác chỉ dùng.
- i18n Frontend: mỗi feature một namespace riêng `locales/vi/<feature>.json`.
- Frontend features: mỗi FE task sở hữu thư mục `src/features/<feature>/**` riêng; component dùng chung chỉ FE-001 sửa.
