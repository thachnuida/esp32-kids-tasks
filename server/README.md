# Bonba Family Server

Node.js 24+, Express 5, SQLite (`node:sqlite`), raw SQL với parameter binding;
không ORM, không cần cài dịch vụ cơ sở dữ liệu riêng. Giao diện web tiếng Việt
được server phục vụ trực tiếp. Firmware ESP32 là thin client: server tính logic
nông trại, render JPEG 480×320 và trả hotspots cho màn hình cảm ứng.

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
  đó ngay hôm nay, thêm ở tab **Việc** (Theo ngày) hoặc áp dụng mẫu khi ngày còn rỗng.
- Nếu ngày đang chọn chưa có việc, nút **“Áp dụng các việc cố định”** cho phép
  lấy lại các mẫu hiện tại đang áp dụng, phù hợp với thứ của ngày đó. Có thể
  dùng sau khi đã xóa hết việc; các dòng đã xóa vẫn giữ trong lịch sử, việc mới
  bắt đầu chưa hoàn thành. Không áp dụng nếu ngày đã có ít nhất một việc.
  Nếu không có mẫu phù hợp, hiển thị lỗi và không thay đổi danh sách.
- ESP32 xem và đổi trạng thái việc của **7 ngày gần nhất** (đến hôm nay) của trẻ
  đang hoạt động; không được sửa ngày tương lai, ngày quá 7 ngày, số sao, tên
  việc hay đổi quà.
- **Duyệt việc, không chốt tuần.** Việc có ba trạng thái: chưa xong → bé đánh
  dấu xong trên máy (**chờ duyệt**, hiện ⏳) → ba mẹ bấm **Duyệt** (**đã duyệt**,
  hiện ⭐). Sao được cộng vào số dư **ngay lúc duyệt** (ledger kind `task`).
  Không có hạn duyệt: việc của ngày cũ vẫn duyệt được.
- Trên máy, bé bỏ đánh dấu được khi việc còn chờ duyệt. Việc **đã duyệt bị khóa**
  trên máy (không hotspot; API trả 409 hoặc màn việc kèm thông báo); chỉ ba mẹ sửa.
- Web (tối ưu cho điện thoại, thanh tab ở đáy màn hình; trên máy tính thanh tab
  nằm trên cùng): tab **Duyệt** liệt kê mọi việc chờ duyệt của mọi bé, có nút
  **Duyệt** và **Duyệt tất cả** theo từng bé. Ở tab **Việc** (Theo ngày, chuyển
  ngày bằng nút ‹ ›), mỗi việc có nút Duyệt / Bỏ duyệt và **Xong & duyệt**
  (đánh dấu xong và duyệt một lần); nút bút chì mở form sửa, trong đó có nút xóa.
  **Bỏ duyệt** trừ lại sao (kind `task_reversal`) và đưa việc về chờ duyệt; muốn
  về chưa xong thì bấm **Chưa xong**. Sửa số sao, xóa hoặc bỏ hoàn thành một việc
  đã duyệt ghi phần chênh lệch vào sổ sao (`correction`/`task_reversal`).
- Số dư có thể **âm** (ví dụ bỏ duyệt sau khi bé đã tiêu sao). Khi âm, bé không
  gieo hay tưới được nhưng vẫn bán được cây đang chín.
- Chỉ cha mẹ đổi quà, bằng số dư hiện có. Không có danh sách quà dựng sẵn: mỗi
  lần đổi, ba mẹ vào tab **Sao & quà** → **Đổi quà**, tự nhập tên quà và số sao
  cho trẻ đang chọn (nút bị khóa nếu chưa đủ sao). Đổi quà trừ sao trong cùng
  transaction, không có hủy đổi quà. Lịch sử sao ngay bên dưới ghi lại mọi lần đổi.
- Cha mẹ có thể **cộng sao thưởng đặc biệt** cho trẻ đang chọn ở tab
  **Sao & quà** → **Thưởng sao**: nhập lý do và số sao (có nút chọn nhanh 1/2/5/10). Sao cộng thẳng vào số dư,
  dùng ngay được. Áp dụng cho cả trẻ đã ẩn. Lịch sử ghi loại `bonus`; không có
  hủy thưởng.
