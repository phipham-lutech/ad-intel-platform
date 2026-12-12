# Ánh xạ sang OpenProject

`docs/backlog/tasks.json` là nguồn chuẩn. Công cụ import của chủ dự án đọc mảng `tasks` và tạo Work Package theo bảng
dưới. Import lặp lại phải cập nhật theo `id`, không tạo trùng.

| Trường canonical | OpenProject | Ghi chú |
|---|---|---|
| `id` | Custom field `Canonical ID` (text, unique) | Khóa để import lặp lại; không dùng ID số của OpenProject |
| `external_id` | — | Công cụ import ghi ngược ID Work Package vào đây (nếu muốn) |
| `type` | Type: epic → Epic, task/chore → Task, spike → Spike (hoặc Task + label), documentation → Task | Tạo type Spike nếu chưa có |
| `title` | Subject | |
| `objective` + `context` + `scope` + `acceptance_criteria` + `definition_of_done` | Description (Markdown) | Gộp thành các mục; tiêu chí chấp nhận dạng checklist |
| `parent_id` | Parent | Epic import trước |
| `dependencies[type=hard]` | Relation **follows** (task này follows task kia) | |
| `dependencies[type=soft]` | Relation **relates to** | Lý do đưa vào mô tả relation |
| `execution.priority` | Priority: critical → Immediate, high → High, medium → Normal, low → Low | |
| `execution.estimated_effort` | Story points | Điểm tương đối, không phải giờ |
| `execution.role` | Custom field `Role` (list) | |
| `execution.complexity` | Custom field `Complexity` (list) | |
| `module`, `labels` | Category = `module`; labels → custom field `Labels` (multi) | OpenProject không có tag gốc |
| `requirement_ids` | Custom field `Requirements` (text) | Truy vết về spec |
| `file_ownership` | Mô tả, mục "File sở hữu" | |
| `status` | Status: draft → New, ready → Ready (hoặc New), done → Closed | Map phần còn lại theo workflow đang dùng |
| Wave (tính từ DAG) | Custom field `Wave` hoặc Version `W0`…`W7` | Lấy từ `execution-waves.md` hoặc tính lại từ phụ thuộc cứng |

## Không ánh xạ

- `testing`, `risks`, `assumptions`, `integration_points`, `deliverables`: đưa vào Description, không có trường gốc.
- `deferred-issues.json`: import riêng thành type Bug, severity low → Priority Low, liên kết **relates to** `linked_task`.
- Model routing (`execution/manifest.example.yaml`) không đưa lên OpenProject.
