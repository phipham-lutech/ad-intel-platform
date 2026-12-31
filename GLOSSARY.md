# AdIntel Platform

Hệ thống nội bộ gom số liệu quảng cáo từ các Ad Platform và MMP, đánh giá Campaign và Creative nào thắng, rồi đưa ra gợi
ý có căn cứ. Thuật ngữ dưới đây là tên chuẩn, dùng nguyên văn tiếng Anh trong code, giao diện và tài liệu.

## Nguồn dữ liệu & định danh

**Ad Platform**:
Nền tảng bán quảng cáo mà công ty mua traffic (Meta, Google Ads, TikTok; sau này Mintegral, AppLovin).
_Avoid_: Network, channel, sàn

**Ad Account**:
Một tài khoản quảng cáo trên một Ad Platform, có tiền tệ và múi giờ riêng.
_Avoid_: Account (đứng một mình), advertiser, customer

**App**:
Một ứng dụng được quảng bá, định danh bằng Store ID và tách theo OS (android | ios). App được tự thêm khi một Campaign
quảng cáo cho nó qua link store, và chưa được đánh giá cho tới khi admin đặt monetization.
_Avoid_: Product, game

**Store ID**:
Mã của App trên store: package name trên Google Play (com.lutech.game), số App Store ID trên iOS (6450000001). Là cột
`apps.store_id` và trường `store_id` của API.
_Avoid_: Bundle ID, bundle_id, platform app ID

**Bundle ID**:
Mã dạng com.x.y của một App iOS (com.aichatbot.askmeall), khác với Store ID là số App Store (6446177789). Là cột
`apps.bundle_id`, chỉ có ở iOS; Cost Export theo ngày trả nó ở trường `bundle_id`.
_Avoid_: Dùng thay cho Store ID, package name (cho iOS)

**Campaign**:
Campaign trên Ad Platform, định danh bằng ID gốc của nền tảng; tên chỉ để hiển thị.
_Avoid_: Chiến dịch (trong code), campaign name làm khóa

**Ad**:
Đơn vị quảng cáo cụ thể trong Campaign, gắn với đúng một Creative trên một Ad Platform.
_Avoid_: Ad unit

**Creative**:
Nội dung quảng cáo (video, ảnh, playable) như một tác phẩm, có thể chạy trên nhiều Ad và nhiều Ad Platform.
_Avoid_: Asset, media, material

**Platform Media**:
Bản thể của một Creative trên một Ad Platform cụ thể (video ID, image hash).
_Avoid_: Creative ID của nền tảng

**Creative Identity**:
Mối liên kết khẳng định nhiều Platform Media là cùng một Creative.
_Avoid_: Creative group, duplicate set

**MMP**:
Bên đo lường attribution độc lập (Adjust), nguồn chuẩn cho Install và doanh thu.
_Avoid_: Tracker, attribution tool

**Enrichment Source**:
Hệ thống bên ngoài cung cấp thêm thông tin cho Creative nhưng không bắt buộc để đánh giá (Ads Management).
_Avoid_: Master data, nguồn chính

**Orphan Campaign**:
Campaign có Install trên MMP nhưng không khớp được với Campaign nào đang theo dõi.
_Avoid_: Unknown campaign

**Unmapped Campaign**:
Campaign có Spend nhưng chưa xác định được thuộc App nào.

**Untracked Ad Account**:
Ad Account mà credential nhìn thấy và đang có Spend nhưng chưa được đưa vào theo dõi.

## Thời gian

**Reporting Date**:
Ngày báo cáo theo giờ Asia/Ho_Chi_Minh (UTC+7); mọi số liệu đều quy về ngày này.
_Avoid_: Date, ngày UTC

**Reporting Hour**:
Giờ 0–23 theo UTC+7 trong một Reporting Date.

**Cohort**:
Nhóm user cài đặt app trong cùng một Reporting Date, từ cùng một Campaign hoặc Creative.

**Cohort Age**:
Số ngày tính từ ngày cài đặt của Cohort, viết là Dx; chỉ dùng các mốc D0, D1, D3, D7, D14, D30.
_Avoid_: Day N, tuổi user

**Finalized**:
Trạng thái số liệu đã qua mốc tối đa D_max và không còn được kéo lại.
_Avoid_: Closed, locked

## Tiền

