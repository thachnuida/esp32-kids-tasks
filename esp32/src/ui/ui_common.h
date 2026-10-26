#pragma once

#include <lvgl.h>

extern const lv_font_t lv_font_vietnamese_14;

namespace BonbaUi {

static const lv_color_t kInk = lv_color_hex(0xFFFFFF);
static const lv_color_t kMuted = lv_color_hex(0x9CA3AF);
static const lv_color_t kPaper = lv_color_hex(0x121212);
static const lv_color_t kWhite = lv_color_hex(0xFFFFFF);
static const lv_color_t kTeal = lv_color_hex(0x00E5FF);
static const lv_color_t kMint = lv_color_hex(0x1E1E24);
static const lv_color_t kAmber = lv_color_hex(0xFFB74D);
static const lv_color_t kCoral = lv_color_hex(0xF08075);
static const lv_color_t kSurface = lv_color_hex(0x1E1E24);
static const lv_color_t kLine = lv_color_hex(0x303038);
static const lv_color_t kGreen = lv_color_hex(0x4ADE80);
static const lv_color_t kCloud = lv_color_hex(0xCBD5E1);

inline lv_obj_t *make_label(lv_obj_t *parent, const char *text, int x, int y,
                            lv_color_t color = kInk) {
  lv_obj_t *label = lv_label_create(parent);
  lv_label_set_text(label, text);
  lv_obj_set_pos(label, x, y);
  lv_obj_set_style_text_color(label, color, 0);
  lv_obj_set_style_text_font(label, &lv_font_vietnamese_14, 0);
  return label;
}

inline lv_obj_t *make_card(lv_obj_t *parent, int x, int y, int width, int height,
                            lv_color_t color = kSurface) {
  lv_obj_t *card = lv_obj_create(parent);
  lv_obj_set_pos(card, x, y);
  lv_obj_set_size(card, width, height);
  lv_obj_set_scrollable(card, false);
  lv_obj_set_style_bg_color(card, color, 0);
  lv_obj_set_style_bg_opa(card, LV_OPA_COVER, 0);
  lv_obj_set_style_border_width(card, 0, 0);
  lv_obj_set_style_radius(card, 12, 0);
  lv_obj_set_style_pad_all(card, 0, 0);
  return card;
}

}  // namespace BonbaUi