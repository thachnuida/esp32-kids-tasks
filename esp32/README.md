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
HTTP requests run in one background FreeRTOS worker with a bounded queue.
Results are applied on the UI thread; leaving a page cancels its UI callback.
Slow or unavailable API servers no longer block touch handling during requests.
Home keeps the last displayed child data when a background refresh fails.
Wi-Fi credentials are entered on the device, saved in NVS, and reused after
reboot. The password is stored in the ESP32 NVS partition; application-level
encryption is not enabled. Configure the API under **Cài đặt > API server** with
the base URL and `DEVICE_API_KEY` from the server `.env`. Use
`https://api.example.com` for an HTTPS domain, or
`http://192.168.1.10:3000` only on a trusted LAN. Do not append `/api`, a query,
or credentials to the URL. The firmware appends the device API paths itself.

HTTPS always uses `setInsecure()`: encryption is retained, but certificates and
hostnames are not verified. There is no TLS verification setting in the UI,
and HTTPS does not require NTP synchronization. An attacker can impersonate
the server, steal the device key, or alter family data; use a trusted network.
This does not resolve DNS, routing, server availability, or API errors.
HTTP redirects are not followed: enter the final HTTPS URL.
The domain/reverse proxy must forward `/api/device/*` and the Authorization
header to the family server, without an interactive browser login challenge.

The approved `huge_app.csv` layout provides a 3 MB app on 4 MB flash, without
two-slot OTA. Continue uploading via USB. NVS credentials remain at the standard
NVS offset; the filesystem layout changes, so back up any filesystem data before
switching from the old layout.

The existing `certs/x509_crt_bundle` and `scripts/update_ca_bundle.ps1` are
retained but are not used or embedded by the current firmware.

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