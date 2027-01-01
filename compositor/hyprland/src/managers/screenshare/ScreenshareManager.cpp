#include "ScreenshareManager.hpp"
#include "../../render/Renderer.hpp"
#include "../../Compositor.hpp"
#include "../../desktop/view/window/Window.hpp"
#include "../../protocols/core/Seat.hpp"
#include "../../state/MonitorState.hpp"

using namespace Screenshare;

CScreenshareManager::CScreenshareManager() {
    ;
}

void CScreenshareManager::onOutputCommit(PHLMONITOR monitor, bool copyFBPrepared) {
    std::erase_if(m_sessions, [&](const WP<CScreenshareSession>& session) { return session.expired(); });

    // if no pending frames, and no sessions are sharing, then unblock ds
    if (m_pendingFrames.empty()) {
        for (const auto& session : m_sessions) {
            if (!session->m_stopped && session->m_sharing)
                return;
        }

        return; // nothing to share
    }

    std::ranges::for_each(m_pendingFrames, [&](WP<CScreenshareFrame>& frame) {
        if (frame.expired() || !frame->m_shared || frame->done())
            return;

        if (frame->m_session->monitor() != monitor)
            return;

        // A window's capture draws its own picture: it never waits for a copy of the screen.
        if (!copyFBPrepared && frame->m_session->m_type != SHARE_WINDOW)
            return;

        if (frame->m_session->m_type == SHARE_WINDOW) {
            CBox geometry = frame->m_session->m_window->geometricBox(Desktop::View::IGeometric::GEOMETRIC_CURRENT);
            if (geometry.intersection({monitor->m_position, monitor->m_size}).empty())
                return;
        }

        frame->copy();
    });

    std::erase_if(m_pendingFrames, [&](const WP<CScreenshareFrame>& frame) { return frame.expired() || frame->done(); });
}

UP<CScreenshareSession> CScreenshareManager::newSession(wl_client* client, PHLMONITOR monitor) {
    if UNLIKELY (!monitor || !State::monitorState()->contains(monitor)) {
        LOG(Log::ERR, "Client requested sharing of a monitor that is gone");
        return nullptr;
    }

    UP<CScreenshareSession> session = UP<CScreenshareSession>(new CScreenshareSession(monitor, client));

    session->m_self = session;
    m_sessions.emplace_back(session);

    return session;
}

UP<CScreenshareSession> CScreenshareManager::newSession(wl_client* client, PHLMONITOR monitor, CBox captureRegion) {
    if UNLIKELY (!monitor || !State::monitorState()->contains(monitor)) {
        LOG(Log::ERR, "Client requested sharing of a monitor that is gone");
        return nullptr;
    }

    UP<CScreenshareSession> session = UP<CScreenshareSession>(new CScreenshareSession(monitor, captureRegion, client));

    session->m_self = session;
    m_sessions.emplace_back(session);

    return session;
}

UP<CScreenshareSession> CScreenshareManager::newSession(wl_client* client, PHLWINDOW window) {
    if UNLIKELY (!window || !window->mapped()) {
        LOG(Log::ERR, "Client requested sharing of window that is gone or not shareable!");
        return nullptr;
    }

    UP<CScreenshareSession> session = UP<CScreenshareSession>(new CScreenshareSession(window, client));

    session->m_self = session;
    m_sessions.emplace_back(session);

    return session;
}

UP<CCursorshareSession> CScreenshareManager::newCursorSession(wl_client* client, WP<CWLPointerResource> pointer) {
    UP<CCursorshareSession> session = UP<CCursorshareSession>(new CCursorshareSession(client, pointer));

    session->m_self = session;
    m_cursorSessions.emplace_back(session);

    return session;
}

WP<CScreenshareSession> CScreenshareManager::getManagedSession(wl_client* client, PHLMONITOR monitor) {
    return getManagedSession(SHARE_MONITOR, client, monitor, nullptr, {});
}

WP<CScreenshareSession> CScreenshareManager::getManagedSession(wl_client* client, PHLMONITOR monitor, CBox captureBox) {
    // Atmos: a region's session found as it holds the region (scaled), not a new one every frame (src/atmos/capture.cpp).
    if (const auto held = AtmosBars::Capture::heldRegion(this, client, monitor, captureBox); !held.expired())
        return held;

    return getManagedSession(SHARE_REGION, client, monitor, nullptr, captureBox);
}

WP<CScreenshareSession> CScreenshareManager::getManagedSession(wl_client* client, PHLWINDOW window) {
    return getManagedSession(SHARE_WINDOW, client, nullptr, window, {});
}

