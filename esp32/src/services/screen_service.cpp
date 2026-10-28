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
// Animation frames, packed back to back. Sized once at boot; never reallocated.
std::vector<uint8_t> frameArena;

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
bool download_frames(ServerScreen &screen);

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
      // Frames are optional: a failure only turns the animation off.
      if (result->ok && !result->screen.animations.empty()) {
        result->framesWritten = true;
        result->framesReady = download_frames(result->screen);
      }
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
  const String root = base_url();
  if (screen.imageUrl.startsWith("/")) screen.imageUrl = root + screen.imageUrl;
  // Animations are optional: invalid entries are dropped instead of failing the screen.
  screen.animations.clear();
  for (JsonObject item : document["animations"].as<JsonArray>()) {
    if (screen.animations.size() >= kMaxScreenAnimations) break;
    ScreenAnimation animation;
    animation.x = item["x"] | 0;
    animation.y = item["y"] | 0;
    animation.w = item["w"] | 0;
    animation.h = item["h"] | 0;
    const uint32_t interval = item["interval_ms"] | 1000U;
    animation.intervalMs = interval >= 200 && interval <= 60000 ? interval : 1000;
    for (JsonVariant frame : item["frames"].as<JsonArray>()) {
      if (!frame.is<const char *>() || animation.frameUrls.size() >= kMaxAnimationFrames) break;
      String url = frame.as<String>();
      if (url.startsWith("/")) url = root + url;
      animation.frameUrls.push_back(url);
    }
    if (animation.w == 0 || animation.h == 0 || animation.x + animation.w > 480
        || animation.y + animation.h > 320 || animation.frameUrls.size() < 2) {
      Serial.println("[Screen] Ignored invalid animation");
      continue;
    }
    screen.animations.push_back(animation);
  }
  return true;
}

// Stream a JPEG response body of `length` bytes into `buffer` and check its signature.
bool stream_jpeg(HTTPClient &http, uint8_t *buffer, int length, String &error) {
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
    error = "Server không trả về ảnh JPEG hợp lệ";
    return false;
  }
  return true;
}

// Download a JPEG into caller-owned memory without allocating.
bool download_jpeg_into(const String &url, uint8_t *buffer, size_t capacity,
                        size_t &length, String &error) {
  String apiKey;
  HTTPClient http;
  std::unique_ptr<WiFiClient> client;
  if (!begin_http(http, client, url, apiKey, error, false)) return false;
  const int status = http.GET();
  if (status < 200 || status >= 300) {
    http.end();
    error = String("Tải khung hình thất bại, HTTP ") + status;
    return false;
  }
  const int size = http.getSize();
  if (size < 4 || static_cast<size_t>(size) > capacity) {
    http.end();
    error = "Khung hình quá lớn cho bộ nhớ animation";
    return false;
  }
  length = size;
  return stream_jpeg(http, buffer, size, error);
}

// Download every animation frame back to back into the frame arena.
bool download_frames(ServerScreen &screen) {
  if (frameArena.empty()) return false;
  size_t used = 0;
  for (ScreenAnimation &animation : screen.animations) {
    animation.frameOffsets.clear();
    animation.frameLengths.clear();
    for (const String &url : animation.frameUrls) {
      size_t length = 0;
      String error;
      if (!download_jpeg_into(url, frameArena.data() + used, frameArena.size() - used,
                              length, error)) {
        Serial.printf("[Screen] Animation off: %s\n", error.c_str());
        return false;
      }
      animation.frameOffsets.push_back(used);
      animation.frameLengths.push_back(length);
      used += length;
    }
  }
  Serial.printf("[Screen] Animation frames ready: %u bytes\n", static_cast<unsigned>(used));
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
  if (!stream_jpeg(http, jpeg.data(), length, error)) {
    jpeg.clear();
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

void screen_service_reserve_frames(size_t bytes) {
  try {
    frameArena.resize(bytes);
  } catch (const std::bad_alloc &) {
    Serial.printf("[Screen] Frame arena %u bytes failed: animation disabled\n",
                  static_cast<unsigned>(bytes));
  }
}

const uint8_t *screen_service_frame_data() {
  return frameArena.empty() ? nullptr : frameArena.data();
}

bool screen_service_poll(ScreenResult &result) {
  if (responses == nullptr) return false;
  ScreenResult *completed = nullptr;
  if (xQueueReceive(responses, &completed, 0) != pdTRUE || completed == nullptr) {
    return false;
  }
  // Move the whole result so newly added fields (imageUnchanged, frames...) are never lost.
  result = std::move(*completed);
  delete completed;
  return true;
}

}  // namespace BonbaUi
