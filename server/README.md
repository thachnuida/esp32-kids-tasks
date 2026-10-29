# Bonba Family Server

Node.js 24+, Express 5, SQLite (`node:sqlite`), raw SQL với parameter binding;
không ORM, không cần cài dịch vụ cơ sở dữ liệu riêng. Giao diện web tiếng Việt
được server phục vụ trực tiếp. Firmware ESP32 là thin client: server tính logic
game, render JPEG 480×320 và trả hotspots cho màn hình cảm ứng.

## Chạy server

```powershell
Set-Location server
npm ci
Copy-Item .env.example .env
```

Sửa `.env`, đặt `PARENT_PASSWORD` ít nhất 12 ký tự và `DEVICE_API_KEY` ngẫu nhiên
ít nhất 24 ký tự; không giữ giá trị mẫu. Có thể tạo khóa bằng:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
npm start
```

Mở `http://localhost:3000`, đăng nhập bằng mật khẩu đã cấu hình. Trên điện thoại
hoặc ESP32 cùng mạng, thay `localhost` bằng IP LAN của máy chạy server.
Cho phép cổng TCP 3000 trong firewall nếu cần.

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `HOST` | `0.0.0.0` | Địa chỉ lắng nghe |
| `PORT` | `3000` | Cổng HTTP |
| `DATABASE_PATH` | `./data/bonba.sqlite` | Đường dẫn SQLite, tính từ thư mục đang chạy |
| `PARENT_PASSWORD` | bắt buộc | Một mật khẩu quản lý cho gia đình |
| `DEVICE_API_KEY` | bắt buộc | Khóa chung cho ESP32, đọc tất cả trẻ đang hoạt động |
| `PUBLIC_BASE_URL` | tự nhận diện từ request | URL LAN công khai dùng trong `image_url` nếu server đứng sau proxy |
| `COOKIE_SECURE` | `false` | Đặt `true` khi chạy qua HTTPS |

Node 24 có thể in cảnh báo `node:sqlite` còn experimental, đây không phải lỗi
khởi động. Dữ liệu và phiên đăng nhập lưu trong SQLite, không mất khi restart.
Không lưu mật khẩu cha mẹ trong database; kiểm tra bằng scrypt. Cookie đăng
nhập HttpOnly, SameSite=Strict, thời hạn 7 ngày. Đăng nhập bị giới hạn sau 10
lần sai / IP / 15 phút. Không bật `trust proxy`; sau reverse proxy, giới hạn
đăng nhập áp dụng theo IP proxy.

Chỉ dùng HTTP trong LAN tin cậy. Nếu mở ra Internet, phải dùng reverse proxy
HTTPS, `COOKIE_SECURE=true`, firewall/VPN phù hợp; không công khai cổng HTTP
thô. Khóa thiết bị và mật khẩu không được gửi tới bên thứ ba hoặc commit vào
Git. Thay khóa thiết bị sẽ vô hiệu hóa khóa cũ ngay khi restart; thay mật khẩu
không tự hủy các phiên cũ. Muốn hủy toàn bộ phiên, dừng server rồi xóa các dòng
trong bảng `sessions` bằng công cụ SQLite.

## Quy tắc công việc và sao

- Một gia đình, nhiều trẻ. Trẻ có thể được đổi tên hoặc ẩn; ẩn không xóa lịch sử.
- Công việc cố định có số sao, giờ tùy chọn và các ngày lặp lại (`0` = Chủ Nhật,
  `1` = thứ Hai, ..., `6` = thứ Bảy). Có thể sửa, tạm dừng, xóa mẫu.
- Lúc **00:00 hằng ngày, Asia/Ho_Chi_Minh (UTC+7)**, tạo danh sách cho mỗi trẻ
  đang hoạt động. Sao/tên/giờ là bản chụp của mẫu tại lúc tạo.