- Bộ hẹn giờ chạy ở mốc nửa đêm, kiểm tra lại tối đa mỗi phút; khi khởi động và
  trước các API đã xác thực, server tạo danh sách hôm nay. Khi server tắt, không
  tự bịa việc/hoàn thành cho những ngày bị bỏ lỡ; cha mẹ có thể bổ sung sau.
- Việc đã hoàn thành giữ nguyên qua ngày mới; danh sách ngày mới luôn bắt đầu
  chưa hoàn thành.

## Nông trại mini

Mỗi bé có một vườn **3 ô đất** trên màn hình chính. Bé dùng sao để mua hạt và
tưới cây mỗi ngày, rồi bán rau củ lấy lại sao, có lời một chút. Số dư sao là
một (bảng `ledger`), dùng chung cho đổi quà và nông trại.

| Cây | Hạt | Số ngày tưới | Nước | Tổng tốn | Bán | Lời |
|---|---|---|---|---|---|---|
| Rau cải | 1⭐ | 2 | 2×1⭐ | 3⭐ | 4⭐ | +1 |
| Cà rốt | 2⭐ | 3 | 3×1⭐ | 5⭐ | 7⭐ | +2 |
| Bí ngô | 3⭐ | 4 | 4×1⭐ | 7⭐ | 10⭐ | +3 |

Giá hạt, số ngày, giá bán, giá nước (mặc định 1⭐/lần) và trần lời tuần (mặc định
10⭐) do ba mẹ chỉnh ở tab **Nông trại**. Giá và số ngày được **chụp lại lúc
gieo**: đổi giá không ảnh hưởng cây đang trồng.

Ngày tính theo giờ Việt Nam. Vòng đời một ô:

- **Gieo** (trả giá hạt, `farm_seed`) → đang lớn. **Tưới** tối đa **1 lần/ngày**
  (lần thứ hai bị từ chối, bấm đúp vô hại), trả giá nước (`farm_water`); ngày
  gieo cũng tưới được.
- **Chín** vào sáng hôm sau ngày tưới cuối (khi đã tưới đủ số ngày). Cây chín
  giữ nguyên, không hỏng.
- **Héo** khi bỏ trọn một ngày không tưới (hôm nay ≥ lần chăm cuối + 2); vẫn tưới
  được, tưới xong hết héo. **Chết** khi bỏ ba ngày (≥ + 3): bé mất số sao đã bỏ
  vào, bấm vào ô để dọn (miễn phí). Héo/chết tính khi đọc, không cần tác vụ định kỳ.
- **Bán** cây chín: nhận `cost + min(lời, còn_lại)`, với `cost` = hạt + nước đã
  trả, `lời` = giá bán − cost, `còn_lại` = trần − lời đã nhận trong tuần (tuần
  thứ Hai–Chủ nhật, **tính riêng từng bé**). Bé không bao giờ lỗ khi bán, chỉ hết
  lời thêm khi chạm trần (ledger `farm_sell`, bảng `farm_sales`).
- Thiếu sao khi gieo/tưới, đã tưới, vườn đầy… : server trả màn chính HTTP 200
  kèm `notice` (ví dụ “Cần thêm sao, làm việc nhà nhé!”) để máy hiển thị.
  Mọi hành động là một transaction (kiểm tra số dư, đổi ô, ghi sổ sao).

Ảnh là pixel art PNG do script `static/assets/farm/gen_farm.mjs` tạo (chạy lại
để vẽ lại; `preview.html` xem bộ ảnh). Chữ dùng Nunito ExtraBold (giấy phép OFL,
`static/fonts/`). Trò chơi thú cưng, vàng, EXP/cấp độ, chuỗi ngày và chốt sao
tuần đã bị bỏ.

## Nâng cấp từ game thú cưng

Phiên bản nông trại tự chuyển dữ liệu **một lần** khi khởi động (có kiểm tra để
không chạy lại). Trên máy chủ thật, làm theo thứ tự:

1. Dừng server.
2. Sao lưu `data/bonba.sqlite*` (gồm file `-wal`, `-shm`) vào
   `data/backup-before-farm-<ngày>/`, ví dụ `data/backup-before-farm-2026-12-08/`.
