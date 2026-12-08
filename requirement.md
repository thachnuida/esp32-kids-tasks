# BẢN YÊU CẦU KỸ THUẬT (PRD / TECHNICAL REQUIREMENTS)

**Dự án:** Hệ thống Nông Trại Mini Quản Lý Công Việc Cho Trẻ Em (ESP32 + Backend Extension)

---

## I. TỔNG QUAN HỆ THỐNG & KIẾN TRÚC (SYSTEM ARCHITECTURE)

Hệ thống hoạt động theo mô hình **Server-Driven UI (Thin Client)**. Backend chịu trách nhiệm xử lý toàn bộ logic nông trại và duyệt việc, quản lý tài nguyên đồ họa (Local Assets), vẽ giao diện thành hình ảnh JPEG kèm bản đồ vùng tương tác (Hotspots JSON). ESP32 đóng vai trò là thiết bị hiển thị, phản hồi cảm ứng tức thì và gửi dữ liệu sự kiện lên Backend.

**Cập nhật hợp đồng tương tác:** Mỗi hotspot chứa đường dẫn API thực tế (`api`), HTTP method (`method`) và JSON body (`body`, chỉ cho POST). ESP32 và web emulator thực thi request do server trả về, không ánh xạ tên action/ID nút sang API trong client. Backend quyết định màn hình kế tiếp và URL làm mới.

```text
┌────────────────────────────────────────┐          HTTP GET / POST (Wi-Fi LAN)          ┌─────────────────────────────────────────┐
│              ESP32 CLIENT              │ ────────────────────────────────────────────► │             BACKEND SERVER              │
│ - Màn hình 3.5" (480x320) + Cảm ứng    │                                               │ - Quản lý Công việc & Trẻ em (Đã có)    │
│ - Tải & Hiển thị ảnh JPEG              │ ◄──────────────────────────────────────────── │ - Nông trại + Duyệt việc (sao, ô đất)   │
│ - Phản hồi cảm ứng tại chỗ (1ms)       │    JPEG Image URL + Dynamic Hotspots JSON     │ - Dynamic UI Generator (Sharp/SVG)      │
│ - Wi-Fi Manager + Storage (NVS)        │                                               │ - Local Asset Manager (Pixel Art PNGs)  │
└────────────────────────────────────────┘                                               └─────────────────────────────────────────┘

```

---

## II. YÊU CẦU PHÁT TRIỂN BACKEND (BACKEND EXTENSIONS)

### 1. Nông trại mini & Duyệt việc

Chi tiết thiết kế: `docs/superpowers/specs/2026-12-08-mini-farm-design.md`. Game nuôi thú (thú cưng, vàng, EXP/cấp độ, tim/năng lượng/sức khỏe, chuỗi ngày, chốt sao tuần) đã bị **loại bỏ hoàn toàn**.

* **Một số dư sao duy nhất** (bảng `ledger`), dùng chung cho đổi quà và nông trại. Số dư được phép âm (ví dụ bỏ duyệt sau khi bé đã tiêu sao); khi âm, bé không gieo/tưới được nhưng vẫn bán được cây chín.
* **Duyệt việc (không chốt tuần):** `chưa xong` → bé đánh dấu trên máy → `chờ duyệt` (⏳) → ba mẹ **Xác nhận** trên web → `đã duyệt` (⭐). Sao cộng vào ledger **ngay lúc duyệt** (kind `task`). **Bỏ duyệt** trừ sao (`task_reversal`), việc về `chờ duyệt`. Sửa số sao/xóa/bỏ hoàn thành việc đã duyệt ghi phần chênh lệch. Không có hạn duyệt. Web có danh sách chờ duyệt của mọi ngày/mọi bé, nút **Duyệt tất cả** theo bé và **Xong & duyệt**.
* **Phạm vi của máy:** đánh dấu/bỏ đánh dấu việc của **7 ngày gần nhất** của trẻ đang hoạt động. Bỏ đánh dấu chỉ khi còn `chờ duyệt`; việc `đã duyệt` bị khóa trên máy (chỉ ba mẹ sửa).
* **Vườn:** mỗi bé **3 ô đất** (slot 0–2). Ngày tính theo giờ Việt Nam.

