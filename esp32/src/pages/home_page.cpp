#include "home_page.h"

#include <cstdio>
#include <time.h>

#include "../services/api_service.h"
#include "../services/time_service.h"
#include "../ui/ui_common.h"

extern const lv_font_t lv_font_clock_80;
extern const lv_font_t lv_font_temperature_36;

namespace BonbaUi {
namespace {

struct ClockState {
  lv_obj_t *timeLabel = nullptr;
  lv_obj_t *dateLabel = nullptr;
  lv_obj_t *childrenArea = nullptr;
  lv_timer_t *timer = nullptr;
  lv_timer_t *dashboardTimer = nullptr;
  int displayedMinute = -1;
  bool waitingShown = false;
  bool dashboardPending = false;
  bool hasDashboard = false;
};

ClockState clockState;

enum class ChildMood : uint8_t {
  VerySad,
  Sad,
  Neutral,
  Happy,
  VeryHappy
};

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
  api_service_cancel_callbacks(&clockState);
  ClockState *state =
      static_cast<ClockState *>(lv_event_get_user_data(event));
  if (state->timer != nullptr) {
    lv_timer_delete(state->timer);
    state->timer = nullptr;
  }
  if (state->dashboardTimer != nullptr) {
    lv_timer_delete(state->dashboardTimer);
    state->dashboardTimer = nullptr;
  }
  state->timeLabel = nullptr;
  state->dateLabel = nullptr;
}

int completion_percent(const ApiChild &child) {
  if (child.tasks.empty()) {
    return -1;
  }

  uint16_t completedCount = 0;
  for (const ApiTask &task : child.tasks) {
    completedCount += task.completed ? 1 : 0;
  }
  return static_cast<int>(completedCount * 100 / child.tasks.size());
}

ChildMood mood_for_percent(int percent) {
  if (percent < 0) return ChildMood::Neutral;
  if (percent < 20) return ChildMood::VerySad;
  if (percent < 40) return ChildMood::Sad;
  if (percent < 60) return ChildMood::Neutral;
  if (percent < 80) return ChildMood::Happy;
  return ChildMood::VeryHappy;
}

void add_face_eye(lv_obj_t *face, int x, bool closed) {
  if (closed) {
    static const lv_point_precise_t closedEyePoints[] = {
        {0, 8}, {4, 2}, {8, 8}};
    lv_obj_t *eye = lv_line_create(face);
    lv_obj_set_pos(eye, x, 13);
    lv_obj_set_size(eye, 9, 9);
    lv_line_set_points(eye, closedEyePoints, 3);
    lv_obj_set_style_line_color(eye, lv_color_hex(0x47342B), 0);
    lv_obj_set_style_line_width(eye, 2, 0);
    return;
  }

  lv_obj_t *eye = lv_obj_create(face);
  lv_obj_set_pos(eye, x, 17);
  lv_obj_set_size(eye, 6, 8);
  lv_obj_set_style_bg_color(eye, lv_color_hex(0x47342B), 0);
  lv_obj_set_style_bg_opa(eye, LV_OPA_COVER, 0);
  lv_obj_set_style_border_width(eye, 0, 0);
  lv_obj_set_style_radius(eye, LV_RADIUS_CIRCLE, 0);
}

void make_mood_face(lv_obj_t *parent, int percent) {
  const ChildMood mood = mood_for_percent(percent);
  const lv_color_t faceColor = mood == ChildMood::VerySad
                                   ? lv_color_hex(0xF0A6A6)
                               : mood == ChildMood::Sad
                                   ? lv_color_hex(0xF4C08A)
                               : mood == ChildMood::Neutral
                                   ? lv_color_hex(0xF5D879)
                               : mood == ChildMood::Happy
                                   ? lv_color_hex(0xB5DF9B)
                                   : lv_color_hex(0x83D8B0);

  lv_obj_t *face = lv_obj_create(parent);
  lv_obj_set_pos(face, 44, 88);
  lv_obj_set_size(face, 58, 58);
  lv_obj_set_scrollable(face, false);
  lv_obj_set_style_bg_color(face, faceColor, 0);
  lv_obj_set_style_bg_opa(face, LV_OPA_COVER, 0);
  lv_obj_set_style_border_width(face, 0, 0);
  lv_obj_set_style_pad_all(face, 0, 0);
  lv_obj_set_style_radius(face, LV_RADIUS_CIRCLE, 0);
  add_face_eye(face, 17, mood == ChildMood::VeryHappy);
  add_face_eye(face, 35, mood == ChildMood::VeryHappy);

  if (mood == ChildMood::VerySad) {
    for (int x : {11, 42}) {
      lv_obj_t *tear = lv_obj_create(face);
      lv_obj_set_pos(tear, x, 28);
      lv_obj_set_size(tear, 5, 9);
      lv_obj_set_style_bg_color(tear, lv_color_hex(0x67C9EA), 0);
      lv_obj_set_style_bg_opa(tear, LV_OPA_COVER, 0);
      lv_obj_set_style_border_width(tear, 0, 0);
      lv_obj_set_style_radius(tear, LV_RADIUS_CIRCLE, 0);
    }
  }

  static const lv_point_precise_t verySadPoints[] = {
      {15, 39}, {29, 34}, {43, 39}};
  static const lv_point_precise_t sadPoints[] = {
      {16, 38}, {29, 35}, {42, 38}};
  static const lv_point_precise_t neutralPoints[] = {
      {17, 38}, {29, 38}, {41, 38}};
  static const lv_point_precise_t happyPoints[] = {
      {16, 35}, {29, 42}, {42, 35}};
  static const lv_point_precise_t veryHappyPoints[] = {
      {15, 33}, {29, 44}, {43, 33}};

  const lv_point_precise_t *points = verySadPoints;
  switch (mood) {
    case ChildMood::Sad:
      points = sadPoints;
      break;
    case ChildMood::Neutral:
      points = neutralPoints;
      break;
    case ChildMood::Happy:
      points = happyPoints;
      break;
    case ChildMood::VeryHappy:
      points = veryHappyPoints;
      break;
    case ChildMood::VerySad:
      break;
  }

  if (mood == ChildMood::VeryHappy) {
    lv_obj_t *mouth = lv_obj_create(face);
    lv_obj_set_pos(mouth, 18, 31);
    lv_obj_set_size(mouth, 22, 17);
    lv_obj_set_style_bg_color(mouth, lv_color_hex(0x47342B), 0);
    lv_obj_set_style_bg_opa(mouth, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(mouth, 0, 0);
    lv_obj_set_style_radius(mouth, LV_RADIUS_CIRCLE, 0);
    lv_obj_t *tongue = lv_obj_create(mouth);
    lv_obj_set_pos(tongue, 5, 10);
    lv_obj_set_size(tongue, 12, 5);
    lv_obj_set_style_bg_color(tongue, lv_color_hex(0xF08E8E), 0);
    lv_obj_set_style_bg_opa(tongue, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(tongue, 0, 0);
    lv_obj_set_style_radius(tongue, LV_RADIUS_CIRCLE, 0);
  } else {
    lv_obj_t *mouth = lv_line_create(face);
    lv_obj_set_size(mouth, 58, 58);
    lv_line_set_points(mouth, points, 3);
    lv_obj_set_style_line_color(mouth, lv_color_hex(0x47342B), 0);
    lv_obj_set_style_line_width(mouth, 3, 0);
  }
}

void make_child_card(uint8_t index, const ApiChild *child, const char *fallback) {
  const int x = 10 + index * 154;
  lv_obj_t *card = make_card(clockState.childrenArea, x, 0, 146, 184, kSurface);

  const char *name = child == nullptr
                         ? (index == 0 ? "Trẻ 1" : "Trẻ 2")
                         : child->name.c_str();
  lv_obj_t *nameLabel = make_label(card, name, 10, 16, kWhite);
  lv_obj_set_width(nameLabel, 126);
  lv_label_set_long_mode(nameLabel, LV_LABEL_LONG_DOT);

  if (child == nullptr) {
    lv_obj_t *message = make_label(card, fallback, 10, 72, kMuted);
    lv_obj_set_width(message, 126);
    lv_obj_set_style_text_align(message, LV_TEXT_ALIGN_CENTER, 0);
    return;
  }

  char balanceText[20];
  const int64_t totalStars =
      static_cast<int64_t>(child->balance) + child->pendingStars;
  snprintf(balanceText, sizeof(balanceText), "%ld",
           static_cast<long>(totalStars));
  lv_obj_t *balanceLabel = make_label(card, balanceText, 10, 40, kTeal);
  lv_obj_set_width(balanceLabel, 126);
  lv_obj_set_style_text_align(balanceLabel, LV_TEXT_ALIGN_CENTER, 0);
  lv_obj_set_style_text_font(balanceLabel, &lv_font_temperature_36, 0);

  lv_obj_t *starsLabel = make_label(card, "Tổng sao", 10, 65, kMuted);
  lv_obj_set_width(starsLabel, 126);
  lv_obj_set_style_text_align(starsLabel, LV_TEXT_ALIGN_CENTER, 0);

  make_mood_face(card, completion_percent(*child));
  char progressText[32];
  const int percent = completion_percent(*child);
  if (percent < 0) {
    snprintf(progressText, sizeof(progressText), "Chưa có việc");
  } else {
    snprintf(progressText, sizeof(progressText), "Hôm nay %d%%", percent);
  }
  lv_obj_t *progressLabel = make_label(card, progressText, 8, 153, kMuted);
  lv_obj_set_width(progressLabel, 130);
  lv_obj_set_style_text_align(progressLabel, LV_TEXT_ALIGN_CENTER, 0);
}

void on_children_result(const ApiResult &result) {
  clockState.dashboardPending = false;
  if (!result.ok() && clockState.hasDashboard) return;
  lv_obj_clean(clockState.childrenArea);
  clockState.hasDashboard = result.ok();
  const char *fallback = result.status == ApiStatus::NotConfigured
                             ? "Cài API trong Cài đặt"
                             : "Không tải được dữ liệu";
  for (uint8_t index = 0; index < 2; ++index) {
    const ApiChild *child = result.ok() && index < result.dashboard.children.size()
                               ? &result.dashboard.children[index]
                               : nullptr;
    make_child_card(index, child, fallback);
  }
}

void refresh_children(lv_timer_t *) {
  if (clockState.childrenArea == nullptr || clockState.dashboardPending) return;
  clockState.dashboardPending = api_service_fetch_async(&clockState, on_children_result);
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

  clockState.childrenArea = lv_obj_create(parent);
  lv_obj_set_pos(clockState.childrenArea, 0, 202);
  lv_obj_set_size(clockState.childrenArea, 320, 184);
  lv_obj_set_scrollable(clockState.childrenArea, false);
  lv_obj_set_style_bg_opa(clockState.childrenArea, LV_OPA_TRANSP, 0);
  lv_obj_set_style_border_width(clockState.childrenArea, 0, 0);
  lv_obj_set_style_pad_all(clockState.childrenArea, 0, 0);
  refresh_children(nullptr);
  clockState.dashboardTimer = lv_timer_create(refresh_children, 60000, nullptr);
}

}  // namespace BonbaUi