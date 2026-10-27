#include "wifi_service.h"

#include <Preferences.h>
#include <WiFi.h>
#include <WebServer.h>
#include <WiFiManager.h>

#include "api_service.h"

namespace BonbaUi {

namespace {

constexpr char kPreferencesNamespace[] = "bonba-wifi";
constexpr char kSsidKey[] = "ssid";
constexpr char kPasswordKey[] = "password";
WebServer configServer(80);
uint32_t lastReconnectAt;

String html_escape(const String &value) {
  String escaped;
  escaped.reserve(value.length());
  for (size_t index = 0; index < value.length(); ++index) {
    const char character = value[index];
    if (character == '&') escaped += F("&amp;");
    else if (character == '<') escaped += F("&lt;");
    else if (character == '>') escaped += F("&gt;");
    else if (character == '"') escaped += F("&quot;");
    else if (character == '\'') escaped += F("&#39;");
    else escaped += character;
  }
  return escaped;
}

void handle_config() {
  String baseUrl;
  String apiKey;
  api_service_load_settings(baseUrl, apiKey);
  const String page = String(F(
      "<!doctype html><meta name='viewport' content='width=device-width'>"
      "<title>NuoiThu Setup</title><h2>Cấu hình Nuôi Thú</h2>"
      "<form method='post' action='/save'>"
      "<label>Server URL <input name='server_url' value='")) + html_escape(baseUrl)
      + F("' required></label><p><label>Device API key "
          "<input name='api_key' type='password' required></label></p>"
          "<button>Lưu cấu hình</button></form>");
  configServer.send(200, "text/html; charset=utf-8", page);
}

void handle_config_save() {
  String currentUrl;
  String currentKey;
  api_service_load_settings(currentUrl, currentKey);
  const String submittedKey = configServer.arg("api_key");
  String error;
  if (!api_service_save_settings(configServer.arg("server_url"),
                                 submittedKey.isEmpty() ? currentKey : submittedKey,
                                 error)) {
    configServer.send(400, "text/plain; charset=utf-8", error);
    return;
  }
  configServer.send(200, "text/html; charset=utf-8",
      "<meta charset='utf-8'><p>Đã lưu Server URL và API key. "
      "Màn hình sẽ tự tải lại dữ liệu.</p><a href='/config'>Quay lại</a>");
}

}  // namespace

void wifi_service_begin(bool forceConfig) {
  WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t) {
    const String ip = WiFi.localIP().toString();
    Serial.printf("[WiFi] Connected. ESP32 IP: %s\n"
                  "[WiFi] Config URL: http://%s/config\n",
                  ip.c_str(), ip.c_str());
  }, ARDUINO_EVENT_WIFI_STA_GOT_IP);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);

  Preferences preferences;
  String ssid;
  String password;
  if (preferences.begin(kPreferencesNamespace, true)) {
    ssid = preferences.getString(kSsidKey, "");
    password = preferences.getString(kPasswordKey, "");
    preferences.end();
  }
  String serverUrl;
  String apiKey;
  api_service_load_settings(serverUrl, apiKey);
  if (forceConfig || ssid.isEmpty() || serverUrl.isEmpty() || apiKey.isEmpty()) {
    WiFiManager manager;
    manager.setConfigPortalTimeout(0);
    WiFiManagerParameter serverUrlParameter("server_url", "Server URL",
        serverUrl.c_str(), 128);
    WiFiManagerParameter apiKeyParameter("api_key", "Device API key",
        apiKey.c_str(), 128);
    manager.addParameter(&serverUrlParameter);
    manager.addParameter(&apiKeyParameter);
    const bool connected = manager.startConfigPortal("NuoiThu-Setup");
    if (!connected) return;
    const String configuredUrl = serverUrlParameter.getValue();
    const String configuredKey = apiKeyParameter.getValue();
    if (!configuredUrl.isEmpty() || !configuredKey.isEmpty()) {
      String error;
      if (!api_service_save_settings(configuredUrl, configuredKey, error)) {
        Serial.printf("Không lưu được cấu hình server: %s\n", error.c_str());
      }
    }
    if (!WiFi.SSID().isEmpty()) {
      Preferences saved;
      if (saved.begin(kPreferencesNamespace, false)) {
        saved.putString(kSsidKey, WiFi.SSID());
        saved.putString(kPasswordKey, WiFi.psk());
        saved.end();
      }
    }
  } else {
    WiFi.begin(ssid.c_str(), password.c_str());
  }
  configServer.on("/", HTTP_GET, [] { configServer.sendHeader("Location", "/config"); configServer.send(302); });
  configServer.on("/config", HTTP_GET, handle_config);
  configServer.on("/save", HTTP_POST, handle_config_save);
  configServer.begin();
  lastReconnectAt = millis();
}

void wifi_service_poll() {
  configServer.handleClient();
  const uint32_t now = millis();
  if (WiFi.status() != WL_CONNECTED && now - lastReconnectAt >= 10000) {
    WiFi.reconnect();
    lastReconnectAt = now;
  }
}

bool wifi_service_connect(const char *ssid, const char *password) {
  if (ssid == nullptr || password == nullptr || ssid[0] == '\0') {
    return false;
  }

  Preferences preferences;
  if (!preferences.begin(kPreferencesNamespace, false)) {
    return false;
  }

  preferences.putString(kSsidKey, ssid);
  preferences.putString(kPasswordKey, password);
  preferences.end();

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.disconnect(false, false);
  WiFi.begin(ssid, password);
  return true;
}

void wifi_service_disconnect() {
  WiFi.setAutoReconnect(false);
  WiFi.disconnect(false, false);
}

bool wifi_service_start_scan() {
  WiFi.mode(WIFI_STA);
  if (WiFi.status() != WL_CONNECTED) {
    WiFi.setAutoReconnect(false);
    WiFi.disconnect(false, false);
  }

  WiFi.scanDelete();
  const int16_t result = WiFi.scanNetworks(true, true, false, 1000);
  return result != WIFI_SCAN_FAILED;
}

WifiScanState wifi_service_poll_scan(uint16_t *networkCount) {
  const int16_t result = WiFi.scanComplete();
  if (result == WIFI_SCAN_RUNNING) {
    return WifiScanState::Running;
  }
  if (result < 0) {
    return WifiScanState::Failed;
  }

  if (networkCount != nullptr) {
    *networkCount = static_cast<uint16_t>(result);
  }
  return WifiScanState::Complete;
}

String wifi_service_scanned_ssid(uint16_t index) {
  return WiFi.SSID(static_cast<uint8_t>(index));
}

String wifi_service_current_ssid() {
  return WiFi.SSID();
}

void wifi_service_finish_scan() {
  WiFi.scanDelete();
  WiFi.setAutoReconnect(true);
}

}  // namespace BonbaUi