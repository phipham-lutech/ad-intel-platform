# Campaign list: Evaluation per App, Opportunity score, single-table layout

Ngày: 2026-12-17. Bổ sung cho mục 7.3–7.5 của `2026-12-13-adintel-mvp-design.md`.

## Vấn đề

Trang Campaigns hiện có cột Label, Score và Gates đều trống. Nguyên nhân gốc: job Evaluation bỏ qua mọi App không có
Formula Version `active` (`SkipReason::NoActiveFormula`), và dev DB có 8 App nhưng 0 Formula Version, 0 Evaluation. Giao
diện cũng dùng Tabs theo Label thay vì một bảng với bộ lọc đầy đủ, và các cột lệch nhau.

## Quyết định

1. **Mỗi App (store_id) và OS có một Formula Version riêng, tự cấp.** Khi job Evaluation gặp App+OS chưa có Formula
   Version active và App đã có monetization, nó tạo và kích hoạt một version hệ thống (`created_by` NULL). Người dùng
   vẫn đổi bằng Settings → Formula (tạo version mới, thay thế version tự cấp). Không đụng version đã có.
2. **Trọng số theo mô hình monetization** (tổng = 1):

   | monetization | rev  | acq  | conv | ret  | stab | trust |
   | ------------ | ---- | ---- | ---- | ---- | ---- | ----- |
   | iaa          | 0.40 | 0.25 | 0.10 | 0.10 | 0.10 | 0.05  |
   | hybrid       | 0.35 | 0.20 | 0.10 | 0.15 | 0.10 | 0.10  |
   | sub          | 0.30 | 0.15 | 0.15 | 0.25 | 0.10 | 0.05  |

3. **Ngưỡng Gate hiệu chỉnh theo quy mô của chính App** (không dùng một số cố định cho mọi App):
   - Mẫu hiệu chỉnh là các Campaign đã chạy đủ ngày của Gate G1 (App+OS, trong lookback). Dưới 5 Campaign như vậy thì lấy
     mọi Campaign có Spend; dưới 5 nữa thì dùng mặc định spec (2,500 / 400).
   - `winner_min_spend_usd` = trung vị Spend lũy kế của mẫu, kẹp 50–2,500.
   - `winner_min_installs` = trung vị Attributed Install của mẫu, kẹp 25–400.
   - Lý do chọn mẫu "đã chạy đủ ngày": trên dữ liệu dev, trung vị của mọi Campaign chỉ là 10–50 USD vì đuôi dài các
     Campaign test, nên Gate Spend mất tác dụng. Sàn 200/50 ban đầu cũng quá cao cho App chi 30 USD/tháng.
   - Ngày chạy, Coverage, Data Trust, Good Time Ratio, `good_score` giữ mặc định spec 7.5 (ngày chạy 10 cho iOS hoặc
     sub).
4. **Opportunity** (điểm cơ hội, 0–100): mức đáng đẩy thêm ngân sách. Chỉ có khi Evaluation có Score.

   ```
   Opportunity = 0.50 × Score + 0.30 × Headroom + 0.20 × Momentum
   Headroom    = 100 − percent rank của Spend cửa sổ trong Peer Group   (chi ít hơn nhóm → còn nhiều dư địa)
   Momentum    = 100 × (số ngày trong 3 ngày gần nhất có ROAS không giảm so với ngày trước) / 3;  fatigued → 0
   ```

   Lưu ở `evaluations.opportunity numeric(5,2)` NULL được. Cùng Peer Group với Score.

5. **Giao diện**: bỏ Tabs; một bảng và một thanh bộ lọc đầy đủ phía trên (tìm kiếm, Label, App, OS, Platform, khoảng ngày,
   nút xoá bộ lọc, đếm kết quả). Cột: Campaign | Nền tảng | Spend | CPI | ROAS D7 | Score | Opportunity | Gates | Label.
   Cột số căn phải; hai mép bảng cách 12px, phần trống chia đều thành khoảng giữa các cột (quy tắc chung của
   `DataTable`), tên Campaign tối đa 480px và cắt chữ khi hẹp. Label hiển thị viết hoa chữ cái đầu. Khoảng ngày chọn preset hoặc Từ/Đến (tối đa 92 ngày,
   `from`/`to` trên URL). Phân trang chọn 15/25/50/100 dòng (`size` trên URL), có nút về trang đầu.

## Hợp đồng API (giữ ổn định cho hai bên làm song song)

- `CampaignRow.opportunity`: `string | null` (số thập phân 0–100, cùng dạng với `score`).
- `CampaignSort` thêm `opportunity`.
- Bộ lọc `label` giữ nguyên (một Label hoặc không lọc).