- Mỗi trẻ/ngày chỉ sinh một lần, kể cả danh sách rỗng. Sửa/xóa mẫu không sửa
  các ngày đã tạo; xóa một việc riêng không bị sinh lại.
- Cha mẹ chọn ngày bất kỳ để thêm/sửa/xóa việc hoặc sửa trạng thái. Khi xem
  một ngày chưa có danh sách, server tạo ngay từ **mẫu hiện tại**, kể cả ngày
  quá khứ/tương lai. Vì vậy nên cấu hình mẫu trước khi mở ngày muốn áp dụng.
  Mẫu mới thêm trong hôm nay áp dụng từ ngày chưa tạo tiếp theo; nếu cần việc
  đó ngay hôm nay, thêm ở “Việc trong ngày” hoặc áp dụng mẫu khi ngày còn rỗng.
- Nếu ngày đang chọn chưa có việc, nút **“Áp dụng các việc cố định”** cho phép
  lấy lại các mẫu hiện tại đang áp dụng, phù hợp với thứ của ngày đó. Có thể
  dùng sau khi đã xóa hết việc; các dòng đã xóa vẫn giữ trong lịch sử, việc mới
  bắt đầu chưa hoàn thành. Không áp dụng nếu ngày đã có ít nhất một việc.
  Nếu không có mẫu phù hợp, hiển thị lỗi và không thay đổi danh sách.
- ESP32 được xem công việc trong **tuần hiện tại** và chỉ đổi trạng thái việc
  từ thứ Hai đến **hôm nay** của trẻ đang hoạt động; không được sửa ngày tương
  lai, tuần cũ, số sao, tên việc hoặc đổi quà.
  được sửa số sao, tên việc, công việc quá khứ hoặc đổi quà.
- Hoàn thành chỉ tăng `pending_stars` trong tuần, chưa tăng số dư đổi quà.
  **00:00 thứ Hai**, cộng tổng sao các việc đã hoàn thành của tuần trước vào
  số dư. Tuần tính từ thứ Hai đến Chủ Nhật.
- Sửa trạng thái/số sao hoặc xóa việc của tuần đã chốt sẽ điều chỉnh số dư
  **ngay**, ghi vào sổ sao. Có thể âm nếu số sao cũ đã dùng đổi quà.
- Chỉ cha mẹ đổi quà. Chỉ dùng số dư đã chốt, không dùng sao chờ. Đổi quà
  trừ sao trong cùng transaction, không có hủy đổi quà trong phiên bản này.
  Tên/giá quà tại lúc đổi được lưu riêng, sửa quà không sửa lịch sử.
- Cha mẹ có thể **cộng sao thưởng đặc biệt** cho trẻ đang chọn ngay dưới phần
  thống kê: nhập số sao và lý do, bấm “Cộng sao ngay”. Sao cộng thẳng vào số dư
  đã chốt, dùng đổi quà ngay, không chờ thứ Hai và không ảnh hưởng sao chờ.
  Áp dụng cho cả trẻ đã ẩn, không phụ thuộc ngày công việc đang xem. Lịch sử
  ghi loại `bonus`, số sao, lý do và thời điểm; không có hủy thưởng trong phiên bản này.
- Bộ hẹn giờ chạy ở mốc nửa đêm, kiểm tra lại tối đa mỗi phút. Khi khởi động
  và trước các API đã xác thực, server tự chốt bù **mọi tuần cũ có dữ liệu** và
  tạo hôm nay. Khi server tắt, không tự bịa việc/hoàn thành cho những ngày bị
  bỏ lỡ; cha mẹ có thể bổ sung các ngày đó sau.
- Việc đã hoàn thành giữ nguyên qua ngày mới; danh sách ngày mới luôn bắt đầu
  chưa hoàn thành. Chốt sao không xóa lịch sử.

## API ESP32: một lần gọi cho toàn bộ trẻ

Tất cả yêu cầu thiết bị gửi:

```http
Authorization: Bearer <DEVICE_API_KEY>
```

### `GET /api/device/dashboard?date=YYYY-MM-DD`

