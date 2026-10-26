#include "api_service.h"

#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <memory>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <freertos/queue.h>
#include <new>

namespace BonbaUi {

namespace {

constexpr char kPreferencesNamespace[] = "bonba-api";
constexpr char kBaseUrlKey[] = "base_url";
constexpr char kApiKeyKey[] = "api_key";
constexpr uint16_t kHttpTimeoutMs = 5000;

struct ApiJob {
  void *owner;
  ApiCallback callback;
  String date;
  uint32_t taskId = 0;
  bool completed = false;
  ApiResult result;
};

QueueHandle_t requests = nullptr;
QueueHandle_t responses = nullptr;
std::vector<ApiJob *> jobs;

void http_worker(void *) {
  ApiJob *job = nullptr;
  for (;;) {
    if (xQueueReceive(requests, &job, portMAX_DELAY) == pdTRUE) {
      job->result = job->taskId == 0
                        ? api_service_fetch_dashboard(job->date)
                        : api_service_set_task_completed(job->taskId, job->completed);
      xQueueSend(responses, &job, portMAX_DELAY);
    }
  }
}

bool enqueue_job(ApiJob *job) {
  if (job == nullptr) return false;
  if (requests == nullptr) {
    requests = xQueueCreate(4, sizeof(ApiJob *));
    responses = xQueueCreate(4, sizeof(ApiJob *));
    if (requests == nullptr || responses == nullptr
        || xTaskCreate(http_worker, "bonba-http", 8192, nullptr, 1, nullptr) != pdPASS) {
      if (requests != nullptr) vQueueDelete(requests);
      if (responses != nullptr) vQueueDelete(responses);
      requests = nullptr;
      responses = nullptr;
      delete job;
      return false;
    }
  }
  if (jobs.size() >= 4) {
    delete job;
    return false;
  }
  jobs.push_back(job);
  if (xQueueSend(requests, &job, 0) != pdTRUE) {
    jobs.pop_back();
    delete job;
    return false;
  }
  return true;
}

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

  const bool secure = settings.baseUrl.startsWith("https://");
  std::unique_ptr<WiFiClient> client;
  if (secure) {
    WiFiClientSecure *tls = new WiFiClientSecure;
    tls->setInsecure();
    tls->setHandshakeTimeout(8);
    client.reset(tls);
  } else {
    client.reset(new WiFiClient);
  }
  HTTPClient http;
  http.setConnectTimeout(kHttpTimeoutMs);
  http.setTimeout(kHttpTimeoutMs);
  if (!http.begin(*client, settings.baseUrl + path)) {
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
             secure ? "Lỗi HTTPS: kiểm tra DNS, kết nối và TLS server"
               : "Không liên lạc được với API server");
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
  const bool secure = normalizedUrl.startsWith("https://");
  if (!secure && !normalizedUrl.startsWith("http://")) {
    error = "Nhập URL http:// hoặc https://";
    return false;
  }
  const String authority = normalizedUrl.substring(secure ? 8 : 7);
  if (authority.isEmpty() || authority[0] == ':'
      || authority.indexOf('/') >= 0 || authority.indexOf('?') >= 0
      || authority.indexOf('#') >= 0 || authority.indexOf('@') >= 0
      || authority.indexOf(' ') >= 0 || normalizedUrl.indexOf('\r') >= 0
      || normalizedUrl.indexOf('\n') >= 0) {
    error = "Nhập URL gốc của server, không kèm đường dẫn";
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

bool api_service_fetch_async(void *owner, ApiCallback callback, const String &date) {
  ApiJob *job = new (std::nothrow) ApiJob;
  if (job == nullptr) return false;
  job->owner = owner;
  job->callback = callback;
  job->date = date;
  return enqueue_job(job);
}

bool api_service_set_task_async(void *owner, uint32_t taskId, bool completed,
                                 ApiCallback callback) {
  ApiJob *job = new (std::nothrow) ApiJob;
  if (job == nullptr) return false;
  job->owner = owner;
  job->callback = callback;
  job->taskId = taskId;
  job->completed = completed;
  return enqueue_job(job);
}

void api_service_cancel_callbacks(void *owner) {
  for (ApiJob *job : jobs) {
    if (job->owner == owner) job->callback = nullptr;
  }
}

void api_service_poll() {
  if (responses == nullptr) return;
  ApiJob *job = nullptr;
  while (xQueueReceive(responses, &job, 0) == pdTRUE) {
    for (auto entry = jobs.begin(); entry != jobs.end(); ++entry) {
      if (*entry == job) {
        jobs.erase(entry);
        break;
      }
    }
    if (job->callback) job->callback(job->result);
    delete job;
  }
}

}  // namespace BonbaUi