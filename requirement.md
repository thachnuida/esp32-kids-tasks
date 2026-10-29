# BẢN YÊU CẦU KỸ THUẬT (PRD / TECHNICAL REQUIREMENTS)

**Dự án:** Hệ thống Game Nuôi Thú Ảo Quản Lý Công Việc Cho Trẻ Em (ESP32 + Backend Extension)

---

## I. TỔNG QUAN HỆ THỐNG & KIẾN TRÚC (SYSTEM ARCHITECTURE)

Hệ thống hoạt động theo mô hình **Server-Driven UI (Thin Client)**. Backend chịu trách nhiệm xử lý toàn bộ logic game, quản lý tài nguyên đồ họa (Local Assets), vẽ giao diện thành hình ảnh JPEG kèm bản đồ vùng tương tác (Hotspots JSON). ESP32 đóng vai trò là thiết bị hiển thị, phản hồi cảm ứng tức thì và gửi dữ liệu sự kiện lên Backend.

**Cập nhật hợp đồng tương tác:** Mỗi hotspot chứa đường dẫn API thực tế (`api`), HTTP method (`method`) và JSON body (`body`, chỉ cho POST). ESP32 và web emulator thực thi request do server trả về, không ánh xạ tên action/ID nút sang API trong client. Backend quyết định màn hình kế tiếp và URL làm mới.

```text
┌────────────────────────────────────────┐          HTTP GET / POST (Wi-Fi LAN)          ┌─────────────────────────────────────────┐
│              ESP32 CLIENT              │ ────────────────────────────────────────────► │             BACKEND SERVER              │
│ - Màn hình 3.5" (480x320) + Cảm ứng    │                                               │ - Quản lý Công việc & Trẻ em (Đã có)    │
│ - Tải & Hiển thị ảnh JPEG              │ ◄──────────────────────────────────────────── │ - Game Logic Engine (EXP, Level, Stats) │
│ - Phản hồi cảm ứng tại chỗ (1ms)       │    JPEG Image URL + Dynamic Hotspots JSON     │ - Dynamic UI Generator (Sharp/SVG)      │
│ - Wi-Fi Manager + Storage (NVS)        │                                               │ - Local Asset Manager (Pixel Art PNGs)  │
└────────────────────────────────────────┘                                               └─────────────────────────────────────────┘

```

---

## II. YÊU CẦU PHÁT TRIỂN BACKEND (BACKEND EXTENSIONS)

### 1. Game Logic Engine

* **Thuộc tính Thú cưng:**
* `EXP` (Kinh nghiệm): Hoàn thành việc lần đầu nhận **số sao của việc × 100 EXP** (việc 0 sao không có EXP).
* `Level` (Cấp độ, 1–50): Tính từ EXP theo đường cong tuyến tính, lên cấp L cần thêm `140 × L` EXP; tổng EXP để đạt cấp L là `70 × (L − 1) × L` (cấp 2: 140, cấp 3: 420, cấp 10: 6.300, cấp 25: 42.000, cấp 50: 171.500). Trần cấp 50, EXP vẫn cộng tiếp. Mục tiêu: khoảng 480 EXP/ngày (~80% của 6 việc 1 sao) đạt cấp 50 sau khoảng 1 năm. Cấp luôn tính lại từ EXP, kể cả khi đổi đường cong hoặc sửa EXP.
* `Form` (Hình con vật, 1–20): `1 + floor((Level − 1) × 19 / 49)`, khoảng 2,5 cấp một hình, không bỏ qua hình nào (cấp 1–3: hình 1, cấp 12: hình 5, cấp 25: hình 10, cấp 50: hình 20).
* `Stage` (Tầng tiến hóa) theo hình: `egg` (hình 1) $\rightarrow$ `baby` (hình 2-4) $\rightarrow$ `adult` (hình 5-9) $\rightarrow$ `ultimate` (hình 10+).
* `Heart` (Tim/Hạnh phúc, 0-100%): Tự giảm 5%/2 tiếng. Tăng khi bé bấm `CHƠI`.
* `Energy` (Năng lượng = Đói/No, 0-100%; 100% là no căng, 0% là đói lả): Tự giảm 5%/tiếng trong khoảng 06:30–21:30 (giờ Việt Nam), không giảm ban đêm vì thú cưng đang ngủ. Tăng khi bé bấm `ĂN`. Năng lượng không còn gắn với việc đi ngủ; nhiệm vụ "Đi ngủ đúng giờ" chỉ nhận thưởng EXP/Vàng như việc thường.
* `Health` (Sức khỏe, 0-100%): Lưu trong `game_profiles`, mặc định 100%. Cứ mỗi 2 tiếng: giảm 10% nếu `Energy` < 15%, giảm 5% nếu `Heart` < 15% (hai mức cộng dồn); nếu `Energy` ≥ 50% và `Heart` ≥ 50% thì tự hồi 2%. Tăng khi bé bấm `Y TẾ`.
* Mọi chỉ số luôn được giới hạn trong 0–100%.
* `Gold` (Vàng): Nhận được khi hoàn thành công việc (+10 đến +20 Vàng/việc).
* `Streak` (Chuỗi ngày ngoan): Đếm số ngày liên tiếp hoàn thành 100% việc được giao.

