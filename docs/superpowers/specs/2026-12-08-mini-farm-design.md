# Nông trại mini (thay game nuôi thú) — Thiết kế

Ngày: 2026-12-08 · Trạng thái: chờ duyệt

Các điểm do Claude tự quyết (ba mẹ chưa nói rõ): số dư được âm; không có hạn duyệt; nút "Duyệt tất cả";
nút "Xong & duyệt" trên web; cây chín không bao giờ hỏng; bỏ duyệt đưa việc về chờ duyệt; máy sửa được
việc 7 ngày gần nhất; trần lời tính riêng từng bé; các quy tắc chuyển đổi dữ liệu ở mục 4.2.

## 1. Mục đích và lý do

Game nuôi thú hiện tại (Bonba, nút Ăn / Chơi / Y tế, tim / năng lượng / sức khỏe, vàng, EXP, 50 cấp)
ít tương tác. Ba mẹ muốn thay hẳn bằng **nông trại mini** để bé **thấy công sức bỏ ra có thể kiếm
được tiền**: bé dùng sao để mua hạt và tưới cây mỗi ngày, rồi bán rau củ lấy lại sao, có lời một
chút. Lời phải **giới hạn**: đủ để bé thấy đáng, nhưng nguồn sao chính vẫn là làm việc nhà.

Cùng lúc đó, sao làm việc **không chốt theo tuần nữa**. Bé đánh dấu xong việc, ba mẹ xác nhận trên
web, và sao được cộng ngay.

Hai bé trên máy chủ thật hiện kiếm khoảng 5–7⭐/ngày (35–49⭐/tuần). Quà đang có: "Mua kem" 10⭐.

## 2. Mục tiêu, không làm, phản mục tiêu

**Mục tiêu**
- Bỏ hoàn toàn: thú cưng, vàng, EXP / cấp độ, chỉ số tim / năng lượng / sức khỏe, chuỗi ngày (streak),
  câu thoại thú, màn hoạt động (activity screen), chốt sao tuần.
- Một số dư sao duy nhất (bảng `ledger`), dùng chung cho đổi quà và nông trại.
- Việc có trạng thái **chờ duyệt → đã duyệt**. Sao được cộng vào lúc ba mẹ duyệt.
- Mỗi bé có một vườn 3 ô trên màn hình chính. Bé gieo, tưới mỗi ngày và bán khi cây chín.
- Ba mẹ chỉnh được giá hạt, số ngày, giá bán và trần lời tuần trên web.
- Cây trồng, ô đất và icon là **ảnh PNG pixel art do Claude vẽ** bằng script tạo ảnh lưu trong repo.

**Không làm**
- Không sửa firmware ESP32 nếu không bắt buộc. Màn hình do server vẽ, hotspot đã mang sẵn API.
- Không thêm loại cây, kho chứa, nâng cấp ô đất hay thời tiết ảnh hưởng cây (để sau).
- Không giữ game thú cưng song song hay làm công tắc chuyển game.

**Phản mục tiêu** (làm vậy là thất bại dù chạy được)
- Bé "cày" nông trại kiếm sao nhiều hơn đáng kể so với trần (lỗ hổng lời, tưới hai lần, bấm đúp…).
- Bé mất sao đã có lúc chuyển đổi, hoặc mất sao vì lỗi hệ thống.
- Ba mẹ phải duyệt từng việc rất rườm rà, đến mức bỏ không duyệt nữa.
- Bé phải bấm nhiều bước, phải nhớ "chọn ô rồi chọn nút".

## 3. Cách tiếp cận đã cân nhắc

| Cách | Ưu | Nhược | Quyết định |
|---|---|---|---|
| **Server vẽ, ESP32 chỉ hiển thị** (kiến trúc hiện có) | Không sửa firmware, emulator tự chạy theo | Mọi tương tác phải đi một vòng tới server | **Chọn.** Đây là kiến trúc sẵn có |
| Cây vẽ bằng code lúc render (kiểu `scene.js`) | Dễ đổi, hợp ánh sáng theo giờ | Hình đơn giản | Ba mẹ chọn lúc đầu, sau đó đổi ý |
| **Cây là PNG pixel art vẽ sẵn, tạo bằng script** | Chi tiết, đẹp hơn, duyệt hình riêng được | Thêm cây là thêm ảnh | **Chọn.** Ba mẹ quyết, Claude vẽ |
| Giữ game thú, thêm công tắc chuyển game | Không mất gì | Code gấp đôi, trái với "thay hẳn" | Loại |