3. Khởi động server. Migration chạy một lần: mọi việc đã hoàn thành của các tuần
   **chưa chốt** (kể cả tuần hiện tại) được đánh dấu **đã duyệt** và sao được
   cộng vào sổ sao (kind `migration`, “Chuyển sang duyệt ngay”); việc của các
   tuần đã chốt chỉ đánh dấu đã duyệt, không cộng lại. Bảng `settlements` và các
   bảng game thú cưng bị xóa; vàng, EXP, cấp và chỉ số thú **không** quy đổi ra sao.
4. Kiểm tra số dư mới (`GET /api/dashboard` hoặc tab Các con) so với bản sao lưu.
   Chạy trên **DB sao lưu**:
   `SELECT child_id, SUM(stars) FROM tasks t WHERE completed=1 AND deleted=0 AND NOT EXISTS (SELECT 1 FROM settlements s WHERE s.child_id=t.child_id AND t.date>=s.week_start AND t.date<date(s.week_start,'+7 days')) GROUP BY child_id`
   Số dư mới mong đợi = số dư cũ + tổng này của từng trẻ; con số đó cũng chính là
   dòng sổ sao `migration` của trẻ. (Không dùng `pending_stars` cũ: nó lệch khi có
   tuần trước chưa từng chốt hoặc việc xếp ngày muộn hơn trong tuần.) Nếu lệch,
   dừng server và phục hồi từ thư mục sao lưu.

Sau khi nâng cấp cần **nạp lại firmware** nếu firmware cũ dùng tên action cũ
(xem phần hotspots) và tải lại `/emulator`.

### Bỏ danh sách quà

Khi khởi động, server xóa bảng `rewards` (danh sách quà dựng sẵn) và bỏ cột
`reward_id` khỏi `redemptions`. Lịch sử đổi quà cũ giữ nguyên tên quà, số sao
và thời điểm; số dư không đổi. Nên sao lưu `data/bonba.sqlite*` trước khi nâng
cấp như trên. API thiết bị không còn trả `rewards`, nên tab quà trên ESP32 sẽ
hiện “Chưa có quà đang mở để đổi”.

## API ESP32: một lần gọi cho toàn bộ trẻ

Tất cả yêu cầu thiết bị gửi:

```http
Authorization: Bearer <DEVICE_API_KEY>
```

### `GET /api/device/dashboard?date=YYYY-MM-DD`

Không cần truyền ID trẻ hoặc gọi riêng từng trẻ. Bỏ `date` để lấy hôm nay; nếu
truyền ngày, chỉ chấp nhận 7 ngày gần nhất đến hôm nay theo giờ Việt Nam.
Ví dụ phản hồi:

```json
{
  "date": "2026-10-26",
  "timezone": "Asia/Ho_Chi_Minh",
  "week_start": "2026-10-26",
  "children": [
    {
      "id": 1,
      "name": "Bé An",
      "active": 1,
      "balance": 20,
      "awaiting_approval": 3,
      "farm": {
        "plots": [ { "state": "growing", "crop": "carot", "watered": 1, "days": 3, "wilted": false, "wateredToday": true }, { "state": "empty" }, { "state": "empty" } ],
        "week_profit": 0, "cap": 10, "water_cost": 1, "crops": [ "..." ]
      },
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
          "approved_at": null,
          "updated_at": "2026-10-26T00:05:00.000Z"
        }
      ]
    }
  ]
}
```

`completed`/`active` trong phản hồi là số `0` hoặc `1`. `time` có thể rỗng,
`template_id`/`completed_at` có thể null. Mảng có thể rỗng. `balance` có thể
âm. Các thời điểm ISO là UTC; `date` và `week_start` là ngày Việt Nam.
`awaiting_approval` là tổng sao các việc đã đánh dấu xong nhưng chưa được ba mẹ
duyệt. `approved_at` null = chưa duyệt (chờ duyệt nếu `completed` = 1). Không còn
`pending_stars`, `next_settlement_at`, `rewards` hay trường thú cưng. Chỉ trả
trẻ đang hoạt động.

### `PATCH /api/device/tasks/:id`

```json
{ "completed": true }
```

