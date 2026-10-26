# ESP32-035 Family Dashboard

A Vietnamese-language, touch-operated four-tab dashboard for the ESP32-035
3.5-inch 320x480 display.

## Tabs

- Chính: NTP clock and two child cards showing total stars and a completion mood.
- Việc: child 1 tasks, child 2 tasks, and the active reward catalog from the API. Date controls browse Monday through today; past tasks in the current week can still be updated, future dates are blocked.
- Cài đặt: scan nearby Wi-Fi, enter a password on the device, connect, or disconnect.

The clock synchronizes with NTP after Wi-Fi connects, uses Vietnam time
(UTC+7), and refreshes its displayed minute once per minute. Home and Tasks
fetch data from the family server when opened; Home refreshes every minute,
and task completion sends the target state to the server using PATCH. Home
shows each child's settled plus pending stars and a five-level mood based on
today's task completion percentage.
Wi-Fi credentials are entered on the device, saved in NVS, and reused after
reboot. The password is stored in the ESP32 NVS partition; application-level
encryption is not enabled. Configure the API under **Cài đặt > API server** with
the LAN URL (for example `http://192.168.1.10:3000`) and `DEVICE_API_KEY` from the
server `.env`. The server is contacted over HTTP, so keep both devices on a
trusted LAN; no TLS is configured in the firmware.

## Build and upload

Open this folder in PlatformIO and build/upload the `esp32-035` environment.
The display and touch pin configuration follows the
[ESP32-035 hardware reference](https://github.com/littleCdev/ESP32-035).

## Project layout

- `src/main.cpp`: board setup, touch input, status bar, tab navigation, and routing.
- `src/pages/`: one `.h`/`.cpp` pair per screen. The home screen is in `home_page.cpp`.
- `src/services/wifi_service.cpp`: Wi-Fi connection and saved credentials.
- `src/services/time_service.cpp`: NTP synchronization and Vietnam timezone.
- `src/services/api_service.cpp`: saved server settings, dashboard GET, and task PATCH.
- `src/pages/tasks_page.cpp`: two child task lists and read-only rewards.
- `src/ui/ui_common.h`: shared palette and LVGL label/card helpers.
- `../.github/copilot-instructions.md`: repository rules for future page work.

## Generate a font

The font script downloads Noto Sans on first use and caches it under the local
application data directory. Node.js/npm and network access are required on the
first run. Generated C files are written under `src/`.

```powershell
.\scripts\generate_font.ps1 -FontName clock_80 -Size 80 -Symbols '0123456789:-'
```

Use the generated symbol in C++ as `lv_font_clock_80`. Vietnamese glyphs are
included by default when `-Symbols` and `-Ranges` are omitted.

Touch calibration follows the reference example's adaptive raw-coordinate
range. Vietnamese labels use a generated Noto Sans font with Vietnamese glyph
coverage; separate 36 px and 80 px fonts are used for temperature and the
clock. The font is distributed under the SIL Open Font License 1.1; see
[NotoSans-OFL.txt](NotoSans-OFL.txt).