Không cần truyền ID trẻ hoặc gọi riêng từng trẻ. Bỏ `date` để lấy hôm nay; nếu
truyền ngày, chỉ chấp nhận từ thứ Hai đầu tuần đến hôm nay theo giờ Việt Nam.
Ví dụ phản hồi:

```json
{
  "date": "2026-10-26",
  "timezone": "Asia/Ho_Chi_Minh",
  "week_start": "2026-10-26",
  "next_settlement_at": "2026-11-01T17:00:00.000Z",
  "children": [
    {
      "id": 1,
      "name": "Bé An",
      "active": 1,
      "balance": 20,
      "pending_stars": 3,
      "tasks": [
        {
          "id": 42,
          "child_id": 1,
          "date": "2026-10-26",
          "template_id": 2,
          "title": "Đánh răng",
          "stars": 3,
          "time": "07:00",
          "completed": 1,
          "deleted": 0,
          "completed_at": "2026-10-26T00:05:00.000Z",
          "updated_at": "2026-10-26T00:05:00.000Z"
        }
      ]
    }
  ],
  "rewards": [
    { "id": 1, "title": "Một cuốn sách", "cost": 20, "active": 1 }
  ]
}
```

`completed`/`active` trong phản hồi là số `0` hoặc `1`. `time` có thể rỗng,
`template_id`/`completed_at` có thể null. Mảng có thể rỗng. `balance` có thể
âm. Các thời điểm ISO là UTC; `date` và `week_start` là ngày Việt Nam.
`pending_stars` là tổng hoàn thành từ thứ Hai đến hôm nay, không gồm ngày
tương lai. Chỉ trả trẻ/quà đang hoạt động.

### `PATCH /api/device/tasks/:id`

```json
{ "completed": true }
```

Chỉ cho phép task từ thứ Hai đầu tuần đến hôm nay. Gửi **trạng thái đích**,
không phải lệnh toggle, nên gửi lại cùng trạng thái không cộng sao hai lần.
`false` để bỏ hoàn thành. Phản hồi:

```json
{ "task": { "...": "công việc đã cập nhật" }, "dashboard": { "...": "toàn bộ dashboard mới" } }
```

Thiết bị có thể dùng ngay `dashboard` trả về mà không cần gọi GET tiếp.
Server sắp việc theo `time`, rồi `id`. Có thể lấy dashboard mỗi 30–60 giây và
sau khi thiết bị kết nối lại. Khi lỗi mạng, không tự coi cập nhật là thành công.

## API game và màn hình server-driven

Các endpoint game dùng cùng `Authorization: Bearer <DEVICE_API_KEY>`. Chúng
dùng chung trẻ/công việc với hệ thống quản lý hiện có; EXP, level, tim, năng
lượng, vàng game và streak được lưu riêng, không thay đổi số dư sao tuần.

| Method | Đường dẫn | Ý nghĩa |
|---|---|---|
| GET | `/api/v1/screen/main` | Tạo JPEG màn hình chính chia đôi cho tối đa hai trẻ và hotspots tương tác |
| GET | `/api/v1/screen/tasks?child=1&date=YYYY-MM-DD` | Tạo lưới công việc 2×4; `date=prev`/`next` nhận `from=YYYY-MM-DD` |
| POST | `/api/v1/action/interact` | `{ "child": "AN", "action": "FEED" }`; chấp nhận `FEED`, `PLAY`, `HEAL`; mỗi lần cộng 10 EXP và trả `ACTIVITY_SCREEN` (nền ngẫu nhiên, nút về trang chủ, tự quay về sau 10 giây) |
| POST | `/api/v1/action/complete-task` | `{ "child": "AN", "task_id": 42 }`; hoàn thành task, cộng phần thưởng khi chuyển trạng thái |
| POST | `/api/v1/action/uncomplete-task` | Cùng body như complete; bỏ hoàn thành và thu hồi EXP/vàng đã thưởng |
| GET | `/static/renders/<file>.jpg` | Ảnh JPEG được tạo cho screen response |

