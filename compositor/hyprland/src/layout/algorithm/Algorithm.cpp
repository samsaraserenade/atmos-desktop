#include "Algorithm.hpp"

#include "FloatingAlgorithm.hpp"
#include "../target/WindowTarget.hpp"
#include "../space/Space.hpp"
#include "../../desktop/view/window/Window.hpp"
#include "../../desktop/history/WindowHistoryTracker.hpp"

#include "../../debug/log/Logger.hpp"

using namespace Layout;

SP<CAlgorithm> CAlgorithm::create(UP<IFloatingAlgorithm>&& floating, SP<CSpace> space) {
    auto algo                  = SP<CAlgorithm>(new CAlgorithm(std::move(floating), space));
    algo->m_self               = algo;
    algo->m_floating->m_parent = algo;
    return algo;
}

CAlgorithm::CAlgorithm(UP<IFloatingAlgorithm>&& floating, SP<CSpace> space) : m_floating(std::move(floating)), m_space(space) {
    ;
}

void CAlgorithm::addTarget(SP<ITarget> target) {
    m_floatingTargets.emplace_back(target);
    m_floating->newTarget(target);
}

void CAlgorithm::removeTarget(SP<ITarget> target) {
    if (!std::ranges::contains(m_floatingTargets, target)) {
        LOG(Log::ERR, "BUG THIS: CAlgorithm::removeTarget, but not found");
        return;
    }

    std::erase(m_floatingTargets, target);
    m_floating->removeTarget(target);
}

void CAlgorithm::moveTarget(SP<ITarget> target, std::optional<Vector2D> focalPoint) {
    m_floatingTargets.emplace_back(target);
    m_floating->movedTarget(target, focalPoint);
}

SP<CSpace> CAlgorithm::space() const {
    return m_space.lock();
}

void CAlgorithm::recalculate() {
    m_floating->recalculate();
}

void CAlgorithm::recenter(SP<ITarget> t) {
    m_floating->recenter(t);
}

void CAlgorithm::resizeTarget(const Vector2D& Δ, SP<ITarget> target, eRectCorner corner) {
    m_floating->resizeTarget(Δ, target, corner);
}

void CAlgorithm::moveTarget(const Vector2D& Δ, SP<ITarget> target) {
    m_floating->moveTarget(Δ, target);
}

void CAlgorithm::swapTargets(SP<ITarget> a, SP<ITarget> b) {
    auto ia = std::ranges::find(m_floatingTargets, a);
    auto ib = std::ranges::find(m_floatingTargets, b);

    if (ia != std::ranges::end(m_floatingTargets) && ib != std::ranges::end(m_floatingTargets))
        std::iter_swap(ia, ib);
    else if (ia != std::ranges::end(m_floatingTargets))
        *ia = b;
    else if (ib != std::ranges::end(m_floatingTargets))
        *ib = a;

    m_floating->swapTargets(a, b);
}

void CAlgorithm::moveTargetInDirection(SP<ITarget> t, Math::eDirection dir, bool silent) {
    m_floating->moveTargetInDirection(t, dir, silent);
}

const UP<IFloatingAlgorithm>& CAlgorithm::floatingAlgo() const {
    return m_floating;
}

SP<ITarget> CAlgorithm::getNextCandidate(SP<ITarget> old) {
    // use window history to determine best target
    for (const auto& w : Desktop::History::windowTracker()->fullHistory() | std::views::reverse) {
        if (!w->m_workspace || w->m_workspace->space() != m_space || !w->layoutTarget() || !w->layoutTarget()->space())
            continue;

        // Atmos: never a pinned window, its launcher waiting below the screen (typing went nowhere as a window closed).
        if (w->m_state & Desktop::View::WINDOW_STATE_PINNED)
            continue;

        return w->layoutTarget();
    }

    // no history, fall back: try to focus anything
    if (!m_floatingTargets.empty())
        return m_floatingTargets.back().lock();

    // god damn it, maybe empty?
    return nullptr;
}

void CAlgorithm::setTargetGeom(const CBox& box, SP<ITarget> target) {
    if (!std::ranges::contains(m_floatingTargets, target))
        return;

    m_floating->setTargetGeom(box, target);
}