Chỉ cho phép task trong 7 ngày gần nhất đến hôm nay. Việc **đã duyệt** không đổi
trạng thái được từ thiết bị (409). Đánh dấu xong chỉ chuyển việc sang chờ duyệt,
chưa cộng sao. Gửi **trạng thái đích**,
không phải lệnh toggle, nên gửi lại cùng trạng thái không cộng sao hai lần.
`false` để bỏ hoàn thành. Phản hồi:

```json
{ "task": { "...": "công việc đã cập nhật" }, "dashboard": { "...": "toàn bộ dashboard mới" } }
```

Thiết bị có thể dùng ngay `dashboard` trả về mà không cần gọi GET tiếp.
Server sắp việc theo `time`, rồi `id`. Có thể lấy dashboard mỗi 30–60 giây và
sau khi thiết bị kết nối lại. Khi lỗi mạng, không tự coi cập nhật là thành công.

## API nông trại và màn hình server-driven

Các endpoint này dùng cùng `Authorization: Bearer <DEVICE_API_KEY>`, dùng chung
trẻ/công việc với hệ thống quản lý.

| Method | Đường dẫn | Ý nghĩa |
|---|---|---|
| GET | `/api/v1/screen/main` | JPEG màn hình chính: vườn của tối đa hai bé cạnh nhau + hotspots (12) |
| GET | `/api/v1/screen/seeds?child=1&slot=0` | Bảng chọn hạt (hình, giá hạt, số ngày, giá bán). Không có `slot`: gieo vào ô trống đầu tiên; vườn đầy thì về màn chính kèm “Vườn đầy rồi!” |
| GET | `/api/v1/screen/prices?child=1` | Bảng giá, trần và lời đã đạt trong tuần |
| GET | `/api/v1/screen/tasks?child=1&date=YYYY-MM-DD` | Lưới việc 2×4, ⏳ chờ duyệt / ⭐ đã duyệt (bị khóa); `date=prev`/`next` nhận `from=YYYY-MM-DD` |
| POST | `/api/v1/action/farm` | `{ "child": 1, "slot": 0, "action": "plant"\|"water"\|"sell"\|"clear", "crop": "carot" }`; `crop` chỉ cho `plant`. Trả màn chính kèm `notice`; từ chối game (thiếu sao, đã tưới…) vẫn HTTP 200, chỉ dữ liệu sai mới 400 |
| POST | `/api/v1/action/complete-task` | `{ "child": 1, "task_id": 42 }`; đánh dấu xong, chờ ba mẹ duyệt |
| POST | `/api/v1/action/uncomplete-task` | Cùng body; bỏ đánh dấu. Việc đã duyệt: trả màn việc mới (HTTP 200, có `notice`) |
| GET | `/static/renders/<file>.jpg` | Ảnh JPEG được tạo cho screen response |

Trên màn chính, **bấm vào ô đất** làm đúng việc của ô đó: ô trống mở bảng hạt,
cây chưa tưới hôm nay thì tưới, cây chín thì bán, cây chết thì dọn. Ba nút dưới
mỗi vườn: HẠT, GIÁ, VIỆC. Hotspots: `PLOT_<child>_<slot>`, `BTN_SEEDS_<child>`,
`BTN_PRICES_<child>`, `BTN_TASKS_<child>`. Sau hành động có thông báo ngắn và
`refresh_after_ms: 4000` để máy quay về màn chính.

Screen JSON chứa `screen_type`, `image_url` tuyệt đối, `hotspots` theo tọa độ
480×320 và thông tin trẻ/ngày. Ảnh được dựng từ asset pixel art trong `static/assets/farm/` (giữ nền trời theo giờ/thời tiết từ `scene.js`) và lưu JPEG theo hash để tránh tạo bản trùng lặp.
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
`action` bên trong body của API farm là dữ liệu nghiệp vụ do backend xử lý;
client gửi nguyên body.

Cả GET và POST thành công đều trả `screen_type`, `image_url`, `hotspots`,
`screen_url` ở cấp cao nhất. `screen_url` là GET URL để làm mới đúng màn
hình/ngày đang xem. POST hoàn thành task với `return_screen: "tasks"` trả
ngay màn hình việc đã cập nhật; bỏ trường này vẫn trả trang chủ như trước.
Trường `screen` lồng trong phản hồi POST được giữ cho các API consumer cũ,
nhưng hotspots bên trong cũng dùng hợp đồng mới.