* **Hiệu ứng nút tương tác (trừ Vàng trước, không đủ Vàng thì từ chối và không đổi chỉ số):**

| Nút | Action | Giá | Hiệu ứng |
| --- | --- | --- | --- |
| `ĂN` | `FEED` | 10 Vàng | `Energy` +30%, `Heart` +5% |
| `CHƠI` | `PLAY` | 10 Vàng | `Heart` +15%, `Energy` −5% (chơi làm đói) |
| `Y TẾ` | `HEAL` | 15 Vàng | `Health` +30% |

* **Trạng thái thú cưng (`pet_state`):** Backend tính từ `Heart`, `Energy`, `Health` và giờ hiện tại mỗi lần render. Xét lần lượt từ trên xuống, **lấy trạng thái đầu tiên thỏa điều kiện**:

| Ưu tiên | `state` | Tên | Điều kiện | Hình vẽ |
| --- | --- | --- | --- | --- |
| 1 | `sick` | Ốm | `Health` < 30% | Nằm bẹp, mặt hơi xanh, khăn chườm trán, nhiệt kế, mắt lờ đờ |
| 2 | `sleep` | Ngủ | Ban đêm 21:30–06:30 (giờ Việt Nam) | Cuộn tròn, mắt nhắm, "Zzz", mũ ngủ |
| 3 | `starving` | Đói lả | `Energy` < 15% | Nằm sấp, mắt xoắn @@, bát ăn rỗng |
| 4 | `hungry` | Đói | `Energy` < 35% | Ngồi, chảy dãi, bong bóng nghĩ có đùi gà, chữ "ọc ọc" |
| 5 | `sad` | Buồn | `Heart` < 30% | Tai cụp, giọt nước mắt, đám mây mưa nhỏ trên đầu |
| 6 | `bored` | Chán | `Heart` < 55% | Mặt phẳng, mắt lim dim, bong bóng "..." |
| 7 | `ecstatic` | Siêu vui | Cả 3 chỉ số ≥ 85% | Nhảy lên, tim hồng bay quanh, lấp lánh |
| 8 | `happy` | Vui | Cả 3 chỉ số ≥ 60% | Mắt cong ^^, miệng cười, đuôi vẫy |
| 9 | `normal` | Bình thường | Không thỏa các điều kiện trên | Tư thế ngồi chuẩn, mặt bình thường |

* `sick` đứng trước `sleep` để phụ huynh/bé luôn thấy thú cưng cần chữa, kể cả ban đêm. Ngoài 9 trạng thái trên, ban đêm không hiển thị trạng thái khác.
* **Trạng thái phản ứng tạm thời:** Chỉ dùng cho màn hình trả về từ `POST /api/v1/action/interact` thành công, ghi đè trạng thái tính theo chỉ số:

| Action | `state` | Hình vẽ |
| --- | --- | --- |
| `FEED` | `eating` | Ôm bát ăn, má phồng |
| `PLAY` | `playing` | Vờn quả bóng len |
| `HEAL` | `healing` | Dán băng cá nhân, chữ thập xanh lấp lánh |

* Màn hình phản ứng trả thêm `refresh_after_ms: 8000`; thiết bị tự làm mới bằng `screen_url` sau 8 giây (hoặc sớm hơn khi chuyển màn hình) và quay về trạng thái tính theo chỉ số; backend không lưu trạng thái phản ứng. Interact bị từ chối (không đủ Vàng) không hiển thị phản ứng.


