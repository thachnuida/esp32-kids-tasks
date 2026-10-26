# ESP32-035 Project Rules

- Keep each LVGL screen in its own pair of files under `esp32/src/pages/`, named `<page>_page.h` and `<page>_page.cpp`.
- Each page module exposes `BonbaUi::create_<page>_page(lv_obj_t *parent)` and owns only that page's widgets and event callbacks.
- Keep board setup, touch input, shared status, tab navigation, and page routing in `esp32/src/main.cpp`.
- Put hardware, network, and time lifecycle code in `esp32/src/services/`; page modules should call service APIs rather than own Wi-Fi persistence or NTP setup.
- Put family-server HTTP, JSON parsing, and saved API configuration in `esp32/src/services/api_service.*`; pages should consume typed service results and never embed the device API key.
- Put shared colors and reusable LVGL widgets in `esp32/src/ui/`; do not duplicate shared styling in page modules.
- Generate LVGL fonts with `esp32/scripts/generate_font.ps1`. Keep `--no-compress` because compressed-font support is disabled in the current LVGL configuration.
- After editing firmware, verify with `platformio run -d esp32` for the `esp32-035` environment.