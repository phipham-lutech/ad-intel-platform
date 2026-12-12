# Backend và Frontend là hai thư mục tự chứa, nối nhau chỉ qua openapi.yaml

Thay vì một workspace `apps/*` chung, repo có hai thư mục `Backend/` và `Frontend/`, mỗi cái có toolchain riêng, để có
thể tách thành hai repo mà không phải gỡ phụ thuộc. Frontend không import code Backend; nó chỉ sinh type/client từ
`Backend/contracts/openapi.yaml`, CI kiểm tra bản sinh không lệch.