| Cây | Hạt | Số ngày tưới | Nước (mỗi lần) | Tổng tốn | Bán | Lời |
| --- | --- | --- | --- | --- | --- | --- |
| Rau cải | 1⭐ | 2 | 1⭐ | 3⭐ | 4⭐ | +1 |
| Cà rốt | 2⭐ | 3 | 1⭐ | 5⭐ | 7⭐ | +2 |
| Bí ngô | 3⭐ | 4 | 1⭐ | 7⭐ | 10⭐ | +3 |

* Giá hạt, số ngày, giá bán, giá nước và **trần lời tuần** (mặc định **10⭐/tuần cho mỗi bé**) do ba mẹ chỉnh trên web. Giá và số ngày được chụp lại lúc gieo, đổi giá không ảnh hưởng cây đang trồng.
* **Vòng đời ô đất** (tính lười khi đọc, không cần tác vụ định kỳ):
  * Trống → **gieo** (trả giá hạt, `farm_seed`) → đang lớn.
  * **Tưới** tối đa 1 lần/ngày (lần hai bị từ chối), trả giá nước (`farm_water`); ngày gieo cũng tưới được.
  * **Chín**: đã tưới đủ số ngày và hôm nay > ngày tưới cuối (sáng hôm sau). Cây chín không bao giờ hỏng.
  * **Héo**: hôm nay ≥ lần chăm cuối + 2 (bỏ trọn một ngày); vẫn tưới được, tưới xong hết héo.
  * **Chết**: hôm nay ≥ lần chăm cuối + 3; bé mất số sao đã bỏ vào; bấm ô để dọn (miễn phí).
  * Hình theo giai đoạn: hạt, mầm, cây non, chín, héo, chết.
* **Bán & trần lời tuần** (tuần thứ Hai–Chủ nhật): `cost` = hạt + nước đã trả; `lời` = giá bán − cost; `còn_lại` = trần − lời đã nhận trong tuần (không âm). Tiền nhận = `cost + min(lời, còn_lại)` (`farm_sell`); bé không bao giờ lỗ khi bán. Mỗi lần bán ghi vào `farm_sales` để tính “Lời tuần +x/10⭐”.
* Thiếu sao, đã tưới, vườn đầy… : server trả màn chính HTTP 200 kèm `notice`; chỉ dữ liệu sai mới trả 400. Mọi hành động nông trại là một transaction.
* **Chuyển đổi dữ liệu (chạy một lần khi khởi động):** việc đã hoàn thành của các tuần chưa chốt được đánh dấu đã duyệt và cộng sao (kind `migration`); tuần đã chốt chỉ đánh dấu đã duyệt; bỏ bảng `settlements` và bảng game thú cưng. Vàng/EXP/cấp/chỉ số thú không quy đổi ra sao. Các bước sao lưu và kiểm tra: xem `server/README.md`, mục “Nâng cấp từ game thú cưng”.

* **API thiết bị:**
  * `GET /api/v1/screen/main`: màn vườn hai bé.
  * `GET /api/v1/screen/seeds?child=&slot=`: bảng chọn hạt; `GET /api/v1/screen/prices?child=`: bảng giá, trần và lời tuần.
  * `POST /api/v1/action/farm`: nhận `{ "child": 1, "slot": 0, "action": "plant" | "water" | "sell" | "clear", "crop": "carot" }` (`crop` chỉ cho `plant`), trả màn chính kèm `notice` và `refresh_after_ms: 4000`.
  * `POST /api/v1/action/complete-task`: nhận `{ "child": 1, "task_id": 101 }`; chuyển việc sang `chờ duyệt` (chưa cộng sao) và trả màn hình mới.
  * `POST /api/v1/action/uncomplete-task`: cùng body; bỏ đánh dấu. Việc đã duyệt bị khóa: máy nhận màn việc mới kèm thông báo (HTTP 200).
  * `GET /api/v1/screen/tasks?child=1&date=YYYY-MM-DD`: màn việc cho trẻ/ngày. Có thể dùng `date=prev` hoặc `date=next` kèm `from=YYYY-MM-DD`.
  * API cũ `GET /api/device/dashboard` và `PATCH /api/device/tasks/:id` không còn `pet`, `pending_stars`.
  * `child` có thể là ID trẻ (ưu tiên trong hotspots) hoặc tên. Các request API thiết bị dùng `Authorization: Bearer <DEVICE_API_KEY>`; không nhúng khóa vào ảnh, hotspots hoặc mã nguồn.
