#include <TFT_eSPI.h>
#include <TJpg_Decoder.h>
#include <XPT2046_Touchscreen.h>
#include <WiFi.h>

#include <vector>

#include "services/screen_service.h"
#include "services/wifi_service.h"

namespace {

constexpr int kScreenWidth = 480;
constexpr int kScreenHeight = 320;
constexpr int kTouchIrqPin = 36;
constexpr int kTouchCsPin = 33;
constexpr int kConfigPin = 32;
constexpr int kBuzzerPin = 26;
constexpr int kBacklightPin = 27;
constexpr uint32_t kOfflineRetryMs = 10000;
// Screen content changes slowly (speech line every 10 min, stats every 30+ min);
// taps always return a fresh screen, so a long refresh keeps touch responsive.
constexpr uint32_t kScreenRefreshMs = 5UL * 60UL * 1000UL;
// Bounds for a server-requested refresh (e.g. 8 s pet reaction screens).
constexpr uint32_t kMinServerRefreshMs = 3000;
constexpr size_t kJpegBufferBytes = 49152;
// Pet animation frames (server keeps them under ANIMATION_BYTES_LIMIT in render.js).
constexpr size_t kFrameArenaBytes = 40 * 1024;

TFT_eSPI display;
SPIClass touchSpi(HSPI);
XPT2046_Touchscreen touchscreen(kTouchCsPin, kTouchIrqPin);
BonbaUi::ServerScreen activeScreen;
std::vector<uint8_t> activeJpeg;
uint32_t lastRetryAt;
uint32_t lastFetchAt;
uint32_t lastScreenAttemptAt;
bool touchWasPressed;
bool actionPending;
bool hotspotHighlighted;
bool offlineNoticeShown;
// Something other than activeJpeg is on screen (message/notice), so the next
// refresh must redraw even if the server image is unchanged.
bool screenDirty = true;
// Delay before the next automatic refresh of the screen currently shown.
uint32_t refreshIntervalMs = kScreenRefreshMs;
// The 10 s retry back-off applies only after a failed request.
bool lastRequestFailed;
// The frame arena holds every frame of activeScreen.animations.
bool animationsReady;
uint8_t animationFrame[BonbaUi::kMaxScreenAnimations];
uint32_t animationLastAt[BonbaUi::kMaxScreenAnimations];

// The full screen image shows frame 0 of every animation; restart from there.
void reset_animations() {
  const uint32_t now = millis();
  for (size_t i = 0; i < BonbaUi::kMaxScreenAnimations; i++) {
    animationFrame[i] = 0;
    animationLastAt[i] = now;
  }
}

void apply_refresh_interval(const BonbaUi::ServerScreen &screen) {
  refreshIntervalMs = screen.refreshAfterMs == 0
      ? kScreenRefreshMs
      : constrain(screen.refreshAfterMs, kMinServerRefreshMs, kScreenRefreshMs);
  if (screen.refreshAfterMs != 0) {
    Serial.printf("[Screen] Next refresh in %lu ms (server request)\n",
                  static_cast<unsigned long>(refreshIntervalMs));
  }
}

bool draw_jpeg(int16_t x, int16_t y, uint16_t width, uint16_t height,
               uint16_t *bitmap) {
  if (x >= kScreenWidth || y >= kScreenHeight) return false;
  display.pushImage(x, y, width, height, bitmap);
  return true;
}

void show_message(const String &message, uint16_t color = TFT_WHITE) {
  Serial.printf("[Display] show_message '%s' t=%lu\n", message.c_str(),
                static_cast<unsigned long>(millis()));
  hotspotHighlighted = false;
  screenDirty = true;
  display.fillScreen(TFT_NAVY);
  display.setTextColor(color, TFT_NAVY);
  display.setTextDatum(MC_DATUM);
  display.setTextFont(2);
  display.setTextWrap(true, true);
  display.drawString(message, kScreenWidth / 2, kScreenHeight / 2, 2);
}

void show_notice(const String &message, uint16_t color = TFT_YELLOW) {
  Serial.printf("[Display] show_notice '%s' t=%lu\n", message.c_str(),
                static_cast<unsigned long>(millis()));
  screenDirty = true;
  display.fillRect(0, kScreenHeight - 38, kScreenWidth, 38, TFT_MAROON);
  display.setTextColor(color, TFT_MAROON);
  display.setTextDatum(MC_DATUM);
  display.setTextWrap(true, true);
  display.drawString(message, kScreenWidth / 2, kScreenHeight - 19, 1);
}

void log_screen_hotspots() {
  Serial.printf("[Screen] type=%s hotspots=%u\n",
                activeScreen.screenType.c_str(),
                static_cast<unsigned>(activeScreen.hotspots.size()));
  for (const BonbaUi::ScreenHotspot &hotspot : activeScreen.hotspots) {
    Serial.printf("[Screen] hotspot=%s method=%s api=%s taskId=%lu bounds=(%u,%u)-(%u,%u)\n",
                  hotspot.id.c_str(), hotspot.method.c_str(), hotspot.api.c_str(),
                  static_cast<unsigned long>(hotspot.taskId),
                  hotspot.x1, hotspot.y1, hotspot.x2, hotspot.y2);
  }
}

void play_feedback() {
  tone(kBuzzerPin, 2000, 100);
}

bool touch_point(uint16_t &x, uint16_t &y) {
  if (!touchscreen.touched()) return false;
  const TS_Point point = touchscreen.getPoint();
  const long mappedX = map(point.x, 200, 3700, kScreenWidth - 1, 0);
  const long mappedY = map(point.y, 240, 3800, 0, kScreenHeight - 1);
  x = static_cast<uint16_t>(constrain(mappedX, 0, kScreenWidth - 1));
  y = static_cast<uint16_t>(constrain(mappedY, 0, kScreenHeight - 1));
  if (!touchWasPressed) {
    Serial.printf("[Touch] DOWN raw=(%d,%d) pressure=%d mapped=(%u,%u) irq=%d pending=%d\n",
                  point.x, point.y, point.z, x, y,
                  digitalRead(kTouchIrqPin), actionPending);
  }
  return true;
}

void highlight_hotspot(const BonbaUi::ScreenHotspot &hotspot) {
  const int right = min(static_cast<int>(hotspot.x2), kScreenWidth - 1);
  const int bottom = min(static_cast<int>(hotspot.y2), kScreenHeight - 1);
  const int width = right - hotspot.x1 + 1;
  const int height = bottom - hotspot.y1 + 1;
  display.drawRect(hotspot.x1, hotspot.y1, width, height, TFT_WHITE);
  if (width > 2 && height > 2) {
    display.drawRect(hotspot.x1 + 1, hotspot.y1 + 1,
                     width - 2, height - 2, TFT_YELLOW);
  }
  hotspotHighlighted = true;
}

void restore_highlight(bool force = false) {
  if (!hotspotHighlighted && !force) return;
  if (activeJpeg.empty()) return;
  hotspotHighlighted = false;
  const JRESULT result = TJpgDec.drawJpg(0, 0, activeJpeg.data(), activeJpeg.size());
  if (result != JDR_OK) {
    Serial.printf("[Screen] Restore failed: JPEG error=%d\n", result);
    show_message("Không giải mã được ảnh màn hình", TFT_RED);
    return;
  }
  screenDirty = false;
  reset_animations();
}

// Redraw each animated region with its next frame. Only runs while nothing else
// (request, highlight, notice, message) owns the screen; the worker never
// writes the frame arena then because it only does so during a request.
void animate_pets(uint32_t now) {
  if (!animationsReady || actionPending || hotspotHighlighted || screenDirty) return;
  const uint8_t *arena = BonbaUi::screen_service_frame_data();
  if (arena == nullptr) return;
  const size_t count = min(activeScreen.animations.size(), BonbaUi::kMaxScreenAnimations);
  for (size_t i = 0; i < count; i++) {
    const BonbaUi::ScreenAnimation &animation = activeScreen.animations[i];
    const size_t frames = animation.frameOffsets.size();
    if (frames < 2 || now - animationLastAt[i] < animation.intervalMs) continue;
    animationLastAt[i] = now;
    animationFrame[i] = (animationFrame[i] + 1) % frames;
    const JRESULT result = TJpgDec.drawJpg(
        animation.x, animation.y, arena + animation.frameOffsets[animationFrame[i]],
        animation.frameLengths[animationFrame[i]]);
    if (result != JDR_OK) {
      Serial.printf("[Screen] Animation frame failed: JPEG error=%d\n", result);
      animationsReady = false;
      restore_highlight(true);
      return;
    }
  }
}

void handle_hotspot(const BonbaUi::ScreenHotspot &hotspot) {
  play_feedback();
  highlight_hotspot(hotspot);
  String error;
  actionPending = BonbaUi::screen_service_start_request(hotspot, error);
  if (!actionPending) {
    restore_highlight();
    if (!error.isEmpty()) show_notice(error);
  }
}

void process_screen_result() {
  BonbaUi::ScreenResult result;
  if (!BonbaUi::screen_service_poll(result)) return;
  actionPending = false;
  lastScreenAttemptAt = millis();
  if (!result.ok) {
    BonbaUi::screen_service_recycle(std::move(result.jpeg));
    Serial.printf("[Screen] Request failed: %s\n", result.error.c_str());
    lastRequestFailed = true;
    restore_highlight();
    show_notice(result.error);
    return;
  }
  if (result.imageUnchanged) {
    // Same picture as on screen: keep activeJpeg, only take the new hotspots/URL.
    // Frames are content-hashed too, so the downloaded ones stay valid.
    result.screen.animations = activeScreen.animations;
    activeScreen = result.screen;
    apply_refresh_interval(activeScreen);
    lastRequestFailed = false;
    BonbaUi::screen_service_recycle(std::move(result.jpeg));
    lastFetchAt = millis();
    Serial.println("[Screen] Refresh: image unchanged, skipped download/redraw");
    return;
  }
  const JRESULT decoded = TJpgDec.drawJpg(0, 0, result.jpeg.data(), result.jpeg.size());
  if (decoded != JDR_OK) {
    lastRequestFailed = true;
    if (result.framesWritten) animationsReady = false;
    // Hand the buffer back so the next download reuses it instead of allocating.
    BonbaUi::screen_service_recycle(std::move(result.jpeg));
    show_message("Không giải mã được ảnh màn hình", TFT_RED);
    return;
  }
  activeScreen = result.screen;
  apply_refresh_interval(activeScreen);
  lastRequestFailed = false;
  activeJpeg.swap(result.jpeg);
  BonbaUi::screen_service_recycle(std::move(result.jpeg));
  hotspotHighlighted = false;
  screenDirty = false;
  animationsReady = result.framesReady;
  reset_animations();
  if (!activeScreen.animations.empty()) {
    Serial.printf("[Screen] Animation %s regions=%u\n", animationsReady ? "on" : "off",
                  static_cast<unsigned>(activeScreen.animations.size()));
  }
  log_screen_hotspots();
  lastFetchAt = millis();
  Serial.println("[Screen] Ready: touch enabled");
}

bool config_button_held() {
  if (digitalRead(kConfigPin) != LOW) return false;
  const uint32_t started = millis();
  while (digitalRead(kConfigPin) == LOW && millis() - started < 5000) {
    delay(10);
  }
  return millis() - started >= 5000;
}

}  // namespace

