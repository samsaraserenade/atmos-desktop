#include "ModeAlgorithm.hpp"

#include "../space/Space.hpp"
#include "Algorithm.hpp"
#include "../../output/Monitor.hpp"
#include "../../desktop/view/window/Window.hpp"
#include "../../managers/fullscreen/handler/FullscreenHandler.hpp"

using namespace Layout;

IModeAlgorithm::IModeAlgorithm() : m_defaultFullscreenHandler(makeUnique<Fullscreen::IFullscreenHandler>(this)) {}

WP<Fullscreen::IFullscreenHandler> IModeAlgorithm::getFSHandler() {
    return m_defaultFullscreenHandler;
}