Screen JSON chứa `screen_type`, `image_url` tuyệt đối, `hotspots` theo tọa độ
480×320 và thông tin trẻ/ngày. Các sprite 100×100 PNG được tạo local theo
`static/assets/pets/bonba/{stage}_{state}.png` khi cần; có đủ stage egg/baby/
adult/ultimate và state happy/sad/sleep. Render sử dụng sprite local và lưu ảnh
JPEG theo hash để tránh tạo bản trùng lặp.
Màn hình chính dùng `static/assets/screens/main.jpg` làm nền, co giãn đủ
480×320; pet, thông tin, chỉ số và nút động vẫn được vẽ lên trên. Nội dung
có sẵn trong ảnh nền không bị tự xóa, nên có thể chồng với lớp dữ liệu động.
Ảnh nền là asset bắt buộc và không thuộc lịch dọn JPEG render.
Server chạy lịch dọn ảnh mỗi 24 giờ kể từ lúc khởi động, chỉ xóa JPEG
`screen_<hash>.jpg` trong `static/renders/` có thời gian sửa đổi cũ ít nhất
24 giờ. Ảnh vừa render lại được giữ thêm ít nhất 24 giờ; không xóa sprite PNG,
file tạm hoặc thư mục con. Ảnh có thể tồn tại gần 48 giờ tùy thời điểm quét.
Kết quả/lỗi dọn ảnh được ghi ra log; lịch được dừng khi server tắt.

### Hotspots chứa request API trực tiếp

Hotspot không còn trường `action` dạng tên lệnh. Thay vào đó, server trả
`api` (đường dẫn tương đối tính từ URL gốc server), `method` (`GET` hoặc
`POST`) và `body` JSON object cho POST. GET không có body. Ví dụ:

```json
{
  "id": "BTN_NEXT_DAY",
  "x1": 370, "y1": 35, "x2": 470, "y2": 68,
  "api": "/api/v1/screen/tasks?child=1&date=next&from=2026-10-27",
  "method": "GET"
}
```

```json
{
  "id": "TASK_42",
  "x1": 10, "y1": 77, "x2": 235, "y2": 115,
  "taskId": 42,
  "api": "/api/v1/action/complete-task",
  "method": "POST",
  "body": { "child": 1, "task_id": 42, "return_screen": "tasks" }
}
```

ESP32 và emulator chỉ thực thi request rồi hiển thị screen JSON/JPEG trả về,
không ánh xạ tên nút/action hay tự dựng URL chuyển ngày. Trường `taskId`
chỉ dùng để vẽ tick tạm ngay khi chạm, không dùng để tạo request.
`action` bên trong body của API interact vẫn là dữ liệu nghiệp vụ do backend
xử lý; client gửi nguyên body, không phân tích FEED/PLAY/HEAL.

Cả GET và POST thành công đều trả `screen_type`, `image_url`, `hotspots`,
`screen_url` ở cấp cao nhất. `screen_url` là GET URL để làm mới đúng màn
hình/ngày đang xem. POST hoàn thành task với `return_screen: "tasks"` trả
ngay màn hình việc đã cập nhật; bỏ trường này vẫn trả trang chủ như trước.
Trường `screen` lồng trong phản hồi POST được giữ cho các API consumer cũ,
nhưng hotspots bên trong cũng dùng hợp đồng mới.

Client chỉ chấp nhận đường dẫn `/api/v1/...` trên server đã cấu hình, không
gửi API key tới URL ngoài. Mỗi màn hình tối đa 12 hotspots (lưới 8 việc và
3 nút điều hướng cần 11). **Cần cập nhật backend và nạp firmware mới cùng
nhau**, sau đó tải lại `/emulator`; firmware cũ dùng tên action không tương
thích hotspots mới.

