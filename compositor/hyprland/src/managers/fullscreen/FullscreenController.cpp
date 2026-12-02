#include "FullscreenController.hpp"

#include "../../managers/fullscreen/handler/FullscreenHandler.hpp"
#include "../../ipc/s2/S2.hpp"

#include "../../layout/algorithm/Algorithm.hpp"
#include "../../layout/algorithm/FloatingAlgorithm.hpp"
#include "../../layout/LayoutManager.hpp"
#include "../../layout/target/Target.hpp"
#include "../../layout/target/WindowTarget.hpp"

#include "../../desktop/DesktopTypes.hpp"
#include "../../desktop/view/window/Window.hpp"
#include "../../desktop/view/window/WindowFullscreenPolicy.hpp"
#include "../../desktop/view/window/WindowPresentation.hpp"
#include "../../desktop/view/window/WindowStateTracker.hpp"

#include "../../event/EventBus.hpp"
#include "../../output/Monitor.hpp"
#include "../../render/Renderer.hpp"
#include "../../debug/log/Logger.hpp"
#include <optional>

using namespace Fullscreen;

UP<CFullscreenController>& Fullscreen::controller() {
    static UP<CFullscreenController> p = makeUnique<CFullscreenController>();
    return p;
}

bool CFullscreenController::isFullscreen(const PHLWINDOW window, const std::optional<eFullscreenMode> mode, const std::optional<bool> covering) {
    if (!window)
        return false;

    if (mode.value_or(FSMODE_FULLSCREEN) == FSMODE_NONE) {
        LOG(Log::ERR, "Passed mode = FSMODE_NONE into isFullscreen(). Negating the result instead");
        return !isFullscreen(window, std::nullopt, covering);
    }

    /* Error Correction - try once */
    const auto returnBoolAfterErrorCorrection = [&](const WP<Fullscreen::IFullscreenHandler> FS_HANDLER, const WP<Desktop::View::CWindow> FS_WINDOW) -> bool {
        if (!FS_WINDOW || !FS_WINDOW->windowTarget())
            return false;

        const auto INTERNAL_MODE = FS_HANDLER->getFullscreenModes(window->windowTarget()).internal;

        if (INTERNAL_MODE != FSMODE_NONE && (!mode.has_value() || INTERNAL_MODE == mode.value()))
            return true;
        else {
            FS_HANDLER->syncFullscreenTargets();
            return FS_HANDLER->isFullscreen(window->windowTarget(), mode, covering);
        }
        return false;
    };

    const auto FS_HANDLER = getFsHandler(window);

    if (!FS_HANDLER) {
        LOG(Log::ERR, "window {} doesn't have FS handler assinged. This should never happen", window->metadata().title());
        return false;
    }

    const auto IS_FS = FS_HANDLER->isFullscreen(window->windowTarget(), mode, covering);

    if (IS_FS)
        return returnBoolAfterErrorCorrection(FS_HANDLER, window);

    return false;
}

SFullscreenMode CFullscreenController::getFullscreenModes(const PHLWINDOW window) {
    if (!window)
        return {};

    const auto FS_HANDLER = getFsHandler(window);

    if (!FS_HANDLER)
        return {};

    auto fsModes = FS_HANDLER->getFullscreenModes(window->windowTarget());

    /* Error correction - try once*/
    if (fsModes.internal != FSMODE_NONE && !FS_HANDLER->isFullscreen(window->windowTarget(), std::nullopt, std::nullopt)) {
        FS_HANDLER->syncFullscreenTargets();
        return FS_HANDLER->getFullscreenModes(window->windowTarget());
    }

    return fsModes;
}

bool CFullscreenController::hasFullscreen(const PHLWORKSPACE workspace, const std::optional<bool> covering) {
    if (!workspace)
        return false;

    const auto FS_HANDLER = getFsHandlerForWorkspace(workspace);
    if (!FS_HANDLER || !FS_HANDLER->hasFullscreen(covering))
        return false;

    /* Error Correction - try once */
    if (FS_HANDLER->isFullscreen(FS_HANDLER->getFullscreen(covering), std::nullopt, covering))
        return true;

    FS_HANDLER->syncFullscreenTargets();
    return FS_HANDLER->hasFullscreen(covering);
}

PHLWINDOW CFullscreenController::getFullscreenWindow(const PHLWORKSPACE workspace, const std::optional<bool> covering) {
    if (!workspace)
        return nullptr;

    const auto FS_HANDLER = getFsHandlerForWorkspace(workspace);
    if (!FS_HANDLER)
        return nullptr;

    const auto FSTARGET = FS_HANDLER->getFullscreen(covering);
    if (!FSTARGET)
        return nullptr;

    /* Error Correction - try once */
    if (FS_HANDLER->isFullscreen(FSTARGET, std::nullopt, covering))
        return FSTARGET->window();

    FS_HANDLER->syncFullscreenTargets();
    const auto FS_TARGET_POST_RECOVERY = FS_HANDLER->getFullscreen(covering);
    return FS_TARGET_POST_RECOVERY ? FS_TARGET_POST_RECOVERY->window() : nullptr;
}

