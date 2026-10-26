#include "wifi_service.h"

#include <Preferences.h>
#include <WiFi.h>

namespace BonbaUi {

namespace {

constexpr char kPreferencesNamespace[] = "bonba-wifi";
constexpr char kSsidKey[] = "ssid";
constexpr char kPasswordKey[] = "password";

}  // namespace

void wifi_service_begin() {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);

  Preferences preferences;
  if (!preferences.begin(kPreferencesNamespace, true)) {
    return;
  }

  const String ssid = preferences.getString(kSsidKey, "");
  const String password = preferences.getString(kPasswordKey, "");
  preferences.end();

  if (!ssid.isEmpty()) {
    WiFi.begin(ssid.c_str(), password.c_str());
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