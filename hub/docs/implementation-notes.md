> Ghi chú lịch sử của Hub trước Phase 3. Xem [README của repo](../../README.md) để chạy phiên bản hiện tại.

# Ghi chú triển khai · Merchant Care Hub v2

## Trạng thái hiện tại

- React 18, Vite, TypeScript strict, React Router, TanStack Query/Table, Recharts, Zustand và Radix Dialog. Không thêm dependency để dựng bản đồ.
- Giữ logo MoMo Business được người dùng cung cấp, font và cấu trúc điều hướng hiện có. Theo yêu cầu v2, thay nền hồng/glass bằng nền `#F5F5F7`, thẻ trắng viền `#E6E6EA`, chữ `#1F1F24`/`#5F6170`. Header cố định sát mép trên, nền trắng đặc. Chữ dữ liệu 14px, metadata 13px.
- Tổng quan: Thống kê, Merchant, Agent tổng. Kênh tiếp cận: AI Call Center, Telesale, Sale / FO, Soundbox & Noti. Cấu hình: Incidents, Yêu cầu thực thi, Cấu hình chung. Danh mục hành động chỉ ở Cấu hình chung.
- Thống kê đã bỏ “Hoạt động Agent tổng” và phần mở rộng “Chi tiết theo nhóm chăm sóc và loại incident”. Giữ biểu đồ hiệu quả chăm sóc, Trust, ma trận và incident cần theo dõi.
- `/analytics` chuyển về `/dashboard`, giữ query/hash và kiểm tra quyền qua module dashboard.

## Dữ liệu và chấm điểm

- 29 case merchant, 32 thiết bị, 87 cuộc gọi chăm sóc, 5 incident, 29 quyết định ban đầu, 11 việc Telesale/Sale-FO, 10 yêu cầu thực thi; đúng 5 thành viên do người dùng cung cấp. Cuộc gọi vào CS mới nằm riêng trong `careData.supportCalls`, không trộn với KPI AI Call Center.
- Mỗi merchant có 15–60 event trong 90 ngày, hồ sơ, ticket, lỗi và kết quả xử lý. Với merchant mới, các event nằm trong thời gian quan sát thực tế của case.
- Trust × Risk là mức khẩn cấp; K1/K2/K3 là cách chăm sóc. Không gộp hai khái niệm.
- A (30 ngày): ngày mở app, tối đa 25; mỗi màn hình 2,5, tối đa 15; mỗi lần tự xử lý 15, tối đa 30; hai tính năng nâng cao mỗi loại 5; tỷ lệ vấn đề tự giải quyết không CS ×20; trừ 15 nếu login/face fail ít nhất 3 lần. FAQ chỉ tính thành công nếu không gọi CS trong 24 giờ sau đó. Điểm cuối giới hạn 0–100.
- B: mỗi lần mở lại ticket +20; có ticket chưa xong quá SLA +25; cùng lỗi ít nhất 3 lần/14 ngày +20; incident đang mở ảnh hưởng merchant +15; khiếu nại hoặc tạm khóa +20. Điểm cuối giới hạn 0–100.
- Xét K3 trước (B≥70 hoặc A<35), sau đó K1 (A≥65 và B<40), còn lại K2. Dưới 14 ngày quan sát mặc định K2. Ít hơn 10 event/30 ngày hoặc trong ±5 điểm quanh ngưỡng: confidence dưới 0,6 và cần Ops duyệt.
- Một hàm `careFor` dùng chung ở sơ đồ, scatter, bảng Merchant, hồ sơ và input snapshot. Phân bố ban đầu: 10 K1 / 12 K2 / 7 K3. Luôn có 3 yếu tố đóng góp. Tuổi/năm sinh, tên, số điện thoại và địa chỉ không tham gia chấm điểm.
- Khánh Linh: K1, gần như mở app hằng ngày, hai lần tự reset, không ticket. O Hà: K2, ticket lỗi rút tiền giải quyết sau một cuộc CS. Mây: K3, hai ngày mở app/30 ngày, TCK-118 mở lại hai lần, ba cuộc CS chưa xong; tự gắn cờ chuyển Product/Ops.

## Điều phối, phê duyệt và nhật ký

