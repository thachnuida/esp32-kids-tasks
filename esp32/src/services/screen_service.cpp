#include "screen_service.h"

#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/task.h>
#include <memory>
#include <new>
#include <utility>

#include "api_service.h"

namespace BonbaUi {
namespace {

constexpr uint16_t kHttpTimeoutMs = 10000;

struct ScreenJob {
  String method = "GET";
  String path;
  String body;
  String skipImageUrl;
};

std::vector<uint8_t> spareJpeg;

QueueHandle_t requests = nullptr;
QueueHandle_t responses = nullptr;

String base_url() {
  String baseUrl;
  String apiKey;
  api_service_load_settings(baseUrl, apiKey);
  return baseUrl;
}

bool valid_api_path(const String &path) {
  return path.startsWith("/api/v1/") && path.indexOf('\\') < 0
      && path.indexOf('\r') < 0 && path.indexOf('\n') < 0
      && path.indexOf('#') < 0 && path.indexOf(' ') < 0
      && path.indexOf("..") < 0;
}

bool request_screen(const String &method, const String &path,
                    const String &body, ServerScreen &screen, String &error);

bool begin_http(HTTPClient &http, std::unique_ptr<WiFiClient> &client,
                const String &url, String &apiKey, String &error,
                bool authenticated = true) {
  if (WiFi.status() != WL_CONNECTED) {
    error = "Đang chờ kết nối Wi-Fi";
    return false;
  }
  String baseUrl;
  api_service_load_settings(baseUrl, apiKey);
  if (baseUrl.isEmpty() || apiKey.isEmpty()) {
    error = "Hãy cấu hình Server URL và API key";
    return false;
  }
  if (url.startsWith("https://")) {
    WiFiClientSecure *tls = new (std::nothrow) WiFiClientSecure;
    if (tls == nullptr) {
      error = "Không đủ bộ nhớ cho HTTPS";
      return false;
    }
    tls->setInsecure();
    tls->setHandshakeTimeout(8);
    client.reset(tls);
  } else {
    client.reset(new (std::nothrow) WiFiClient);
    if (!client) {
      error = "Không đủ bộ nhớ cho kết nối HTTP";
      return false;
    }
  }
  http.setConnectTimeout(kHttpTimeoutMs);
  http.setTimeout(kHttpTimeoutMs);
  if (!http.begin(*client, url)) {
    error = "Không mở được kết nối tới server";
    return false;
  }
  if (authenticated) http.addHeader("Authorization", String("Bearer ") + apiKey);
  return true;
}

bool send_json(const String &method, const String &path, const String &body,
               String &responseBody, String &error) {
  if (!valid_api_path(path) || (method != "GET" && method != "POST")) {
    error = "Invalid screen API path or HTTP method";
    return false;
  }
  const String root = base_url();
  if (root.isEmpty()) {
    error = "Hãy cấu hình Server URL và API key";
    return false;
  }
  String apiKey;
  HTTPClient http;
  std::unique_ptr<WiFiClient> client;
  if (!begin_http(http, client, root + path, apiKey, error)) return false;
  int status;
  if (method == "GET") {
    status = http.GET();
  } else {
    http.addHeader("Content-Type", "application/json");
    status = http.sendRequest(method.c_str(), body);
  }
  if (status < 200 || status >= 300) {
    responseBody = status > 0 ? http.getString() : String();
    http.end();
    error = status < 0 ? "Không liên lạc được với server"
                       : String("Server trả về HTTP ") + status;
    JsonDocument document;
    if (!responseBody.isEmpty() && !deserializeJson(document, responseBody)
        && document["error"].is<const char *>()) {
      error = document["error"].as<String>();
    }
    return false;
  }
  responseBody = http.getString();
  http.end();
  return true;
}

void screen_worker(void *) {
  ScreenJob *job = nullptr;
  for (;;) {
    if (xQueueReceive(requests, &job, portMAX_DELAY) != pdTRUE || job == nullptr) {
      continue;
    }
    ScreenResult *result = new (std::nothrow) ScreenResult;
    if (result == nullptr) {
      delete job;
      continue;
    }
    result->jpeg = std::move(spareJpeg);
    String error;
    Serial.printf("[API] %s %s\n", job->method.c_str(), job->path.c_str());
    result->ok = request_screen(job->method, job->path, job->body,
                                result->screen, error);
    if (result->ok && !job->skipImageUrl.isEmpty()
        && result->screen.imageUrl == job->skipImageUrl) {
      // Server names images by content hash, so the same URL means the same picture.
      result->imageUnchanged = true;
    } else if (result->ok) {
      result->ok = screen_service_download_image(result->screen.imageUrl,
                                                 result->jpeg, error);
    }
    if (!result->ok) result->error = error;
    delete job;
    if (xQueueSend(responses, &result, portMAX_DELAY) != pdTRUE) delete result;
  }
}

bool enqueue_screen_job(ScreenJob *job, String &error) {
  if (job == nullptr) {
    error = "Không đủ bộ nhớ cho yêu cầu màn hình";
    return false;
  }
  if (requests == nullptr) {
    requests = xQueueCreate(1, sizeof(ScreenJob *));
    responses = xQueueCreate(1, sizeof(ScreenResult *));
    if (requests == nullptr || responses == nullptr
        || xTaskCreate(screen_worker, "bonba-screen", 8192, nullptr, 1, nullptr) != pdPASS) {
      if (requests != nullptr) vQueueDelete(requests);
      if (responses != nullptr) vQueueDelete(responses);
      requests = nullptr;
      responses = nullptr;
      delete job;
      error = "Không khởi động được tác vụ mạng";
      return false;
    }
  }
  if (xQueueSend(requests, &job, 0) != pdTRUE) {
    delete job;
    error = "Đang xử lý yêu cầu trước đó";
    return false;
  }
  return true;
}

bool request_screen(const String &method, const String &path,
                    const String &body, ServerScreen &screen, String &error) {
  String response;
  if (!send_json(method, path, body, response, error)) return false;
  JsonDocument document;
  const DeserializationError parseError = deserializeJson(document, response);
  if (parseError) {
    error = "Dữ liệu màn hình từ server không hợp lệ";
    return false;
  }
  if (document["screen_type"].is<const char *>() == false
      || document["image_url"].is<const char *>() == false
      || !document["hotspots"].is<JsonArray>()
      || !document["screen_url"].is<const char *>()) {
    error = "Server thiếu screen_type, image_url hoặc hotspots";
    return false;
  }
  screen.screenType = document["screen_type"].as<String>();
  screen.imageUrl = document["image_url"].as<String>();
  screen.screenUrl = document["screen_url"].as<String>();
  screen.refreshAfterMs = document["refresh_after_ms"] | 0U;
  if (!valid_api_path(screen.screenUrl) || document["hotspots"].size() > 12) {
    error = "Invalid screen refresh URL or too many hotspots";
    return false;
  }
  JsonVariant childId = document["child"]["id"];
  screen.child = childId.is<const char *>()
      ? childId.as<String>() : String(childId | 0U);
  screen.date = document["date"] | "";
  screen.hotspots.clear();
  for (JsonObject item : document["hotspots"].as<JsonArray>()) {
    ScreenHotspot hotspot;
    hotspot.id = item["id"] | "";
    hotspot.api = item["api"] | "";
    hotspot.method = item["method"] | "";
    if (!valid_api_path(hotspot.api)
        || (hotspot.method != "GET" && hotspot.method != "POST")
        || (hotspot.method == "POST" && !item["body"].is<JsonObject>())
        || (hotspot.method == "GET" && !item["body"].isUnbound())) {
      error = "Invalid hotspot API request";
      return false;
    }
    if (hotspot.method == "POST") serializeJson(item["body"], hotspot.body);
    hotspot.x1 = item["x1"] | 0;
    hotspot.y1 = item["y1"] | 0;
    hotspot.x2 = item["x2"] | 0;
    hotspot.y2 = item["y2"] | 0;
    hotspot.taskId = item["taskId"] | 0U;
    if (hotspot.x1 >= hotspot.x2 || hotspot.y1 >= hotspot.y2
        || hotspot.x2 > 480 || hotspot.y2 > 320) {
      error = "Invalid hotspot coordinates";
      return false;
    }
    screen.hotspots.push_back(hotspot);
  }
  if (screen.imageUrl.startsWith("/")) screen.imageUrl = base_url() + screen.imageUrl;
  return true;
}

}  // namespace

bool screen_service_fetch(const String &path, ServerScreen &screen,
                          String &error) {
  return request_screen("GET", path, String(), screen, error);
}

bool screen_service_download_image(const String &imageUrl,
                                   std::vector<uint8_t> &jpeg, String &error) {
  String apiKey;
  HTTPClient http;
  std::unique_ptr<WiFiClient> client;
  if (!begin_http(http, client, imageUrl, apiKey, error, false)) return false;
  const int status = http.GET();
  if (status < 200 || status >= 300) {
    http.end();
    error = status < 0 ? "Không tải được ảnh từ server"
                       : String("Tải ảnh thất bại, HTTP ") + status;
    return false;
  }
  const int length = http.getSize();
  constexpr int kMaxJpegBytes = 49152;
  if (length < 4 || length > kMaxJpegBytes) {
    http.end();
    error = "Kích thước ảnh từ server không hợp lệ";
    return false;
  }
  // Stream straight into one buffer; String + vector copies exhaust the heap.
  jpeg.clear();
  try {
    jpeg.resize(length);
  } catch (const std::bad_alloc &) {
    Serial.printf("[Screen] alloc %d failed heap=%u largest=%u\n", length,
                  ESP.getFreeHeap(),
                  heap_caps_get_largest_free_block(MALLOC_CAP_8BIT));
    http.end();
    error = "Không đủ bộ nhớ cho ảnh";
    return false;
  }
  uint8_t *buffer = jpeg.data();
  WiFiClient *stream = http.getStreamPtr();
  int received = 0;
  uint32_t lastData = millis();
  while (received < length && millis() - lastData < kHttpTimeoutMs) {
    const int chunk = stream->readBytes(buffer + received,
                                        min(length - received, 1024));
    if (chunk > 0) {
      received += chunk;
      lastData = millis();
    } else {
      delay(1);
    }
  }
  http.end();
  if (received != length || buffer[0] != 0xff || buffer[1] != 0xd8) {
    jpeg.clear();
    error = "Server không trả về ảnh JPEG hợp lệ";
    return false;
  }
  return true;
}

bool screen_service_start_fetch(const String &path, String &error,
                                const String &currentImageUrl) {
  ScreenJob *job = new (std::nothrow) ScreenJob;
  if (job == nullptr) {
    error = "Không đủ bộ nhớ cho yêu cầu màn hình";
    return false;
  }
  job->path = path;
  job->skipImageUrl = currentImageUrl;
  return enqueue_screen_job(job, error);
}

bool screen_service_start_request(const ScreenHotspot &hotspot, String &error) {
  ScreenJob *job = new (std::nothrow) ScreenJob;
  if (job == nullptr) {
    error = "Không đủ bộ nhớ cho thao tác";
    return false;
  }
  job->method = hotspot.method;
  job->path = hotspot.api;
  job->body = hotspot.body;
  return enqueue_screen_job(job, error);
}

void screen_service_recycle(std::vector<uint8_t> &&jpeg) {
  spareJpeg = std::move(jpeg);
}

bool screen_service_poll(ScreenResult &result) {
  if (responses == nullptr) return false;
  ScreenResult *completed = nullptr;
  if (xQueueReceive(responses, &completed, 0) != pdTRUE || completed == nullptr) {
    return false;
  }
  result.ok = completed->ok;
  result.error = std::move(completed->error);
  result.screen = std::move(completed->screen);
  result.jpeg = std::move(completed->jpeg);
  delete completed;
  return true;
}

}  // namespace BonbaUi