Bố cục màn hình: đã xem 3 phương án trong trình duyệt. Ba mẹ chọn **A, bấm thẳng vào ô đất**, sau đó
chỉnh qua 2 vòng (bản 3 là bản cuối, xem mục 6).

## 4. Dòng sao mới

### 4.1 Duyệt việc
- Trạng thái của một việc: `chưa xong` → bé đánh dấu → `chờ duyệt` → ba mẹ bấm **Xác nhận** → `đã duyệt`.
- Lúc **duyệt**, ghi vào ledger `+stars` (kind `task`). Lúc **bỏ duyệt**, ghi `-stars` (kind `task_reversal`)
  và việc quay về `chờ duyệt`. Muốn về `chưa xong` thì ba mẹ bỏ hoàn thành.
- Máy được đánh dấu hoặc bỏ đánh dấu việc của **7 ngày gần nhất** (trước đây là từ thứ Hai đến hôm nay,
  một ràng buộc chỉ cần khi còn chốt tuần).
- Trên máy, bé được bỏ đánh dấu khi việc còn `chờ duyệt`. Khi đã `đã duyệt` thì máy **không cho bỏ**,
  ô việc bị khóa, chỉ ba mẹ sửa được.
- Ba mẹ sửa số sao, xóa hoặc bỏ hoàn thành một việc đã duyệt: ledger ghi phần chênh lệch
  (giống logic `correction` hiện có).
- Ba mẹ cũng có thể tự đánh dấu xong rồi duyệt luôn trên web (một thao tác "Xong & duyệt").
- Web có danh sách **"Việc chờ duyệt"** của mọi ngày, mọi bé. Mỗi việc có nút "Xác nhận", thêm
  nút **"Duyệt tất cả"** cho từng bé, để tránh phản mục tiêu "duyệt rườm rà".
- Không có hạn duyệt: việc của ngày cũ vẫn duyệt được.
- Số dư có thể âm do bỏ duyệt sau khi bé đã tiêu sao. Cho phép âm. Khi âm, bé không gieo hay tưới
  được, nhưng vẫn bán được cây đang chín.

### 4.2 Bỏ chốt tuần và chuyển đổi dữ liệu (chạy một lần, có kiểm tra để không chạy lại)
- Bỏ `settleWeeks()` và bảng `settlements` không còn dùng. Bỏ `pending_stars` khỏi API và web.
- Mọi việc `completed=1, deleted=0` thuộc các tuần **chưa chốt** (kể cả tuần hiện tại): đánh dấu
  `đã duyệt` và cộng sao vào ledger (kind `migration`, mô tả "Chuyển sang duyệt ngay").
  Bé không bị mất sao.
- Việc của các tuần đã chốt: đánh dấu `đã duyệt`, **không** cộng lại vì đã cộng lúc chốt.
- Vàng, EXP, cấp và chỉ số thú bị bỏ, không quy đổi ra sao.
- Sao lưu file SQLite trước khi chạy chuyển đổi trên máy chủ thật (thư mục `data/` đã có tiền lệ backup).

## 5. Luật nông trại

### 5.1 Cây trồng (mặc định, ba mẹ chỉnh được)

| Cây | Hạt | Số ngày tưới | Nước | Tổng tốn | Bán | Lời |
|---|---|---|---|---|---|---|
| Rau cải | 1⭐ | 2 | 2×1⭐ | 3⭐ | 4⭐ | +1 |
| Cà rốt | 2⭐ | 3 | 3×1⭐ | 5⭐ | 7⭐ | +2 |
| Bí ngô | 3⭐ | 4 | 4×1⭐ | 7⭐ | 10⭐ | +3 |

- Mỗi lần tưới mất 1⭐ (ba mẹ chỉnh được giá nước).
- Mỗi bé có **3 ô đất**. Bé chăm đều thì lời khoảng 1,5–2,25⭐/ngày và chạm trần vào cuối tuần.
- Giá và số ngày được **chụp lại lúc gieo** và lưu vào ô đất. Ba mẹ đổi giá không ảnh hưởng cây đang trồng.