void setup() {
  Serial.begin(115200);
  // Reserve both JPEG buffers before the heap fragments.
  activeJpeg.reserve(kJpegBufferBytes);
  std::vector<uint8_t> spare;
  spare.reserve(kJpegBufferBytes);
  BonbaUi::screen_service_recycle(std::move(spare));
  BonbaUi::screen_service_reserve_frames(kFrameArenaBytes);
  Serial.printf("[Boot] heap=%u largest=%u after JPEG + frame buffers\n", ESP.getFreeHeap(),
                heap_caps_get_largest_free_block(MALLOC_CAP_8BIT));
  pinMode(kConfigPin, INPUT_PULLUP);
  pinMode(kBuzzerPin, OUTPUT);
  pinMode(kBacklightPin, OUTPUT);
  digitalWrite(kBacklightPin, HIGH);

  display.init();
  display.setRotation(1);
  display.fillScreen(TFT_BLACK);
  show_message("Kết nối Wi-Fi / cấu hình server...");
  TJpgDec.setJpgScale(1);
  TJpgDec.setSwapBytes(true);
  TJpgDec.setCallback(draw_jpeg);

  touchSpi.begin(14, 12, 13, kTouchCsPin);
  const bool touchReady = touchscreen.begin(touchSpi);
  touchscreen.setRotation(1);
  Serial.printf("[Touch] init=%s CS=%d IRQ=%d rotation=1 screen=%dx%d\n",
                touchReady ? "OK" : "FAILED", kTouchCsPin, kTouchIrqPin,
                kScreenWidth, kScreenHeight);

  BonbaUi::wifi_service_begin(config_button_held());
  lastRetryAt = millis();
  // The first screen is fetched by loop() through the network task like every other
  // one, so it also downloads the animation frames.
}

