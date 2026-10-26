#include "settings_page.h"

#include <WiFi.h>

#include "../services/api_service.h"
#include "../services/wifi_service.h"
#include "../ui/ui_common.h"

extern const lv_font_t lv_font_vietnamese_14;

namespace BonbaUi {
namespace {

struct SettingsState {
  lv_obj_t *root = nullptr;
  lv_obj_t *wifiPane = nullptr;
  lv_obj_t *apiPane = nullptr;
  lv_obj_t *networkList = nullptr;
  lv_obj_t *passwordInput = nullptr;
  lv_obj_t *apiUrlInput = nullptr;
  lv_obj_t *apiKeyInput = nullptr;
  lv_obj_t *keyboard = nullptr;
  lv_obj_t *statusLabel = nullptr;
  lv_obj_t *apiStatusLabel = nullptr;
  lv_timer_t *scanTimer = nullptr;
  lv_timer_t *connectTimer = nullptr;
  uint32_t connectStarted = 0;
  uint8_t scanAttempts = 0;
  bool hasNetworks = false;
  bool connectWhenKeyboardReady = false;
  bool apiPending = false;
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
  api_service_cancel_callbacks(&state);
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
  pageState->apiStatusLabel = nullptr;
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

void set_settings_pane(bool showApi) {
  lv_obj_set_hidden(state.wifiPane, showApi);
  lv_obj_set_hidden(state.apiPane, !showApi);
  lv_obj_set_hidden(state.keyboard, true);
  lv_keyboard_set_textarea(state.keyboard, nullptr);
  lv_obj_set_height(state.apiPane, 350);
}

void on_settings_tab(lv_event_t *event) {
  const bool showApi = reinterpret_cast<uintptr_t>(
                           lv_event_get_user_data(event)) != 0;
  set_settings_pane(showApi);
}

void on_text_focused(lv_event_t *event) {
  SettingsState *pageState =
      static_cast<SettingsState *>(lv_event_get_user_data(event));
  lv_obj_t *input = static_cast<lv_obj_t *>(lv_event_get_target(event));
  pageState->connectWhenKeyboardReady = input == pageState->passwordInput;
  lv_keyboard_set_textarea(pageState->keyboard,
                           input);
  lv_obj_set_hidden(pageState->keyboard, false);
  if (input == pageState->apiUrlInput || input == pageState->apiKeyInput) {
    lv_obj_set_height(pageState->apiPane, 205);
    lv_obj_scroll_to_view(input, LV_ANIM_OFF);
  }
}

void on_api_check_result(const ApiResult &result) {
  SettingsState *pageState = &state;
  pageState->apiPending = false;
  lv_textarea_set_text(pageState->apiKeyInput, "");
  if (result.ok()) {
    char status[48];
    snprintf(status, sizeof(status), "Kết nối OK · %u trẻ",
             static_cast<unsigned>(result.dashboard.children.size()));
    lv_label_set_text(pageState->apiStatusLabel, status);
    lv_obj_set_style_text_color(pageState->apiStatusLabel, kGreen, 0);
  } else {
    lv_label_set_text(pageState->apiStatusLabel, result.message.c_str());
    lv_obj_set_style_text_color(pageState->apiStatusLabel, kAmber, 0);
  }
}

void on_api_save_clicked(lv_event_t *event) {
  SettingsState *pageState =
      static_cast<SettingsState *>(lv_event_get_user_data(event));
  if (pageState->apiPending) return;
  String error;
  if (!api_service_save_settings(lv_textarea_get_text(pageState->apiUrlInput),
                                 lv_textarea_get_text(pageState->apiKeyInput),
                                 error)) {
    lv_label_set_text(pageState->apiStatusLabel, error.c_str());
    lv_obj_set_style_text_color(pageState->apiStatusLabel, kCoral, 0);
    return;
  }

  lv_label_set_text(pageState->apiStatusLabel, "Đã lưu, đang kiểm tra server...");
  lv_obj_set_style_text_color(pageState->apiStatusLabel, kTeal, 0);
  pageState->apiPending = api_service_fetch_async(&state, on_api_check_result);
  if (!pageState->apiPending) {
    lv_label_set_text(pageState->apiStatusLabel, "API đang bận, thử lại sau");
  }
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
    lv_obj_set_height(state.apiPane, 350);
    if (code == LV_EVENT_READY && state.connectWhenKeyboardReady) {
      begin_connection(&state);
    }
    state.connectWhenKeyboardReady = false;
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

  lv_obj_t *wifiTab = make_button(state.root, "Wi-Fi", 12, 4, 144, kTeal);
  lv_obj_add_event_cb(wifiTab, on_settings_tab, LV_EVENT_CLICKED,
                      reinterpret_cast<void *>(static_cast<uintptr_t>(0)));
  lv_obj_t *apiTab = make_button(state.root, "API server", 164, 4, 144, kSurface);
  lv_obj_add_event_cb(apiTab, on_settings_tab, LV_EVENT_CLICKED,
                      reinterpret_cast<void *>(static_cast<uintptr_t>(1)));

  state.wifiPane = lv_obj_create(state.root);
  lv_obj_set_pos(state.wifiPane, 0, 50);
  lv_obj_set_size(state.wifiPane, 320, 205);
  lv_obj_set_scrollable(state.wifiPane, false);
  lv_obj_set_style_bg_opa(state.wifiPane, LV_OPA_TRANSP, 0);
  lv_obj_set_style_border_width(state.wifiPane, 0, 0);
  lv_obj_set_style_pad_all(state.wifiPane, 0, 0);

  state.apiPane = lv_obj_create(state.root);
  lv_obj_set_pos(state.apiPane, 0, 50);
  lv_obj_set_size(state.apiPane, 320, 350);
  lv_obj_set_scrollable(state.apiPane, true);
  lv_obj_set_scroll_dir(state.apiPane, LV_DIR_VER);
  lv_obj_set_style_bg_opa(state.apiPane, LV_OPA_TRANSP, 0);
  lv_obj_set_style_border_width(state.apiPane, 0, 0);
  lv_obj_set_style_pad_all(state.apiPane, 0, 0);
  lv_obj_set_hidden(state.apiPane, true);

  make_label(state.wifiPane, "Kết nối Wi-Fi", 12, 0, kWhite);
  state.statusLabel = make_label(state.wifiPane, "Chưa kết nối", 12, 26, kMuted);

  make_label(state.wifiPane, "Mạng khả dụng", 12, 58, kMuted);
  state.networkList = lv_dropdown_create(state.wifiPane);
  lv_obj_set_pos(state.networkList, 12, 80);
  lv_obj_set_size(state.networkList, 218, 40);
  lv_dropdown_set_options(state.networkList, "Nhấn Quét để chọn mạng");
  lv_obj_set_style_text_font(state.networkList, &lv_font_vietnamese_14, 0);
  lv_obj_set_style_bg_color(state.networkList, kSurface, 0);
  lv_obj_set_style_text_color(state.networkList, kWhite, 0);
  lv_obj_set_style_border_color(state.networkList, kLine, 0);
  lv_obj_set_style_radius(state.networkList, 8, 0);

  lv_obj_t *scanButton = make_button(state.wifiPane, "Quét", 238, 80, 70, kSurface);
  lv_obj_add_event_cb(scanButton, on_scan_clicked, LV_EVENT_CLICKED, &state);

  make_label(state.wifiPane, "Mật khẩu", 12, 130, kMuted);
  state.passwordInput = lv_textarea_create(state.wifiPane);
  lv_obj_set_pos(state.passwordInput, 12, 152);
  lv_obj_set_size(state.passwordInput, 296, 40);
  lv_textarea_set_one_line(state.passwordInput, true);
  lv_textarea_set_password_mode(state.passwordInput, false);
  lv_textarea_set_placeholder_text(state.passwordInput, "Nhập mật khẩu Wi-Fi");
  lv_obj_set_style_text_font(state.passwordInput, &lv_font_vietnamese_14, 0);
  lv_obj_set_style_bg_color(state.passwordInput, kSurface, 0);
  lv_obj_set_style_text_color(state.passwordInput, kWhite, 0);
  lv_obj_set_style_border_color(state.passwordInput, kLine, 0);
  lv_obj_set_style_radius(state.passwordInput, 8, 0);
    lv_obj_add_event_cb(state.passwordInput, on_text_focused, LV_EVENT_FOCUSED,
                      &state);

  lv_obj_t *connectButton =
      make_button(state.wifiPane, "Kết nối", 12, 202, 144, kTeal);
  lv_obj_add_event_cb(connectButton, on_connect_clicked, LV_EVENT_CLICKED, &state);
  lv_obj_t *disconnectButton =
      make_button(state.wifiPane, "Ngắt kết nối", 164, 202, 144, kSurface);
  lv_obj_add_event_cb(disconnectButton, on_disconnect_clicked, LV_EVENT_CLICKED,
                      &state);

    make_label(state.apiPane, "Địa chỉ API server (HTTP/HTTPS)", 12, 0, kMuted);
    state.apiUrlInput = lv_textarea_create(state.apiPane);
    lv_obj_set_pos(state.apiUrlInput, 12, 22);
    lv_obj_set_size(state.apiUrlInput, 296, 38);
    lv_textarea_set_one_line(state.apiUrlInput, true);
    lv_textarea_set_max_length(state.apiUrlInput, 120);
    lv_textarea_set_placeholder_text(state.apiUrlInput,
                     "https://api.example.com");
    lv_obj_set_style_text_font(state.apiUrlInput, &lv_font_vietnamese_14, 0);
    lv_obj_set_style_bg_color(state.apiUrlInput, kSurface, 0);
    lv_obj_set_style_text_color(state.apiUrlInput, kWhite, 0);
    lv_obj_set_style_border_color(state.apiUrlInput, kLine, 0);
    lv_obj_set_style_radius(state.apiUrlInput, 8, 0);
    lv_obj_add_event_cb(state.apiUrlInput, on_text_focused, LV_EVENT_FOCUSED,
              &state);

    make_label(state.apiPane, "DEVICE_API_KEY", 12, 68, kMuted);
    state.apiKeyInput = lv_textarea_create(state.apiPane);
    lv_obj_set_pos(state.apiKeyInput, 12, 90);
    lv_obj_set_size(state.apiKeyInput, 296, 38);
    lv_textarea_set_one_line(state.apiKeyInput, true);
    lv_textarea_set_password_mode(state.apiKeyInput, false);
    lv_textarea_set_max_length(state.apiKeyInput, 128);
    lv_textarea_set_placeholder_text(state.apiKeyInput, "Nhập khóa thiết bị");
    lv_obj_set_style_text_font(state.apiKeyInput, &lv_font_vietnamese_14, 0);
    lv_obj_set_style_bg_color(state.apiKeyInput, kSurface, 0);
    lv_obj_set_style_text_color(state.apiKeyInput, kWhite, 0);
    lv_obj_set_style_border_color(state.apiKeyInput, kLine, 0);
    lv_obj_set_style_radius(state.apiKeyInput, 8, 0);
    lv_obj_add_event_cb(state.apiKeyInput, on_text_focused, LV_EVENT_FOCUSED,
              &state);

    lv_obj_t *saveApiButton =
      make_button(state.apiPane, "Lưu và kiểm tra", 12, 142, 296, kTeal);
    lv_obj_add_event_cb(saveApiButton, on_api_save_clicked, LV_EVENT_CLICKED,
              &state);
    state.apiStatusLabel = make_label(state.apiPane, "", 12, 190, kMuted);
    lv_obj_set_width(state.apiStatusLabel, 296);
    String baseUrl;
    String apiKey;
    api_service_load_settings(baseUrl, apiKey);
    lv_textarea_set_text(state.apiUrlInput, baseUrl.c_str());
    lv_textarea_set_text(state.apiKeyInput, "");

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
  set_settings_pane(false);
}

}  // namespace BonbaUi