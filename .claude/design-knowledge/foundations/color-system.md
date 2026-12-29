# Color System

## Use semantic roles
Define colors by purpose rather than scattering raw hex values:
- `--background`
- `--foreground`
- `--surface`
- `--surface-muted`
- `--foreground-muted`
- `--border`
- `--primary`
- `--primary-foreground`
- `--secondary`
- `--destructive`
- `--success`
- `--warning`
- `--focus-ring`

## Rules
- Color must not be the only way to communicate state.
- Verify text and control contrast.
- Use status colors consistently.
- Avoid using the primary brand color for every element.
- Keep neutral surfaces calm; reserve strong color for actions, status, and meaningful emphasis.
- Support light/dark themes only when required, and verify both independently.

## Project decisions (2026-12-29) — khối của logo

Đang dùng. Nguồn giá trị là `Frontend/src/styles/tokens.css`. Token không nhắc ở đây giữ giá trị của các mục dưới.
`--menu-*`, `--brand-deep` và `--on-brand-*` đã bỏ.

| Token | Giá trị | Contrast |
|---|---|---|
| `--background` / `--background-hover` | `#E4EDFF` / `#D3E0FF` | — |
| `--surface` / `--wash` / `--surface-muted` | `#FFFFFF` / `#F4F7FF` / `#EDF2FF` | — |
| `--border` / `--border-strong` / `--border-hover` | `#E3E9F7` / `#C8D3EC` / `#A9B9E0` | — |
| `--foreground` | `#101A3A` | 14.5:1 trên background |
| `--foreground-nav` | `#33405F` | 8.8:1 trên background, 7.8:1 khi hover |
| `--foreground-muted` | `#56627F` | 6.1:1 trên surface, 5.7:1 trên wash, 5.2:1 trên background |
| `--foreground-subtle` | `#6B7690` | 4.5:1 trên surface, 4.2:1 trên wash. Chỉ cho placeholder và icon phụ |
| `--primary` / `--primary-hover` | `#2547E8` / `#1D3BC7` | 6.7:1 / 8.4:1 chữ trắng |
| `--primary-soft` / `--primary-soft-fg` | `#E3EBFF` / `#1B338F` | 9.2:1 |
| `--sun` / `--coral` / `--mint` / `--pink` | `#FFC83D` / `#FF7A68` / `#3DD6A3` / `#FF9CCB` | chữ `--foreground` trên nền: 11.0 / 6.7 / 9.2 / 8.8:1 |
| `--mark-off` / `--mark-idle` | `#D5DFF5` / `#C3CEE6` | Khối chưa đạt, không làm chữ |
| `--success` trên `--success-soft` | `#11743A` / `#DCF6E6` | 5.1:1 |
| `--warning` trên `--warning-soft` | `#8F4205` / `#FFF0CC` | 6.3:1 |
| `--destructive` trên `--destructive-soft` | `#B42318` / `#FFE4DF` | 5.5:1 |
| `--radius-sheet` / `panel` / `control` / `badge` / `block` | `20` / `14` / `10` / `7` / `3px` | — |

- Xanh `--primary` chỉ cho hành động và mục đang chọn. Bốn màu nhấn chỉ làm nền cho avatar, Label và trạng thái, không
  làm màu chữ.
- Label là chữ `--foreground` cạnh khối màu: Winner `--mint`, Candidate `--logo-mid`, Learning `--mark-idle`, Fatigued
  `--sun`, Underperform `--coral`.

## Project decisions (2026-12-14) — đồng bộ với ads-management

Đã được thay bởi mục 2026-12-29; giữ lại để tra lịch sử.

Bảng màu sáng và bo góc theo `ads-management` (`Frontend/src/styles/globals.css`) để hai sản phẩm LUTECH nhìn là một
hệ. Logo giữ màu gốc qua `--logo-light/mid/deep` (`#74C4FC`, `#4A8CF3`, `#2F5DC4`), không theo token theme. Mục dưới
đây thay giá trị của bảng 2026-12-13; token không nhắc lại giữ nguyên.

