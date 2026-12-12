# Typography Foundation

Replace these defaults with the product's chosen font and scale.

## Principles
- Use a small, deliberate type scale.
- Use weight and size to create hierarchy; avoid using many unrelated font sizes.
- Body text should remain comfortable at normal viewing distance.
- Use tabular numerals for financial, metric, and aligned numeric data where supported.
- Keep line length appropriate to content type.
- Do not use low-contrast muted text for essential information.

## Starter scale (guidance, not mandate)

| Role | Suggested size | Suggested line height | Typical use |
|---|---:|---:|---|
| Display | 32–40px | 1.15 | Rare marketing/overview use |
| H1 | 26–32px | 1.2 | Page title |
| H2 | 20–24px | 1.3 | Major section |
| H3 | 16–18px | 1.35 | Subsection |
| Body | 14–16px | 1.5 | Main content |
| Small | 12–13px | 1.4 | Metadata, helper text |
| Label | 12–14px | 1.3 | Form/control labels |

## Project decisions
- Font family: Be Vietnam Pro (Google Fonts) cho toàn bộ UI; fallback `system-ui, sans-serif`. Chọn vì hỗ trợ dấu
  tiếng Việt chuẩn. Monospace (ID, mã) dùng `ui-monospace`.
- Scale dùng trong sản phẩm (không thêm cỡ khác):

| Token | Size / line-height / weight | Dùng |
|---|---|---|
| `text-page` | 20 / 28 / 600 | Tiêu đề trang |
| `text-section` | 15 / 22 / 600 | Tiêu đề panel |
| `text-kpi` | 24 / 32 / 600 | Số KPI |
| `text-body` | 14 / 20 / 400 | Nội dung chung, form |
| `text-table` | 13 / 18 / 400 (số 500) | Ô bảng |
| `text-label` | 12 / 16 / 500 | Nhãn KPI, header bảng, badge |
| `text-caption` | 11 / 14 / 400 | Dòng so sánh, chú thích trục |

- Weight dùng: 400, 500, 600. Không dùng 700+ trừ logo chữ.
- Header bảng: 12/500, không viết hoa toàn bộ (tiếng Việt có dấu viết hoa khó đọc).
- Numeric font behavior: `font-variant-numeric: tabular-nums` cho mọi cột số/KPI; kiểm tra Be Vietnam Pro hỗ trợ `tnum`
  khi làm prototype, nếu không thì cột số dùng font fallback có tabular figures.
