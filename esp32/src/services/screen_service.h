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

constexpr size_t kMaxScreenAnimations = 2;
constexpr size_t kMaxAnimationFrames = 4;

// A screen region redrawn in turn with small JPEG frames (pet animation).
// Frame 0 is already part of the full screen image.
struct ScreenAnimation {
  uint16_t x = 0;
  uint16_t y = 0;
  uint16_t w = 0;
  uint16_t h = 0;
  uint32_t intervalMs = 1000;
  std::vector<String> frameUrls;
  // Where each downloaded frame sits in the frame arena.
  std::vector<uint32_t> frameOffsets;
  std::vector<uint32_t> frameLengths;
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
  std::vector<ScreenAnimation> animations;
};

struct ScreenResult {
  bool ok = false;
  // Refresh returned the image already on screen: jpeg was not downloaded.
  bool imageUnchanged = false;
  // The frame arena was overwritten by this request (old frames are gone).
  bool framesWritten = false;
  // All animation frames of `screen` are in the frame arena.
  bool framesReady = false;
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
// Allocate the animation frame arena once at boot, before the heap fragments.
void screen_service_reserve_frames(size_t bytes);
// Frame arena; only read it while no screen request is pending (the worker writes it).
const uint8_t *screen_service_frame_data();

}  // namespace BonbaUi