| Token | Giá trị | Contrast |
|---|---|---|
| `--background` | `#F7F8FB` | — |
| `--surface-muted` | `#EEF1F8` | — |
| `--border` / `--border-strong` | `#DFE3EE` / `#C9D0E0` | — |
| `--foreground` | `#0F172A` | 16.8:1 trên background |
| `--foreground-muted` | `#55607A` | 6.3:1 trên surface, 5.6:1 trên surface-muted |
| `--primary` / `--primary-hover` | `#2547E8` / `#1D3BC7` | 6.7:1 / 8.4:1 chữ trắng |
| `--primary-soft` / `--primary-soft-fg` | `#E8EDFC` / `#1B338F` | 9.4:1 |
| `--focus-ring` | `#2547E8` | — |
| `--platform-meta` / `--platform-tiktok` | `#2563EB` / `#C026D3` | 5.2:1 / 4.7:1 trên surface |
| `--menu-*` (icon menu) | violet `#7C3AED`, sky `#0284C7`, pink `#DB2777`, emerald `#059669`, amber `#D97706`, slate `#64748B` | ≥ 3:1 trên surface (icon, không làm chữ) |
| `--radius-panel` / `--radius-control` | `12px` / `8px` | — |

## Project decisions (2026-12-13)

Màu gốc từ logo: `#2F5EC4` (đậm), `#4D8BF3` (vừa), `#77C3FC` (nhạt), nền logo `#F6F8FC`.

### Semantic tokens (light theme)

| Token | Giá trị | Dùng cho | Contrast |
|---|---|---|---|
| `--background` | `#F6F8FC` | Nền trang | — |
| `--surface` | `#FFFFFF` | Panel, bảng, sidebar | — |
| `--surface-muted` | `#EEF1F5` | Header bảng, hover dòng, ô input disabled | — |
| `--border` | `#E4E7EC` | Viền panel, divider | — |
| `--border-strong` | `#D0D5DD` | Viền input, checkbox | — |
| `--foreground` | `#111A2E` | Chữ chính, số KPI | 16.3:1 trên background |
| `--foreground-muted` | `#5B6678` | Nhãn, metadata | 5.8:1 trên surface, 5.1:1 trên surface-muted |
| `--foreground-subtle` | `#8A94A6` | Placeholder, icon phụ — **không dùng cho chữ quan trọng** | 3.1:1 |
| `--primary` | `#2F5EC4` | Nút chính, link, nav active, series chính | 6.0:1 trắng trên primary |
| `--primary-hover` | `#244BA0` | Hover nút chính | 8.1:1 |
| `--primary-soft` | `#E8EFFC` | Nền nav active, nền badge candidate | — |
| `--primary-soft-fg` | `#1E3F8A` | Chữ trên primary-soft | 8.5:1 |
| `--accent` | `#4D8BF3` | Series biểu đồ thứ 2, icon nhấn — không làm chữ nhỏ | 3.3:1 |
| `--accent-light` | `#77C3FC` | Fill biểu đồ/area — **không bao giờ làm chữ** | 1.9:1 |
| `--success` / `--success-soft` | `#11743A` / `#E7F6EC` | winner, tăng tốt | 5.2:1 |
| `--warning` / `--warning-soft` | `#A14A07` / `#FEF3E2` | fatigued, provisional, Gap | 5.5:1 |
| `--destructive` / `--destructive-soft` | `#B42318` / `#FDECEC` | underperform, lỗi, xóa | 5.8:1 |
| `--neutral-badge` / `--neutral-badge-fg` | `#EEF1F5` / `#475467` | learning, Pending | 6.8:1 |
| `--focus-ring` | `#2F5EC4` | Outline 2px offset 2px | — |

### Label (luôn có chữ, màu chỉ là tín hiệu phụ)

| Label | Nền / chữ |
|---|---|
| winner | success-soft / success |
| candidate | primary-soft / primary-soft-fg |
| learning | neutral-badge / neutral-badge-fg |
| fatigued | warning-soft / warning |
| underperform | destructive-soft / destructive |

### Biểu đồ

- Series chính `--primary`, series so sánh `--accent`, vùng fill `--accent-light` opacity 0.25.
- Phân theo Ad Platform: Meta `#2F5EC4`, Google `#0E9384`, TikTok `#7A5AF8` (kèm legend và tên; không dùng màu thương
  hiệu của nền tảng).
- Tăng/giảm trong KPI: success/destructive **kèm mũi tên**; với chỉ số "thấp là tốt" (CPI, CPM) đảo nghĩa màu.

### Theme
Chỉ light theme ở MVP. Dark mode chưa làm; token đặt tên semantic để thêm sau không đổi component.