### 5.2 Vòng đời một ô (ngày tính theo giờ Việt Nam, `localDate`)
- **Trống** → bé gieo, trả giá hạt (ledger `farm_seed`). Ô chuyển sang **đang lớn**: `watered = 0`,
  `last_care = hôm nay`.
- **Tưới**: mỗi ngày tưới được tối đa 1 lần (server từ chối lần thứ hai, nên bấm đúp vô hại), trả giá
  nước (`farm_water`), `watered += 1`, `last_care = hôm nay`. Ngày gieo cũng tưới được luôn.
- **Chín**: khi `watered == số ngày` và hôm nay > ngày tưới cuối, tức sáng hôm sau. Đang chờ chín
  thì ô hiện "đã tưới". Cây chín giữ nguyên mãi, không hỏng.
- **Héo**: cây đang lớn mà hôm nay ≥ `last_care + 2` (bỏ qua trọn một ngày không tưới). Vẫn tưới
  được, tưới xong cây hết héo. Ngày bị bỏ không được tính.
- **Chết**: cây đang lớn mà hôm nay ≥ `last_care + 3`. Bé mất số sao đã bỏ vào. Bấm vào ô để dọn
  (miễn phí), ô trở về trống.
- Trạng thái héo và chết được **tính lười** khi đọc, không cần tác vụ chạy định kỳ.
- Hình theo giai đoạn: `hạt` (watered 0), `mầm`, `cây non` (chia đều theo tỉ lệ watered/số ngày),
  `chín`, `héo` (dùng hình giai đoạn hiện tại phiên bản rũ), `chết`. Ô "khô" (hôm nay chưa tưới)
  có đất màu nhạt, ô đã tưới có đất sẫm.

### 5.3 Bán và trần lời tuần
- Tuần tính từ thứ Hai đến Chủ nhật theo giờ Việt Nam (`weekStart`).
- `cost` = hạt + nước đã trả cho cây này. `profit` = giá bán − `cost`.
  `còn_lại` = trần − lời đã nhận trong tuần (không âm).
- Tiền nhận khi bán = `cost + min(profit, còn_lại)` (ledger `farm_sell`). Bé **không bao giờ lỗ**
  khi bán, chỉ hết lời thêm.
- Trần mặc định là **10⭐/tuần cho mỗi bé**, tính riêng từng bé. Chỉ có một con số cài đặt chung, ba mẹ chỉnh trên web.
- Ghi lại "lời đã nhận" của mỗi lần bán, để tính tổng tuần và hiện "Lời tuần +x/10⭐".
- Khi trần đã đầy, thông báo bán hiện "Tuần này vườn đã lời đủ 10⭐ rồi!".

### 5.4 Tiền
- Gieo hoặc tưới khi số dư < giá thì server từ chối, và màn hình hiện thông báo
  "Cần thêm sao, làm việc nhà nhé!".
- Mọi hành động nông trại là một transaction: kiểm tra số dư, đổi trạng thái ô, ghi ledger.

## 6. Màn hình trên máy (480×320, server vẽ JPEG + hotspot)

Bản đã duyệt (mockup bản 3, lưu trong `.superpowers/brainstorm/.../farm-layout-v3.html`):

```
┌──────────────────────────────────────────────────────────────┐
│ ⭐32 │ Bống │      Thứ 3, 08/12/2026      │ Bắp │ 27⭐ │  ← thanh trên giữ nguyên
├────────────────────────────┐┌────────────────────────────┤
│ ╔══════ khung gỗ ═══════╗  ││ ╔══════ khung gỗ ═══════╗  │
│ ║   [☀ Lời tuần +4/10⭐]  ║  ││ ║   [⛅ Lời tuần +7/10⭐]  ║  │  ← nhãn ở giữa, trên nền trời
│ ║  trời (đổi theo giờ)   ║  ││ ║                        ║  │
│ ║ ┌────┐ ┌────┐ ┌────┐   ║  ││ ║ ┌────┐ ┌────┐ ┌────┐   ║  │
│ ║ │Cà rốt│Rau cải│ Bí  │  ║  ││ ║ │Trống│ Héo │Rau cải│ ║  │  ← 3 ô cao (~180px)
│ ║ │ 2/3 │ │ 1/2 │ │chín│   ║  ││ ║ │ ➕  │ │ 🥀  │ │ 1/2 │ ║  │
│ ║ │💧đã │ │💧-1⭐│ │💰10│  ║  ││ ║ │Gieo │ │💧-1⭐│ │💧đã │ ║  │
│ ║ └────┘ └────┘ └────┘   ║  ││ ║ └────┘ └────┘ └────┘   ║  │
│ ╠═════╤══════╤═════╣  ││ ╠═════╤══════╤═════╣  │
│ ║ HẠT │ GIÁ  │VIỆC ║  ││ ║ HẠT │ GIÁ  │VIỆC ║  │  ← dải nút sát đáy, ~42px
└────────────────────────────┘└────────────────────────────┘
```

