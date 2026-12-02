#include "WindowSwallowController.hpp"

#include "Window.hpp"
#include "WindowMetadata.hpp"
#include "../../history/WindowHistoryTracker.hpp"
#include "../../state/FocusState.hpp"
#include "../../state/WindowState.hpp"
#include "../../../config/ConfigValue.hpp"
#include "../../../helpers/MiscFunctions.hpp"
#include "../../../layout/LayoutManager.hpp"
#include "../../../layout/space/Space.hpp"
#include "../../../layout/target/WindowTarget.hpp"

#include <algorithm>
#include <ranges>
#include <re2/re2.h>

using namespace Desktop;
using namespace Desktop::View;

struct CWindowSwallowController::SRelation {
    enum eState : uint8_t {
        STATE_PENDING,
        STATE_ACTIVE,
        STATE_REVEALED,
    };

    PHLWINDOWREF swallower;
    PHLWINDOWREF swallowee;
    eState       state = STATE_PENDING;
};

CWindowSwallowController::CWindowSwallowController(CWindow& window) : m_window(window) {
    ;
}

PHLWINDOW CWindowSwallowController::findCandidate() const {
    static auto PSWALLOWREGEX   = CConfigValue<std::string>("misc:swallow_regex");
    static auto PSWALLOWEXREGEX = CConfigValue<std::string>("misc:swallow_exception_regex");
    static auto PSWALLOW        = CConfigValue<Config::INTEGER>("misc:enable_swallow");

    if (!*PSWALLOW || std::string{*PSWALLOWREGEX} == STRVAL_EMPTY || (*PSWALLOWREGEX).empty())
        return nullptr;

    std::vector<PHLWINDOW> candidates;
    pid_t                  currentPid = m_window.backend().pid();

    for (size_t i = 0; i < 25; ++i) {
        currentPid = getPPIDof(currentPid);

        if (!currentPid)
            break;

        for (const auto& w : Desktop::windowState()->windows()) {
            if (!w->mapped() || !w->acceptsInput())
                continue;

            if (w->backend().pid() == currentPid)
                candidates.push_back(w);
        }
    }

    if (!(*PSWALLOWREGEX).empty())
        std::erase_if(candidates, [&](const auto& other) { return !RE2::FullMatch(other->metadata().appID(), *PSWALLOWREGEX); });

    if (candidates.empty())
        return nullptr;

    if (!(*PSWALLOWEXREGEX).empty())
        std::erase_if(candidates, [&](const auto& other) { return RE2::FullMatch(other->metadata().title(), *PSWALLOWEXREGEX); });

    if (candidates.empty())
        return nullptr;

    if (candidates.size() == 1)
        return candidates.front();

    for (const auto& w : Desktop::History::windowTracker()->fullHistory() | std::views::reverse) {
        if (w && std::ranges::find(candidates, w.lock()) != candidates.end())
            return w.lock();
    }

    return candidates.front();
}

void CWindowSwallowController::reserveCandidate() {
    if (m_outgoingRelation)
        return;

    const auto SWALLOWEE = findCandidate();
    if (!SWALLOWEE || SWALLOWEE->swallowing().m_incomingRelation)
        return;

    const auto RELATION                        = makeShared<SRelation>();
    RELATION->swallower                        = m_window.m_self;
    RELATION->swallowee                        = SWALLOWEE;
    m_outgoingRelation                         = RELATION;
    SWALLOWEE->swallowing().m_incomingRelation = RELATION;
}

bool CWindowSwallowController::activateStandalone(const SP<SRelation>& relation) {
    const auto SWALLOWER = relation->swallower.lock();
    const auto SWALLOWEE = relation->swallowee.lock();
    if (!SWALLOWER || !SWALLOWEE)
        return false;

    if (!SWALLOWER->windowTarget()->space())
        g_layoutManager->newTarget(SWALLOWER->windowTarget(), SWALLOWER->m_workspace->space());

    if (SWALLOWEE->windowTarget()->space())
        g_layoutManager->removeTarget(SWALLOWEE->windowTarget());

    SWALLOWEE->setHidden(true);
    relation->state = SRelation::STATE_ACTIVE;
    return true;
}

bool CWindowSwallowController::activate() {
    const auto RELATION = m_outgoingRelation;
    if (!RELATION || RELATION->swallower != m_window.m_self || RELATION->state != SRelation::STATE_PENDING)
        return false;

    const bool ACTIVATED = activateStandalone(RELATION);
    if (!ACTIVATED)
        clear(RELATION);

    return ACTIVATED;
}