SFullscreenMode CFullscreenController::getFullscreenModes(const PHLWORKSPACE workspace, const std::optional<bool> covering) {
    if (!workspace)
        return {};

    const auto FS_HANDLER = getFsHandlerForWorkspace(workspace);
    if (!FS_HANDLER)
        return {};

    const auto FSTARGET = FS_HANDLER->getFullscreen(covering);
    if (!FSTARGET)
        return {};

    /* Error Correction - try once */
    auto fsModes = FS_HANDLER->getFullscreenModes(FSTARGET);

    if (fsModes.internal != FSMODE_NONE && !FS_HANDLER->isFullscreen(FSTARGET, std::nullopt, covering)) {
        FS_HANDLER->syncFullscreenTargets();
        return FS_HANDLER->getFullscreenModes(FSTARGET);
    }

    return fsModes;
}

bool CFullscreenController::hasFullscreen(const PHLMONITOR monitor, const std::optional<bool> covering) {
    if (!monitor)
        return false;

    PHLWORKSPACE activeWorkspace = monitor->getCurrentWorkspace();
    if (!activeWorkspace)
        return false;

    return hasFullscreen(activeWorkspace) && getFullscreenModes(activeWorkspace).internal == FSMODE_FULLSCREEN;
}
PHLWINDOW CFullscreenController::getFullscreenWindow(const PHLMONITOR monitor, const std::optional<bool> covering) {
    if (!monitor)
        return nullptr;

    PHLWORKSPACE activeWorkspace = monitor->getCurrentWorkspace();
    if (!activeWorkspace)
        return nullptr;

    const auto FS_WINDOW = getFullscreenWindow(activeWorkspace, covering);

    return getFullscreenModes(FS_WINDOW).internal == FSMODE_FULLSCREEN ? getFullscreenWindow(activeWorkspace, covering) : nullptr;
}

SFullscreenMode CFullscreenController::getFullscreenModes(const PHLMONITOR monitor, const std::optional<bool> covering) {
    if (!monitor)
        return {};

    PHLWORKSPACE activeWorkspace = monitor->getCurrentWorkspace();
    if (!activeWorkspace)
        return {};

    return getFullscreenModes(activeWorkspace);
}

std::string CFullscreenController::getFullscreenHandlerNameAsString(const PHLWINDOW window) {
    // every window floats, so the one handler a window can have is the default one
    return getFsHandler(window) ? "default" : "unknown";
}