* **API Xử lý Tương tác Game:**
* `POST /api/v1/action/interact`: Nhận `{ "child": "AN", "action": "FEED" | "PLAY" | "HEAL" }`. Trừ Vàng, áp dụng hiệu ứng theo bảng nút tương tác, cộng 10 EXP, rồi trả về màn hình hoạt động `ACTIVITY_SCREEN`: thú đang ăn/chơi/khám ở một bối cảnh ngẫu nhiên (ăn: dã ngoại, vườn trái cây, nhà bếp, nhà hàng; chơi: công viên, đồng ruộng, khu vui chơi, bãi biển; y tế: phòng khám, vườn thuốc, suối nước nóng) kèm nút `BTN_BACK_HOME` "Trở về màn hình chính". `refresh_after_ms: 10000` và `screen_url` là màn hình chính nên thiết bị tự quay về sau 10 giây. Ảnh nền sinh bằng `server/static/assets/activities/gen_activities.mjs`.
* `POST /api/v1/action/complete-task`: Nhận `{ "child": "AN", "task_id": 101 }`. Đổi trạng thái task thành "Đã xong", cộng `EXP` + `Gold`, kiểm tra lên cấp/tiến hóa và trả về dữ liệu màn hình mới.
* `GET /api/v1/screen/main`: Trả màn hình chính.
* `GET /api/v1/screen/tasks?child=1&date=YYYY-MM-DD`: Trả màn hình việc cho trẻ/ngày. Có thể dùng `date=prev` hoặc `date=next` kèm `from=YYYY-MM-DD` để chuyển từ ngày đang xem, không luôn tính từ hôm nay.
* `child` có thể là ID trẻ (ưu tiên trong hotspots) hoặc tên như `AN`. Các request API thiết bị dùng `Authorization: Bearer <DEVICE_API_KEY>`; không nhúng khóa vào ảnh, hotspots hoặc mã nguồn.
* Complete lần đầu nhận `số sao × 100` EXP và 10–20 vàng ngẫu nhiên, lưu phần thưởng cố định cho task (sửa số sao sau đó không đổi phần thưởng đã lưu). Uncomplete trừ lại đúng EXP/vàng đã thưởng; complete lại cộng đúng số cũ, không random lại. Gửi lặp cùng trạng thái không cộng/trừ thêm. Level/stage tính lại theo EXP khi tăng hoặc giảm. Vàng được phép âm nếu đã tiêu trước khi thu hồi, không được mua đồ khi không đủ vàng. Xóa việc đã hoàn thành cũng thu hồi phần thưởng. Áp dụng nhất quán cho API thiết bị và quản lý; vàng game tách biệt với sao tuần.
* `POST /api/v1/action/uncomplete-task`: Nhận cùng body như complete-task, đổi trạng thái thành chưa xong và trả màn hình cùng EXP/vàng đã điều chỉnh.
* POST hoàn thành việc với `return_screen: "tasks"` trong body trả ngay màn hình việc của ngày task; bỏ trường này vẫn trả trang chủ. POST interact trả trang chủ đã cập nhật.



### 2. UI Generator Engine (Render Ảnh & Hotspots)

Xây dựng module vẽ giao diện khung hình $480 \times 320$ px và xuất ra file JPEG (chất lượng 80) kèm JSON Hotspots. Triển khai hiện tại dùng Node.js `Sharp` để rasterize SVG, ghép PNG local và nén JPEG; không yêu cầu client vẽ lại giao diện.

* **Màn hình chính (Split-Screen 2 Bé):**
* Kích thước: $480 \times 320$ px.
* Chia đôi màn hình: Nửa trái (Bé 1), Nửa phải (Bé 2).
* Hiển thị: Thanh trạng thái TopBar, Ảnh thú cưng/Phòng ngủ, 3 thanh chỉ số (Tim, Năng lượng/No, Sức khỏe), số Vàng và 8 Nút cảm ứng dưới đáy (`ĂN`, `CHƠI`, `Y TẾ`, `VIỆC` cho mỗi bé).


