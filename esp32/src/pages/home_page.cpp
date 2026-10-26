#include "home_page.h"

#include <cstdio>
#include <time.h>

#include "../services/time_service.h"
#include "../ui/ui_common.h"

extern const lv_font_t lv_font_clock_80;
extern const lv_font_t lv_font_temperature_36;

namespace BonbaUi {
namespace {

struct ClockState {
  lv_obj_t *timeLabel = nullptr;
  lv_obj_t *dateLabel = nullptr;
  lv_timer_t *timer = nullptr;
  int displayedMinute = -1;
  bool waitingShown = false;
};

ClockState clockState;

void update_clock(lv_timer_t *timer) {
  ClockState *state = timer == nullptr
                          ? &clockState
                          : static_cast<ClockState *>(lv_timer_get_user_data(timer));
  if (state->timeLabel == nullptr || state->dateLabel == nullptr) {
    return;
  }

  struct tm localTime = {};
  if (!time_service_get_local_time(&localTime)) {
    if (!state->waitingShown) {
      lv_label_set_text(state->timeLabel, "--:--");
      lv_label_set_text(state->dateLabel, "Đang chờ Wi-Fi/NTP");
      state->waitingShown = true;
    }
    return;
  }

  if (!state->waitingShown && state->displayedMinute == localTime.tm_min) {
    return;
  }

  static const char *const weekdays[] = {
      "Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu",
      "Thứ Bảy"};
  char timeText[6];
  char dateText[48];
  strftime(timeText, sizeof(timeText), "%H:%M", &localTime);
  snprintf(dateText, sizeof(dateText), "%s, %02d Thg %02d",
           weekdays[localTime.tm_wday], localTime.tm_mday,
           localTime.tm_mon + 1);
  lv_label_set_text(state->timeLabel, timeText);
  lv_label_set_text(state->dateLabel, dateText);
  state->displayedMinute = localTime.tm_min;
  state->waitingShown = false;
}

void on_clock_label_deleted(lv_event_t *event) {
  ClockState *state =
      static_cast<ClockState *>(lv_event_get_user_data(event));
  if (state->timer != nullptr) {
    lv_timer_delete(state->timer);
    state->timer = nullptr;
  }
  state->timeLabel = nullptr;
  state->dateLabel = nullptr;
}

void add_weather_shape(lv_obj_t *parent, int x, int y, int width, int height,
                       lv_color_t color, int radius) {
  lv_obj_t *shape = lv_obj_create(parent);
  lv_obj_set_pos(shape, x, y);
  lv_obj_set_size(shape, width, height);
  lv_obj_set_style_bg_color(shape, color, 0);
  lv_obj_set_style_bg_opa(shape, LV_OPA_COVER, 0);
  lv_obj_set_style_border_width(shape, 0, 0);
  lv_obj_set_style_radius(shape, radius, 0);
}

void make_weather_icon(lv_obj_t *parent) {
  add_weather_shape(parent, 48, 24, 22, 22, kAmber, LV_RADIUS_CIRCLE);
  add_weather_shape(parent, 56, 18, 5, 5, kAmber, LV_RADIUS_CIRCLE);
  add_weather_shape(parent, 74, 29, 5, 5, kAmber, LV_RADIUS_CIRCLE);
  add_weather_shape(parent, 43, 47, 6, 6, kAmber, LV_RADIUS_CIRCLE);
  add_weather_shape(parent, 20, 48, 30, 25, kCloud, LV_RADIUS_CIRCLE);
  add_weather_shape(parent, 37, 39, 36, 34, kCloud, LV_RADIUS_CIRCLE);
  add_weather_shape(parent, 57, 50, 24, 22, kCloud, LV_RADIUS_CIRCLE);
  add_weather_shape(parent, 26, 57, 48, 18, kCloud, 9);
  add_weather_shape(parent, 35, 78, 4, 8, kTeal, LV_RADIUS_CIRCLE);
  add_weather_shape(parent, 57, 78, 4, 8, kTeal, LV_RADIUS_CIRCLE);
}

}  // namespace

void create_home_page(lv_obj_t *parent) {
  clockState = ClockState{};
  lv_obj_t *timeLabel = make_label(parent, "--:--", 0, 25, kWhite);
  lv_obj_set_width(timeLabel, 320);
  lv_obj_set_style_text_align(timeLabel, LV_TEXT_ALIGN_CENTER, 0);
  lv_obj_set_style_text_font(timeLabel, &lv_font_clock_80, 0);
  lv_obj_set_style_text_letter_space(timeLabel, -2, 0);
  clockState.timeLabel = timeLabel;

  lv_obj_t *dateLabel = make_label(parent, "Đang chờ Wi-Fi/NTP", 0, 126,
                                   kMuted);
  lv_obj_set_width(dateLabel, 320);
  lv_obj_set_style_text_align(dateLabel, LV_TEXT_ALIGN_CENTER, 0);
  clockState.dateLabel = dateLabel;
  lv_obj_add_event_cb(timeLabel, on_clock_label_deleted, LV_EVENT_DELETE,
                      &clockState);
  update_clock(nullptr);
  clockState.timer = lv_timer_create(update_clock, 1000, &clockState);

  lv_obj_t *weatherCard = make_card(parent, 12, 202, 296, 184, kSurface);
  make_weather_icon(weatherCard);
  make_label(weatherCard, "Có mây, mưa nhẹ", 16, 88, kMuted);

  lv_obj_t *temperature = make_label(weatherCard, "26°C", 14, 111, kWhite);
  lv_obj_set_style_text_font(temperature, &lv_font_temperature_36, 0);
  make_label(weatherCard, "Đà Nẵng", 18, 157, kMuted);

  lv_obj_t *humidityIcon = lv_label_create(weatherCard);
  lv_label_set_text(humidityIcon, LV_SYMBOL_TINT);
  lv_obj_set_pos(humidityIcon, 151, 34);
  lv_obj_set_style_text_font(humidityIcon, LV_FONT_DEFAULT, 0);
  lv_obj_set_style_text_color(humidityIcon, kTeal, 0);
  make_label(weatherCard, "Độ ẩm: 75%", 173, 33, kInk);

  lv_obj_t *aqiIcon = lv_label_create(weatherCard);
  lv_label_set_text(aqiIcon, LV_SYMBOL_OK);
  lv_obj_set_pos(aqiIcon, 151, 69);
  lv_obj_set_style_text_font(aqiIcon, LV_FONT_DEFAULT, 0);
  lv_obj_set_style_text_color(aqiIcon, kGreen, 0);
  make_label(weatherCard, "AQI: 42 (Tốt)", 173, 68, kInk);
  make_label(weatherCard, "24° / 31°", 173, 111, kWhite);
  make_label(weatherCard, "Dự báo hôm nay", 173, 139, kMuted);
}

}  // namespace BonbaUi