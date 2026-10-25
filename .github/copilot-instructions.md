# ESP32-035 Project Rules

- Keep each LVGL screen in its own pair of files under `src/pages/`, named `<page>_page.h` and `<page>_page.cpp`.
- Each page module exposes `BonbaUi::create_<page>_page(lv_obj_t *parent)` and owns only that page's widgets and event callbacks.
- Keep board setup, touch input, shared status, tab navigation, and page routing in `src/main.cpp`.
- Put hardware, network, and time lifecycle code in `src/services/`; page modules should call service APIs rather than own Wi-Fi persistence or NTP setup.
- Put shared colors and reusable LVGL widgets in `src/ui/`; do not duplicate shared styling in page modules.
- Generate LVGL fonts with `scripts/generate_font.ps1`. Keep `--no-compress` because compressed-font support is disabled in the current LVGL configuration.
- After editing firmware, verify with `platformio run` for the `esp32-035` environment.