* **Phong cảnh sau thú cưng (`src/scene.js`):** Mỗi nửa màn hình chính có khung cảnh pixel art 216×124 px tại `x = 12 + 240 × slot`, `y = 66` (vẽ ở nửa độ phân giải rồi phóng ×2), nằm giữa dòng cấp độ và các thanh chỉ số. Bé trái (Cortis) là đồng cỏ hoa, bé phải (báo) là thảo nguyên có cây keo.
* Theo giờ Việt Nam: bầu trời đổi màu theo 6 khoảng (đêm, rạng sáng 05:00, ngày 07:00, chiều 16:00, hoàng hôn 17:30, tối 19:00, đêm 21:00); mặt trời (06:00–18:30) và trăng khuyết đi theo cung trời; cảnh tối dần về đêm, có sao.
* Ngẫu nhiên có seed: thời tiết theo ngày, chung cho cả nhà (nắng 55%, nhiều mây 25%, mưa 13%, cầu vồng 7%); bố cục đồi, mây, hoa, cỏ cố định trong ngày, mây trôi dần; mỗi 10 phút đổi "khách ghé thăm" (chim, bướm ban ngày; đom đóm buổi tối; sao băng ban đêm).
* Mọi yếu tố thời gian làm tròn theo khung 10 phút, nên ảnh chỉ đổi tối đa mỗi 10 phút và thiết bị bỏ qua tải được khi không đổi. Ảnh toàn màn hình tự hạ chất lượng JPEG (80 → 74 → 68 → 60 → 50) để không vượt 47 KB; khung animation cũng hạ chất lượng để vừa 40 KB.


* **Màn hình Công việc (Task Screen cho 1 Bé):**
* Kích thước: $480 \times 320$ px.
* Hiển thị: TopBar, Nút `HÔM QUA`, `NGÀY MAI`, Thứ - Ngày/Tháng/Năm đang xem.
* Danh sách công việc: Lưới 2 Cột $\times$ 4 Dòng (Tối đa 8 việc/trang). Mỗi ô gồm Checkbox + Tên việc tiếng Việt + Số vàng thưởng.
* Đáy màn hình: Nút màu đỏ `TRỞ VỀ MÀN HÌNH CHÍNH`.


* **Cấu trúc JSON API Trả về:**
```json
{
  "screen_type": "TASK_SCREEN",
  "image_url": "http://<SERVER_IP>:<PORT>/static/renders/screen_abcd1234.jpg",
  "screen_url": "/api/v1/screen/tasks?child=1&date=2026-10-27",
  "child": { "id": 1, "name": "Bé An" },
  "date": "2026-10-27",
  "hotspots": [
    {
      "id": "BTN_PREV_DAY", "x1": 10, "y1": 35, "x2": 110, "y2": 68,
      "api": "/api/v1/screen/tasks?child=1&date=prev&from=2026-10-27", "method": "GET"
    },
    {
      "id": "BTN_NEXT_DAY", "x1": 370, "y1": 35, "x2": 470, "y2": 68,
      "api": "/api/v1/screen/tasks?child=1&date=next&from=2026-10-27", "method": "GET"
    },
    {
      "id": "TASK_101", "x1": 10, "y1": 77, "x2": 235, "y2": 115, "taskId": 101,
      "api": "/api/v1/action/complete-task", "method": "POST",
      "body": { "child": 1, "task_id": 101, "return_screen": "tasks" }
    },
    {
      "id": "BTN_BACK_HOME", "x1": 100, "y1": 275, "x2": 380, "y2": 312,
      "api": "/api/v1/screen/main", "method": "GET"
    }
  ]
}

```

