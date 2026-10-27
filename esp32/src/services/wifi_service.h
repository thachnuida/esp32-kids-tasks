#pragma once

#include <Arduino.h>

namespace BonbaUi {

enum class WifiScanState : uint8_t {
	Running,
	Failed,
	Complete
};

void wifi_service_begin(bool forceConfig = false);
void wifi_service_poll();
bool wifi_service_connect(const char *ssid, const char *password);
void wifi_service_disconnect();
bool wifi_service_start_scan();
WifiScanState wifi_service_poll_scan(uint16_t *networkCount);
String wifi_service_scanned_ssid(uint16_t index);
String wifi_service_current_ssid();
void wifi_service_finish_scan();

}  // namespace BonbaUi