Hoàn thành task lần đầu cộng 100 EXP và ngẫu nhiên 10–20 vàng; phần thưởng
được lưu cố định cho task. Uncomplete thu hồi đúng EXP/vàng đó; complete lại
cộng lại đúng số cũ, không random lại. Gửi lặp cùng trạng thái không cộng/trừ
thêm. Xóa task đã hoàn thành cũng thu hồi phần thưởng. Vàng được phép âm
nếu bé đã tiêu trước khi thu hồi; không mua đồ khi không đủ vàng. Level/stage
được tính lại khi EXP tăng hoặc giảm. Áp dụng cho API thiết bị và quản lý.
Database cũ tự migration để cho phép vàng âm và lưu trạng thái thưởng, giữ
nguyên số dư/lịch sử cũ; không tự thu hồi các task đã uncomplete trước nâng cấp,
nhưng lần cập nhật trạng thái tiếp theo sẽ đồng bộ khoản thưởng đã ghi.
Level tăng mỗi 100
EXP; stage là egg (level 1), baby (2–4), adult (5–9), ultimate (10+). Feed
tốn 10 vàng/+10 tim, play 10 vàng/+15 tim, heal 15 vàng/+20 tim; tim tối đa
100 và game từ chối nếu không đủ vàng. Tim giảm 5 mỗi 2 giờ; năng lượng giảm
5 mỗi giờ ban ngày và 15 mỗi 30 phút từ 21:30 nếu chưa hoàn thành việc có tên
“Đi ngủ”. Lúc 06:30, năng lượng nạp 100 nếu việc “Đi ngủ” hôm trước hoàn thành.

## Firmware ESP32

### Mô phỏng thiết bị trên web

Mở `/emulator` trên server (ví dụ `http://localhost:3000/emulator`), nhập
Device API key rồi bấm **Kết nối**. Không cần ESP32 và không cần đăng nhập
phụ huynh; trang gọi trực tiếp API thiết bị `/api/v1` trên cùng server.
Key chỉ giữ trong bộ nhớ của trang, không lưu localStorage/cookie và không
được server nhúng sẵn vào HTML.

Màn hình canvas 480×320 hiển thị JPEG thật; click/chạm được quy đổi theo
kích thước hiển thị kể cả trên điện thoại. Có thể bật/tắt viền hotspots,
mở VIỆC, chuyển ngày, hoàn thành việc, ĂN/CHƠI/Y TẾ và quay về trang chủ.
Thanh công cụ có **Tải lại**, **Trang chủ**, **Ngắt**; phía dưới có log tọa độ,
hotspot HIT/MISS, request HTTP/thời gian phản hồi và JSON gần nhất.
Mô phỏng giữ tick xanh trong lúc gửi hoàn thành việc; lỗi được hiển thị rõ
và bỏ tick tạm. Khi chờ API/JPEG, chạm tiếp bị bỏ qua như trên thiết bị.

**Lưu ý:** đây là client thử API thật, không phải sandbox dữ liệu. Thao tác
thay đổi task, EXP, vàng và tim trong database hiện tại. Nên dùng database
thử riêng nếu không muốn ảnh hưởng dữ liệu gia đình. Trang không mô phỏng
phần cứng SPI/calibration, buzzer hay captive portal Wi-Fi.

### Thiết bị thật