**Quy tắc hợp đồng JSON:**
* GET và POST thành công đều trả `screen_type`, `image_url`, `screen_url`, `hotspots` ở cấp cao nhất. Client hiển thị ngay phản hồi, không tự suy luận màn hình hoặc gọi thêm API theo tên action.
* `refresh_after_ms` (tùy chọn, số nguyên ms): backend yêu cầu lần tự làm mới kế tiếp sớm hơn mặc định, hiện dùng 8000 cho màn hình phản ứng. Firmware giới hạn trong 3 giây–5 phút; thiếu trường này thì dùng mặc định 5 phút.
* `animations` (tùy chọn, màn hình chính): tối đa 2 mục `{ id, x, y, w, h, interval_ms, frames: [url, ...] }`, tối đa 4 khung. Mỗi khung là JPEG `w×h` (hiện 120×128 tại `x = 60 + 240 × slot`, `y = 64`) đã ghép sẵn nền, sprite và bong bóng lời thoại; khung 0 trùng vùng tương ứng trong `image_url`. URL khung tuyệt đối như `image_url` và đặt tên theo hash nội dung. Khung trùng khung trước (ví dụ trạng thái mắt ^^ không có khung chớp mắt) bị bỏ. Tổng dung lượng khung ≤ 40 KB (`ANIMATION_BYTES_LIMIT`); vượt thì con vật đó không có animation. Mục không hợp lệ bị bỏ qua, không làm hỏng màn hình.
* `screen_url` là đường dẫn GET để làm mới màn hình hiện tại; backend trả đủ trẻ/ngày trong URL khi cần. URL khởi động mặc định là `/api/v1/screen/main`.
* `api` phải là đường dẫn tương đối bắt đầu bằng `/api/v1/` trên server đã cấu hình; client không thực thi URL ngoài hoặc đường dẫn vượt phạm vi này.
* `method` bắt buộc là `GET` hoặc `POST`. GET không có `body`; POST có `body` là JSON object và gửi `Content-Type: application/json`.
* Không còn trường `action` ở cấp hotspot. Trường `action` trong **body của API interact** (ví dụ `{ "child": 1, "action": "FEED" }`) là dữ liệu nghiệp vụ do backend xử lý; client gửi nguyên body, không phân tích FEED/PLAY/HEAL.
* `id` chỉ định danh vùng để log. `taskId` là metadata ô việc, không dùng để dựng request hoặc suy luận trạng thái checkbox trên ESP32.
* Mỗi màn hình tối đa 12 hotspots; lưới 8 việc và 3 nút điều hướng cần 11. Tọa độ phải nằm trong khung 480×320.
* Backend giữ trường `screen` lồng trong phản hồi POST để hỗ trợ consumer cũ; client mới dùng dữ liệu màn hình ở cấp cao nhất.
* **Thay đổi không tương thích với firmware dùng tên action cũ:** cập nhật backend, nạp firmware mới và tải lại emulator cùng đợt.


### 3. Local Asset Manager (Quản lý Đồ Họa Local)

* **Lưu trữ Asset tĩnh:** Bộ ảnh Pixel Art PNG trong suốt ($100 \times 100$ px) được lưu tại thư mục `static/assets/pets/`:
```text
static/assets/pets/{pet_type}/{stage}_{state}.png

```


* **Bộ ảnh con vật theo trẻ:** `static/assets/pets/kid<slot>/animal_lv<NN>_<state>.png`, `slot` là vị trí trên màn hình (0 = trái, 1 = phải), `NN` là **hình** 01–20 tính từ cấp (không phải số cấp). Bộ `{pet_type}/{stage}_{state}.png` bên trên chỉ còn dùng khi thiếu bộ ảnh của trẻ.
* **Cấu trúc File Asset:**
* `{stage}`: `egg`, `baby`, `adult`, `ultimate`.
* `{state}`: 9 trạng thái theo chỉ số `sick`, `sleep`, `starving`, `hungry`, `sad`, `bored`, `ecstatic`, `happy`, `normal` và 3 trạng thái phản ứng `eating`, `playing`, `healing` (xem mục Trạng thái thú cưng).


* **Logic ghép ảnh:** Hàm `get_pet_sprite()` nhận `level` và `state` đã tính (từ `heart`, `energy`, `health`, giờ hiện tại hoặc action vừa thực hiện) để lấy file PNG tương ứng đè lên phông nền phòng ngủ trước khi nén thành file JPEG $480 \times 320$ px gửi cho ESP32.
* **Dọn ảnh render:** Server chạy schedule mỗi 24 giờ từ lúc khởi động, xóa riêng file JPEG `static/renders/screen_<hash>.jpg` có thời gian sửa đổi cũ ít nhất 24 giờ. Không xóa ảnh vừa tạo/render lại, sprite PNG, file tạm hoặc thư mục con; log kết quả/lỗi và dừng timer khi server tắt. Do quét định kỳ, ảnh có thể tồn tại gần 48 giờ.

---

## III. YÊU CẦU PHÁT TRIỂN ESP32 FIRMWARE (THIN CLIENT)

### 1. Cấu hình Phần cứng & Thư viện

* **Chíp điều khiển:** ESP32 / ESP32-S3 / ESP32-WROVER (có PSRAM).
* **Màn hình & Cảm ứng:** TFT 3.5" (320x480) ST7796 / ILI9488 + Chip cảm ứng (FT6236 / GT911 / XPT2046).
* **Ngoại vi khác:** Buzzer (Còi chip phát âm thanh phản hồi), Nút bấm vật lý Reset/Config.
* **Thư viện C++ bắt buộc:** `LovyanGFX` (hoặc `TFT_eSPI`), `TJpgDec`, `ArduinoJson`, `WiFiManager`, `Preferences`.

