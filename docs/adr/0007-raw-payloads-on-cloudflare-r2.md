# Raw Payload lưu trên Cloudflare R2, dev dùng Floci

Mọi Raw Payload được nén và lưu ở Cloudflare R2 thay vì S3/MinIO như blueprint; môi trường dev giả lập R2 bằng Floci. R2
tương thích S3 API nên dùng chung client S3. Toàn bộ cấu hình mang tiền tố `R2_` (`R2_ENDPOINT`, `R2_ACCOUNT_ID`,
`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_RAW`) để chuyển môi trường chỉ cần đổi giá trị.
