# ComfyUI Proxy Server

Node.js/Express server gửi HTTP request tới ComfyUI (`localhost:8188`) theo workflow `qwen-edit-rapid-aio-gguf.json`.

---

## Cấu trúc code

```text
comfy-proxy/
  fe/                         Frontend React, Vite, Android/Capacitor
    src/
      app/                    Khung ứng dụng, menu, trạng thái và theo dõi tác vụ
      pages/
        edit/                 Chỉnh sửa ảnh
        inpaint/              Tô vùng cần sửa
        reconstruct/          Tái tạo vùng lớn
        pose/                 Đổi tư thế, chọn ảnh tham chiếu
        face-uncover/         Xoá vật che mặt, xử lý prompt tham chiếu
        studio/               Studio ghép ảnh
        chat/                 Chat chỉnh ảnh, CSS và theme riêng
        gallery/              Kho ảnh
        connection/           Kết nối máy AI
      shared/components/      Thành phần dùng chung giữa các màn hình
      shared/editor/          Panel vùng tô và nút chạy dùng chung
      shared/api.js           Kết nối API
      styles/                 Theme và bố cục dùng chung
  be/                         Backend Express
    server.js                 Khởi động server và các API chỉnh ảnh
    config/                   Đường dẫn dữ liệu, độc lập thư mục khởi chạy
    services/                 Chat, kho ảnh, xoá vật che mặt, phân tích prompt
    workflows/                Các hàm tạo workflow Qwen
    scripts/                  Xử lý Python, tiện ích và chạy thử
    tests/                    Kiểm tra backend hiện có
  data/                       Dữ liệu và lịch sử chat hiện có
  .local-models/              Model phụ trợ cục bộ
  .env                        Cấu hình máy hiện có
```

Sửa giao diện màn hình nào thì bắt đầu ở `fe/src/pages/<màn-hình>/`.
`fe/src/app/App.jsx` ghép khung và chọn màn hình; trạng thái dùng chung và
theo dõi tác vụ ở `app/useEditorController.jsx` để giữ tiến trình khi đổi màn hình.
Các màn hình vùng tô dùng chung `shared/editor/InpaintPanel.jsx` qua `MaskedEditorPage.jsx`.
Thay đổi trong `shared/`, `app/` hoặc `styles/` có thể ảnh hưởng nhiều màn hình.
Workflow AI nằm trong `be/workflows/qwen.js`; không sửa workflow để đổi giao diện.

Chạy từ thư mục `comfy-proxy`:

```bash
npm run install:all  # cài các gói FE và BE trên máy mới
npm start           # giao diện đã build + backend cổng 5174
npm run dev:fe      # frontend lập trình cổng 5173, không tự đổi cổng
npm run build       # build frontend
npm test            # kiểm tra backend hiện có
```

`runserver.bat`, `start-tailscale-backend.ps1`, `stop-tailscale-backend.ps1`
và `build-android.bat` vẫn là các điểm chạy ở thư mục gốc. `.env`, `data/`,
ảnh và model cục bộ giữ nguyên vị trí; backend đọc `.env` từ gốc dự án ngay cả
khi khởi chạy bên trong `be/`. Không đưa các dữ liệu cục bộ này lên GitHub.

## Cài đặt

```bash
cd comfy-proxy
cp .env.example .env   # chỉnh sửa .env cho đúng đường dẫn
npm run install:all
```

## Chạy

```bash
npm start
# hoặc dev mode (tự restart khi sửa code):
npm run dev
```

Server mặc định chạy trên `http://localhost:5174`.

---

## Cấu hình (environment variables)

Tạo file `.env` từ `.env.example`:

```bash
cp .env.example .env
# Sửa các giá trị trong .env cho đúng với máy bạn
```

| Variable              | Default                                              | Mô tả                           |
|-----------------------|------------------------------------------------------|---------------------------------|
| `PORT`                | `5174`                                               | Port chạy proxy server          |
| `COMFYUI_HOST`        | `127.0.0.1`                                          | Host của ComfyUI                 |
| `COMFYUI_PORT`        | `8188`                                               | Port của ComfyUI                 |
| `COMFYUI_INPUT_DIR`   | `C:\ComfyUI_windows\ComfyUI\input`                   | Thư mục input của ComfyUI        |
| `COMFYUI_OUTPUT_DIR`  | `C:\ComfyUI_windows\ComfyUI\output`                  | Thư mục output của ComfyUI       |

**Lưu ý:** Cập nhật `COMFYUI_INPUT_DIR` và `COMFYUI_OUTPUT_DIR` cho đúng đường dẫn ComfyUI trên máy bạn.

---

## API Endpoints

### `POST /api/edit` — Chỉnh sửa ảnh

Gửi ảnh + prompt tới ComfyUI, chờ kết quả và trả ảnh về.

**Content-Type:** `multipart/form-data`

| Field      | Loại    | Mô tả                                                    |
|------------|---------|----------------------------------------------------------|
| `image`    | File    | Ảnh đầu vào (PNG/JPG/WebP/BMP, tối đa 50 MB)           |
| `prompt`   | String  | Chỉ dẫn chỉnh sửa — map vào node **68** (`TextEncodeQwenImageEditPlus` positive) |
| `denoise`  | Number  | Cường độ chỉnh sửa 0.0–1.0 — map vào node **65** (`KSampler`) |
| `seed`     | Number  | Random seed cho KSampler (mặc định: random)              |
| `steps`    | Number  | Số bước sampling (mặc định: 4)                           |
| `cfg`      | Number  | CFG scale (mặc định: 1)                                  |