Client chỉ chấp nhận đường dẫn `/api/v1/...` trên server đã cấu hình, không
gửi API key tới URL ngoài. Mỗi màn hình tối đa 12 hotspots (màn chính dùng đủ 12: 2 vườn × (3 ô + 3 nút);
lưới 8 việc và 3 nút điều hướng cần 11). JPEG ≤ 47 KB. **Cần cập nhật backend và nạp firmware mới cùng
nhau**, sau đó tải lại `/emulator`; firmware cũ dùng tên action không tương
thích hotspots mới.

## Firmware ESP32

### Mô phỏng thiết bị trên web

Mở `/emulator` trên server (ví dụ `http://localhost:3000/emulator`), nhập
Device API key rồi bấm **Kết nối**. Không cần ESP32 và không cần đăng nhập
phụ huynh; trang gọi trực tiếp API thiết bị `/api/v1` trên cùng server.
Key chỉ giữ trong bộ nhớ của trang, không lưu localStorage/cookie và không
được server nhúng sẵn vào HTML.

Màn hình canvas 480×320 hiển thị JPEG thật; click/chạm được quy đổi theo
kích thước hiển thị kể cả trên điện thoại. Có thể bật/tắt viền hotspots,
mở VIỆC, chuyển ngày, đánh dấu việc xong, gieo/tưới/bán ở ô đất, bảng hạt/giá và quay về trang chủ.
Thanh công cụ có **Tải lại**, **Trang chủ**, **Ngắt**; phía dưới có log tọa độ,
hotspot HIT/MISS, request HTTP/thời gian phản hồi và JSON gần nhất.
Mô phỏng giữ tick xanh trong lúc gửi hoàn thành việc; lỗi được hiển thị rõ
và bỏ tick tạm. Khi chờ API/JPEG, chạm tiếp bị bỏ qua như trên thiết bị.

**Lưu ý:** đây là client thử API thật, không phải sandbox dữ liệu. Thao tác
thay đổi task, sao và nông trại trong database hiện tại. Nên dùng database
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
thao tác trở lại. Tự làm mới mỗi 5 phút (màn hình có thông báo nông trại gửi
`refresh_after_ms: 4000` nên làm mới sau 4 giây); nếu `image_url` không đổi thì chỉ cập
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
| GET | `/api/dashboard` | Dashboard (mỗi bé có `balance`, `awaiting_approval`, `farm`) + `all_children`, `pending_count`, gồm cả đã ẩn |
| POST | `/api/children` | `{ "name": "Bé An", "active": true }` (`active` mặc định true) |
| PUT | `/api/children/:id` | `{ "name": "Bé An", "active": true }` |
| GET | `/api/children/:id/templates` | Mẫu của trẻ, `weekdays` là mảng số |
| POST | `/api/children/:id/templates` | `{ "title": "Đọc sách", "stars": 3, "time": "19:00", "weekdays": [1,2,3,4,5], "active": true }` |
| PUT | `/api/templates/:id` | Đầy đủ trường như POST mẫu |
| DELETE | `/api/templates/:id` | Chỉ xóa mẫu; việc đã sinh giữ nguyên |
| GET | `/api/children/:id/tasks?date=YYYY-MM-DD` | Danh sách ngày; mặc định hôm nay |
| POST | `/api/children/:id/tasks` | `{ "date": "2026-10-26", "title": "Dọn bàn", "stars": 2, "time": "" }` |
| POST | `/api/children/:id/tasks/apply-templates` | `{ "date": "2026-10-26" }`; trả 201 và mảng việc mới, 409 nếu đã có việc hoặc không có mẫu phù hợp |
| PATCH | `/api/tasks/:id` | Một/vài trường `title`, `stars`, `time`, `completed`, `approve` (boolean; `approve: true` cùng `completed: true` = Xong & duyệt) |
| DELETE | `/api/tasks/:id` | Xóa mềm; điều chỉnh sao nếu việc đã duyệt |
| GET | `/api/approvals` | `{ "tasks": [...] }` việc chờ duyệt của mọi ngày, mọi bé |
| POST | `/api/tasks/:id/approve` | Duyệt: cộng sao ngay (kind `task`) |
| POST | `/api/tasks/:id/unapprove` | Bỏ duyệt: trừ sao (`task_reversal`), về chờ duyệt |
| POST | `/api/children/:id/approve-all` | Duyệt tất cả việc chờ của bé; trả `{ "approved": n }` |
| GET | `/api/farm/settings` | `water_cost`, `weekly_cap`, `crops` (key, tên, `seed`, `days`, `sell`) |
| PUT | `/api/farm/settings` | `{ "water_cost": 1, "weekly_cap": 10, "crops": [ { "key": "cai", "seed": 1, "days": 2, "sell": 4 } ] }`; các trường đều tùy chọn |
| POST | `/api/children/:id/redemptions` | `{ "title": "Sách", "cost": 20, "request_id": "unique-random-request-id" }`; 409 nếu chưa đủ sao |
| POST | `/api/children/:id/bonuses` | `{ "amount": 5, "reason": "Giúp đỡ người khác", "request_id": "unique-random-request-id" }`; trả 201 với `{ "bonus": {...}, "balance": 5 }` |
| GET | `/api/children/:id/history` | `balance`, 100 dòng `ledger` mới nhất, 100 lần đổi quà mới nhất |
| GET | `/api/children/:id/history?before=123` | Trang sổ sao tiếp theo, ID nhỏ hơn `123` |