- Mỗi vườn có **khung gỗ riêng**, giữa hai vườn có rãnh tối để tách rõ vườn của hai bé.
- Nhãn **"Lời tuần +x/10⭐"** nằm giữa, phía trên mỗi vườn.
- Vườn rộng, dải nút sát đáy màn hình.
- Bầu trời giữ cơ chế của `scene.js` (giờ, thời tiết, khách ghé thăm), phần đất thay bằng vườn.
- **Bấm vào ô** để làm đúng việc của ô đó:
  - Trống: mở bảng chọn hạt cho ô đó.
  - Đang lớn và hôm nay chưa tưới (kể cả đang héo): tưới.
  - Đã tưới hôm nay: không làm gì, hoặc hiện "Mai tưới tiếp nhé".
  - Chín: bán.
  - Chết: dọn ô.
- **HẠT**: bảng 3 hạt (hình, giá hạt, số ngày, giá bán). Chọn hạt sẽ gieo vào ô trống đầu tiên. Hết ô
  trống thì báo "Vườn đầy rồi".
- **GIÁ**: bảng giá, trần và lời đã đạt trong tuần. Có nút Về.
- **VIỆC**: màn việc hiện có. Thêm biểu tượng **⏳ chờ duyệt** và **⭐ đã duyệt**. Việc đã duyệt bị khóa.
- Sau mỗi hành động, quay về màn chính kèm hiệu ứng hoặc thông báo ngắn (+sao bay lên, giọt nước, …).
  Có thể dùng lại cơ chế `refresh_after_ms` và khung hình động đã có.
- Ngân sách ảnh giữ nguyên: JPEG ≤ 47 KB, khung hình động ≤ 40 KB.
- Firmware nhận **tối đa 12 hotspot mỗi màn** (`esp32/src/services/screen_service.cpp:214`). Màn chính
  dùng đúng 12 (2 vườn × (3 ô + 3 nút)), nên thanh trên cùng không có vùng bấm. Các màn Hạt và Giá cũng phải ≤ 12.

## 7. Ảnh pixel art (Claude vẽ)

- Script tạo ảnh mới (ví dụ `server/static/assets/farm/gen_farm.mjs`) theo phong cách
  `gen_activities.mjs`: vẽ ở độ phân giải nhỏ, phóng to nearest-neighbour, xuất PNG và commit vào repo.
- Bộ ảnh tối thiểu:
  - Mỗi cây (rau cải, cà rốt, bí ngô): mầm, cây non, chín, héo, và hình nhỏ cho bảng hạt.
  - Dùng chung: hạt mới gieo, cây chết, đất khô, đất ướt, khung gỗ, icon hạt / giá / việc / giọt nước / sao.
- Hai bé có thể dùng nền khác nhau (bên trái đồng cỏ, bên phải đồi), giống nền hiện tại.
- **Toàn bộ giao diện game theo phong cách pixel**, không chỉ cây trồng: thanh trên cùng, khung gỗ, nhãn
  "Lời tuần", nhãn trên ô, dải nút, các màn Hạt / Giá / Việc, thông báo và hiệu ứng đều là pixel art
  (viền khối, góc vuông bậc thang, bảng màu giới hạn, không gradient mượt hay bo tròn). Khung và nút là
  PNG từ cùng script. Chữ phải hiển thị đúng dấu tiếng Việt. Nếu không có font pixel nào có đủ dấu thì
  dùng font đậm, không khử răng cưa, đặt trên nền pixel, và ghi lý do vào kế hoạch.
