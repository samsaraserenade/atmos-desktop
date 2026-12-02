#include "Target.hpp"
#include "../space/Space.hpp"
#include "../../debug/log/Logger.hpp"

#include <hyprutils/utils/ScopeGuard.hpp>

using namespace Layout;
using namespace Hyprutils::Utils;

void ITarget::setPositionGlobal(const STargetBox& box, uint8_t) {
    m_box = box;
    m_box.logicalBox.round();
    m_box.visualBox.round();
}

void ITarget::setPositionGlobal(const CBox& box, uint8_t flags) {
    setPositionGlobal({.logicalBox = box}, flags);
}

void ITarget::assignToSpace(const SP<CSpace>& space, std::optional<Vector2D> focalPoint) {
    if (m_space == space)
        return;

    const bool HAD_SPACE = !!m_space;

    if (m_space)
        m_space->remove(m_self.lock());

    m_space = space;

    if (space && HAD_SPACE)
        space->move(m_self.lock(), focalPoint);
    else if (space)
        space->add(m_self.lock());

    if (!space)
        LOG(Log::WARN, "ITarget: assignToSpace with a null space?");

    onUpdateSpace();
}

SP<CSpace> ITarget::space() const {
    return m_space;
}

PHLWORKSPACE ITarget::workspace() const {
    if (!m_space)
        return nullptr;

    return m_space->workspace();
}

CBox ITarget::position() const {
    return m_box.logicalBox;
}

void ITarget::rememberFloatingSize(const Vector2D& size) {
    m_floatingSize = size;
}

Vector2D ITarget::lastFloatingSize() const {
    return m_floatingSize;
}

void ITarget::recalc() {
    setPositionGlobal(m_box);
}

void ITarget::swap(SP<ITarget> b) {
    // Keep workspaces alive during a swap: moving one window will unref the ws

    // NOLINTNEXTLINE
    const auto PWS1 = workspace();
    // NOLINTNEXTLINE
    const auto  PWS2 = b->workspace();

    CScopeGuard x([&] {
        // update the spaces
        b->onUpdateSpace();
        onUpdateSpace();
    });

    if (b->space() == m_space) {
        // simplest
        m_space->swap(m_self.lock(), b);
        m_space->recalculate();
        return;
    }

    // spaces differ
    if (m_space)
        m_space->swap(m_self.lock(), b);
    if (b->space())
        b->space()->swap(b, m_self.lock());

    std::swap(m_space, b->m_space);

    // recalc both
    if (m_space)
        m_space->recalculate();
    if (b->space())
        b->space()->recalculate();
}
