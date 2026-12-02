#include "MoveGesture.hpp"

#include "../../../../desktop/state/FocusState.hpp"
#include "../../../../desktop/view/window/Window.hpp"
#include "../../../../layout/LayoutManager.hpp"

void CMoveTrackpadGesture::begin(const ITrackpadGesture::STrackpadGestureBegin& e) {
    ITrackpadGesture::begin(e);

    m_window = Desktop::focusState()->window();
}

void CMoveTrackpadGesture::update(const ITrackpadGesture::STrackpadGestureUpdate& e) {
    if (!m_window)
        return;

    const auto DELTA = e.swipe ? e.swipe->delta : e.pinch->delta;

    g_layoutManager->moveTarget(DELTA, m_window->layoutTarget());
    m_window->finishAnimation();
}

void CMoveTrackpadGesture::end(const ITrackpadGesture::STrackpadGestureEnd& e) {
    // every window floats: it was moved as the fingers went
    ;
}