* POST hoàn thành việc với `return_screen: "tasks"` trong body trả ngay màn hình việc của ngày task; bỏ trường này vẫn trả trang chủ. POST `farm` trả trang chủ đã cập nhật.

* **Web của ba mẹ:** các tab **Duyệt việc**, **Việc trong ngày**, **Việc cố định**, **Đổi quà**, **Nông trại** (bảng 3 cây, giá nước, trần lời tuần, xem vườn của bé), **Các con**, **Lịch sử sao** (hiện các loại giao dịch `task`, `task_reversal`, `correction`, `migration`, `bonus`, `redemption`, `farm_seed`, `farm_water`, `farm_sell` bằng tiếng Việt).



### 2. UI Generator Engine (Render Ảnh & Hotspots)

Xây dựng module vẽ giao diện khung hình $480 \times 320$ px và xuất ra file JPEG (chất lượng 80) kèm JSON Hotspots. Triển khai hiện tại dùng Node.js `Sharp` để rasterize SVG, ghép PNG local và nén JPEG; không yêu cầu client vẽ lại giao diện.

* **Màn hình chính (Split-Screen 2 Bé):**
* Kích thước: $480 \times 320$ px. Nửa trái (Bé 1), nửa phải (Bé 2), mỗi bé một **khung gỗ** riêng, rãnh tối ở giữa.
* Thanh trên cùng: ⭐ số dư, tên bé, ngày (Thứ, dd/mm/yyyy). Không có vùng bấm ở thanh trên.
* Mỗi vườn: nền trời đổi theo giờ/thời tiết (giữ cơ chế `src/scene.js`), nhãn **“Lời tuần +x/10⭐”** ở giữa trên nền trời, **3 ô đất** cao khoảng 180 px (nhãn trên: tên cây + tiến độ `watered/ngày` hoặc “Chín!”; nhãn dưới: hành động của ô như “Tưới -1⭐”, “Bán 7⭐”, “Đã tưới”, “Gieo hạt”), dải 3 nút sát đáy: **HẠT**, **GIÁ**, **VIỆC**.
* **Bấm vào ô đất** làm đúng việc của ô: trống → bảng hạt cho ô đó; đang lớn chưa tưới hôm nay (kể cả héo) → tưới; đã tưới hôm nay → thông báo “mai tưới tiếp”; chín → bán; chết → dọn.
* Sau mỗi hành động, quay về màn chính kèm thông báo ngắn trên vườn của bé đó, làm mới sau 4 giây (`refresh_after_ms`).
* Màn chính dùng đúng 12 hotspots (2 vườn × (3 ô + 3 nút)); các màn Hạt và Giá cũng ≤ 12.
* **Toàn bộ giao diện theo phong cách pixel**: viền khối, góc vuông bậc thang, bảng màu giới hạn, chữ Nunito ExtraBold (OFL, `server/static/fonts/`) không khử răng cưa mềm, đủ dấu tiếng Việt.


* **Phong cảnh trời (`src/scene.js`):** nền trời mỗi vườn theo giờ Việt Nam: bầu trời đổi màu theo 6 khoảng (đêm, rạng sáng 05:00, ngày 07:00, chiều 16:00, hoàng hôn 17:30, tối 19:00, đêm 21:00); mặt trời (06:00–18:30) và trăng khuyết đi theo cung trời; có sao ban đêm. Ngẫu nhiên có seed: thời tiết theo ngày, chung cho cả nhà (nắng 55%, nhiều mây 25%, mưa 13%, cầu vồng 7%); mỗi 10 phút đổi “khách ghé thăm” (chim, bướm ban ngày; đom đóm buổi tối; sao băng ban đêm).
* Mọi yếu tố thời gian làm tròn theo khung 10 phút, nên ảnh chỉ đổi tối đa mỗi 10 phút và thiết bị bỏ qua tải được khi không đổi. Ảnh toàn màn hình tự hạ chất lượng JPEG (80 → 74 → 68 → 60 → 50) để không vượt 47 KB.


* **Màn hình Hạt (`SEEDS_SCREEN`):** 3 thẻ hạt (hình, tên, giá hạt, số ngày, giá bán) và nút về; chọn hạt gieo vào ô đã chọn (`slot`) hoặc ô trống đầu tiên. **Màn hình Giá (`PRICES_SCREEN`):** bảng giá hạt/nước/bán, trần và lời đã đạt trong tuần, nút về.

