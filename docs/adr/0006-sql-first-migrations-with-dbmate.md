# Schema do file SQL quản lý (dbmate), không do ORM

Ads Management dùng Prisma, nhưng ở AdIntel cả TypeScript và Rust cùng đọc/ghi Postgres và schema cần partition theo
Reporting Date, BRIN, covering index, upsert có điều kiện. Vì vậy schema được viết bằng SQL thuần, quản lý bởi dbmate
(không phụ thuộc ngôn ngữ); TypeScript truy vấn qua Kysely, Rust qua sqlx. Không ORM nào được phép sinh hoặc sửa schema.