**Spend**:
Chi phí quảng cáo do Ad Platform báo cáo, quy về USD; là chi phí duy nhất được dùng ở mọi nơi.
_Avoid_: Cost, network cost (của MMP), chi tiêu Adjust

**Unallocated Spend**:
Phần Spend TikTok báo ở cấp Campaign nhưng không gắn cho Ad nào, kể cả Ad đã lưu mà TikTok thôi liệt kê; tính vào tổng
của Campaign và App, không tính cho Creative nào.
_Avoid_: Spend thiếu, missing spend

**Original Currency**:
Tiền tệ gốc mà Ad Account báo cáo Spend.

**FX Rate**:
Tỷ giá quy đổi Original Currency sang USD của một Reporting Date.
_Avoid_: Exchange rate cố định

**Provisional FX**:
FX Rate tạm dùng (của ngày trước) khi chưa có tỷ giá chính thức của ngày; sẽ được thay thế.

**Ad Revenue / IAP Revenue / Subscription Revenue**:
Ba nguồn doanh thu luôn tách riêng của một Cohort: quảng cáo hiển thị trong app, mua trong app, thuê bao.
_Avoid_: Revenue (đứng một mình), gross revenue

**Active Date Ad Revenue**:
Ad Revenue ghi theo ngày phát sinh, không theo Cohort.

## Chỉ số

**Link Click**:
Click dẫn người xem tới store hoặc landing; không gồm like, comment, share.
_Avoid_: Click (đứng một mình), all clicks

**Click-through Install / View-through Install**:
Install mà Ad Platform quy công cho lượt click / lượt xem; luôn tách riêng.

**Attributed Install**:
Install mà MMP quy công cho một Campaign hoặc Creative sau khi khử trùng lặp đa kênh.
_Avoid_: Install (đứng một mình), conversion

**Pending / Zero**:
Pending là số liệu MMP chưa về; Zero là MMP đã xác nhận bằng 0. Không bao giờ được coi là một.

**CPI**:
Spend chia cho Attributed Install; là CPI chính thức.
_Avoid_: Cost per install của nền tảng

**Platform CPI**:
Spend chia cho tổng Install mà Ad Platform tự báo; chỉ dùng để đối soát.

**ROAS Dx**:
Doanh thu Cohort tới Cohort Age Dx chia cho Spend của ngày cài đặt; có biến thể All, Ad, IAP, Sub.
ROAS, LTV và Score dùng Counted Revenue (ADR 0012).

**Counted Revenue**:
Tiền App thực giữ: Ad Revenue cộng IAP/Subscription Revenue mà monetization của App có, sau phí store, thuế và
refund. IAP chỉ được tính khi đã xác minh revenue event là giao dịch mua thật.
_Avoid_: net revenue (mơ hồ: net của network hay của store)

**LTV Dx**:
Doanh thu Cohort tới Cohort Age Dx chia cho Attributed Install của Cohort đó.

**Hook View / Hook Rate**:
Lượt xem qua ngưỡng đầu video theo định nghĩa riêng từng Ad Platform (Meta 3s, TikTok 2s); không so chéo giữa nền tảng.
_Avoid_: Thumbstop, 3s view (khi nói chung)

**Velocity / Acceleration**:
Thay đổi theo ngày của một chỉ số, và thay đổi của chính thay đổi đó.

## Đánh giá

**Evaluation**:
Kết quả chấm một Campaign hoặc Creative tại một thời điểm, gồm Score, kết quả các Gate và Label.
_Avoid_: Rating, ranking

**Platform-only Evaluation**:
Evaluation của Creative chỉ dựa trên số liệu Ad Platform vì MMP không có số liệu cấp Creative; Label tối đa candidate.

**Peer Group**:
Tập đối tượng được so với nhau: cùng App, OS, Ad Platform và Cohort Age.
_Avoid_: Benchmark group

**Component Score**:
Điểm 0–100 của một khía cạnh (revenue, acquisition, conversion, retention, stability, trust), tính theo thứ hạng trong
Peer Group.

**Score**:
Tổng có trọng số của các Component Score, thang 0–100.
_Avoid_: Score v2 (trong giao diện), điểm tổng

**Good Day**:
Ngày mà Score đạt từ ngưỡng Good trở lên.

**Good Time Ratio**:
Tỷ lệ Good Day trên tổng số ngày chạy.