- **Duyệt hình trước**: tạo xong bộ ảnh thì cho ba mẹ xem trên trình duyệt và chỉnh, rồi mới ghép vào màn hình.

## 8. Web của ba mẹ

- **Việc chờ duyệt**: danh sách, nút Xác nhận và nút Duyệt tất cả. Trong danh sách việc theo ngày,
  mỗi việc hiện trạng thái chưa xong / chờ duyệt / đã duyệt, kèm nút Xác nhận hoặc Bỏ duyệt.
- **Thống kê**: số dư sao, sao chờ duyệt, việc xong trong ngày. Bỏ "Sao chờ trong tuần".
- **Cài đặt nông trại**: bảng 3 cây (giá hạt, số ngày, giá bán), giá nước, trần lời tuần.
- **Vườn của bé** (chỉ xem): 3 ô và trạng thái, lời tuần này.
- Bỏ khung thú cưng và form chỉnh chỉ số thú (`PUT /api/children/:id/pet`).
- Lịch sử (`/history`) hiện các kind mới bằng chữ tiếng Việt.

## 9. Dữ liệu (gợi ý, người làm quyết chi tiết)

- `tasks`: thêm `approved_at TEXT NULL`. Trạng thái chờ duyệt là `completed=1 AND approved_at IS NULL`.
- `farm_settings`: một dòng gồm giá nước và trần lời tuần.
- `farm_crops`: id, key, tên, giá hạt, số ngày, giá bán, thứ tự hiển thị.
- `farm_plots`: (child_id, slot 0–2), crop_key, các giá đã chụp lúc gieo, planted_date, watered,
  last_watered_date, last_care, cost_paid.
- `farm_sales`: child_id, crop, giá bán, cost, lời đã nhận, week_start, thời điểm bán.
- Bỏ `game_profiles`, `game_task_rewards`, `settlements` sau khi chuyển đổi xong.
- Viết `gen_farm.mjs` trước, rồi mới xóa `static/assets/activities/` (script mẫu nằm trong đó).
- Xóa code và ảnh: `pet-quotes.js`, `progression.js`, `static/assets/pets`, `static/assets/activities`,
  `renderActivityScreen`, `/api/v1/action/interact`, và phần thú trong `render.js` cùng emulator.

## 10. API thiết bị (hotspot mang sẵn api / method / body)

- `GET /api/v1/screen/main`: màn vườn hai bé.
- `POST /api/v1/action/farm`, body `{ child, slot, action: "plant"|"water"|"sell"|"clear", crop? }`.
  Trả về màn hình kế tiếp. Khi lỗi (thiếu sao, đã tưới, …) thì vẫn trả màn chính kèm thông báo,
  không trả HTTP lỗi để máy hiện được.
- `GET /api/v1/screen/seeds?child=&slot=`: bảng chọn hạt. `GET /api/v1/screen/prices?child=`: bảng giá.
- `complete-task` / `uncomplete-task`: chuyển việc sang chờ duyệt hoặc bỏ. Bỏ một việc đã duyệt thì bị từ chối.
- `GET /api/device/dashboard` và `PATCH /api/device/tasks/:id` (API cũ): bỏ trường `pet` và
  `pending_stars`, giữ hành vi chờ duyệt như trên.

## 11. Cập nhật tài liệu và test
- `README.md`, `server/README.md`, `requirement.md`: mô tả nông trại, duyệt việc, bỏ chốt tuần.
  Chụp lại ảnh màn hình chính.
- Test (`node --test` trong `server/test`): thay các test thú cưng và chốt tuần bằng test cho:
  duyệt / bỏ duyệt, chuyển đổi dữ liệu, gieo / tưới / tưới hai lần / héo / chết / chín, trần lời
  tuần (cả khi bán vượt trần), thiếu sao, số dư âm, và render màn chính.

## 12. Để người làm tự quyết
- Tên bảng, tên cột và cách tổ chức module.
- Bố cục chi tiết các màn Hạt và Giá, kiểu hiệu ứng sau hành động.
- Cách chia giai đoạn hình cho cây có 2, 3 hay 4 ngày.
- Màu sắc và chi tiết của ảnh pixel, miễn là ba mẹ đã duyệt hình.
