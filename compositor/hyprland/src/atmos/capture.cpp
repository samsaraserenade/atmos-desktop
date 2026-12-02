// A region's screen capture keeps one session, whatever the screen's scale.
//
// Hyprland (0.56.2, and 0.57.1 and its main branch as of 3 November 2026) finds
// a client's session for a region by comparing the region it's asked for with
// the one the session holds (CScreenshareManager::getManagedSession). But a
// session scales the region it's given as it starts
// (CScreenshareSession::init), so at any scale but 1 they never match: every
// frame of a capture made a new session, kept until you log out, even after the
// client has gone. A screen recorder (wf-recorder asks for a region even for a
// whole screen) left one per frame.
//
// Each of those is walked for every texture drawn, to see if the screen is being
// shared (CMonitor::needsACopyFB), and holds a timer the event loop walks too.
// 3 November, at a scale of 1.25: one 20-minute recording left 95,000 sessions,
// and with it over, three quarters of Hyprland's time went on that walk (over
// half a core, with nothing shared), until logging out.
//
// So the look-up (CScreenshareManager::getManagedSession) asks heldRegion first,
// with the region as a session holds it, and does its own only for a region
// that has no session yet. (A hook on that look-up while this was a plugin; now
// a friend of the manager and its sessions, it reads them as the manager does.)
#include "capture.hpp"

#include "../managers/screenshare/ScreenshareManager.hpp"
#include "../output/Monitor.hpp"

using namespace Screenshare;

WP<CScreenshareSession> AtmosBars::Capture::heldRegion(CScreenshareManager* manager, wl_client* client, const PHLMONITOR& monitor, const CBox& box) {
    if (!monitor)
        return {};
    // As CScreenshareSession::init scales what it's given.
    CBox held = box;
    held.scale(monitor->m_scale).round();
    for (const auto& managed : manager->m_managedSessions) {
        const auto& session = managed->m_session;
        if (session && session->m_client == client && session->m_type == SHARE_REGION && session->m_monitor == monitor && session->m_captureBox == held)
            return session;
    }
    return {};
}