bool CWindowSwallowController::toggleStandalone(const SP<SRelation>& relation) {
    const auto SWALLOWER = relation->swallower.lock();
    const auto SWALLOWEE = relation->swallowee.lock();
    if (!SWALLOWER || !SWALLOWEE)
        return false;

    if (relation->state == SRelation::STATE_ACTIVE) {
        SWALLOWEE->moveToWorkspace(SWALLOWER->m_workspace);
        SWALLOWEE->m_monitor = SWALLOWER->m_monitor;
        SWALLOWEE->setHidden(false);
        if (!SWALLOWEE->windowTarget()->space())
            g_layoutManager->newTarget(SWALLOWEE->windowTarget(), SWALLOWER->m_workspace->space());
        relation->state = SRelation::STATE_REVEALED;
        return true;
    }

    const bool WAS_FOCUSED = Desktop::focusState()->window() == SWALLOWEE;

    if (SWALLOWEE->windowTarget()->space())
        g_layoutManager->removeTarget(SWALLOWEE->windowTarget());
    SWALLOWEE->setHidden(true);
    relation->state = SRelation::STATE_ACTIVE;
    if (WAS_FOCUSED)
        Desktop::focusState()->fullWindowFocus(SWALLOWER, FOCUS_REASON_KEYBIND);
    return true;
}

void CWindowSwallowController::toggle() {
    const auto RELATION = m_outgoingRelation ? m_outgoingRelation : m_incomingRelation;
    if (!RELATION || RELATION->state == SRelation::STATE_PENDING)
        return;

    if (!toggleStandalone(RELATION))
        clear(RELATION);
}

void CWindowSwallowController::moveToWorkspace(PHLWORKSPACE workspace) {
    const auto RELATION = m_outgoingRelation;
    if (!RELATION || RELATION->swallower != m_window.m_self || RELATION->state != SRelation::STATE_ACTIVE)
        return;

    const auto SWALLOWEE = RELATION->swallowee.lock();
    if (!SWALLOWEE || SWALLOWEE->m_workspace == workspace)
        return;

    SWALLOWEE->moveToWorkspace(workspace);
    SWALLOWEE->m_monitor = m_window.m_monitor;
}

PHLWINDOW CWindowSwallowController::restoreAfterSwallower(const SP<SRelation>& relation) {
    const auto SWALLOWER = relation->swallower.lock();
    const auto SWALLOWEE = relation->swallowee.lock();
    if (!SWALLOWEE || !SWALLOWEE->mapped())
        return nullptr;

    SWALLOWEE->setHidden(false);
    if (!SWALLOWEE->windowTarget()->space()) {
        const auto WORKSPACE = SWALLOWER && SWALLOWER->m_workspace ? SWALLOWER->m_workspace : SWALLOWEE->m_workspace;
        if (WORKSPACE)
            g_layoutManager->newTarget(SWALLOWEE->windowTarget(), WORKSPACE->space());
    }

    return SWALLOWEE;
}

void CWindowSwallowController::clear(const SP<SRelation>& relation) {
    if (!relation)
        return;

    const auto SWALLOWER = relation->swallower.lock();
    const auto SWALLOWEE = relation->swallowee.lock();
    if (SWALLOWER && SWALLOWER->swallowing().m_outgoingRelation == relation)
        SWALLOWER->swallowing().m_outgoingRelation.reset();
    if (SWALLOWEE && SWALLOWEE->swallowing().m_incomingRelation == relation)
        SWALLOWEE->swallowing().m_incomingRelation.reset();
    if (m_outgoingRelation == relation)
        m_outgoingRelation.reset();
    if (m_incomingRelation == relation)
        m_incomingRelation.reset();
}

PHLWINDOW CWindowSwallowController::onUnmap() {
    const auto OUTGOING = m_outgoingRelation;
    const auto INCOMING = m_incomingRelation;
    if (!OUTGOING && !INCOMING)
        return nullptr;

    PHLWINDOW restored;

    if (INCOMING)
        clear(INCOMING);

    if (OUTGOING && OUTGOING != INCOMING) {
        if (OUTGOING->state != SRelation::STATE_PENDING)
            restored = restoreAfterSwallower(OUTGOING);
        clear(OUTGOING);
    }

    return restored;
}

void CWindowSwallowController::onDestroy() {
    onUnmap();
}

PHLWINDOW CWindowSwallowController::swallowee() const {
    if (!m_outgoingRelation || m_outgoingRelation->swallower != m_window.m_self)
        return nullptr;

    return m_outgoingRelation->swallowee.lock();
}