void CFullscreenController::setFullscreenMode(const PHLWINDOW window, std::optional<eFullscreenMode> internal, std::optional<eFullscreenMode> client,
                                              std::optional<bool> layoutAware) {
    if (!window)
        return;

    const bool WANT_SYNC = window->m_ruleApplicator->syncFullscreen().valueOrDefault();

    bool       stateChanged = false;

    if (internal.has_value())
        internal = std::clamp(internal.value(), sc<eFullscreenMode>(0), FSMODE_FULLSCREEN);
    if (client.has_value())
        client = std::clamp(client.value(), sc<eFullscreenMode>(0), FSMODE_FULLSCREEN);

    eFullscreenMode targetInternalMode = internal.value_or(FSMODE_NONE);
    eFullscreenMode targetClientMode   = client.value_or(FSMODE_NONE);

    // Every window floats, so its fullscreen state is always held by the default handler and is never layout handled. A layout aware request (the
    // Lua dispatcher's default) is still applied as the move between handlers it once was: the old state is cleared first, then the new one set.
    const bool LAYOUT_AWARE = layoutAware.value_or(false);

    const auto FS_HANDLER = getFsHandler(window);
    if (!FS_HANDLER) {
        LOG(Log::ERR, "window {} doesn't have FS handler assinged. This should never happen", window->metadata().title());
        return;
    }

    const auto OLD_FS_MODES = FS_HANDLER->getFullscreenModes(window->windowTarget());

    // handles FSMODE_MAX case. If nothing to handle on that front, saves the provided old values
    const auto saveClientInternalValues = [&](const SFullscreenMode& OLD_FS_MODES) {
        if (client.value_or(FSMODE_NONE) == FSMODE_FULLSCREEN && OLD_FS_MODES.internal == FSMODE_MAXIMIZED)
            window->fullscreenPolicy().setRestoreClientMaximized(true);
        else if (client.value_or(FSMODE_MAXIMIZED) == FSMODE_NONE && window->fullscreenPolicy().restoreClientMaximized()) {
            targetClientMode = FSMODE_MAXIMIZED;
            window->fullscreenPolicy().setRestoreClientMaximized(false);
        } else {
            targetInternalMode = internal.value_or(OLD_FS_MODES.internal);
            targetClientMode   = client.value_or(OLD_FS_MODES.client);
        }
    };

    if (LAYOUT_AWARE) {
        stateChanged = true;

        saveClientInternalValues(OLD_FS_MODES);

        /* Clear the old state */

        if (WANT_SYNC) {
            setWindowFullscreenModeClient(window, FSMODE_NONE);
            setWindowFullscreenModeInternal(window, FSMODE_NONE, false);
        } else {
            if (OLD_FS_MODES.internal != FSMODE_NONE)
                setWindowFullscreenModeInternal(window, FSMODE_NONE, false);
            if (OLD_FS_MODES.client != FSMODE_NONE)
                setWindowFullscreenModeClient(window, FSMODE_NONE);
        }
    } else {
        if (OLD_FS_MODES.internal != internal.value_or(OLD_FS_MODES.internal) || OLD_FS_MODES.client != client.value_or(OLD_FS_MODES.client))
            stateChanged = true;

        saveClientInternalValues(OLD_FS_MODES);
    }

    if (WANT_SYNC) {

        if (targetInternalMode != targetClientMode)
            stateChanged = true;

        if (internal.has_value() && !client.has_value())
            targetClientMode = targetInternalMode;
        else
            targetInternalMode = targetClientMode;
    }

    /*
        Handling Pinned windows - allow_pin_fullscreen
    */
    const bool          WINDOW_IS_ALREADY_INTERNAL_FS_HANDLER_AGNOSTIC = OLD_FS_MODES.internal != FSMODE_NONE;
    const bool          HANDLE_PINNED_WINDOW                           = (window->m_state & Desktop::View::WINDOW_STATE_PINNED) || window->fullscreenPolicy().pinFullscreened();
    std::optional<bool> pinnedWindowRequetsInternalFS                  = std::nullopt;

    static auto         PALLOWPINFULLSCREEN = CConfigValue<Config::BOOL>("binds:allow_pin_fullscreen");
    if (*PALLOWPINFULLSCREEN && !window->fullscreenPolicy().pinFullscreened() && (window->m_state & Desktop::View::WINDOW_STATE_PINNED) &&
        !WINDOW_IS_ALREADY_INTERNAL_FS_HANDLER_AGNOSTIC)
        pinnedWindowRequetsInternalFS = true;
    if (*PALLOWPINFULLSCREEN && window->fullscreenPolicy().pinFullscreened() && WINDOW_IS_ALREADY_INTERNAL_FS_HANDLER_AGNOSTIC &&
        !(window->m_state & Desktop::View::WINDOW_STATE_PINNED) && targetInternalMode == FSMODE_NONE)
        pinnedWindowRequetsInternalFS = false;

    if (HANDLE_PINNED_WINDOW) {

        if (pinnedWindowRequetsInternalFS.value_or(false)) {
            window->m_state &= ~Desktop::View::WINDOW_STATE_PINNED;
            window->fullscreenPolicy().setPinFullscreened(true);
            window->stateTracker().scheduleUpdate();
        } else if (!pinnedWindowRequetsInternalFS.value_or(true)) {
            window->m_state |= Desktop::View::WINDOW_STATE_PINNED;
            window->fullscreenPolicy().setPinFullscreened(false);
            window->stateTracker().scheduleUpdate();
        } else if (!(*PALLOWPINFULLSCREEN)) {
            if (WANT_SYNC)
                stateChanged = false;
            else
                targetInternalMode = FSMODE_NONE;
        }
    }

    if (stateChanged) {
        setWindowFullscreenModeClient(window, targetClientMode);
        setWindowFullscreenModeInternal(window, targetInternalMode, LAYOUT_AWARE);
    }
    if (window->fullscreenPolicy().restoreClientMaximized() && getFullscreenModes(window).internal != FSMODE_FULLSCREEN)
        window->fullscreenPolicy().setRestoreClientMaximized(false);
}