void loop() {
  BonbaUi::wifi_service_poll();
  process_screen_result();
  const uint32_t now = millis();
  static wl_status_t lastWifi = WL_NO_SHIELD;
  if (WiFi.status() != lastWifi) {
    lastWifi = WiFi.status();
    Serial.printf("[WiFi] status=%d t=%lu heap=%u\n", lastWifi,
                  static_cast<unsigned long>(now), ESP.getFreeHeap());
  }
  if (WiFi.status() != WL_CONNECTED) {
    if (now - lastRetryAt >= kOfflineRetryMs) {
      lastRetryAt = now;
      WiFi.reconnect();
      if (activeJpeg.empty()) {
        show_message("Mất Wi-Fi · đang thử kết nối lại", TFT_YELLOW);
      } else {
        show_notice("Mất Wi-Fi · đang thử kết nối lại");
        offlineNoticeShown = true;
      }
    }
    delay(10);
    return;
  }
  if (offlineNoticeShown) {
    offlineNoticeShown = false;
    restore_highlight(true);
  }

  const bool initialFetchDue = lastFetchAt == 0
      && (lastScreenAttemptAt == 0
          || now - lastScreenAttemptAt >= kOfflineRetryMs);
  const bool refreshDue = lastFetchAt != 0
      && now - lastFetchAt >= refreshIntervalMs
      && (!lastRequestFailed || now - lastScreenAttemptAt >= kOfflineRetryMs);
  if (!actionPending && (initialFetchDue || refreshDue)) {
    String error;
    const String path = activeScreen.screenUrl.isEmpty()
        ? String("/api/v1/screen/main") : activeScreen.screenUrl;
    // Skip the download only if the image and its animation frames are still valid here.
    const bool framesValid = animationsReady || activeScreen.animations.empty();
    const String currentImage = activeJpeg.empty() || screenDirty || !framesValid
        ? String() : activeScreen.imageUrl;
    actionPending = BonbaUi::screen_service_start_fetch(path, error, currentImage);
    lastScreenAttemptAt = now;
    Serial.printf("[Screen] Refresh queued=%d\n", actionPending);
    if (!actionPending && !error.isEmpty()) show_notice(error);
  }
  uint16_t x = 0;
  uint16_t y = 0;
  const bool pressed = touch_point(x, y);
  if (pressed && !touchWasPressed) {
    if (actionPending) {
      Serial.println("[Touch] Ignored: screen request pending");
    } else {
      bool matched = false;
      for (const BonbaUi::ScreenHotspot &hotspot : activeScreen.hotspots) {
        if (x >= hotspot.x1 && x <= hotspot.x2
            && y >= hotspot.y1 && y <= hotspot.y2) {
          matched = true;
          Serial.printf("[Touch] HIT id=%s method=%s api=%s taskId=%lu\n",
                        hotspot.id.c_str(), hotspot.method.c_str(), hotspot.api.c_str(),
                        static_cast<unsigned long>(hotspot.taskId));
          handle_hotspot(hotspot);
          break;
        }
      }
      if (!matched) {
        Serial.printf("[Touch] MISS at=(%u,%u) hotspots=%u\n", x, y,
                      static_cast<unsigned>(activeScreen.hotspots.size()));
      }
    }
  }
  if (!pressed && touchWasPressed) Serial.println("[Touch] UP");
  touchWasPressed = pressed;
  animate_pets(millis());
  delay(2);
}