**Response:** Trả về file ảnh PNG binary, kèm headers:

| Header             | Mô tả                                  |
|--------------------|----------------------------------------|
| `X-Filename`       | Tên file ảnh output                    |
| `X-Prompt-ID`      | ID của prompt trên ComfyUI             |
| `X-Seed`           | Seed đã dùng                           |
| `X-Denoise`        | Giá trị denoise                        |
| `X-Steps`          | Số bước sampling                       |
| `X-Cfg`            | Giá trị CFG                            |
| `X-Images-Found`   | Số lượng ảnh output                    |
| `X-All-Filenames`  | JSON array chứa tất cả filename       |
| `Content-Disposition` | Force download filename            |

> Nếu cần metadata dạng JSON, dùng `GET /api/output/:filename` sau khi gọi `/api/edit`.

**Ví dụ cURL:**

```bash
curl -X POST http://localhost:5174/api/edit \
  -F "image=@input.png" \
  -F "prompt=change the background to sunset" \
  -F "denoise=0.68" \
  -F "steps=4" \
  -F "cfg=1" \
  -o output.png
```

**Ví dụ JavaScript:**

```js
const form = new FormData();
form.append('image', fileInput.files[0]);
form.append('prompt', 'change hair color to red');
form.append('denoise', 0.7);
form.append('steps', 4);
form.append('cfg', 1);

const res = await fetch('http://localhost:5174/api/edit', {
  method: 'POST',
  body: form
});

if (!res.ok) {
  const err = await res.json();
  console.error('Error:', err.error);
  return;
}

// Read metadata from response headers
const filename  = res.headers.get('X-Filename');
const promptId  = res.headers.get('X-Prompt-ID');
const seed      = res.headers.get('X-Seed');
const allFiles  = JSON.parse(res.headers.get('X-All-Filenames') || '[]');

// Read binary image
const blob = await res.blob();
const url = URL.createObjectURL(blob);

// Preview / download
const img = new Image();
img.src = url;
document.body.appendChild(img);

// Or force download:
const a = document.createElement('a');
a.href = url;
a.download = filename;
a.click();
```

**Metadata endpoint** — sau khi có filename, tra JSON metadata từ ComfyUI history:

```js
const historyRes = await fetch(`http://localhost:5174/api/queue`);
const data = await historyRes.json();
// Tìm prompt_id trong history.data để lấy chi tiết đầy đủ
```

---

### `POST /api/upload` — Upload ảnh

Chỉ upload ảnh vào thư mục input của ComfyUI (không chạy workflow).

```bash
curl -X POST http://localhost:5174/api/upload \
  -F "image=@my-image.png"
```

**Response:**
```json
{ "filename": "my-image_1741234567890.png", "path": "..." }
```

---

### `GET /api/output/:filename` — Lấy ảnh output

Serve file ảnh từ thư mục output của ComfyUI.

```bash
curl http://localhost:5174/api/output/my-generated-image.png -o out.png
```

---

### `GET /api/queue` — Trạng thái queue

```bash
curl http://localhost:5174/api/queue
```

---

### `GET /api/system_stats` — System stats của ComfyUI

```bash
curl http://localhost:5174/api/system_stats
```

---

### `GET /health` — Health check

```bash
curl http://localhost:5174/health
# → { "status": "ok", "comfyui": "http://127.0.0.1:8188" }
```

---

## Node Mapping

Workflow sử dụng các node sau từ `qwen-edit-rapid-aio-gguf.json`:

| Node ID | Class Type                     | Trường gửi từ client | Ghi chú                                          |
|---------|-------------------------------|-----------------------|--------------------------------------------------|
| **41**  | `LoadImage`                   | `image` (file)       | Upload vào ComfyUI input dir, dùng filename     |
| **68**  | `TextEncodeQwenImageEditPlus` | `prompt`              | Prompt text cho chỉnh sửa (positive)            |
| **65**  | `KSampler`                   | `denoise`, `seed`, `steps`, `cfg` | Các thông số sampling chính               |
| **81**  | `TextEncodeQwenImageEditPlus` | — (blank)            | Negative prompt, luôn để trống                   |
| **8**   | `VAEDecode`                  | —                     | Tự động decode latent → pixel                  |
| **9**   | `SaveImage`                   | —                     | Output: ảnh cuối được trả về cho client          |

Các node `70` (CLIPLoader), `71` (UnetLoader), `82` (VAE Loader), `88` (Scale), `89` (VAEEncode) giữ nguyên cấu hình từ file JSON gốc.

---

## Yêu cầu hệ thống

- **Node.js** ≥ 18
- **ComfyUI** đang chạy trên `localhost:8188` (hoặc cổng khác qua env `COMFYUI_PORT`)
- ComfyUI phải có các custom node: `TextEncodeQwenImageEditPlus`, `CLIPLoaderGGUF`, `UnetLoaderGGUF`, `VaeGGUF`
- Các file model GGUF phải nằm đúng thư mục:
  - `Qwen2.5-VL-7B-Instruct-abliterated.Q4_K_S.gguf`
  - `qwen-rapid-nsfw-v9.0-Q4_K_S.gguf`
  - `pig_qwen_image_vae_fp32-f16.gguf`