void CFullscreenController::setWindowFullscreenModeInternal(const PHLWINDOW window, const eFullscreenMode mode, bool layoutAware) {

    if (!window || !validMapped(window) || !window->m_monitor || !window->m_workspace)
        return;

    const auto  WORKSPACE = window->m_workspace;
    const auto& SPACE     = WORKSPACE->space();
    const auto  ALGORITHM = SPACE ? SPACE->algorithm() : nullptr;
    if (!ALGORITHM)
        return;

    const auto            MONITOR = window->m_monitor.lock();

    const auto            WINDOW_FS_HANDLER        = getFsHandler(window);
    const SFullscreenMode WINDOW_FS_MODE           = getFullscreenModes(window);
    const bool            INTERNAL_FS_MODE_CHANGED = WINDOW_FS_MODE.internal != mode;

    if (!WINDOW_FS_HANDLER) {
        LOG(Log::ERR, "window {} doesn't have FS handler assinged. This should never happen", window->metadata().title());
        return;
    }

    if (WINDOW_FS_MODE.internal == FSMODE_NONE && mode != FSMODE_NONE)
        g_pHyprRenderer->damageWindow(window);

    // Only one window of a workspace is fullscreen: a request that is not layout aware ends the one covering it.
    if (hasFullscreen(WORKSPACE) && !isFullscreen(window) && !layoutAware)
        setFullscreenMode(Fullscreen::controller()->getFullscreenWindow(WORKSPACE, true), FSMODE_NONE);

    // Window/Workspace Rules, decorations, etc..
    if (!INTERNAL_FS_MODE_CHANGED) {
        window->m_ruleApplicator->propertiesChanged(Desktop::Rule::RULE_PROP_FULLSCREEN | Desktop::Rule::RULE_PROP_FULLSCREENSTATE_CLIENT |
                                                    Desktop::Rule::RULE_PROP_FULLSCREENSTATE_INTERNAL | Desktop::Rule::RULE_PROP_ON_WORKSPACE);
        window->presentation().refreshValues();
        g_layoutManager->recalculateMonitor(MONITOR);
        // Need to explicitly call as workspace may not be the currently focused one on the monitor (e.g. moving FS window between workspaces)
        WORKSPACE->space()->recalculate();
        return;
    }

    // Internal mode must be set by the handlers, not set here because last FS mode should be made available
    WINDOW_FS_HANDLER->requestFullscreen({.target = window->windowTarget(), .currentMode = WINDOW_FS_MODE.internal, .mode = mode});

    if (mode == FSMODE_NONE)
        ALGORITHM->recenter(window->layoutTarget());

    SPACE->recalculate();

    IPC::Socket2::sock()->postEvent({.event = "fullscreen", .data = std::to_string(sc<int>(mode) != FSMODE_NONE)});
    Event::bus()->m_events.window.fullscreen.emit(window);

    window->m_ruleApplicator->propertiesChanged(Desktop::Rule::RULE_PROP_FULLSCREEN | Desktop::Rule::RULE_PROP_FULLSCREENSTATE_CLIENT |
                                                Desktop::Rule::RULE_PROP_FULLSCREENSTATE_INTERNAL | Desktop::Rule::RULE_PROP_ON_WORKSPACE);
    window->presentation().refreshValues();
    g_layoutManager->recalculateMonitor(MONITOR);
    WORKSPACE->space()->recalculate();

    window->sendWindowSize(true);

    // recheck the work area again because visibility checks report 1 window on fs / maximize as tiled + visible
    // because the windows below fs are not visible obviously but because we update fullscreen fade which sets that
    // state later, it does it wrong
    WORKSPACE->updateWindows();
    WORKSPACE->space()->recalculate();
    WORKSPACE->forceReportSizesToWindows();

    g_pInputManager->recheckIdleInhibitorStatus();
}

void CFullscreenController::setWindowFullscreenModeClient(const PHLWINDOW window, const eFullscreenMode mode) {
    if (!window)
        return;

    const auto FS_HANDLER = getFsHandler(window);
    if (!FS_HANDLER) {
        LOG(Log::ERR, "window {} doesn't have FS handler assinged. This should never happen", window->metadata().title());
        return;
    }

    FS_HANDLER->setTargetFullscreenModeClient(window->windowTarget(), mode);

    window->backend().setFullscreen(mode == FSMODE_FULLSCREEN);
}

WP<IFullscreenHandler> CFullscreenController::getFsHandler(const PHLWINDOW window) const {
    if (!window)
        return nullptr;

    return getFsHandlerForWorkspace(window->m_workspace);
}

WP<IFullscreenHandler> CFullscreenController::getFsHandlerForWorkspace(const PHLWORKSPACE workspace) const {
    if (!workspace || !workspace->space())
        return nullptr;

    const auto ALGO = workspace->space()->algorithm();
    if (!ALGO || !ALGO->floatingAlgo())
        return nullptr;

    const auto FS_HANDLER = ALGO->floatingAlgo()->getFSHandler();
    if (!FS_HANDLER)
        LOG(Log::ERR, "workspace {} doesn't have FS handlers assinged. This should never happen", workspace->addressableName());

    return FS_HANDLER;
}