### 2. Luồng Cấu hình Mạng (WiFiManager & Captive Portal)

* **Khởi động:** Đọc `ssid`, `password`, `server_url` và Device API key từ bộ nhớ Flash (`Preferences.h`).
* **Nếu chưa có cấu hình hoặc giữ Nút vật lý 5 giây:**
1. ESP32 phát Wi-Fi AP tên: `NuoiThu-Setup`.
2. Tự bật Captive Portal trên điện thoại người dùng.
3. Cho phép người dùng chọn Wi-Fi nhà + nhập `Server URL` gốc (ví dụ `http://192.168.1.100:3000`, không kèm `/api`) và Device API key.
4. Lưu cấu hình vĩnh viễn vào NVS Flash và restart.


* **HTTP Web Config Nội bộ:** Mở route `http://<ESP32_IP>/config` cho phép đổi `Server URL` trực tiếp từ trình duyệt điện thoại khi đang chung mạng Wi-Fi.
* **Serial Monitor:** Baud 115200. Sau mỗi lần nhận IP, kể cả kết nối lại, log IP ESP32 và URL `http://<ESP32_IP>/config`; không log mật khẩu hoặc API key.
* **Trạng thái hiện tại:** Nút GPIO 32 giữ 5 giây được kiểm tra lúc khởi động. Lưu cấu hình hiện tiếp tục chạy, chưa tự restart; giữ nút khi đang chạy và restart sau lưu vẫn là các yêu cầu chưa triển khai.

### 3. Logic Xử lý Giao diện & Cảm ứng (Core Loop)

* **Lấy dữ liệu:** Gửi HTTP GET tới `server_url + "/api/v1/screen/main"` khi khởi động. Các lần tự làm mới dùng `server_url + screen_url` do backend trả về.
* **Tải & Render ảnh:** Lấy `image_url` từ JSON, dùng `HTTPClient` tải JPEG, giải mã bằng `TJpgDec` và đẩy ra màn hình bằng `TFT_eSPI` trong triển khai hiện tại. API key chỉ gửi trong request API, không gửi kèm URL ảnh.
* **Animation thú cưng:** Cấp phát sẵn vùng nhớ khung 40 KB lúc khởi động (cùng 2 bộ đệm JPEG 48 KB), không cấp phát lại khi chạy. Tác vụ mạng tải các khung vào vùng này ngay sau ảnh màn hình, chỉ trong lúc request đang xử lý; lỗi tải khung chỉ tắt animation. Vòng lặp chính vẽ khung kế tiếp bằng `TJpgDec.drawJpg(x, y, ...)` theo `interval_ms`, tạm dừng khi đang có request, highlight, thông báo/lỗi hoặc mất Wi-Fi; vẽ lại toàn màn hình thì quay về khung 0. Bỏ qua tải ảnh khi `image_url` không đổi chỉ áp dụng khi các khung hiện có còn hợp lệ.
* **Lưu Hotspots:** Parse và lưu tối đa 12 vùng trong RAM, gồm tọa độ, `api`, `method`, `body` và metadata phản hồi cục bộ.
* **Phản hồi cảm ứng cục bộ (không chờ API):**
* Khi bé chạm cảm ứng tại tọa độ $(X, Y)$:
* Chạy vòng lặp duyệt `currentHotspots`: Nếu $(X, Y)$ nằm trong $[x1, y1, x2, y2]$:
1. **Phát âm thanh:** Kích hoạt Buzzer kêu `Beep!` (2000Hz, 100ms).
2. **Highlight tại chỗ:** Vẽ viền trắng/vàng bên trong mọi hotspot được nhấn (ô việc, điều hướng, tương tác thú), giữ trong lúc chờ request. Không tự đổi checkbox; ảnh server quyết định trạng thái thật.
3. **Gửi Request ngầm:** Đưa request vào tác vụ FreeRTOS nền. Gọi `server_url + hotspot.api` bằng `hotspot.method` và gửi nguyên `hotspot.body` nếu là POST. Không có switch/if theo FEED, OPEN_TASKS, PREV_DAY, NEXT_DAY hoặc ID nút để chọn API.
4. **Cập nhật màn hình:** Nhận gói JSON + JPEG mới từ Server trả về và vẽ lại khung hình hoàn chỉnh, xóa highlight. Giữ JPEG hiện tại trong RAM để khôi phục khi không gửi được request hoặc request lỗi, rồi hiện thông báo lỗi.

