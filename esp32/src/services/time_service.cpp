#include "time_service.h"

#include <Arduino.h>

namespace BonbaUi {

namespace {

constexpr char kVietnamTimezone[] = "ICT-7";
constexpr char kPrimaryNtpServer[] = "pool.ntp.org";
constexpr char kSecondaryNtpServer[] = "time.google.com";

}  // namespace

void time_service_begin() {
  configTzTime(kVietnamTimezone, kPrimaryNtpServer, kSecondaryNtpServer);
}

bool time_service_get_local_time(struct tm *localTime) {
  return localTime != nullptr && getLocalTime(localTime, 0);
}

}  // namespace BonbaUi