`request_id` phải khác nhau cho từng lần đổi. Gửi lại **cùng ID, cùng trẻ, tên quà và số sao**
trả giao dịch cũ, không trừ thêm; tái dùng ID với dữ liệu khác trả 409.
Giao diện giữ ID cho lần thử lại trong cùng trang khi lỗi mạng; không tải lại
trang rồi bấm đổi lần nữa nếu chưa kiểm tra lịch sử.

API cộng sao chỉ dành cho cha mẹ, yêu cầu số nguyên `amount` từ `1..1000000`
và lý do không trống, tối đa 160 ký tự. Mỗi lần thưởng dùng `request_id` riêng;
gửi lại cùng ID, trẻ, số sao và lý do trả lần thưởng cũ, không cộng thêm.
Nếu tái dùng ID với dữ liệu khác, trả 409. Giao diện giữ ID để thử lại trong
cùng trang khi lỗi mạng; sau khi tải lại trang, kiểm tra lịch sử trước khi cộng
lại nếu chưa biết lần trước đã thành công hay chưa. Schema mới được thêm tự động khi khởi động, giữ dữ liệu cũ.

Sao mỗi việc: số nguyên `0..1000`; số sao đổi quà: `1..1000000`; tên việc/quà:
tối đa 160 ký tự; tên trẻ: tối đa 80; ngày: `2000-01-01..2100-12-31`.

Lỗi có dạng `{ "error": "Thông báo tiếng Việt" }`: 400 dữ liệu sai, 401 chưa
xác thực, 403 thiếu header bảo vệ, 404 không tìm thấy, 409 xung đột/không đủ sao,
413 body quá lớn, 429 thử đăng nhập quá nhiều, 500 lỗi máy chủ (chi tiết ở log).

## Kiểm tra và vận hành

```powershell
npm test
npm run check
```

Tests dùng database riêng, kiểm tra mốc 00:00, lịch lặp, snapshot ngày,
khởi động lại, duyệt/bỏ duyệt, chuyển đổi dữ liệu, gieo/tưới/héo/chết/chín, trần lời
tuần, thiếu sao, số dư âm, render màn chính, xác thực và đổi quà đồng thời/gửi lại.
Không cần sửa hay build firmware để chạy server.

Chạy một instance server, dùng ổ đĩa cục bộ cho SQLite (không đặt trên network
share). Sao lưu an toàn bằng cách dừng server, sao chép toàn bộ thư mục `data`,
rồi khởi động lại; không sao chép riêng file `.sqlite` lúc đang ghi vì bật WAL.
Phục hồi: dừng server, thay thư mục dữ liệu bằng bản sao lưu, khởi động lại.
Database chứa dữ liệu trẻ và phiên đăng nhập; hạn chế quyền đọc và bảo vệ bản
sao lưu. Khi nâng cấp dữ liệu/schema về sau cần bổ sung migration rõ ràng (xem “Nâng cấp từ game thú cưng”).