* **Màn hình Công việc (Task Screen cho 1 Bé):**
* Kích thước: $480 \times 320$ px.
* Hiển thị: tên bé, nút `<` `>` chuyển ngày, Thứ - Ngày/Tháng/Năm đang xem, nút trang chủ.
* Danh sách công việc: Lưới 2 Cột $\times$ 4 Dòng (Tối đa 8 việc/trang). Mỗi ô gồm Tên việc tiếng Việt + số sao + huy hiệu: ⏳ **chờ duyệt**, ⭐ **đã duyệt** (ô đã duyệt bị khóa, không có hotspot).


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
      "id": "BTN_PREV_DAY", "x1": 70, "y1": 6, "x2": 132, "y2": 48,
      "api": "/api/v1/screen/tasks?child=1&date=prev&from=2026-10-27", "method": "GET"
    },
    {
      "id": "BTN_NEXT_DAY", "x1": 346, "y1": 6, "x2": 408, "y2": 48,
      "api": "/api/v1/screen/tasks?child=1&date=next&from=2026-10-27", "method": "GET"
    },
    {
      "id": "TASK_101", "x1": 12, "y1": 64, "x2": 238, "y2": 104, "taskId": 101,
      "api": "/api/v1/action/complete-task", "method": "POST",
      "body": { "child": 1, "task_id": 101, "return_screen": "tasks" }
    },
    {
      "id": "BTN_BACK_HOME", "x1": 410, "y1": 6, "x2": 470, "y2": 48,
      "api": "/api/v1/screen/main", "method": "GET"
    }
  ]
}

