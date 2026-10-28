#pragma once

#include <Arduino.h>

#include <vector>

namespace BonbaUi {

struct ScreenHotspot {
  String id;
  String api;
  String method;
  String body;
  uint16_t x1 = 0;
  uint16_t y1 = 0;
  uint16_t x2 = 0;
  uint16_t y2 = 0;
  uint32_t taskId = 0;
};

struct ServerScreen {
  String screenType;
  String imageUrl;
  String screenUrl;
  // Server-requested delay before the next automatic refresh; 0 = device default.
  uint32_t refreshAfterMs = 0;
  String child;
  String date;
  std::vector<ScreenHotspot> hotspots;
};

struct ScreenResult {
  bool ok = false;
  // Refresh returned the image already on screen: jpeg was not downloaded.
  bool imageUnchanged = false;
  String error;
  ServerScreen screen;
  std::vector<uint8_t> jpeg;
};

bool screen_service_fetch(const String &path, ServerScreen &screen,
                          String &error);
bool screen_service_download_image(const String &imageUrl,
                                   std::vector<uint8_t> &jpeg, String &error);
// currentImageUrl: image on screen now; if the server returns the same URL the
// download is skipped and the result is marked imageUnchanged. Empty = always download.
bool screen_service_start_fetch(const String &path, String &error,
                                const String &currentImageUrl = String());
bool screen_service_start_request(const ScreenHotspot &hotspot, String &error);
bool screen_service_poll(ScreenResult &result);
void screen_service_recycle(std::vector<uint8_t> &&jpeg);

}  // namespace BonbaUi
