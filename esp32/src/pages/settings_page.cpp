#include "settings_page.h"

#include <WiFi.h>

#include "../services/wifi_service.h"
#include "../ui/ui_common.h"

extern const lv_font_t lv_font_vietnamese_14;

namespace BonbaUi {
namespace {

struct SettingsState {
  lv_obj_t *root = nullptr;
  lv_obj_t *networkList = nullptr;
  lv_obj_t *passwordInput = nullptr;
  lv_obj_t *keyboard = nullptr;
  lv_obj_t *statusLabel = nullptr;
  lv_timer_t *scanTimer = nullptr;
  lv_timer_t *connectTimer = nullptr;
  uint32_t connectStarted = 0;
  uint8_t scanAttempts = 0;
  bool hasNetworks = false;
};

SettingsState state;

void set_status(const char *message, lv_color_t color = kMuted) {
  if (state.statusLabel == nullptr) {
    return;
  }

  lv_label_set_text(state.statusLabel, message);
  lv_obj_set_style_text_color(state.statusLabel, color, 0);
}

lv_obj_t *make_button(lv_obj_t *parent, const char *text, int x, int y,
                      int width, lv_color_t color) {
  lv_obj_t *button = lv_btn_create(parent);
  lv_obj_set_pos(button, x, y);
  lv_obj_set_size(button, width, 40);
  lv_obj_set_style_bg_color(button, color, 0);
  lv_obj_set_style_radius(button, 8, 0);
  lv_obj_set_style_shadow_width(button, 0, 0);

  lv_obj_t *label = lv_label_create(button);
  lv_label_set_text(label, text);
  lv_obj_center(label);
  lv_obj_set_style_text_color(label, kWhite, 0);
  lv_obj_set_style_text_font(label, &lv_font_vietnamese_14, 0);
  return button;
}

void on_page_deleted(lv_event_t *event) {
  SettingsState *pageState =
      static_cast<SettingsState *>(lv_event_get_user_data(event));
  if (pageState->scanTimer != nullptr) {
    lv_timer_delete(pageState->scanTimer);
    pageState->scanTimer = nullptr;
  }
  if (pageState->connectTimer != nullptr) {
    lv_timer_delete(pageState->connectTimer);
    pageState->connectTimer = nullptr;
  }
  pageState->root = nullptr;
  pageState->statusLabel = nullptr;
}

void poll_scan(lv_timer_t *timer) {
  SettingsState *pageState =
      static_cast<SettingsState *>(lv_timer_get_user_data(timer));
  uint16_t resultCount = 0;
  const WifiScanState scanState = wifi_service_poll_scan(&resultCount);
  if (scanState == WifiScanState::Running) {
    return;
  }

  pageState->scanTimer = nullptr;
  lv_timer_delete(timer);
  if (scanState == WifiScanState::Failed) {
    wifi_service_finish_scan();
    if (pageState->scanAttempts < 1) {
      ++pageState->scanAttempts;
      set_status("Đang thử quét lại...", kAmber);
      if (wifi_service_start_scan()) {
        pageState->scanTimer = lv_timer_create(poll_scan, 500, pageState);
        return;
      }
    }
    set_status("Quét thất bại. Hãy thử lại", kCoral);
    return;
  }

  String options;
  const String connectedSsid = wifi_service_current_ssid();
  int32_t connectedIndex = -1;
  uint32_t optionIndex = 0;
  for (uint16_t index = 0; index < resultCount; ++index) {
    const String ssid = wifi_service_scanned_ssid(index);
    if (ssid.isEmpty()) {
      continue;
    }
    if (!options.isEmpty()) {
      options += '\n';
    }
    options += ssid;
    if (ssid == connectedSsid) {
      connectedIndex = static_cast<int32_t>(optionIndex);
    }
    ++optionIndex;
  }

  if (options.isEmpty()) {
    pageState->hasNetworks = false;
    set_status("Không tìm thấy mạng Wi-Fi", kAmber);
  } else {
    lv_dropdown_set_options(pageState->networkList, options.c_str());
    pageState->hasNetworks = true;
    if (connectedIndex >= 0) {
      lv_dropdown_set_selected(pageState->networkList,
                               static_cast<uint32_t>(connectedIndex));
    }
    set_status("Chọn mạng rồi nhập mật khẩu", kMuted);
  }

  wifi_service_finish_scan();
}

void on_scan_clicked(lv_event_t *event) {
  SettingsState *pageState =
      static_cast<SettingsState *>(lv_event_get_user_data(event));
  if (pageState->scanTimer != nullptr) {
    return;
  }

  pageState->hasNetworks = false;
  set_status("Đang quét mạng Wi-Fi...", kTeal);
  pageState->scanAttempts = 0;
  if (!wifi_service_start_scan()) {
    set_status("Không thể bắt đầu quét Wi-Fi", kCoral);
    return;
  }
  pageState->scanTimer = lv_timer_create(poll_scan, 500, pageState);
}

void on_password_focused(lv_event_t *event) {
  SettingsState *pageState =
      static_cast<SettingsState *>(lv_event_get_user_data(event));
  lv_keyboard_set_textarea(pageState->keyboard,
                           static_cast<lv_obj_t *>(lv_event_get_target(event)));
  lv_obj_set_hidden(pageState->keyboard, false);
}

void poll_connection(lv_timer_t *timer);

void begin_connection(SettingsState *pageState) {
  if (!pageState->hasNetworks) {
    set_status("Hãy quét và chọn mạng trước", kAmber);
    return;
  }

  char ssid[33] = {};
  lv_dropdown_get_selected_str(pageState->networkList, ssid, sizeof(ssid));
  const char *password = lv_textarea_get_text(pageState->passwordInput);
  if (!wifi_service_connect(ssid, password)) {
    set_status("Không lưu được cấu hình Wi-Fi", kCoral);
    return;
  }

  if (pageState->connectTimer != nullptr) {
    lv_timer_delete(pageState->connectTimer);
  }
  pageState->connectStarted = millis();
  set_status("Đang kết nối...", kTeal);
  pageState->connectTimer = lv_timer_create(poll_connection, 500, pageState);
}

void poll_connection(lv_timer_t *timer) {
  SettingsState *pageState =
      static_cast<SettingsState *>(lv_timer_get_user_data(timer));
  if (WiFi.status() == WL_CONNECTED) {
    const String message = String("Đã kết nối: ") + WiFi.SSID();
    set_status(message.c_str(), kGreen);
    pageState->connectTimer = nullptr;
    lv_timer_delete(timer);
    return;
  }

  if (millis() - pageState->connectStarted >= 20000) {
    set_status("Kết nối thất bại, kiểm tra mật khẩu", kCoral);
    pageState->connectTimer = nullptr;
    lv_timer_delete(timer);
  }
}

void on_connect_clicked(lv_event_t *event) {
  begin_connection(static_cast<SettingsState *>(lv_event_get_user_data(event)));
}

void on_keyboard_event(lv_event_t *event) {
  const lv_event_code_t code = lv_event_get_code(event);
  if (code == LV_EVENT_READY || code == LV_EVENT_CANCEL) {
    lv_obj_set_hidden(state.keyboard, true);
    lv_keyboard_set_textarea(state.keyboard, nullptr);
    if (code == LV_EVENT_READY) {
      begin_connection(&state);
    }
  }
}

void on_disconnect_clicked(lv_event_t *event) {
  SettingsState *pageState =
      static_cast<SettingsState *>(lv_event_get_user_data(event));
  if (pageState->connectTimer != nullptr) {
    lv_timer_delete(pageState->connectTimer);
    pageState->connectTimer = nullptr;
  }
  wifi_service_disconnect();
  set_status("Đã ngắt kết nối", kMuted);
}

}  // namespace

void create_settings_page(lv_obj_t *parent) {
  state = SettingsState{};
  state.root = lv_obj_create(parent);
  lv_obj_set_pos(state.root, 0, 0);
  lv_obj_set_size(state.root, 320, 400);
  lv_obj_set_scrollable(state.root, false);
  lv_obj_set_style_bg_opa(state.root, LV_OPA_TRANSP, 0);
  lv_obj_set_style_border_width(state.root, 0, 0);
  lv_obj_set_style_pad_all(state.root, 0, 0);
  lv_obj_add_event_cb(state.root, on_page_deleted, LV_EVENT_DELETE, &state);

  make_label(state.root, "Kết nối Wi-Fi", 12, 8, kWhite);
  state.statusLabel = make_label(state.root, "Chưa kết nối", 12, 34, kMuted);

  make_label(state.root, "Mạng khả dụng", 12, 66, kMuted);
  state.networkList = lv_dropdown_create(state.root);
  lv_obj_set_pos(state.networkList, 12, 88);
  lv_obj_set_size(state.networkList, 218, 40);
  lv_dropdown_set_options(state.networkList, "Nhấn Quét để chọn mạng");
  lv_obj_set_style_text_font(state.networkList, &lv_font_vietnamese_14, 0);
  lv_obj_set_style_bg_color(state.networkList, kSurface, 0);
  lv_obj_set_style_text_color(state.networkList, kWhite, 0);
  lv_obj_set_style_border_color(state.networkList, kLine, 0);
  lv_obj_set_style_radius(state.networkList, 8, 0);

  lv_obj_t *scanButton = make_button(state.root, "Quét", 238, 88, 70, kSurface);
  lv_obj_add_event_cb(scanButton, on_scan_clicked, LV_EVENT_CLICKED, &state);

  make_label(state.root, "Mật khẩu", 12, 140, kMuted);
  state.passwordInput = lv_textarea_create(state.root);
  lv_obj_set_pos(state.passwordInput, 12, 162);
  lv_obj_set_size(state.passwordInput, 296, 40);
  lv_textarea_set_one_line(state.passwordInput, true);
  lv_textarea_set_password_mode(state.passwordInput, false);
  lv_textarea_set_placeholder_text(state.passwordInput, "Nhập mật khẩu Wi-Fi");
  lv_obj_set_style_text_font(state.passwordInput, &lv_font_vietnamese_14, 0);
  lv_obj_set_style_bg_color(state.passwordInput, kSurface, 0);
  lv_obj_set_style_text_color(state.passwordInput, kWhite, 0);
  lv_obj_set_style_border_color(state.passwordInput, kLine, 0);
  lv_obj_set_style_radius(state.passwordInput, 8, 0);
  lv_obj_add_event_cb(state.passwordInput, on_password_focused, LV_EVENT_FOCUSED,
                      &state);

  lv_obj_t *connectButton =
      make_button(state.root, "Kết nối", 12, 216, 144, kTeal);
  lv_obj_add_event_cb(connectButton, on_connect_clicked, LV_EVENT_CLICKED, &state);
  lv_obj_t *disconnectButton =
      make_button(state.root, "Ngắt kết nối", 164, 216, 144, kSurface);
  lv_obj_add_event_cb(disconnectButton, on_disconnect_clicked, LV_EVENT_CLICKED,
                      &state);

  state.keyboard = lv_keyboard_create(state.root);
  lv_obj_set_size(state.keyboard, 320, 144);
  lv_obj_align(state.keyboard, LV_ALIGN_BOTTOM_MID, 0, 0);
  lv_keyboard_set_mode(state.keyboard, LV_KEYBOARD_MODE_TEXT_LOWER);
  lv_obj_set_hidden(state.keyboard, true);
  lv_obj_add_event_cb(state.keyboard, on_keyboard_event, LV_EVENT_READY, &state);
  lv_obj_add_event_cb(state.keyboard, on_keyboard_event, LV_EVENT_CANCEL, &state);

  if (WiFi.status() == WL_CONNECTED) {
    const String message = String("Đã kết nối: ") + WiFi.SSID();
    set_status(message.c_str(), kGreen);
  }
}

}  // namespace BonbaUi