- Tab Phân luồng mở mặc định: flow ba cột, scatter A/B, ba thẻ kiểu, chuyển kiểu 7 ngày và kết quả xử lý 7 ngày.
- Giữ định nghĩa R1–R7 và guardrails. R8: K1 → In-app + Soundbox; R9: K2 → AI, chuyển người khi chưa xong sau một cuộc; R10: K3 → Telesale hoặc Sale/FO nếu cần tại điểm.
- Mây có chiến lược K3/R10 nhưng Risk 81% khớp R4 trước. UI mô phỏng hiển thị riêng luật kiểu chăm sóc và luật ưu tiên; không âm thầm hạ ưu tiên R4 để ép demo khớp R10.
- Quick simulator đặt trên danh sách luật, tự lấy kiểu theo merchant và cho thử ghi đè. Chỉ đọc, không tạo việc.
- Lớp 0 guardrails ở đầu. Nút thứ tự có viền 38px, không hiện thao tác không hợp lệ; R1 và R10 cố định ở hai đầu. Switch 44×24, có nhãn, hàng tạm tắt chuyển xám. Bộ chip màu kênh dùng chung.
- “Duyệt” và “Sửa rồi duyệt” chỉ xác nhận đề xuất; không tạo task/touchpoint. “Thực hiện” mới xếp lịch và tạo task nếu là kênh người. Chặn thực hiện hai lần. Khi đổi kênh/giờ, đánh giá lại DNC, holdout, tần suất, giờ bảo vệ và retry cho chính kênh/giờ được chọn.
- Chọn nhiều quyết định sẽ hiện Duyệt(n)/Trả về. Trả về cần lý do, giữ trạng thái riêng; đổi kiểu merchant khác không làm sống lại quyết định đã trả về.
- Đổi kiểu cần lý do, lưu người thực hiện theo ID của thành viên demo và trước/sau; cập nhật các đề xuất chưa thực hiện của merchant đó. Quyết định đã thực hiện giữ snapshot lịch sử.
- Đề xuất giảm ngưỡng K1 65→60 dựa trên 6/6 lần tự xử lý qua app của ba merchant A60–64 trong 7 ngày. Outcome tự xử lý thí điểm tách khỏi thống kê kênh mặc định của K2. Chỉ sau Ops duyệt có lý do mới đổi ngưỡng và tính lại đề xuất; từ chối giữ ngưỡng. Không huấn luyện mô hình thật.

## Merchant 360 và quyền xem

- Bản đồ SVG tỏa tròn gồm 8 nhóm, vòng ngoài dùng mã thật trong bộ case, click/Enter mở panel và thời gian. Có bộ lọc 30/90 ngày, chỉ hiện chưa giải quyết, và chuỗi liên kết đỏ của TCK-118. Liên kết theo ID thể hiện bối cảnh; UI không khẳng định nguyên nhân gốc chưa được xác minh.
- Tab Hành trình gộp in-app, ticket, CS, lỗi, incident và chăm sóc; có bộ lọc nguồn.
- Dải số liệu nhanh phân biệt số ticket mở lại với số lần mở lại. Profile có card Phân luồng thứ tư và badge kiểu/confidence.
- Admin thấy đầy đủ số điện thoại, địa chỉ, năm sinh. Ops/Telesale/Sale-FO thấy dạng che, bao gồm panel bản đồ, lịch thăm và ngữ cảnh cuộc gọi. Đây là phân quyền hiển thị trên prototype dữ liệu giả, không phải cơ chế bảo vệ dữ liệu thật ở backend.
- Không khôi phục role CS/PIC cũ. CS là một nguồn sự kiện hỗ trợ. Vai trò demo không gắn với chức danh thật; không tạo tài khoản hoặc gửi lời mời.

## Giới hạn và cách chạy

- Không backend, đăng nhập hay tổng đài thật. Dữ liệu thay đổi trong bộ nhớ của tab; reload khôi phục dữ liệu và vai trò Ops mặc định. Không đồng bộ qua thiết bị.
- Đồng hồ demo neo 25/11/2026 14:30 giờ Việt Nam và chạy tiếp trong phiên. Lên lịch dùng múi giờ Việt Nam.
- Cỡ mẫu giả thuyết: 24 merchant đủ theo dõi, nhóm 0 lần và Holdout đều 1/9 churn; hai nhóm có chăm sóc mỗi nhóm 0/3. Giữ chú thích mẫu nhỏ, không kết luận nhân quả.
- Chạy `npm run test` và `npm run build`. Kiểm tra browser cho phân luồng, rule, override, bulk review, bản đồ, role masking và responsive trước khi đóng gói.
- Source tham chiếu Badminton và cấu hình Firebase của website gốc không bị sửa. Site hiện tại giữ ID, domain và quyền PUBLIC đã được người dùng yêu cầu.


## Bản đồ 360 mở rộng