```

**Quy tắc hợp đồng JSON:**
* GET và POST thành công đều trả `screen_type`, `image_url`, `screen_url`, `hotspots` ở cấp cao nhất. Client hiển thị ngay phản hồi, không tự suy luận màn hình hoặc gọi thêm API theo tên action.
* `refresh_after_ms` (tùy chọn, số nguyên ms): backend yêu cầu lần tự làm mới kế tiếp sớm hơn mặc định, hiện dùng 4000 cho màn chính có thông báo nông trại. Firmware giới hạn trong 3 giây–5 phút; thiếu trường này thì dùng mặc định 5 phút.
* `notice` (tùy chọn, chuỗi): thông báo ngắn của hành động nông trại hoặc khóa việc đã duyệt; đã được vẽ lên ảnh.
* `screen_url` là đường dẫn GET để làm mới màn hình hiện tại; backend trả đủ trẻ/ngày trong URL khi cần. URL khởi động mặc định là `/api/v1/screen/main`.
* `api` phải là đường dẫn tương đối bắt đầu bằng `/api/v1/` trên server đã cấu hình; client không thực thi URL ngoài hoặc đường dẫn vượt phạm vi này.
* `method` bắt buộc là `GET` hoặc `POST`. GET không có `body`; POST có `body` là JSON object và gửi `Content-Type: application/json`.
* Không còn trường `action` ở cấp hotspot. Trường `action` trong **body của API farm** (ví dụ `{ "child": 1, "slot": 0, "action": "water" }`) là dữ liệu nghiệp vụ do backend xử lý; client gửi nguyên body, không phân tích plant/water/sell/clear.
* `id` chỉ định danh vùng để log. `taskId` là metadata ô việc, không dùng để dựng request hoặc suy luận trạng thái checkbox trên ESP32.
* Mỗi màn hình tối đa 12 hotspots; màn chính dùng đủ 12; lưới 8 việc và 3 nút điều hướng cần 11. Tọa độ phải nằm trong khung 480×320.
* Backend giữ trường `screen` lồng trong phản hồi POST để hỗ trợ consumer cũ; client mới dùng dữ liệu màn hình ở cấp cao nhất.
* **Thay đổi không tương thích với firmware dùng tên action cũ:** cập nhật backend, nạp firmware mới và tải lại emulator cùng đợt.


### 3. Local Asset Manager (Quản lý Đồ Họa Local)

* **Ảnh pixel art PNG** do script `server/static/assets/farm/gen_farm.mjs` tạo (vẽ ở độ phân giải nhỏ, phóng to nearest-neighbour, commit vào repo) trong `static/assets/farm/`:
  * Mỗi cây (`crop_<key>_*`: `sprout`, `young`, `ripe`, `wilted`, `icon`) cho `cai`, `carot`, `bi`.
  * Dùng chung: `seed`, `dead`, `soil_dry`, `soil_wet`, `garden_frame`, `plot_frame`, `button_bar`, `pill`, `card`, `card_seed`, `notice_box`, `topbar`, `panel_bg`, `tasks_bg`, `badge_pending`, `badge_approved`, các icon (`icon_seed`, `icon_price`, `icon_tasks`, `icon_drop`, `icon_star`, `icon_coin_up`). `preview.html` để duyệt bộ ảnh.
* **Phông chữ:** Nunito ExtraBold (giấy phép OFL) trong `static/fonts/`, nạp bởi `src/fonts.js`.
* **Logic ghép ảnh:** `src/render.js` ghép nền trời (`scene.js`), đất, hình cây theo giai đoạn của từng ô, khung và nhãn bằng Sharp, phủ một lớp SVG chữ, rồi nén JPEG $480 \times 320$ px gửi cho ESP32.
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
* **Animation (tùy chọn, hiện server nông trại không gửi `animations`):** Cấp phát sẵn vùng nhớ khung 40 KB lúc khởi động (cùng 2 bộ đệm JPEG 48 KB), không cấp phát lại khi chạy. Tác vụ mạng tải các khung vào vùng này ngay sau ảnh màn hình, chỉ trong lúc request đang xử lý; lỗi tải khung chỉ tắt animation. Vòng lặp chính vẽ khung kế tiếp bằng `TJpgDec.drawJpg(x, y, ...)` theo `interval_ms`, tạm dừng khi đang có request, highlight, thông báo/lỗi hoặc mất Wi-Fi; vẽ lại toàn màn hình thì quay về khung 0. Bỏ qua tải ảnh khi `image_url` không đổi chỉ áp dụng khi các khung hiện có còn hợp lệ.
* **Lưu Hotspots:** Parse và lưu tối đa 12 vùng trong RAM, gồm tọa độ, `api`, `method`, `body` và metadata phản hồi cục bộ.
* **Phản hồi cảm ứng cục bộ (không chờ API):**
* Khi bé chạm cảm ứng tại tọa độ $(X, Y)$:
* Chạy vòng lặp duyệt `currentHotspots`: Nếu $(X, Y)$ nằm trong $[x1, y1, x2, y2]$:
1. **Phát âm thanh:** Kích hoạt Buzzer kêu `Beep!` (2000Hz, 100ms).
2. **Highlight tại chỗ:** Vẽ viền trắng/vàng bên trong mọi hotspot được nhấn (ô đất, ô việc, điều hướng), giữ trong lúc chờ request. Không tự đổi checkbox; ảnh server quyết định trạng thái thật.
3. **Gửi Request ngầm:** Đưa request vào tác vụ FreeRTOS nền. Gọi `server_url + hotspot.api` bằng `hotspot.method` và gửi nguyên `hotspot.body` nếu là POST. Không có switch/if theo plant, water, PREV_DAY, NEXT_DAY hoặc ID nút để chọn API.
4. **Cập nhật màn hình:** Nhận gói JSON + JPEG mới từ Server trả về và vẽ lại khung hình hoàn chỉnh, xóa highlight. Giữ JPEG hiện tại trong RAM để khôi phục khi không gửi được request hoặc request lỗi, rồi hiện thông báo lỗi.

* **Điều phối:** Trong khi request đang xử lý, không nhận thêm thao tác; log rõ lý do bỏ qua. Tự làm mới mỗi 5 phút, hoặc sau `refresh_after_ms` nếu server gửi; nếu `image_url` trả về trùng ảnh đang hiển thị (tên ảnh theo hash nội dung) thì chỉ cập nhật hotspots/`screen_url`, không tải lại JPEG và không vẽ lại, trừ khi màn hình đang có thông báo/lỗi đè lên. Khi lỗi, chờ ít nhất 10 giây sau khi request kết thúc trước khi tự thử lại (khoảng chờ này chỉ áp dụng sau request lỗi). Lấy mốc thời gian sau khi xử lý/vẽ kết quả để tránh phép trừ unsigned với timestamp cũ gây vòng lặp tải liên tục.
* **Tọa độ cảm ứng:** Gốc trái trên `(0,0)`, phải dưới `(479,319)`. Với XPT2046 rotation 1 hiện tại, raw X quy đổi thành X màn hình đảo chiều; raw Y thành Y màn hình, không hoán đổi hai trục.
* **Chẩn đoán Serial:** Log khởi tạo touch, DOWN (raw X/Y, áp lực, mapped X/Y, pending), HIT/MISS, UP, method/API của hotspot, lỗi request và danh sách vùng sau mỗi lần tải màn hình. Không log liên tục khi giữ tay.




---

## IV. BẢNG MÔ TẢ VÙNG TƯƠNG TÁC (TOUCH MAP REFERENCE)

| Màn hình | Tên Vùng (Hotspot ID) | Tọa độ $X1, Y1 \rightarrow X2, Y2$ | Request do hotspot cung cấp |
| --- | --- | --- | --- |
| **MAIN** | `PLOT_1_<slot>` (slot 0–2) | $(10+74s,92) \rightarrow (80+74s,272)$ cho bé trái (`s` = slot); bé phải cộng thêm 242 | Do server chọn theo ô: `POST /api/v1/action/farm` với `{"child":1,"slot":0,"action":"water"\|"sell"\|"clear"}` hoặc `GET /api/v1/screen/seeds?child=1&slot=0` (ô trống) |
| **MAIN** | `BTN_SEEDS_1` | $(10,276) \rightarrow (80,318)$ | `GET /api/v1/screen/seeds?child=1` |
| **MAIN** | `BTN_PRICES_1` | $(84,276) \rightarrow (154,318)$ | `GET /api/v1/screen/prices?child=1` |
| **MAIN** | `BTN_TASKS_1` | $(158,276) \rightarrow (228,318)$ | `GET /api/v1/screen/tasks?child=1` |
| **SEEDS** | `SEED_<key>` | 3 thẻ rộng 144, cao 200, bắt đầu x = 16 + 152·i, y = 82 | `POST /api/v1/action/farm` với `{"child":1,"slot":0,"action":"plant","crop":"cai"}` |
| **SEEDS / PRICES** | `BTN_BACK_HOME` | $(364,6) \rightarrow (472,48)$ | `GET /api/v1/screen/main` |
| **TASK** | `BTN_PREV_DAY` | $(70,6) \rightarrow (132,48)$ | `GET /api/v1/screen/tasks?child=1&date=prev&from=2026-10-27` |
| **TASK** | `BTN_NEXT_DAY` | $(346,6) \rightarrow (408,48)$ | `GET /api/v1/screen/tasks?child=1&date=next&from=2026-10-27` |
| **TASK** | `TASK_<taskId>` | Cột `c=i%2`, dòng `r=floor(i/2)`; góc trái `(12+230c,64+62r)`, kích thước `226×40`, `i=0..7`; không có cho việc đã duyệt | `POST /api/v1/action/complete-task` (hoặc `uncomplete-task` khi đang chờ duyệt) với `{"child":1,"task_id":101,"return_screen":"tasks"}` |
| **TASK** | `BTN_BACK_HOME` | $(410,6) \rightarrow (470,48)$ | `GET /api/v1/screen/main` |

ID trẻ `1`, task `101` và ngày trong bảng chỉ là ví dụ. Backend xuất ID/ngày thực tế vào `api`/`body`; bé thứ hai ở màn hình chính có tọa độ X cộng thêm 242. Client luôn dùng hotspots trả về, không hard-code bảng tọa độ hoặc request này.

---

## V. KỊCH BẢN KIỂM THỬ (TESTING SCENARIOS)

1. **Test Mất mạng Wi-Fi:** Ngắt Wi-Fi nhà $\rightarrow$ ESP32 hiển thị icon mất mạng và tự thử kết nối lại sau mỗi 10 giây mà không bị reset đơ máy.
2. **Test Cảm ứng Nhạy:** Chạm vào ô việc $\rightarrow$ Phải nghe tiếng Beep và thấy ô tick đổi màu xanh lập tức trong $<10\text{ms}$ trước khi ảnh từ Server load xong.
3. **Test duyệt việc:** Bé đánh dấu xong trên máy $\rightarrow$ việc ⏳ chờ duyệt, số dư chưa đổi. Ba mẹ Xác nhận $\rightarrow$ ⭐, số dư cộng đúng số sao một lần (gửi lại không cộng thêm). Bỏ duyệt $\rightarrow$ trừ lại, việc về chờ duyệt. Máy không bỏ đánh dấu được việc đã duyệt.
4. **Test request động:** Thêm hotspot có `api`/`method`/`body` mới hợp lệ trên backend, không sửa bảng ánh xạ trong firmware/emulator; client phải gửi đúng request và hiển thị screen JSON trả về.
5. **Test chuyển ngày:** Từ ngày đang xem, nhấn NGÀY MAI rồi HÔM QUA phải về đúng ngày cũ; refresh dùng `screen_url`, không tự về hôm nay.
6. **Test POST:** Hoàn thành việc phải nhận screen TASK đã cập nhật trực tiếp từ POST; `farm` nhận screen MAIN kèm thông báo. Không cần thêm GET theo suy luận phía client; gửi lại task không cộng/thưởng trùng.
7. **Test pending và retry:** Khi chờ API/JPEG, chạm tiếp bị bỏ qua có log; sau hoàn tất nhận touch lại. Lỗi mạng không gây vòng lặp request liên tục.
8. **Test tọa độ:** Chạm bốn góc phải tương ứng trái trên `(0,0)`, phải trên `(479,0)`, trái dưới `(0,319)`, phải dưới `(479,319)` gần đúng trong sai số calibration.
9. **Test nông trại:** Gieo Rau cải (−1⭐), tưới (−1⭐), tưới lần hai trong ngày bị từ chối; sáng hôm sau sau khi tưới đủ 2 ngày cây chín, bán được 4⭐ (lời +1). Bỏ một ngày $\rightarrow$ héo; bỏ ba ngày $\rightarrow$ chết, mất sao đã bỏ vào, dọn được. Bán khi lời tuần đã đủ 10⭐ chỉ trả lại phần `cost`. Thiếu sao $\rightarrow$ thông báo “Cần thêm sao, làm việc nhà nhé!”. Số dư âm không gieo/tưới được nhưng bán được cây chín.
10. **Test hợp đồng sai:** Từ chối hotspot thiếu API/method, URL ngoài `/api/v1/`, method không hỗ trợ, body không hợp lệ hoặc vùng vượt kích thước màn hình; không gửi khóa thiết bị ra ngoài server đã cấu hình.

---

## VI. MÔ PHỎNG THIẾT BỊ TRÊN WEB (`/emulator`)

* Phục vụ trang `/emulator` trên cùng backend; nhập Device API key thủ công, không nhúng khóa vào HTML, không lưu localStorage/cookie. Key chỉ ở bộ nhớ trang và được xóa khi ngắt hoặc tải lại.
* Hiển thị JPEG thật trên canvas 480×320, quy đổi tọa độ click/touch theo kích thước CSS để dùng được trên máy tính và điện thoại.
* Dùng đúng hợp đồng `api`/`method`/`body` và `screen_url` như ESP32, không có bảng ánh xạ action. Tự làm mới giống firmware: mặc định 5 phút, theo `refresh_after_ms` nếu server gửi (4 giây sau thông báo nông trại) (giới hạn 3 giây–5 phút), bỏ qua tải ảnh khi `image_url` không đổi, chờ ít nhất 10 giây sau request lỗi; ngắt kết nối thì dừng hẹn giờ. Có tick xanh tạm cho ô việc, chặn thao tác khi pending và hiển thị lỗi rõ ràng.
* Có bật/tắt viền hotspots, Trang chủ, Tải lại, Ngắt, log tọa độ HIT/MISS, method/API, HTTP status/thời gian phản hồi và JSON gần nhất.
* Đây là client gọi **API thật**, các thao tác thay đổi dữ liệu gia đình hiện tại; dùng database thử riêng khi cần cô lập. Không mô phỏng SPI, calibration vật lý, buzzer hay captive portal.
* Xác minh backend/emulator bằng `npm run check` và `npm test` trong thư mục `server`; sau sửa firmware, build bằng `platformio run -d esp32` cho môi trường `esp32-035`. Kiểm tra độ trễ touch và phần cứng vẫn cần ESP32 thật.