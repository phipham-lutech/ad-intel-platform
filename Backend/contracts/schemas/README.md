# Contract schemas v1

JSON Schema (draft 2020-12) là nguồn sự thật cho dữ liệu đi giữa TypeScript và Rust (ADR 0001, spec §8.3). Từ đây sinh
Zod vào `packages/contracts-ts/src/generated/` và serde vào `crates/contracts/src/generated/`. Không sửa tay file sinh.

```bash
pnpm contracts:gen     # sinh lại TS + Rust sau khi sửa schema
pnpm contracts:check   # CI: thất bại nếu file sinh lệch schema hoặc Rust sinh ra chưa qua rustfmt
```

## Danh sách

| File                                | Dùng cho                                                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `common.v1`                         | Kiểu dùng chung: Uuid, CalendarDate, Timestamp, Money, Decimal, Percent, …                                                              |
| `ingest-raw.v1`                     | Message Redis Stream `ingest.raw` (workers → data-core)                                                                                 |
| `events.v1`                         | Redis Stream `events`: cohort.batch.completed, fx.updated, spend.revised, mapping.changed, anomaly.released, evaluation.daily-completed |
| `evidence-pack.v1`                  | `POST /internal/evidence-pack` (data-core → api, đầu vào LLM)                                                                           |
| `llm-recommendation-output.v1`      | Output LLM purpose `EVALUATION_EXPLAIN`                                                                                                 |
| `llm-insight-output.v1`             | Output LLM purpose `INSIGHT_DRAFT`                                                                                                      |
| `llm-creative-attributes-output.v1` | Output LLM purpose `CREATIVE_ATTRIBUTES`                                                                                                |
| `llm-creative-attributes-output.v2` | Output LLM purpose `CREATIVE_ATTRIBUTES` từ prompt `attrs-v2` (thêm `summary_vi`)                                                       |
| `llm-creative-attributes-output.v3` | Output LLM purpose `CREATIVE_ATTRIBUTES` từ prompt `attrs-v3` / `attrs-v3-thumbnail` (thêm `evidence`)                                  |
| `analytics-*.v1`                    | `/internal/analytics/*`: overview, campaign-list, campaign-detail, creative-list, cohort-curve (query + response)                       |
| `enrichment-creatives.v1`           | Ads Management `GET /internal/v1/creatives`                                                                                             |

## Quy ước

- **Tiền** (`*_usd`, `spend*`, `*_rev`, FX Rate) là chuỗi decimal (`Money`, `Rate`, `Decimal`), không bao giờ là số JSON.
  Chỉ số dẫn xuất (CPI, ROAS, IPM…) cũng là `Decimal`. Test `money.spec.ts` chặn số JSON ở mọi nơi trừ `Confidence`.
- **Pending vs Zero**: Pending là `null`, Zero là `"0"` (tiền) hoặc `0` (count). Chỉ số có mẫu số 0 cũng là `null`.
- Mọi field đều `required`; giá trị vắng biểu diễn bằng `null`. Mọi object đặt `additionalProperties: false`.
- Chỉ dùng tập keyword mà codegen hiểu (`type`, `properties`, `required`, `enum`, `const`, `pattern` trên `$defs` có tên,
  `minLength`/`maxLength`, `minimum`/`maximum`, `minItems`/`maxItems`, `$ref`, `anyOf` dạng `[X, {type: null}]`,
  `oneOf` phân biệt bằng `type`). Keyword khác (ví dụ `format`) làm codegen báo lỗi để TS và Rust không lệch nhau.
- Regex phải neo `^…$`, không dùng `\d \w \s \b`, lookaround hay backreference (JS và Rust hiểu khác nhau).
- Đổi không tương thích → file mới `*.v2.schema.json`; v1 giữ nguyên tới khi mọi bên chuyển xong.

## Ví dụ

`examples/<module>/<Type>.examples.json` gồm `valid` (tài liệu đầy đủ) và `invalid` (JSON Patch áp lên một ví dụ
`valid`). Mỗi kiểu gốc cần ≥ 1 ví dụ mỗi loại. Cùng một bộ ví dụ chạy qua Ajv + Zod (`pnpm --filter @adintel/contracts
test`) và serde (`cargo test -p contracts`); ví dụ invalid phải bị từ chối đúng tại đường dẫn đã patch ở cả hai phía.
