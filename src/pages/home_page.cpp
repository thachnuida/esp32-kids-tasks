#include "home_page.h"

#include "../ui/ui_common.h"

extern const lv_font_t lv_font_clock_54;
extern const lv_font_t lv_font_temperature_36;

namespace BonbaUi {
namespace {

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
  lv_obj_t *timeLabel = make_label(parent, "16:25", 0, 25, kWhite);
  lv_obj_set_width(timeLabel, 320);
  lv_obj_set_style_text_align(timeLabel, LV_TEXT_ALIGN_CENTER, 0);
  lv_obj_set_style_text_font(timeLabel, &lv_font_clock_54, 0);


  lv_obj_t *dateLabel = make_label(parent, "Chủ Nhật, 25 Thg 10", 0, 126,
                                   kMuted);
  lv_obj_set_width(dateLabel, 320);
  lv_obj_set_style_text_align(dateLabel, LV_TEXT_ALIGN_CENTER, 0);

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