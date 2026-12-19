# Thư viện ChatGPT → ImageGen (Chrome PC)

Không cần npm/build. Không dùng OpenAI API, không gọi `/backend-api/`, không tự mở ChatGPT, không chạy lịch hay quét nền. Chỉ bắt đầu khi người dùng tự bấm nút trong Thư viện.

## Cài

1. Mở `chrome://extensions`, bật **Developer mode**, chọn **Load unpacked**, chọn thư mục `chatgpt-extension` này.
2. Bấm icon extension hoặc **Details → Extension options**. Nhập backend và mã `APP_TOKEN` của ImageGen, bấm **Lưu cấu hình**. Hai địa chỉ được phép: `http://127.0.0.1:5174` và `https://imagegen.example.ts.net` (máy khác cần Tailscale).
3. Trang options hiện `chrome-extension://<ID>` (ID cũng có trong `chrome://extensions`). Nhờ người quản lý backend thêm đúng origin này vào `comfy-proxy/.env` → `ALLOWED_ORIGINS`, ngăn cách bằng dấu phẩy, **giữ nguyên origin đang có**. Backend phải có hai route của C1. Không cho phép wildcard mọi extension. Chỉ áp dụng/restart qua `CHAY_AI.bat` sau khi báo chủ dự án, khi không có công việc đang chạy; extension không làm việc này.
4. Tự mở `https://chatgpt.com/library?tab=images`. Nếu đã mở từ trước hoặc vừa cập nhật extension, tải lại tab. Chờ ảnh xuất hiện, bấm **Lưu ảnh mới vào ImageGen**.

Mặc định chỉ lấy ảnh đã tải trong DOM thư viện. Muốn duyệt thêm, tự bật **Cuộn hết thư viện trong lượt này** trước khi bấm. Extension cuộn từ đầu, mỗi bước 60% màn hình, sau mỗi bước chờ trang gắn và tải xong ảnh (tối thiểu 2,1 s, tối đa 14 s, ổn định 2,6 s), dừng sau 3 lần ở cuối không thấy ảnh mới; đây là heuristic, không bảo đảm duyệt đủ nếu trang tải chậm/đổi cấu trúc. Tối đa 1.000 bước/5.000 ảnh mỗi lượt.

Lưu tuần tự, cách mỗi ảnh ít nhất 615 ms, kiểm tra trùng trước khi tải. Xem kết quả tại **Kho ảnh → Ảnh ChatGPT**; lần sau bấm lại sẽ kiểm tra trùng. Để tab Thư viện ở phía trước khi chạy. **Dừng**, ẩn tab hoặc rời Thư viện sẽ hủy lượt; yêu cầu đã tới backend có thể đã lưu xong. Không tự thử lại lỗi hay tự tiếp tục sau đóng Chrome.

## Riêng tư / giới hạn

- Mã chỉ lưu ở `chrome.storage.local` (không sync), giới hạn truy cập cho context extension; không gửi mã tới ChatGPT/content script. Không lưu ảnh trong storage. Không ghi log mã/URL ảnh. Đây không phải kho mật khẩu được mã hoá; bảo vệ hồ sơ Chrome của bạn.
- Chỉ đọc `button img[src]` đã tải, URL đúng `https://chatgpt.com/api/library/files/<id>` hoặc `.../<id>/content` (dạng thật hiện nay); bỏ ảnh mẫu oaistatic và URL có query. Ảnh được phép chuyển hướng nhưng chỉ trong `chatgpt.com` (giống khi trang tự tải ảnh). Selector/quy tắc URL nằm trong `library-rules.js`. Nếu trang thay đổi, extension báo không tìm được ảnh thay vì đoán endpoint khác.
- PNG/JPEG/WebP, tối đa 20 MB/ảnh ở extension; backend kiểm tra nội dung và giới hạn pixel. Tải ảnh tối đa 35 giây, mỗi request backend 44 giây. Lỗi/worker hết hạn thì dừng và người dùng tự bấm lại. Không cam kết ảnh lưới luôn là file gốc; lưu đúng tài nguyên ảnh mà trang đang hiển thị.
- Thao tác thủ công vẫn là trích xuất bằng chương trình, không phải tích hợp chính thức do OpenAI bảo đảm. Chủ dự án tự cân nhắc điều khoản dịch vụ.

## Kiểm tra logic (không mở ChatGPT, không tải ảnh thật)

```sh
node --test tests/*.test.mjs
```

Hợp đồng backend: `POST /api/chatgpt-images/missing` nhận `{ids:[...]}`, trả `{missing:[...]}`; `POST /api/chatgpt-images` nhận multipart `image`, `id`. Upload thành công trả JSON; `{duplicate:true}` hoặc `{skipped:true}` được đếm là ảnh trùng. Mọi request dùng `Authorization: Bearer ...`.
