#include <lvgl.h>
#include <XPT2046_Touchscreen.h>
#include <WiFi.h>

#include <algorithm>

#include "pages/home_page.h"
#include "pages/settings_page.h"
#include "pages/tasks_page.h"
#include "services/time_service.h"
#include "services/api_service.h"
#include "services/wifi_service.h"
#include "ui/ui_common.h"

namespace {

using namespace BonbaUi;

constexpr int kScreenWidth = 320;
constexpr int kScreenHeight = 480;
constexpr int kTouchIrqPin = 36;
constexpr int kTouchCsPin = 33;
constexpr int kTabCount = 3;
constexpr uint32_t kHomeReturnTimeoutMs = 30000;

SPIClass touchSpi(HSPI);
XPT2046_Touchscreen touchscreen(kTouchCsPin, kTouchIrqPin);

uint8_t drawBuffer[kScreenWidth * kScreenHeight / 32 * (LV_COLOR_DEPTH / 8)];
uint32_t lastTick;
lv_obj_t *pageBody;
lv_obj_t *tabButtons[kTabCount];
lv_obj_t *tabIcons[kTabCount];
lv_obj_t *tabLabels[kTabCount];
lv_obj_t *tabDots[kTabCount];
lv_obj_t *wifiStatusLabel;
lv_obj_t *wifiStatusIcon;
uint8_t currentTab;
bool timeSyncConfigured;
uint32_t lastInteractionAt;

const char *const kTabTitles[kTabCount] = {
  "Chính", "Việc", "Cài đặt"};
const char *const kTabSymbols[kTabCount] = {
  LV_SYMBOL_HOME, LV_SYMBOL_LIST, LV_SYMBOL_SETTINGS};

void update_tab_styles() {
  for (uint8_t index = 0; index < kTabCount; ++index) {
    const bool selected = index == currentTab;
    const lv_color_t color = selected ? kTeal : kMuted;
    lv_obj_set_style_bg_opa(tabButtons[index], LV_OPA_TRANSP, 0);
    lv_obj_set_style_text_color(tabIcons[index], color, 0);
    lv_obj_set_style_text_color(tabLabels[index], color, 0);
    lv_obj_set_style_bg_opa(tabDots[index], selected ? LV_OPA_COVER : LV_OPA_TRANSP,
                0);
  }
}

void update_wifi_status(lv_timer_t *) {
  if (WiFi.status() != WL_CONNECTED) {
    lv_label_set_text(wifiStatusLabel, "Mất kết nối");
    lv_obj_set_style_text_color(wifiStatusIcon, kMuted, 0);
    return;
  }

  if (!timeSyncConfigured) {
    BonbaUi::time_service_begin();
    timeSyncConfigured = true;
  }

  const int rssi = WiFi.RSSI();
  const char *strength = rssi >= -55 ? "Mạnh" :
                         rssi >= -67 ? "Trung bình" :
                         rssi >= -80 ? "Yếu" : "Rất yếu";
  const lv_color_t color = rssi >= -67 ? kGreen :
                           rssi >= -80 ? kAmber : kCoral;
  lv_label_set_text(wifiStatusLabel, strength);
  lv_obj_set_style_text_color(wifiStatusIcon, color, 0);
}

void make_settings_page() {
  BonbaUi::create_settings_page(pageBody);
}

void show_tab(uint8_t tab) {
  currentTab = tab;
  lastInteractionAt = millis();
  update_tab_styles();
  lv_obj_clean(pageBody);

  switch (tab) {
    case 0:
      BonbaUi::create_home_page(pageBody);
      break;
    case 1:
      BonbaUi::create_tasks_page(pageBody);
      break;
    case 2:
      make_settings_page();
      break;
  }
}

void on_tab_pressed(lv_event_t *event) {
  const uintptr_t index = reinterpret_cast<uintptr_t>(lv_event_get_user_data(event));
  show_tab(static_cast<uint8_t>(index));
}

void read_touch(lv_indev_t *, lv_indev_data_t *data) {
  static int minX = 200;
  static int maxX = 3700;
  static int minY = 240;
  static int maxY = 3800;

  if (!touchscreen.touched()) {
    data->state = LV_INDEV_STATE_RELEASED;
    return;
  }

  lastInteractionAt = millis();

  const TS_Point point = touchscreen.getPoint();
  minX = std::min(minX, static_cast<int>(point.x));
  maxX = std::max(maxX, static_cast<int>(point.x));
  minY = std::min(minY, static_cast<int>(point.y));
  maxY = std::max(maxY, static_cast<int>(point.y));

  data->point.x = map(point.x, minX, maxX, 0, kScreenWidth - 1);
  data->point.y = kScreenHeight - 1 - map(point.y, minY, maxY, 0,
                                           kScreenHeight - 1);
  data->state = LV_INDEV_STATE_PRESSED;
}

void check_inactivity(lv_timer_t *) {
  if (currentTab == 0) {
    return;
  }

  if (millis() - lastInteractionAt >= kHomeReturnTimeoutMs) {
    show_tab(0);
  }
}

void build_ui() {
  lv_obj_t *screen = lv_screen_active();
  lv_obj_set_style_bg_color(screen, kPaper, 0);
  lv_obj_set_style_bg_opa(screen, LV_OPA_COVER, 0);

  lv_obj_t *statusBar = lv_obj_create(screen);
  lv_obj_set_pos(statusBar, 0, 0);
  lv_obj_set_size(statusBar, kScreenWidth, 24);
  lv_obj_set_scrollable(statusBar, false);
  lv_obj_set_style_bg_color(statusBar, kSurface, 0);
  lv_obj_set_style_bg_opa(statusBar, LV_OPA_COVER, 0);
  lv_obj_set_style_border_width(statusBar, 0, 0);
  lv_obj_set_style_radius(statusBar, 0, 0);
  lv_obj_set_style_pad_all(statusBar, 0, 0);

  wifiStatusIcon = lv_label_create(statusBar);
  lv_label_set_text(wifiStatusIcon, LV_SYMBOL_WIFI);
  lv_obj_set_pos(wifiStatusIcon, 212, 4);
  lv_obj_set_style_text_font(wifiStatusIcon, LV_FONT_DEFAULT, 0);
  lv_obj_set_style_text_color(wifiStatusIcon, kMuted, 0);
  wifiStatusLabel = make_label(statusBar, "Mất kết nối", 234, 3, kMuted);

  pageBody = lv_obj_create(screen);
  lv_obj_set_pos(pageBody, 0, 24);
  lv_obj_set_size(pageBody, kScreenWidth, 400);
  lv_obj_set_scrollable(pageBody, false);
  lv_obj_set_style_bg_opa(pageBody, LV_OPA_TRANSP, 0);
  lv_obj_set_style_border_width(pageBody, 0, 0);
  lv_obj_set_style_pad_all(pageBody, 0, 0);
  lv_obj_set_scrollbar_mode(pageBody, LV_SCROLLBAR_MODE_OFF);

  lv_obj_t *navigation = lv_obj_create(screen);
  lv_obj_set_pos(navigation, 0, 424);
  lv_obj_set_size(navigation, kScreenWidth, 56);
  lv_obj_set_scrollable(navigation, false);
  lv_obj_set_style_bg_color(navigation, kPaper, 0);
  lv_obj_set_style_bg_opa(navigation, LV_OPA_COVER, 0);
  lv_obj_set_style_border_color(navigation, kLine, 0);
  lv_obj_set_style_border_width(navigation, 1, 0);
  lv_obj_set_style_border_side(navigation, LV_BORDER_SIDE_TOP, 0);
  lv_obj_set_style_radius(navigation, 0, 0);
  lv_obj_set_style_pad_all(navigation, 0, 0);

  const int tabWidth = kScreenWidth / kTabCount;
  for (uint8_t index = 0; index < kTabCount; ++index) {
    tabButtons[index] = lv_btn_create(navigation);
    lv_obj_set_pos(tabButtons[index], index * tabWidth, 0);
    lv_obj_set_size(tabButtons[index], tabWidth, 56);
    lv_obj_set_style_radius(tabButtons[index], 0, 0);
    lv_obj_set_style_bg_opa(tabButtons[index], LV_OPA_TRANSP, 0);
    lv_obj_set_style_border_width(tabButtons[index], 0, 0);
    lv_obj_set_style_shadow_width(tabButtons[index], 0, 0);
    lv_obj_set_style_pad_all(tabButtons[index], 0, 0);

    tabIcons[index] = lv_label_create(tabButtons[index]);
    lv_label_set_text(tabIcons[index], kTabSymbols[index]);
    lv_obj_align(tabIcons[index], LV_ALIGN_TOP_MID, 0, 3);
    lv_obj_set_style_text_color(tabIcons[index], kMuted, 0);
    lv_obj_set_style_text_font(tabIcons[index], LV_FONT_DEFAULT, 0);

    tabLabels[index] = lv_label_create(tabButtons[index]);
    lv_label_set_text(tabLabels[index], kTabTitles[index]);
    lv_obj_align(tabLabels[index], LV_ALIGN_TOP_MID, 0, 29);
    lv_obj_set_style_text_color(tabLabels[index], kMuted, 0);
    lv_obj_set_style_text_font(tabLabels[index], &lv_font_vietnamese_14, 0);

    tabDots[index] = lv_obj_create(tabButtons[index]);
    lv_obj_set_size(tabDots[index], 4, 4);
    lv_obj_align(tabDots[index], LV_ALIGN_BOTTOM_MID, 0, -2);
    lv_obj_set_style_bg_color(tabDots[index], kTeal, 0);
    lv_obj_set_style_bg_opa(tabDots[index], LV_OPA_TRANSP, 0);
    lv_obj_set_style_border_width(tabDots[index], 0, 0);
    lv_obj_set_style_radius(tabDots[index], LV_RADIUS_CIRCLE, 0);

    lv_obj_add_event_cb(tabButtons[index], on_tab_pressed, LV_EVENT_CLICKED,
                        reinterpret_cast<void *>(static_cast<uintptr_t>(index)));
  }

  show_tab(0);
  update_wifi_status(nullptr);
  lv_timer_create(update_wifi_status, 5000, nullptr);
  lv_timer_create(check_inactivity, 1000, nullptr);
}

}  // namespace

void setup() {
  Serial.begin(115200);
  lastInteractionAt = millis();
  BonbaUi::wifi_service_begin();

  touchSpi.begin(14, 12, 13, kTouchCsPin);
  touchscreen.begin(touchSpi);
  touchscreen.setRotation(0);

  lv_init();
  lv_tft_espi_create(kScreenWidth, kScreenHeight, drawBuffer,
                     sizeof(drawBuffer));
  lv_indev_t *touchInput = lv_indev_create();
  lv_indev_set_type(touchInput, LV_INDEV_TYPE_POINTER);
  lv_indev_set_read_cb(touchInput, read_touch);

  build_ui();
  lastTick = millis();
}

void loop() {
  const uint32_t now = millis();
  lv_tick_inc(now - lastTick);
  lastTick = now;
  lv_timer_handler();
  BonbaUi::api_service_poll();
  delay(5);
}
