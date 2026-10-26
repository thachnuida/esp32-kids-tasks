#include "api_service.h"

#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <WiFi.h>

namespace BonbaUi {

namespace {

constexpr char kPreferencesNamespace[] = "bonba-api";
constexpr char kBaseUrlKey[] = "base_url";
constexpr char kApiKeyKey[] = "api_key";
constexpr uint16_t kHttpTimeoutMs = 5000;

struct ApiSettings {
  String baseUrl;
  String apiKey;
};

ApiSettings load_settings() {
  ApiSettings settings;
  Preferences preferences;
  if (!preferences.begin(kPreferencesNamespace, true)) {
    return settings;
  }
  settings.baseUrl = preferences.getString(kBaseUrlKey, "");
  settings.apiKey = preferences.getString(kApiKeyKey, "");
  preferences.end();
  return settings;
}

ApiResult error_result(ApiStatus status, const char *message, int httpCode = 0) {
  ApiResult result;
  result.status = status;
  result.message = message;
  result.httpCode = httpCode;
  return result;
}

ApiResult parse_dashboard(const String &response, int httpCode,
                          const char *snapshotKey = nullptr) {
  JsonDocument document;
  const DeserializationError parseError = deserializeJson(document, response);
  if (parseError) {
    return error_result(ApiStatus::InvalidResponse,
                        "Phản hồi server không phải JSON hợp lệ", httpCode);
  }

  if (httpCode < 200 || httpCode >= 300) {
    const char *serverError = document["error"] | "";
    return error_result(ApiStatus::HttpError,
                        serverError[0] == '\0' ? "Server trả về lỗi HTTP"
                                                : serverError,
                        httpCode);
  }

  ApiResult result;
  result.status = ApiStatus::Ok;
  result.httpCode = httpCode;
  JsonObjectConst snapshot = document.as<JsonObjectConst>();
  if (snapshotKey != nullptr) {
    snapshot = document[snapshotKey].as<JsonObjectConst>();
  }
  result.dashboard.date = snapshot["date"] | "";
  result.dashboard.weekStart = snapshot["week_start"] | "";

  for (JsonObjectConst childJson : snapshot["children"].as<JsonArrayConst>()) {
    ApiChild child;
    child.id = childJson["id"] | 0U;
    child.name = childJson["name"] | "Trẻ";
    child.balance = childJson["balance"] | 0;
    child.pendingStars = childJson["pending_stars"] | 0;

    for (JsonObjectConst taskJson : childJson["tasks"].as<JsonArrayConst>()) {
      ApiTask task;
      task.id = taskJson["id"] | 0U;
      task.title = taskJson["title"] | "Công việc";
      task.time = taskJson["time"] | "";
      task.stars = taskJson["stars"] | 0;
      task.completed = taskJson["completed"].as<bool>();
      child.tasks.push_back(task);
    }
    result.dashboard.children.push_back(child);
  }

  for (JsonObjectConst rewardJson : snapshot["rewards"].as<JsonArrayConst>()) {
    ApiReward reward;
    reward.id = rewardJson["id"] | 0U;
    reward.title = rewardJson["title"] | "Quà tặng";
    reward.cost = rewardJson["cost"] | 0;
    result.dashboard.rewards.push_back(reward);
  }
  return result;
}

ApiResult request_dashboard(const char *method, const String &path,
                            const String *requestBody = nullptr,
                            const char *snapshotKey = nullptr) {
  if (WiFi.status() != WL_CONNECTED) {
    return error_result(ApiStatus::NoWiFi, "ESP32 chưa kết nối Wi-Fi");
  }

  const ApiSettings settings = load_settings();
  if (settings.baseUrl.isEmpty() || settings.apiKey.isEmpty()) {
    return error_result(ApiStatus::NotConfigured,
                        "Hãy cấu hình địa chỉ API và khóa thiết bị");
  }

  WiFiClient client;
  HTTPClient http;
  http.setConnectTimeout(kHttpTimeoutMs);
  http.setTimeout(kHttpTimeoutMs);
  if (!http.begin(client, settings.baseUrl + path)) {
    return error_result(ApiStatus::NetworkError,
                        "Không mở được kết nối tới API server");
  }

  http.addHeader("Authorization", String("Bearer ") + settings.apiKey);
  int httpCode = 0;
  if (requestBody == nullptr) {
    httpCode = http.GET();
  } else {
    http.addHeader("Content-Type", "application/json");
    httpCode = http.sendRequest(method, *requestBody);
  }

  if (httpCode < 0) {
    http.end();
    return error_result(ApiStatus::NetworkError,
                        "Không liên lạc được với API server");
  }

  const String response = http.getString();
  http.end();
  return parse_dashboard(response, httpCode, snapshotKey);
}

}  // namespace

bool api_service_configured() {
  const ApiSettings settings = load_settings();
  return !settings.baseUrl.isEmpty() && !settings.apiKey.isEmpty();
}

void api_service_load_settings(String &baseUrl, String &apiKey) {
  const ApiSettings settings = load_settings();
  baseUrl = settings.baseUrl;
  apiKey = settings.apiKey;
}

bool api_service_save_settings(const String &baseUrl, const String &apiKey,
                               String &error) {
  String normalizedUrl = baseUrl;
  normalizedUrl.trim();
  while (normalizedUrl.endsWith("/")) {
    normalizedUrl.remove(normalizedUrl.length() - 1);
  }

  String normalizedKey = apiKey;
  normalizedKey.trim();
  if (!normalizedUrl.startsWith("http://")) {
    error = "Nhập URL http:// trong mạng LAN";
    return false;
  }
  if (normalizedKey.isEmpty()) {
    error = "Nhập DEVICE_API_KEY từ server";
    return false;
  }

  Preferences preferences;
  if (!preferences.begin(kPreferencesNamespace, false)) {
    error = "Không mở được bộ nhớ cấu hình";
    return false;
  }
  const bool saved = preferences.putString(kBaseUrlKey, normalizedUrl) > 0
                     && preferences.putString(kApiKeyKey, normalizedKey) > 0;
  preferences.end();
  if (!saved) {
    error = "Không lưu được cấu hình API";
  }
  return saved;
}

ApiResult api_service_fetch_dashboard(const String &date) {
  String path = "/api/device/dashboard";
  if (!date.isEmpty()) {
    path += "?date=";
    path += date;
  }
  return request_dashboard("GET", path);
}

ApiResult api_service_set_task_completed(uint32_t taskId, bool completed) {
  JsonDocument document;
  document["completed"] = completed;
  String body;
  serializeJson(document, body);
  return request_dashboard("PATCH", String("/api/device/tasks/") + taskId,
                           &body, "dashboard");
}

}  // namespace BonbaUi