# ImageGen

ImageGen là ứng dụng chỉnh sửa ảnh chạy trên máy cá nhân. Bạn có thể gửi ảnh và mô tả thay đổi trong Chat, tô vùng cần sửa, cắt ghép trong Studio hoặc đưa nhiều ảnh vào Pool để xử lý lần lượt. Giao diện web và ứng dụng Android dùng chung một máy chủ Express kết nối với ComfyUI.

| Muốn làm gì? | Bắt đầu từ đâu? |
| --- | --- |
| Chạy trên PC | [Cài đặt và chạy](#cai-dat) |
| Chọn model | [Cấu hình ComfyUI](#comfyui) |
| Dùng trên điện thoại | [Android](#android) |
| Thêm tính năng hoặc chạy kiểm thử | [Cấu trúc mã nguồn](#ma-nguon) |

<a id="cai-dat"></a>
## Cài đặt và chạy

Dùng Node.js 24 và npm. Ví dụ dưới đây chạy trong PowerShell tại thư mục gốc của repo. Cần một bản ComfyUI riêng để tạo ảnh. Web và bộ kiểm thử có thể chạy trước khi cài model.

```powershell
npm run install:all
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Chỉ sao chép `.env.example` khi chưa có `.env`. Mở `.env`, đặt `COMFYUI_ROOT` thành thư mục chứa `main.py` và `models`. Ví dụ cho một bản portable trên ổ H

```dotenv
COMFYUI_ROOT=H:/ComfyUI_windows_portable/ComfyUI
COMFYUI_HOST=127.0.0.1
COMFYUI_PORT=8188
BIND_HOST=127.0.0.1
PORT=5174
```

Nếu ComfyUI dùng thư mục ảnh tùy chỉnh, đặt thêm `COMFYUI_INPUT_DIR` và `COMFYUI_OUTPUT_DIR` trùng với cấu hình của ComfyUI. Backend cần quyền đọc và ghi các thư mục này.

1. Khởi động ComfyUI bằng trình khởi chạy của bản bạn cài.
2. Build web và chạy máy chủ bằng hai lệnh bên dưới.
3. Mở [ImageGen](http://127.0.0.1:5174). Nếu để trống `APP_TOKEN`, máy chủ tạo mã ở lần chạy đầu và ghi vào cuối `.env`. Nhập mã trong **Kết nối máy AI**.
4. Chọn ảnh, model và nhập yêu cầu. Dùng **Kho ảnh** để xem kết quả hoặc đưa ảnh vào Pool.

```powershell
npm run build
npm start
```

[Kiểm tra máy chủ](http://127.0.0.1:5174/health) chỉ xác nhận Express phản hồi. Để kiểm tra kết nối ComfyUI, dùng nút **Kiểm tra** trong ứng dụng. Nút tắt máy chủ của bản này chỉ dừng ImageGen. Hãy quản lý tiến trình ComfyUI riêng.

<a id="comfyui"></a>
## Cấu hình ComfyUI

Backend tạo đồ thị xử lý bằng JavaScript trong [backend/comfy/graphs](backend/comfy/graphs). Không cần nhập workflow JSON vào giao diện ComfyUI. Tự cài trọng số và các node tương ứng với model muốn dùng.

### Qwen Image 2.1 Omni Q4_K_M

Đặt `IMAGEGEN_21_ROOT` trong `.env` thành thư mục ComfyUI chứa bộ trọng số dưới đây. Có thể dùng cùng đường dẫn với `COMFYUI_ROOT`. Bản ComfyUI đang chạy cần có các node `UnetLoaderGGUF`, `TextEncodeQwenImage21` và `QwenImage21Cache`.

| Thư mục trong `models/` | Tệp |
| --- | --- |
| `diffusion_models/` | `qwen-image-2.1-step90000-Q4_K_M.gguf` |
| `text_encoders/` | `qwen3vl_8b_int8_convrot.safetensors` |
| `vae/` | `qwen_image_2.1_vae_bf16.safetensors` |
| `loras/` | `chatrlabs-omni-turbo-4step-fp32.safetensors` |

Nếu Omni chưa hiện trong danh sách, đối chiếu tên và số byte của cả bốn tệp với [qwen21.js](backend/comfy/graphs/qwen21.js). Để dùng tùy chọn phóng lớn bằng CUDA, nạp [node ImageGenCuda125](backend/comfy/nodes/imagegen_upscale.py) qua cấu hình `--extra-model-paths-config` của ComfyUI với đường dẫn tuyệt đối đến [paths.yaml](backend/comfy/paths.yaml). Khi thiếu node, ứng dụng giữ kích thước đầu ra của model.

### Qwen GGUF và tô vùng

Danh sách GGUF được đọc từ `models/unet`, `models/clip` và `models/vae`. Kiểm tra các loader `UnetLoaderGGUF`, `CLIPLoaderGGUF`, `VaeGGUF` và node `TextEncodeQwenImageEditPlus` theo [qwen.js](backend/comfy/graphs/qwen.js).

Các công cụ tự chọn vùng mặt có phụ thuộc Python riêng. Xem [backend/scripts](backend/scripts) trước khi bật. Đặt `COMFYUI_PYTHON` nếu Python nằm ngoài bản portable. Các tệp ONNX của công cụ chọn vùng đặt trong `.local-models/` tại gốc dự án.

<a id="android"></a>
## Android

Dùng JDK 21, Android SDK 36 và Gradle Wrapper đi kèm. Cấu hình `JAVA_HOME` và `ANDROID_HOME` trước khi build. Ứng dụng đóng gói giao diện web trong APK và gọi backend trên PC qua HTTPS.

```powershell
npm run android:sync
Set-Location frontend/android
.\gradlew.bat assembleDebug
```

APK thử nghiệm nằm ở `frontend/android/app/build/outputs/apk/debug/app-debug.apk`. Chạy lại `npm run android:sync` tại gốc repo sau mỗi lần sửa giao diện.

Để dùng Tailscale, cho PC và điện thoại tham gia cùng mạng riêng. Trên PC, trỏ Tailscale Serve tới `http://127.0.0.1:5174`. Nhập URL HTTPS của PC và mã truy cập trong **Kết nối máy AI**. Có thể đặt `VITE_API_BASE` trước khi đồng bộ để đổi địa chỉ mặc định của APK. Không đưa mã truy cập vào biến `VITE_*`.

<a id="ma-nguon"></a>
## Cấu trúc mã nguồn

| Đường dẫn | Trách nhiệm |
| --- | --- |
| [backend/server.js](backend/server.js) | Khởi động HTTP và các tác vụ nền |
| [backend/app.js](backend/app.js) | Lắp ghép module, đăng ký middleware và các tuyến API |
| [backend/modules](backend/modules) | Chat, Pool, kho ảnh, chỉnh sửa, tô vùng, Studio, model và trạng thái tác vụ |
| [backend/comfy](backend/comfy) | Tạo đồ thị Qwen, đọc lịch sử ComfyUI và node CUDA tùy chọn |
| [backend/security](backend/security) | Mã truy cập, giới hạn lần nhập sai, kiểm tra nguồn yêu cầu |
| [frontend/src/app](frontend/src/app) | Điều hướng và bố cục ứng dụng |
| [frontend/src/features](frontend/src/features) | Mỗi tính năng có màn hình, thành phần và kiểu hiển thị riêng |
| [frontend/src/shared](frontend/src/shared) | Kết nối API, tiến độ, truyền tệp, bộ nhớ đệm và hiển thị ảnh |
| [frontend/android](frontend/android) | Capacitor, Kotlin, Room và WorkManager |

Ví dụ, khi sửa Pool, bắt đầu từ [màn hình Pool](frontend/src/features/batch), [hàng đợi backend](backend/modules/batch) và [kiểm thử Pool](backend/tests/batch.test.js). Khi sửa cách hiển thị ảnh thu nhỏ, xem [media](frontend/src/shared/media) và [storage](frontend/src/shared/storage).

### Phát triển và kiểm thử

| Lệnh tại gốc repo | Tác dụng |
| --- | --- |
| `npm run dev` | Chạy backend với nodemon |
| `npm run dev:web` | Chạy Vite tại cổng 5173 trong cửa sổ khác, chuyển tiếp API tới cổng 5174 |
| `npm test` | Chạy kiểm thử backend và frontend bằng Node.js |
| `npm run test:backend` | Kiểm tra module, bảo vệ API và cách lắp ghép ứng dụng |
| `npm run test:frontend` | Kiểm tra dữ liệu, hành vi giao diện, cache và truyền tệp |

Bộ kiểm thử dùng dữ liệu tạm. Để đánh giá chất lượng ảnh cần chạy riêng với model thật.

## Dữ liệu và quyền riêng tư

Phiên bản này dùng chung một mã truy cập cho một máy chủ cá nhân. Người có mã có thể thao tác với kho ảnh và tác vụ trên máy chủ. Chỉ cấp quyền cho thiết bị tin cậy.

- Ảnh kết quả nằm trong `<COMFYUI_OUTPUT_DIR>/app/`. Ảnh đầu vào có thể còn trong thư mục input của ComfyUI.
- Thư mục `data/` chứa lịch sử chat, album, ảnh nhập, dữ liệu Pool và thùng rác. Sao lưu cả dữ liệu này lẫn ảnh ComfyUI trước khi chuyển máy.
- `STRIP_IMAGE_METADATA=true` gỡ metadata nhúng khỏi ảnh do app tạo. Lịch sử và thông tin tác vụ vẫn có thể chứa prompt.
- Giữ `.env`, dữ liệu cá nhân, khóa ký, trọng số và APK ngoài Git. Chế độ che ảnh chỉ thay đổi hiển thị trên màn hình.