Firmware dùng TFT_eSPI, TJpg_Decoder, ArduinoJson, WiFiManager và Preferences.
Giữ nút GPIO 32 trong 5 giây lúc khởi động để mở AP `NuoiThu-Setup`; nhập Wi-Fi,
Server URL gốc và Device API key. Khi chạy cùng Wi-Fi, mở `http://<ESP32_IP>/config`
để cập nhật URL/key. Buzzer dùng GPIO 26; màn hình cấu hình theo ILI9488, xoay
landscape 480×320. Firmware phản hồi hotspot ngay tại chỗ, rồi gửi POST/tải lại
screen ở tác vụ FreeRTOS nền; khi Wi-Fi mất, tự thử kết nối lại mỗi 10 giây.
Sau mỗi lần Wi-Fi nhận IP (kể cả kết nối lại), Serial Monitor ở baud 115200
sẽ in IP ESP32 và URL `http://<ESP32_IP>/config`.
Serial Monitor cũng ghi `[Touch] DOWN` (tọa độ raw, áp lực, tọa độ mapped),
`HIT`/`MISS`, `UP` và trường hợp bỏ qua vì đang chờ request. Mỗi lần tải màn
hình thành công sẽ in danh sách hotspot và tọa độ để đối chiếu cảm ứng;
log chỉ ghi lúc bắt đầu/kết thúc chạm, không ghi liên tục khi giữ tay.
Với XPT2046 rotation 1, raw X được quy đổi thành X màn hình (đảo chiều),
raw Y thành Y màn hình. Gốc tọa độ ở trái trên `(0,0)`, góc phải dưới
`(479,319)`; dùng log bốn góc để kiểm tra hướng trước khi chỉnh calibration.
Log `[Screen] Ready: touch enabled` báo màn hình nền đã cập nhật xong và nhận
thao tác trở lại. Tự làm mới mỗi 5 phút (màn hình phản ứng ăn/chơi/chữa gửi
`refresh_after_ms: 8000` nên làm mới sau 8 giây); nếu `image_url` không đổi thì chỉ cập
nhật hotspots, không tải lại ảnh và không vẽ lại (log `[Screen] Refresh: image
unchanged`). Khi lỗi, chờ ít nhất 10 giây sau
khi request kết thúc trước khi tự thử lại, không gửi request liên tục.

Firmware hiện được build bằng `platformio run -d esp32`; test backend bằng
`npm test` và `npm run check` trong thư mục `server`.

Ví dụ PowerShell:

```powershell
$headers = @{ Authorization = "Bearer YOUR_DEVICE_API_KEY" }
Invoke-RestMethod http://192.168.1.10:3000/api/device/dashboard -Headers $headers
Invoke-RestMethod http://192.168.1.10:3000/api/device/tasks/42 -Method Patch `
  -Headers $headers -ContentType application/json -Body '{"completed":true}'
