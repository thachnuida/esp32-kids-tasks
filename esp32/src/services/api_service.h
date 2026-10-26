#pragma once

#include <Arduino.h>

#include <vector>
#include <functional>

namespace BonbaUi {

struct ApiTask {
  uint32_t id = 0;
  String title;
  String time;
  int32_t stars = 0;
  bool completed = false;
};

struct ApiChild {
  uint32_t id = 0;
  String name;
  int32_t balance = 0;
  int32_t pendingStars = 0;
  std::vector<ApiTask> tasks;
};

struct ApiReward {
  uint32_t id = 0;
  String title;
  int32_t cost = 0;
};

struct ApiDashboard {
  String date;
  String weekStart;
  std::vector<ApiChild> children;
  std::vector<ApiReward> rewards;
};

enum class ApiStatus : uint8_t {
  Ok,
  NotConfigured,
  NoWiFi,
  NetworkError,
  HttpError,
  InvalidResponse
};

struct ApiResult {
  ApiStatus status = ApiStatus::NetworkError;
  int httpCode = 0;
  String message;
  ApiDashboard dashboard;

  bool ok() const { return status == ApiStatus::Ok; }
};

bool api_service_configured();
void api_service_load_settings(String &baseUrl, String &apiKey);
bool api_service_save_settings(const String &baseUrl, const String &apiKey,
                               String &error);
ApiResult api_service_fetch_dashboard(const String &date = String());
ApiResult api_service_set_task_completed(uint32_t taskId, bool completed);

using ApiCallback = std::function<void(const ApiResult &)>;
bool api_service_fetch_async(void *owner, ApiCallback callback,
                              const String &date = String());
bool api_service_set_task_async(void *owner, uint32_t taskId, bool completed,
                                 ApiCallback callback);
void api_service_cancel_callbacks(void *owner);
void api_service_poll();

}  // namespace BonbaUi