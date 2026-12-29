# Role có Cấp, System Admin là Role khóa cứng, và Leader quản lý theo Nhóm

Trạng thái: Accepted (2026-12-29). Thay phần "Super Admin là cờ trên User" của
[ADR 0018](0018-super-admin-flag-and-crud-iam-permissions.md); phần quyền CRUD và xóa mềm giữ nguyên. Chi tiết ở
[spec Role và Nhóm](../specs/2026-12-29-role-levels-and-teams.md).

Tổ chức có bốn bậc: System Admin, Branch Admin, Leader, Operator. Permission chỉ nói được "làm được việc gì", không nói
được "trên ai", nên Leader có `users.update` sẽ sửa được mọi User. Vì vậy mỗi Role có thêm một **Cấp** (`system`,
`branch`, `leader`, `member`) quyết định phạm vi người mà User quản lý được. Leader chỉ quản lý thành viên của các Nhóm
mình dẫn dắt; một Nhóm có nhiều Leader.

System Admin trở thành Role duy nhất có Cấp `system`. ADR 0018 bỏ phương án này vì Role sửa được trong UI và ai gán được
Role cũng tạo được Super Admin. Hai lý do đó không còn: Role này không sửa, không xóa được, quyền vẫn tính thẳng từ
catalog trong code, và chỉ System Admin gán hoặc gỡ được nó. Bỏ cờ thì mỗi User chỉ còn một chỗ nói họ là ai.

## Phương án đã bỏ

- **Giữ cờ Super Admin cạnh bốn Role**: một người có thể vừa là Super Admin vừa mang Role Operator, đúng thứ gây khó hiểu.
- **Nhận biết Leader bằng mã Role**: Role tùy chỉnh sẽ không bao giờ là Leader được, và mã Role lọt vào luật phân quyền.
- **Gán thẳng Operator cho từng Leader, không có Nhóm**: nhiều Leader cùng quản lý một tập Operator thì phải nhập lặp và
  dễ lệch nhau.
- **Branch là một thực thể có dữ liệu riêng**: chưa có yêu cầu nào tách dữ liệu theo chi nhánh; App Scope đã lo phần đó.

## Hệ quả

- Data Health chỉ còn thuộc System Admin theo mặc định. Operator từng có nhóm quyền này; nếu giữ, Branch Admin sẽ không
  tạo được Operator vì không ai cấp được quyền mình không có.
- User có `users.view` qua Permission Override mà Role ở Cấp `member` thì không thấy ai.
- Thêm quyền mới vào catalog vẫn đến ngay với System Admin, còn ba Role kia phải có migration.