```

## API cha mẹ

Gửi JSON, cookie phiên đăng nhập và header `X-Requested-With: Bonba` cho
mọi yêu cầu thay đổi dữ liệu, **bao gồm login/logout/DELETE**. DELETE gửi body
`{}`. Giao diện web đã xử lý các yêu cầu này.

| Method | Đường dẫn | Body / ghi chú |
|---|---|---|
| POST | `/api/login` | `{ "password": "..." }`, trả cookie |
| POST | `/api/logout` | `{}` |
| GET | `/api/dashboard` | Dashboard + `all_children`, `all_rewards`, gồm cả đã ẩn |
| POST | `/api/children` | `{ "name": "Bé An", "active": true }` (`active` mặc định true) |
| PUT | `/api/children/:id` | `{ "name": "Bé An", "active": true }` |
| GET | `/api/children/:id/templates` | Mẫu của trẻ, `weekdays` là mảng số |
| POST | `/api/children/:id/templates` | `{ "title": "Đọc sách", "stars": 3, "time": "19:00", "weekdays": [1,2,3,4,5], "active": true }` |
| PUT | `/api/templates/:id` | Đầy đủ trường như POST mẫu |
| DELETE | `/api/templates/:id` | Chỉ xóa mẫu; việc đã sinh giữ nguyên |
| GET | `/api/children/:id/tasks?date=YYYY-MM-DD` | Danh sách ngày; mặc định hôm nay |
| POST | `/api/children/:id/tasks` | `{ "date": "2026-10-26", "title": "Dọn bàn", "stars": 2, "time": "" }` |
| POST | `/api/children/:id/tasks/apply-templates` | `{ "date": "2026-10-26" }`; trả 201 và mảng việc mới, 409 nếu đã có việc hoặc không có mẫu phù hợp |
| PATCH | `/api/tasks/:id` | Một/vài trường `title`, `stars`, `time`, `completed` (boolean) |
| DELETE | `/api/tasks/:id` | Xóa mềm và điều chỉnh sao nếu đã chốt |
| POST | `/api/rewards` | `{ "title": "Sách", "cost": 20, "active": true }` (`active` mặc định true) |
| PUT | `/api/rewards/:id` | `{ "title": "Sách", "cost": 20, "active": false }` |
| POST | `/api/children/:id/redemptions` | `{ "reward_id": 1, "request_id": "unique-random-request-id" }` |
| POST | `/api/children/:id/bonuses` | `{ "amount": 5, "reason": "Giúp đỡ người khác", "request_id": "unique-random-request-id" }`; trả 201 với `{ "bonus": {...}, "balance": 5 }` |
| GET | `/api/children/:id/history` | `balance`, 100 dòng `ledger` mới nhất, 100 lần đổi quà mới nhất |
| GET | `/api/children/:id/history?before=123` | Trang sổ sao tiếp theo, ID nhỏ hơn `123` |

`request_id` phải khác nhau cho từng lần đổi. Gửi lại **cùng ID và cùng trẻ/quà**
trả giao dịch cũ, không trừ thêm; tái dùng ID cho trẻ/quà khác trả 409.
Giao diện giữ ID cho lần thử lại trong cùng trang khi lỗi mạng; không tải lại
trang rồi bấm đổi lần nữa nếu chưa kiểm tra lịch sử.

API cộng sao chỉ dành cho cha mẹ, yêu cầu số nguyên `amount` từ `1..1000000`
và lý do không trống, tối đa 160 ký tự. Mỗi lần thưởng dùng `request_id` riêng;
gửi lại cùng ID, trẻ, số sao và lý do trả lần thưởng cũ, không cộng thêm.
Nếu tái dùng ID với dữ liệu khác, trả 409. Giao diện giữ ID để thử lại trong
cùng trang khi lỗi mạng; sau khi tải lại trang, kiểm tra lịch sử trước khi cộng
lại nếu chưa biết lần trước đã thành công hay chưa. Sao thưởng không bị cộng
lại khi chốt tuần. Schema mới được thêm tự động khi khởi động, giữ dữ liệu cũ.

Sao mỗi việc: số nguyên `0..1000`; giá quà: `1..1000000`; tên việc/quà:
tối đa 160 ký tự; tên trẻ: tối đa 80; ngày: `2000-01-01..2100-12-31`.

Lỗi có dạng `{ "error": "Thông báo tiếng Việt" }`: 400 dữ liệu sai, 401 chưa
xác thực, 403 thiếu header bảo vệ, 404 không tìm thấy, 409 xung đột/không đủ sao,
413 body quá lớn, 429 thử đăng nhập quá nhiều, 500 lỗi máy chủ (chi tiết ở log).

## Kiểm tra và vận hành

```powershell
npm test
npm run check
```

Tests dùng database riêng, kiểm tra mốc 00:00/thứ Hai, lịch lặp, snapshot ngày,
khởi động lại, chốt bù, sửa sao âm, xác thực và đổi quà đồng thời/gửi lại.
Không cần sửa hay build firmware để chạy server.

Chạy một instance server, dùng ổ đĩa cục bộ cho SQLite (không đặt trên network
share). Sao lưu an toàn bằng cách dừng server, sao chép toàn bộ thư mục `data`,
rồi khởi động lại; không sao chép riêng file `.sqlite` lúc đang ghi vì bật WAL.
Phục hồi: dừng server, thay thư mục dữ liệu bằng bản sao lưu, khởi động lại.
Database chứa dữ liệu trẻ và phiên đăng nhập; hạn chế quyền đọc và bảo vệ bản
sao lưu. Khi nâng cấp dữ liệu/schema về sau cần bổ sung migration rõ ràng.