WP<CScreenshareSession> CScreenshareManager::getManagedSession(eScreenshareType type, wl_client* client, PHLMONITOR monitor, PHLWINDOW window, CBox captureBox) {
    if (type == SHARE_NONE)
        return {};

    auto it = std::ranges::find_if(m_managedSessions, [&](const auto& session) {
        if (session->m_session->m_client != client || session->m_session->m_type != type)
            return false;

        switch (type) {
            case SHARE_MONITOR: return session->m_session->m_monitor == monitor;
            case SHARE_WINDOW: return session->m_session->m_window == window;
            case SHARE_REGION: return session->m_session->m_monitor == monitor && session->m_session->m_captureBox == captureBox;
            case SHARE_NONE:
            default: return false;
        }

        return false;
    });

    if (it == m_managedSessions.end()) {
        UP<CScreenshareSession> session;
        switch (type) {
            case SHARE_MONITOR: session = UP<CScreenshareSession>(new CScreenshareSession(monitor, client)); break;
            case SHARE_WINDOW: session = UP<CScreenshareSession>(new CScreenshareSession(window, client)); break;
            case SHARE_REGION: session = UP<CScreenshareSession>(new CScreenshareSession(monitor, captureBox, client)); break;
            case SHARE_NONE:
            default: return {};
        }

        if (!session->isActive())
            return {};

        session->m_self = session;
        m_sessions.emplace_back(session);

        it = m_managedSessions.emplace(m_managedSessions.end(), makeUnique<SManagedSession>(std::move(session)));

        auto& managed            = *it;
        managed->stoppedListener = managed->m_session->m_events.stopped.listen([managed = WP<SManagedSession>(managed)]() {
            if (!managed)
                return;

            const auto& session = managed->m_session;
            std::erase_if(Screenshare::mgr()->m_managedSessions, [&session](const auto& s) { return s && s->m_session.get() == session.get(); });
        });
    }

    return (*it)->m_session;
}

bool CScreenshareManager::isOutputBeingSSd(PHLMONITOR monitor) {
    return std::ranges::any_of(m_sessions, [monitor](const auto& s) {
        if (!s)
            return false;
        return s->isActive() && (s->m_type == SHARE_MONITOR || s->m_type == SHARE_REGION) && s->m_monitor == monitor;
    });
}

bool CScreenshareManager::isOutputDSBlocked(PHLMONITOR monitor) {
    // Atmos: a capture that starts (or picks up again) while a fullscreen window goes straight to the screen is waiting
    // for a frame that's only drawn once this says so; its session counts below only from its first frame.
    if (outputNeedsCopyFB(monitor))
        return true;
    if (std::ranges::any_of(m_pendingFrames, [monitor](const auto& frame) { return frame && !frame->done() && frame->m_shared && frame->m_session->monitor() == monitor; }))
        return true;

    return std::ranges::any_of(m_sessions, [monitor](const auto& s) {
        if (!s)
            return false;
        return s->isActive() && !s->isStale() && s->monitor() == monitor;
    });
}

bool CScreenshareManager::outputNeedsCopyFB(PHLMONITOR monitor) {
    return outputCopyFBState(monitor).needsCopyFB();
}

CScreenshareManager::SOutputCopyFBState CScreenshareManager::outputCopyFBState(PHLMONITOR monitor) {
    SOutputCopyFBState state;

    for (const auto& session : m_sessions) {
        if (!session || !session->isActive() || (session->m_type != SHARE_MONITOR && session->m_type != SHARE_REGION) || session->m_monitor != monitor)
            continue;

        state.activeSessions++;
        if (session->m_sharing)
            state.sharingSessions++;

        if (session->m_type == SHARE_MONITOR)
            state.monitorSessions++;
        else if (session->m_type == SHARE_REGION)
            state.regionSessions++;
    }

    for (const auto& frame : m_pendingFrames) {
        if (!frame || frame->done() || !frame->m_shared || frame->m_session->monitor() != monitor)
            continue;

        if (frame->m_session->m_type == SHARE_MONITOR) {
            state.pendingFrames++;
            state.pendingMonitorFrames++;
        } else if (frame->m_session->m_type == SHARE_REGION) {
            state.pendingFrames++;
            state.pendingRegionFrames++;
        }
    }

    return state;
}

CScreenshareManager::SManagedSession::SManagedSession(UP<CScreenshareSession>&& session) : m_session(std::move(session)) {
    // a new client can get a freed client's address and inherit its managed session.
    // stop on client destroy so that we never inherit a stale one, as it won't block DS.
    wl_list_init(&clientDestroyListener.link);
    clientDestroyListener.notify = [](wl_listener* listener, void* data) {
        SManagedSession* managed = wl_container_of(listener, managed, clientDestroyListener);
        wl_list_remove(&listener->link);
        wl_list_init(&listener->link);
        managed->m_session->stop();
    };

    if (m_session->m_client)
        wl_client_add_destroy_listener(m_session->m_client, &clientDestroyListener);
}

CScreenshareManager::SManagedSession::~SManagedSession() {
    wl_list_remove(&clientDestroyListener.link);
}