* **Điều phối:** Trong khi request đang xử lý, không nhận thêm thao tác; log rõ lý do bỏ qua. Tự làm mới mỗi 5 phút, hoặc sau `refresh_after_ms` nếu server gửi; nếu `image_url` trả về trùng ảnh đang hiển thị (tên ảnh theo hash nội dung) thì chỉ cập nhật hotspots/`screen_url`, không tải lại JPEG và không vẽ lại, trừ khi màn hình đang có thông báo/lỗi đè lên. Khi lỗi, chờ ít nhất 10 giây sau khi request kết thúc trước khi tự thử lại (khoảng chờ này chỉ áp dụng sau request lỗi). Lấy mốc thời gian sau khi xử lý/vẽ kết quả để tránh phép trừ unsigned với timestamp cũ gây vòng lặp tải liên tục.
* **Tọa độ cảm ứng:** Gốc trái trên `(0,0)`, phải dưới `(479,319)`. Với XPT2046 rotation 1 hiện tại, raw X quy đổi thành X màn hình đảo chiều; raw Y thành Y màn hình, không hoán đổi hai trục.
* **Chẩn đoán Serial:** Log khởi tạo touch, DOWN (raw X/Y, áp lực, mapped X/Y, pending), HIT/MISS, UP, method/API của hotspot, lỗi request và danh sách vùng sau mỗi lần tải màn hình. Không log liên tục khi giữ tay.




---

## IV. BẢNG MÔ TẢ VÙNG TƯƠNG TÁC (TOUCH MAP REFERENCE)

| Màn hình | Tên Vùng (Hotspot ID) | Tọa độ $X1, Y1 \rightarrow X2, Y2$ | Request do hotspot cung cấp |
| --- | --- | --- | --- |
| **MAIN** | `BTN_FEED_1` | $(7,274) \rightarrow (58,305)$ | `POST /api/v1/action/interact` với `{"child":1,"action":"FEED"}` |
| **MAIN** | `BTN_PLAY_1` | $(64,274) \rightarrow (115,305)$ | `POST /api/v1/action/interact` với `{"child":1,"action":"PLAY"}` |
| **MAIN** | `BTN_HEAL_1` | $(121,274) \rightarrow (172,305)$ | `POST /api/v1/action/interact` với `{"child":1,"action":"HEAL"}` |
| **MAIN** | `BTN_TASKS_1` | $(178,274) \rightarrow (229,305)$ | `GET /api/v1/screen/tasks?child=1` |
| **TASK** | `BTN_PREV_DAY` | $(10,35) \rightarrow (110,68)$ | `GET /api/v1/screen/tasks?child=1&date=prev&from=2026-10-27` |
| **TASK** | `BTN_NEXT_DAY` | $(370,35) \rightarrow (470,68)$ | `GET /api/v1/screen/tasks?child=1&date=next&from=2026-10-27` |
| **TASK** | `TASK_<taskId>` | Cột `c=i%2`, dòng `r=floor(i/2)`; góc trái `(10+235c,77+43r)`, kích thước `225×38`, `i=0..7` | `POST /api/v1/action/complete-task` với `{"child":1,"task_id":101,"return_screen":"tasks"}` |
| **TASK** | `BTN_BACK_HOME` | $(100,275) \rightarrow (380,312)$ | `GET /api/v1/screen/main` |

ID trẻ `1`, task `101` và ngày trong bảng chỉ là ví dụ. Backend xuất ID/ngày thực tế vào `api`/`body`; bé thứ hai ở màn hình chính có tọa độ X cộng thêm 240. Client luôn dùng hotspots trả về, không hard-code bảng tọa độ hoặc request này.

---

## V. KỊCH BẢN KIỂM THỬ (TESTING SCENARIOS)

