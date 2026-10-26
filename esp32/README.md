# ESP32-035 Family Dashboard

A Vietnamese-language, touch-operated four-tab dashboard for the ESP32-035
3.5-inch 320x480 display.

## Tabs

- Chính: sample clock, weather, indoor humidity, and two task checkboxes.
- Việc: three sample tasks with working checkboxes and a completion count.
- Nhắc nhở: sample reminders and a completion button.
- Cài đặt: scan nearby Wi-Fi, enter a password on the device, connect, or disconnect.

The clock synchronizes with NTP after Wi-Fi connects, uses Vietnam time
(UTC+7), and refreshes its displayed minute once per minute. Weather, humidity,
AQI, forecast, and reminders are sample values.
Wi-Fi credentials are entered on the device, saved in NVS, and reused after
reboot. The password is stored in the ESP32 NVS partition; application-level
encryption is not enabled. NTP/API integration is not configured yet.

## Build and upload

Open this folder in PlatformIO and build/upload the `esp32-035` environment.
The display and touch pin configuration follows the
[ESP32-035 hardware reference](https://github.com/littleCdev/ESP32-035).

## Project layout

- `src/main.cpp`: board setup, touch input, status bar, tab navigation, and routing.
- `src/pages/`: one `.h`/`.cpp` pair per screen. The home screen is in `home_page.cpp`.
- `src/services/wifi_service.cpp`: Wi-Fi connection and saved credentials.
- `src/services/time_service.cpp`: NTP synchronization and Vietnam timezone.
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