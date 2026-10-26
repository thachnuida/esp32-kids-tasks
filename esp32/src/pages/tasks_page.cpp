#include "tasks_page.h"

#include <cstdio>
#include <time.h>

#include <WiFi.h>

#include "../services/api_service.h"
#include "../services/time_service.h"
#include "../ui/ui_common.h"

extern const lv_font_t lv_font_vietnamese_14;
extern const lv_font_t lv_font_temperature_36;

namespace BonbaUi {
namespace {

constexpr uint8_t kTaskViewCount = 3;

struct TasksPageState {
  lv_obj_t *root = nullptr;
  lv_obj_t *tabs[kTaskViewCount] = {};
  lv_obj_t *tabLabels[kTaskViewCount] = {};
  lv_obj_t *dateBar = nullptr;
  lv_obj_t *dateLabel = nullptr;
  lv_obj_t *previousDateButton = nullptr;
  lv_obj_t *nextDateButton = nullptr;
  lv_obj_t *content = nullptr;
  lv_obj_t *status = nullptr;
  lv_timer_t *statusTimer = nullptr;
  ApiDashboard dashboard;
  String selectedDate;
  String todayDate;
  String weekStart;
  uint8_t selectedView = 0;
  bool loaded = false;
  bool requestPending = false;
};

TasksPageState state;

void update_tab_labels();
void render_selected_view();

bool parse_date(const String &value, int &year, int &month, int &day) {
  return sscanf(value.c_str(), "%d-%d-%d", &year, &month, &day) == 3
         && month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

int days_in_month(int year, int month) {
  static const int days[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (month == 2 && (year % 400 == 0 || (year % 4 == 0 && year % 100 != 0))) {
    return 29;
  }
  return days[month - 1];
}

bool shift_date(String &value, int direction) {
  int year = 0;
  int month = 0;
  int day = 0;
  if (!parse_date(value, year, month, day)) {
    return false;
  }

  day += direction;
  if (day < 1) {
    if (--month < 1) {
      month = 12;
      --year;
    }
    day = days_in_month(year, month);
  } else if (day > days_in_month(year, month)) {
    day = 1;
    if (++month > 12) {
      month = 1;
      ++year;
    }
  }

  if (year < 2000 || year > 2100) {
    return false;
  }
  char isoDate[11];
  snprintf(isoDate, sizeof(isoDate), "%04d-%02d-%02d", year, month, day);
  value = isoDate;
  return true;
}

int weekday_for_date(int year, int month, int day) {
  static const int offsets[] = {0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4};
  if (month < 3) {
    --year;
  }
  return (year + year / 4 - year / 100 + year / 400 + offsets[month - 1] + day)
         % 7;
}

String week_start_for_date(const String &value) {
  int year = 0;
  int month = 0;
  int day = 0;
  if (!parse_date(value, year, month, day)) {
    return "";
  }
  String start = value;
  shift_date(start, -((weekday_for_date(year, month, day) + 6) % 7));
  return start;
}

String current_local_date() {
  struct tm localTime = {};
  if (time_service_get_local_time(&localTime)) {
    char date[11];
    strftime(date, sizeof(date), "%Y-%m-%d", &localTime);
    return String(date);
  }
  return state.todayDate;
}

bool selected_date_is_editable() {
  const String today = current_local_date();
  return !state.weekStart.isEmpty() && state.selectedDate >= state.weekStart
         && !today.isEmpty() && state.selectedDate <= today;
}

void update_date_label() {
  if (state.dateLabel == nullptr) {
    return;
  }

  int year = 0;
  int month = 0;
  int day = 0;
  if (!parse_date(state.selectedDate, year, month, day)) {
    lv_label_set_text(state.dateLabel, "--/--/----");
    return;
  }

  static const char *const weekdays[] = {
      "Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu",
      "Thứ Bảy"};
  char display[40];
  snprintf(display, sizeof(display), "%s, %02d/%02d/%04d",
           weekdays[weekday_for_date(year, month, day)], day, month, year);
  lv_label_set_text(state.dateLabel, display);

  const bool isToday = state.selectedDate == current_local_date();
  lv_obj_set_style_text_color(state.dateLabel, isToday ? kTeal : kWhite, 0);
  if (state.previousDateButton != nullptr) {
    lv_obj_set_state(state.previousDateButton,
                     LV_STATE_DISABLED,
                     state.selectedDate <= state.weekStart);
  }
  if (state.nextDateButton != nullptr) {
    lv_obj_set_state(state.nextDateButton,
                     LV_STATE_DISABLED,
                     state.selectedDate >= current_local_date());
  }
}

void update_content_layout() {
  if (state.dateBar != nullptr) {
    lv_obj_set_hidden(state.dateBar, state.selectedView >= 2);
  }
  if (state.status != nullptr) {
    const int statusY = state.selectedView < 2 ? 86 : 48;
    lv_obj_set_pos(state.status, 8, statusY);
    if (state.content != nullptr) {
      const bool statusVisible = !lv_obj_is_hidden(state.status);
      const int contentY = statusY + (statusVisible ? 24 : 0);
      lv_obj_set_pos(state.content, 0, contentY);
      lv_obj_set_height(state.content, 398 - contentY);
    }
  }
}

void hide_status(lv_timer_t *timer) {
  state.statusTimer = nullptr;
  lv_timer_delete(timer);
  if (state.status != nullptr) {
    lv_obj_set_hidden(state.status, true);
  }
  update_content_layout();
}

void set_status(const char *message, lv_color_t color = kMuted) {
  if (state.status == nullptr) {
    return;
  }
  if (state.statusTimer != nullptr) {
    lv_timer_delete(state.statusTimer);
  }
  lv_obj_set_hidden(state.status, false);
  lv_label_set_text(state.status, message);
  lv_obj_set_style_text_color(state.status, color, 0);
  update_content_layout();
  state.statusTimer = lv_timer_create(hide_status, 3000, nullptr);
}

void on_date_result(const ApiResult &result) {
  state.requestPending = false;
  if (!result.ok()) {
    set_status(result.message.c_str(), kCoral);
    return;
  }

  state.dashboard = result.dashboard;
  state.selectedDate = result.dashboard.date;
  state.weekStart = result.dashboard.weekStart;
  state.loaded = true;
  update_date_label();
  update_tab_labels();
  render_selected_view();
  if (selected_date_is_editable()) {
    set_status("Công việc trong tuần hiện tại", kGreen);
  } else {
    set_status("Ngày khác tuần này: chỉ xem", kAmber);
  }
}

void on_date_shift(lv_event_t *event) {
  if (state.requestPending) return;
  const int direction = static_cast<int>(reinterpret_cast<intptr_t>(
      lv_event_get_user_data(event)));
  String nextDate = state.selectedDate;
  if (!shift_date(nextDate, direction)
      || nextDate < state.weekStart
      || nextDate > current_local_date()) {
    update_date_label();
    return;
  }
  set_status("Đang tải công việc...", kTeal);
  state.requestPending = api_service_fetch_async(&state, on_date_result, nextDate);
  if (!state.requestPending) set_status("API đang bận, thử lại sau", kAmber);
}

const ApiTask *find_task(uint32_t id) {
  for (const ApiChild &child : state.dashboard.children) {
    for (const ApiTask &task : child.tasks) {
      if (task.id == id) {
        return &task;
      }
    }
  }
  return nullptr;
}

void on_task_changed(lv_event_t *event) {
  lv_obj_t *checkbox = static_cast<lv_obj_t *>(lv_event_get_target(event));
  const uint32_t taskId = static_cast<uint32_t>(
      reinterpret_cast<uintptr_t>(lv_event_get_user_data(event)));
  const ApiTask *currentTask = find_task(taskId);
  if (currentTask == nullptr) {
    set_status("Không tìm thấy công việc trong dữ liệu mới", kCoral);
    return;
  }

  const bool previousValue = currentTask->completed;
  if (state.requestPending) {
    lv_obj_set_state(checkbox, LV_STATE_CHECKED, previousValue);
    return;
  }
  if (!selected_date_is_editable()) {
    lv_obj_set_state(checkbox, LV_STATE_CHECKED, previousValue);
    set_status("Chỉ cập nhật task trong tuần hiện tại", kAmber);
    return;
  }
  const bool targetValue = lv_obj_has_state(checkbox, LV_STATE_CHECKED);
  lv_obj_set_state(checkbox, LV_STATE_DISABLED, true);
  set_status("Đang cập nhật...", kTeal);
  state.requestPending = api_service_set_task_async(
      &state, taskId, targetValue,
      [checkbox, taskId, targetValue, previousValue](const ApiResult &result) {
        state.requestPending = false;
        lv_obj_set_state(checkbox, LV_STATE_DISABLED, false);
        if (!result.ok()) {
          lv_obj_set_state(checkbox, LV_STATE_CHECKED, previousValue);
          set_status(result.message.c_str(), kCoral);
          return;
        }

        if (state.selectedDate == result.dashboard.date) {
          state.dashboard = result.dashboard;
        } else {
          for (ApiChild &child : state.dashboard.children) {
            for (const ApiChild &currentChild : result.dashboard.children) {
              if (currentChild.id == child.id) {
                child.balance = currentChild.balance;
                child.pendingStars = currentChild.pendingStars;
                break;
              }
            }
            for (ApiTask &task : child.tasks) {
              if (task.id == taskId) task.completed = targetValue;
            }
          }
        }
        set_status(targetValue ? "Đã cập nhật hoàn thành" : "Đã cập nhật chưa hoàn thành",
                   kGreen);
      });
  if (!state.requestPending) {
    lv_obj_set_state(checkbox, LV_STATE_DISABLED, false);
    lv_obj_set_state(checkbox, LV_STATE_CHECKED, previousValue);
    set_status("API đang bận, thử lại sau", kAmber);
  }
}

void render_child_tasks() {
  lv_obj_clean(state.content);
  if (!state.loaded) {
    lv_obj_t *message = make_label(state.content,
                                   "Cấu hình API trong Cài đặt để tải việc",
                                   12, 12, kMuted);
    lv_obj_set_width(message, 292);
    return;
  }

  if (state.selectedView >= state.dashboard.children.size()) {
    make_label(state.content, "Chưa có hồ sơ trẻ này trên server", 12, 12,
               kMuted);
    return;
  }

  const ApiChild &child = state.dashboard.children[state.selectedView];
  const bool canEdit = selected_date_is_editable();
  if (child.tasks.empty()) {
    make_label(state.content, "Ngày này chưa có công việc", 12, 12, kMuted);
    return;
  }

  int y = 8;
  for (const ApiTask &task : child.tasks) {
    lv_obj_t *card = make_card(state.content, 8, y, 304, 46, kSurface);
    lv_obj_set_style_radius(card, 10, 0);
    const String titleText = task.title + " + " + String(task.stars) + "*";
    lv_obj_t *title = make_label(card, titleText.c_str(), 10, 12, kWhite);
    lv_obj_set_width(title, 238);
    lv_label_set_long_mode(title, LV_LABEL_LONG_DOT);

    lv_obj_t *checkbox = lv_checkbox_create(card);
    lv_checkbox_set_text(checkbox, "");
    lv_obj_set_pos(checkbox, 265, 10);
    lv_obj_set_size(checkbox, 26, 26);
    lv_obj_set_style_bg_color(checkbox, kSurface, LV_PART_INDICATOR);
    lv_obj_set_style_border_color(checkbox, kMuted, LV_PART_INDICATOR);
    lv_obj_set_style_border_width(checkbox, 2, LV_PART_INDICATOR);
    lv_obj_set_style_radius(checkbox, 3, LV_PART_INDICATOR);
    lv_obj_set_state(checkbox, LV_STATE_CHECKED, task.completed);
    lv_obj_set_state(checkbox, LV_STATE_DISABLED, !canEdit);
    if (canEdit) {
      lv_obj_add_event_cb(checkbox, on_task_changed, LV_EVENT_VALUE_CHANGED,
                          reinterpret_cast<void *>(static_cast<uintptr_t>(task.id)));
    }
    y += 54;
  }
}

void render_rewards() {
  lv_obj_clean(state.content);
  if (!state.loaded) {
    lv_obj_t *message = make_label(state.content,
                                   "Cấu hình API trong Cài đặt để tải quà",
                                   12, 12, kMuted);
    lv_obj_set_width(message, 292);
    return;
  }

  if (state.dashboard.rewards.empty()) {
    make_label(state.content, "Chưa có quà đang mở để đổi", 12, 12, kMuted);
    return;
  }

  int y = 8;
  for (const ApiReward &reward : state.dashboard.rewards) {
    lv_obj_t *card = make_card(state.content, 8, y, 304, 62, kSurface);
    lv_obj_set_style_radius(card, 10, 0);
    lv_obj_t *title = make_label(card, reward.title.c_str(), 12, 8, kWhite);
    lv_obj_set_width(title, 216);
    lv_label_set_long_mode(title, LV_LABEL_LONG_DOT);
    char costText[32];
    snprintf(costText, sizeof(costText), "%ld sao",
             static_cast<long>(reward.cost));
    make_label(card, costText, 12, 34, kAmber);
    y += 70;
  }
}

void update_tab_labels() {
  for (uint8_t index = 0; index < 2; ++index) {
    if (index < state.dashboard.children.size()) {
      lv_label_set_text(state.tabLabels[index],
                        state.dashboard.children[index].name.c_str());
    } else {
      lv_label_set_text(state.tabLabels[index], index == 0 ? "Trẻ 1" : "Trẻ 2");
    }
  }
}

void render_selected_view() {
  update_content_layout();
  update_date_label();
  for (uint8_t index = 0; index < kTaskViewCount; ++index) {
    const lv_color_t color = index == state.selectedView ? kTeal : kMuted;
    lv_obj_set_style_bg_color(state.tabs[index],
                              index == state.selectedView ? kSurface : kPaper, 0);
    lv_obj_set_style_text_color(state.tabLabels[index], color, 0);
  }

  if (state.selectedView < 2) {
    render_child_tasks();
  } else {
    render_rewards();
  }
}

void on_task_view_clicked(lv_event_t *event) {
  if (state.requestPending) return;
  state.selectedView = static_cast<uint8_t>(reinterpret_cast<uintptr_t>(
      lv_event_get_user_data(event)));
  render_selected_view();
}

void on_page_deleted(lv_event_t *event) {
  api_service_cancel_callbacks(&state);
  TasksPageState *pageState =
      static_cast<TasksPageState *>(lv_event_get_user_data(event));
  pageState->root = nullptr;
  pageState->content = nullptr;
  pageState->status = nullptr;
  if (pageState->statusTimer != nullptr) {
    lv_timer_delete(pageState->statusTimer);
    pageState->statusTimer = nullptr;
  }
}

}  // namespace

void create_tasks_page(lv_obj_t *parent) {
  state = TasksPageState{};
  state.root = lv_obj_create(parent);
  lv_obj_set_pos(state.root, 0, 0);
  lv_obj_set_size(state.root, 320, 400);
  lv_obj_set_scrollable(state.root, false);
  lv_obj_set_style_bg_opa(state.root, LV_OPA_TRANSP, 0);
  lv_obj_set_style_border_width(state.root, 0, 0);
  lv_obj_set_style_pad_all(state.root, 0, 0);
  lv_obj_add_event_cb(state.root, on_page_deleted, LV_EVENT_DELETE, &state);

  const char *const initialLabels[] = {"Trẻ 1", "Trẻ 2", "Đổi quà"};
  const int tabWidth = 104;
  for (uint8_t index = 0; index < kTaskViewCount; ++index) {
    state.tabs[index] = lv_btn_create(state.root);
    lv_obj_set_pos(state.tabs[index], index * tabWidth + 2, 4);
    lv_obj_set_size(state.tabs[index], tabWidth - 4, 40);
    lv_obj_set_style_bg_color(state.tabs[index], kPaper, 0);
    lv_obj_set_style_border_width(state.tabs[index], 0, 0);
    lv_obj_set_style_radius(state.tabs[index], 8, 0);
    state.tabLabels[index] = lv_label_create(state.tabs[index]);
    lv_label_set_text(state.tabLabels[index], initialLabels[index]);
    lv_obj_center(state.tabLabels[index]);
    lv_obj_set_style_text_font(state.tabLabels[index], &lv_font_vietnamese_14, 0);
    lv_obj_set_style_text_color(state.tabLabels[index], kMuted, 0);
    lv_obj_add_event_cb(state.tabs[index], on_task_view_clicked, LV_EVENT_CLICKED,
                        reinterpret_cast<void *>(static_cast<uintptr_t>(index)));
  }

  state.dateBar = lv_obj_create(state.root);
  lv_obj_set_pos(state.dateBar, 0, 48);
  lv_obj_set_size(state.dateBar, 320, 34);
  lv_obj_set_scrollable(state.dateBar, false);
  lv_obj_set_style_bg_opa(state.dateBar, LV_OPA_TRANSP, 0);
  lv_obj_set_style_border_width(state.dateBar, 0, 0);
  lv_obj_set_style_pad_all(state.dateBar, 0, 0);

  state.previousDateButton = lv_btn_create(state.dateBar);
  lv_obj_set_pos(state.previousDateButton, 6, 0);
  lv_obj_set_size(state.previousDateButton, 56, 34);
  lv_obj_set_style_bg_color(state.previousDateButton, kSurface, 0);
  lv_obj_set_style_border_width(state.previousDateButton, 0, 0);
  lv_obj_set_style_radius(state.previousDateButton, 8, 0);
  lv_obj_t *previousLabel = lv_label_create(state.previousDateButton);
  lv_label_set_text(previousLabel, "Trước");
  lv_obj_center(previousLabel);
  lv_obj_set_style_text_font(previousLabel, &lv_font_vietnamese_14, 0);
  lv_obj_set_style_text_color(previousLabel, kWhite, 0);
  lv_obj_add_event_cb(state.previousDateButton, on_date_shift, LV_EVENT_CLICKED,
                      reinterpret_cast<void *>(static_cast<intptr_t>(-1)));

  state.dateLabel = make_label(state.dateBar, "", 64, 8, kWhite);
  lv_obj_set_width(state.dateLabel, 192);
  lv_obj_set_style_text_align(state.dateLabel, LV_TEXT_ALIGN_CENTER, 0);

  state.nextDateButton = lv_btn_create(state.dateBar);
  lv_obj_set_pos(state.nextDateButton, 258, 0);
  lv_obj_set_size(state.nextDateButton, 56, 34);
  lv_obj_set_style_bg_color(state.nextDateButton, kSurface, 0);
  lv_obj_set_style_border_width(state.nextDateButton, 0, 0);
  lv_obj_set_style_radius(state.nextDateButton, 8, 0);
  lv_obj_t *nextLabel = lv_label_create(state.nextDateButton);
  lv_label_set_text(nextLabel, "Sau");
  lv_obj_center(nextLabel);
  lv_obj_set_style_text_font(nextLabel, &lv_font_vietnamese_14, 0);
  lv_obj_set_style_text_color(nextLabel, kWhite, 0);
  lv_obj_add_event_cb(state.nextDateButton, on_date_shift, LV_EVENT_CLICKED,
                      reinterpret_cast<void *>(static_cast<intptr_t>(1)));

  state.status = make_label(state.root, "Đang tải dữ liệu...", 8, 86, kMuted);
  lv_obj_set_width(state.status, 304);
  state.content = lv_obj_create(state.root);
  lv_obj_set_pos(state.content, 0, 110);
  lv_obj_set_size(state.content, 320, 288);
  lv_obj_set_scrollable(state.content, true);
  lv_obj_set_scrollbar_mode(state.content, LV_SCROLLBAR_MODE_AUTO);
  lv_obj_set_style_bg_opa(state.content, LV_OPA_TRANSP, 0);
  lv_obj_set_style_border_width(state.content, 0, 0);
  lv_obj_set_style_pad_all(state.content, 0, 0);

  state.requestPending = api_service_fetch_async(&state, [](const ApiResult &result) {
  state.requestPending = false;
  state.loaded = result.ok();
  if (state.loaded) {
    state.dashboard = result.dashboard;
    state.selectedDate = result.dashboard.date;
    state.todayDate = result.dashboard.date;
    state.weekStart = result.dashboard.weekStart;
    set_status("Dữ liệu từ API server", kGreen);
    update_tab_labels();
  } else {
    state.todayDate = current_local_date();
    state.selectedDate = state.todayDate;
    state.weekStart = week_start_for_date(state.todayDate);
    set_status(result.message.c_str(), kAmber);
  }
  update_date_label();
  render_selected_view();
  });
  if (!state.requestPending) {
    set_status("API đang bận, thử lại sau", kAmber);
  }
}

}  // namespace BonbaUi