**Gate**:
Một trong năm điều kiện bắt buộc để thành Winner: đủ ngày chạy, đủ Spend, đủ Attributed Install, đủ Data Trust, đủ ổn
định.
_Avoid_: Rule, criterion

**Data Trust**:
Mức tin cậy 0–100 của dữ liệu đứng sau một Evaluation, gộp từ Coverage, Freshness và Revision Stability.

**Coverage**:
Phần trăm số giờ có dữ liệu hợp lệ trên số giờ lẽ ra phải có.

**Freshness**:
Mức dữ liệu còn mới so với hạn đồng bộ của nó.

**Revision Stability**:
Mức Spend ít bị Ad Platform điều chỉnh lại sau khi đã báo cáo.

**Label**:
Nhãn của một Evaluation, là một trong: learning, candidate, winner, underperform, fatigued.
_Avoid_: Status, mature winner

**learning**:
Chưa đủ dữ liệu để kết luận (chưa qua Gate ngày chạy, Spend hoặc Attributed Install).

**candidate**:
Score tốt nhưng chưa qua đủ năm Gate; Creative không có dữ liệu Cohort dừng tối đa ở đây.

**winner**:
Qua đủ năm Gate.

**underperform**:
Đủ dữ liệu nhưng Score thấp.

**fatigued**:
Từng là winner nhưng hiệu quả đang suy giảm liên tiếp.

**Formula Version**:
Bộ trọng số và ngưỡng Gate có phiên bản, áp dụng cho một App và OS.

**OS Default Formula Version**:
Formula Version không gắn App (`app_id` rỗng) mà gắn một OS: mọi App của OS đó chưa có version riêng sẽ chấm theo nó.
Người vận hành tạo làm điểm khởi đầu rồi tạo version riêng cho từng App khi cần tinh chỉnh. Thứ tự áp dụng: version của
chính App, rồi OS Default, rồi Default Formula Version hệ thống tự cấp.

**Default Formula Version**:
Formula Version hệ thống tự cấp cho một App và OS khi chưa có version active: trọng số theo monetization, ngưỡng Spend và
Install theo quy mô Campaign của chính App (ADR 0013). Người dùng thay bằng version mới trong Settings.

**Opportunity**:
Điểm 0–100 cho biết một Campaign hay Creative đáng đẩy thêm ngân sách đến đâu: 0.5 Score, 0.3 Headroom (còn nhiều dư địa
so với Spend của Peer Group), 0.2 Momentum (ROAS vài ngày gần đây không giảm). Không có Score thì không có Opportunity.
_Avoid_: Potential, scale score

## Tri thức Creative

**Creative Attribute**:
Một đặc điểm của Creative (format, concept, hook type, Hook Timing, character, pace, CTA, ratio, audience, proof,
opening visual).
_Avoid_: Tag, feature, DNA

**Hook Timing**:
Giây mà hook chính xuất hiện, tính từ đầu video (Creative Attribute `hook_seconds`).
_Avoid_: hook length, hook duration

**Character**:
Kiểu nhân vật chính mà Creative xoay quanh, ví dụ nữ chính, tổng tài, người sói, game thủ.
_Avoid_: persona (trùng audience), actor

**Attribute Source**:
Nơi một Creative Attribute đến từ, theo thứ tự ưu tiên: manual, enrichment, naming, ai.

**Naming Convention**:
Quy ước đặt tên có phiên bản, dùng để tách Creative Attribute từ tên.

**Lift**:
Tỷ lệ thắng của Creative có một Creative Attribute chia cho tỷ lệ thắng của Creative không có nó.

**Attribute Performance**:
Số liệu cộng dồn của mọi Creative mang cùng một giá trị Creative Attribute trong một phạm vi App, OS, Ad Platform và
khoảng ngày; mọi tỷ lệ (ROAS, CTR, CPI…) là tổng tử chia tổng mẫu, không phải trung bình của từng Creative.
_Avoid_: tag report, attribute stats

**Ranking Metric**:
Chỉ số dùng để xếp hạng Creative của một App khi tìm Top Creative: ROAS, Spend, IPM, CTR hoặc Hook Rate.

**Top Creative**:
Creative thuộc nhóm một phần tư đứng đầu của một App theo Ranking Metric, trong các Creative đạt Spend tối thiểu của
khoảng ngày.
_Avoid_: winner (là Label), best creative