- Thay sơ đồ hai node con/nhóm bằng graph bốn tầng: merchant → tám nhóm → nhánh nghiệp vụ → bản ghi. Mặc định90 ngày; có30 ngày, tìm toàn bộ nội dung/mã nguồn, chỉ chưa giải quyết, focus từng nhóm, kéo canvas, zoom, căn lại và cửa sổ mở rộng.
- Mỗi hồ sơ có hàng trăm observation riêng: Mây788, O Hà845, Khánh Linh931 trong90 ngày; tổng khoảng20.124 observation trên29 merchant. Không đổi15–60 sự kiện nghiệp vụ gốc dùng chấm A/B.
- Giao dịch lấy từ cùng `transactionsFor`: tổng kỳ, tuần, ngày, ba khung giờ, biên nhận mẫu và phần còn lại. Mỗi tầng đối chiếu cùng một sổ tổng; không cộng chồng doanh số. Bản ghi chi tiết không có trước ngày mở tài khoản/giao dịch đầu hoặc ngoài cửa sổ chọn.
- Thêm quan sát thao tác trong phiên theo event gốc: trang chủ, lịch sử GD, rút tiền, thiết lập loa, FAQ, Moni, tài khoản và báo lỗi. Các bước chi tiết là mock để khám phá luồng, không làm tăng số ngày mở app, lỗi hoặc lần tự xử lý trong mô hình.
- Thiết bị/SIM/firmware/bảo hành, vòng đời ticket, timeline incident, nhật ký thực thi, insight/câu nói, công việc và kết quả xử lý đều được nối bằng ID nguồn. CS riêng có ID node SUPPORT-CALL-* để không trùng mã care-call; không mở transcript không tồn tại.
- Panel chọn từng bản ghi, xem nguồn/thời gian/giá trị và các bản ghi liên quan cả khác nhóm. Khi thay đổi bộ lọc toàn cục, thoát focus để kết quả tìm kiếm luôn chọn được. Chỉ vẽ cạnh nối tới node đang hiển thị.
- Journey có bộ lọc nguồn động và tải thêm theo đợt; chỉ lấy sự kiện có timestamp trong90 ngày, bỏ snapshot và các mức tổng hợp giao dịch. Dữ liệu PII vẫn che theo vai trò.
- Kiểm thử thêm đối soát từng merchant ở30/90 ngày và biên thời gian, ngày kích hoạt, ID duy nhất, giới hạn dữ liệu, liên kết, masking và bất biến của mô hình chăm sóc.

## Incident Console và dữ liệu dùng chung

- Thêm `/incident-console` với giao diện độc lập, giữ logo MoMo Business, font, nền trung tính, thẻ trắng và màu ngữ nghĩa. Không tạo project/tên miền mới; đường dẫn này và `/incidents` cùng dùng API D1 của Site hiện tại. Về sau trang này gộp vào Hub thành `/incidents/new` (Tạo sự cố, cần đăng nhập Hub); đường `/incident-console` cũ chuyển hướng về đó.
- Chuyển hosting từ static sang Worker ESM; `scripts/build-worker.mjs` nhúng toàn bộ tài nguyên SPA vào Worker, phục vụ cả deep link và `/api/*`. Binding logic `DB`, Drizzle schema/migration chỉ tạo bảng/index; seed idempotent ở backend không ghi đè nội dung đã lưu.
- Máy chủ tính giao của tỉnh, model, nhà mạng và ID merchant; kiểm tra ID không tồn tại, chọn rỗng và bộ lọc mâu thuẫn. Client gửi ID và máy chủ tự xác định `affectedMerchantIds`, không nhận danh sách ảnh hưởng do client tính sẵn.
- Incident từ Console là Adhoc, chờ PIC duyệt; không phát sinh cuộc gọi hoặc thông báo thật. Trang chính hiển thị đúng danh sách merchant trong chi tiết, nguồn tạo, người ghi nhận và mốc giờ Việt Nam.
- POST tạo dùng idempotency key; POST duyệt/đổi trạng thái kiểm tra version. Không coi lỗi mạng/lỗi D1 là tạo thành công. Cùng nội dung thử lại dùng lại key; bản ghi đã lưu giữ nguyên sau reload và ở tab khác.
- Tạo, duyệt, trạng thái và timeline incident lưu lâu dài. Tiến độ thông báo, quyết định và công việc còn là mô phỏng trong phiên; đồng hồ case vẫn neo 25/11/2026, incident mới dùng thời gian thực. Người ghi nhận là lựa chọn trong danh sách demo, không có đăng nhập xác minh danh tính.
- Main query lấy dữ liệu mỗi 5 giây và khi focus; phản hồi phiên bản cũ không ghi đè phiên bản mới. Merchant chỉ hết cờ ảnh hưởng khi không còn incident đang mở nào chứa merchant đó.
- Xác minh: 105 test, TypeScript strict, Worker local với D1 thật, tạo 3 merchant ở Console và tab Hub tự cập nhật, reload còn bản ghi, responsive 390px không tràn ngang. Production cần xác nhận lại sau deploy.
