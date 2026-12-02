#pragma once
// A region's screen capture keeps one session, as it does at a scale of 1
// (src/capture.cpp).
#define WLR_USE_UNSTABLE

#include "../defines.hpp"

namespace Screenshare {
    class CScreenshareManager;
    class CScreenshareSession;
}

namespace AtmosBars::Capture {
    /**
     * The session `client` already has for the region `box` of `monitor` (as asked: unscaled), else none: Hyprland's
     * own look-up then (CScreenshareManager::getManagedSession asks this first).
     */
    WP<Screenshare::CScreenshareSession> heldRegion(Screenshare::CScreenshareManager* manager, wl_client* client, const PHLMONITOR& monitor, const CBox& box);
}