1. **Test Mất mạng Wi-Fi:** Ngắt Wi-Fi nhà $\rightarrow$ ESP32 hiển thị icon mất mạng và tự thử kết nối lại sau mỗi 10 giây mà không bị reset đơ máy.
2. **Test Cảm ứng Nhạy:** Chạm vào ô việc $\rightarrow$ Phải nghe tiếng Beep và thấy ô tick đổi màu xanh lập tức trong $<10\text{ms}$ trước khi ảnh từ Server load xong.
3. **Test Tiến hóa:** Giả lập trên Backend bé từ 41.500 EXP (cấp 24, hình 9) hoàn thành việc 5 sao lên 42.000 EXP $\rightarrow$ cấp 25, hình 10, Server tự chuyển `stage` từ `adult` sang `ultimate`, render ảnh thú cưng dạng Thần thoại mới toàn màn hình cho ESP32 hiển thị.
4. **Test request động:** Thêm hotspot có `api`/`method`/`body` mới hợp lệ trên backend, không sửa bảng ánh xạ trong firmware/emulator; client phải gửi đúng request và hiển thị screen JSON trả về.
5. **Test chuyển ngày:** Từ ngày đang xem, nhấn NGÀY MAI rồi HÔM QUA phải về đúng ngày cũ; refresh dùng `screen_url`, không tự về hôm nay.
6. **Test POST:** Hoàn thành việc phải nhận screen TASK đã cập nhật trực tiếp từ POST; interact nhận screen MAIN. Không cần thêm GET theo suy luận phía client; gửi lại task không thưởng trùng.
7. **Test pending và retry:** Khi chờ API/JPEG, chạm tiếp bị bỏ qua có log; sau hoàn tất nhận touch lại. Lỗi mạng không gây vòng lặp request liên tục.
8. **Test tọa độ:** Chạm bốn góc phải tương ứng trái trên `(0,0)`, phải trên `(479,0)`, trái dưới `(0,319)`, phải dưới `(479,319)` gần đúng trong sai số calibration.
9. **Test trạng thái thú cưng:** Đặt chỉ số ở từng ngưỡng (ví dụ `Health`=29% → `sick` kể cả ban đêm; `Energy`=14% ban ngày → `starving`; `Heart`=29% với `Energy` đủ → `sad`; cả 3 chỉ số 85% → `ecstatic`) và kiểm tra đúng sprite. Bấm `ĂN` thành công phải trả sprite `eating`; GET `screen_url` ngay sau đó trả lại trạng thái theo chỉ số. Ban đêm `Energy` không giảm.
10. **Test hợp đồng sai:** Từ chối hotspot thiếu API/method, URL ngoài `/api/v1/`, method không hỗ trợ, body không hợp lệ hoặc vùng vượt kích thước màn hình; không gửi khóa thiết bị ra ngoài server đã cấu hình.

---

## VI. MÔ PHỎNG THIẾT BỊ TRÊN WEB (`/emulator`)

* Phục vụ trang `/emulator` trên cùng backend; nhập Device API key thủ công, không nhúng khóa vào HTML, không lưu localStorage/cookie. Key chỉ ở bộ nhớ trang và được xóa khi ngắt hoặc tải lại.
* Hiển thị JPEG thật trên canvas 480×320, quy đổi tọa độ click/touch theo kích thước CSS để dùng được trên máy tính và điện thoại.
* Dùng đúng hợp đồng `api`/`method`/`body` và `screen_url` như ESP32, không có bảng ánh xạ action. Chạy animation thú cưng từ `animations` như firmware (tạm dừng khi đang chờ request; khung lỗi chỉ tắt animation). Tự làm mới giống firmware: mặc định 5 phút, theo `refresh_after_ms` nếu server gửi (giới hạn 3 giây–5 phút), bỏ qua tải ảnh khi `image_url` không đổi, chờ ít nhất 10 giây sau request lỗi; ngắt kết nối thì dừng hẹn giờ. Có tick xanh tạm cho ô việc, chặn thao tác khi pending và hiển thị lỗi rõ ràng.
* Có bật/tắt viền hotspots, Trang chủ, Tải lại, Ngắt, log tọa độ HIT/MISS, method/API, HTTP status/thời gian phản hồi và JSON gần nhất.
* Đây là client gọi **API thật**, các thao tác thay đổi dữ liệu gia đình hiện tại; dùng database thử riêng khi cần cô lập. Không mô phỏng SPI, calibration vật lý, buzzer hay captive portal.
* Xác minh backend/emulator bằng `npm run check` và `npm test` trong thư mục `server`; sau sửa firmware, build bằng `platformio run -d esp32` cho môi trường `esp32-035`. Kiểm tra độ trễ touch và phần cứng vẫn cần ESP32 thật.