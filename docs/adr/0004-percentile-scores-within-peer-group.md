# Component Score là percentile trong Peer Group

Mỗi Component Score là thứ hạng phần trăm (0–100) trong Peer Group cùng App × OS × Ad Platform × Cohort Age, không phải
giá trị tuyệt đối hay min-max. Cách này đưa mọi khía cạnh về cùng thang, chống ngoại lai, và bảo đảm không bao giờ so
chéo giữa Ad Platform (ví dụ Hook Rate Meta 3s với TikTok 2s). Hệ quả: Score của một đối tượng có thể đổi khi Peer Group
đổi dù số liệu của nó không đổi; Evaluation vì vậy luôn ghi lại Peer Group và Formula Version đã dùng.