**Winning Pattern**:
Với một App, giá trị của từng Creative Attribute xuất hiện ở Top Creative nhiều hơn hẳn so với toàn bộ Creative của App,
kèm Hook Timing điển hình của Top Creative.
_Avoid_: winning formula (trùng Formula), creative DNA

**Creative Cost**:
Với một App trên một Ad Platform, Platform CPI của từng giá trị Creative Attribute so với Platform CPI chung của App. Là mô
tả, không phải kiểm định, và không nói gì về doanh thu.
_Avoid_: Lift, creative ROI

**Insight**:
Một phát hiện về Creative Attribute có Lift nổi bật, kèm bằng chứng; đi qua các trạng thái proposed, confirmed, retired.
_Avoid_: Knowledge, learning (trùng Label)

**Evidence Pack**:
Gói dữ kiện đã tính sẵn và đánh mã, là thứ duy nhất AI được đọc khi đưa ra Recommendation.

**Recommendation**:
Gợi ý của AI về một Evaluation, mọi nhận định đều trích bằng chứng trong Evidence Pack; không bao giờ tự đổi
Label.
_Avoid_: AI verdict, AI label

## Vận hành dữ liệu

**Lookback Tier**:
Một khung kéo lại dữ liệu: Hot (T-0…T-7) và Stabilization (T-8…T-14) cho delivery Ad Platform; MMP Hot (T-0…T-7) và
Cohort Maturity (T-8…D_max, D_max là T-14) cho Adjust.

**Watermark**:
Bản ghi trạng thái đồng bộ của một Ad Account cho một Reporting Hour.

**Gap**:
Reporting Hour lẽ ra phải có dữ liệu nhưng chưa có Watermark hợp lệ.

**Anomaly Hold**:
Trạng thái một lô dữ liệu bị giữ lại vì bất thường, chưa được ghi cho tới khi được nhả.

**Raw Payload**:
Phản hồi nguyên bản từ Ad Platform hoặc MMP, được lưu trữ để có thể xử lý lại.
_Avoid_: Bronze (trong giao diện), dump

**Cost Export**:
Dữ liệu Spend theo campaign, nhóm theo Ad Platform, theo Store ID và khoảng ngày, giữ tiền gốc của từng campaign; cung cấp cho Cost Consumer.
Có thêm dạng theo ngày: mỗi dòng là Spend của một App trong một Reporting Date, một network và một loại tiền gốc.
Dạng này kèm độ tươi của từng network và cảnh báo cho những ngày dữ liệu còn thiếu, cũ hoặc chưa được xác nhận.

**Cost Consumer**:
Service nội bộ của công ty lấy Cost Export.
_Avoid_: AdMob, AdMob Service

## Truy cập

**User**:
Người dùng nội bộ đăng nhập vào hệ thống.

**Role**:
Tập Permission mặc định gán cho User, kèm một Cấp. Mỗi User có đúng một Role.

**Cấp** (Role Level):
Phạm vi người mà User giữ Role đó quản lý được: mọi User, mọi User trừ System Admin, thành viên Nhóm mình dẫn dắt, hoặc
không ai.
_Avoid_: rank, tier

**System Admin**:
Role luôn có mọi Permission và thấy mọi App, bất kể Permission Override và App Scope.
_Avoid_: Super Admin, Admin, root

**Branch Admin**:
Role quản lý mọi User trừ System Admin, không có Data Health, Audit, API key và Bảo mật. "Branch" chỉ là tên Role, không
phải ranh giới dữ liệu.
_Avoid_: Admin

**Leader**:
Role quản lý các Operator trong những Nhóm mình dẫn dắt, chỉ cấp được quyền và App mà chính mình có.

**Operator**:
Role làm việc hằng ngày với Campaign, Creative và Insight; không quản lý ai.

**Nhóm** (Team):
Một tập Operator do một hoặc nhiều Leader cùng quản lý. Mỗi Operator thuộc nhiều nhất một Nhóm.
_Avoid_: group, branch

**Permission**:
Quyền thực hiện một hành động trên một feature, viết dạng `feature.action`.

**Permission Override**:
Quyền được thêm (grant) hoặc bớt (revoke) riêng cho một User so với Role; còn nguyên khi User đổi Role.
_Avoid_: custom permission

**App Scope**:
Tập App mà một User được phép xem.

**Step-up Auth**:
Xác thực lại ngay trước một hành động nhạy cảm.
