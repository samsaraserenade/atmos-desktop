#pragma once

#include "../target/Target.hpp"
#include "../../managers/input/InputManager.hpp"
#include "../../helpers/signal/Signal.hpp"

#include <optional>
#include <string_view>
#include <vector>

namespace Layout {
    enum eRectCorner : uint8_t;
}

namespace Layout::Supplementary {

    std::string_view cursorForResizeEdge(Layout::eRectCorner edge);

    // DragStateController contains logic to begin and end a drag, which shouldn't be part of the layout's job. It's stuff like
    // remembering sizes, checking deltas, etc.
    class CDragStateController {
      public:
        CDragStateController()  = default;
        ~CDragStateController() = default;

        // Atmos: windows whose edges move with the one in hand, each by its own edge (src/atmos/drag.cpp: the gap between
        // neighbours pulled). Said right after dragBegin; until it ends, none goes past the size any of them can take.
        struct SAlong {
            WP<ITarget>         target;
            Layout::eRectCorner edge;
            CBox                from = {};
        };
        void           along(std::vector<SAlong> with);
        // Atmos: whether `window` is being resized now, in hand or along.
        bool           resizing(const PHLWINDOW& window) const;

        void           dragBegin(SP<ITarget> target, eMouseBindMode mode, std::optional<Layout::eRectCorner> forcedEdge = std::nullopt, bool exclusiveDeviceGrab = false);
        bool           dragEnd();

        void           mouseMove(const Vector2D& mousePos);
        void           frame(); // Atmos: a screen is about to draw: the resize in hand, to where the pointer is now

        // Atmos: how far into its window an app's picture belongs while the app is still drawing an older size: against the
        // edges that stay put, so it doesn't shake as the left or top edge is dragged.
        Vector2D       pictureOffset(const PHLWINDOW& window);
        eMouseBindMode mode() const;
        bool           wasDraggingWindow() const;
        bool           dragThresholdReached() const;
        void           resetDragThresholdReached();
        bool           exclusiveDeviceGrab() const;

        /*
            Called to try to pick up window for dragging.
            Updates drag related variables and un-fullscreens the window if threshold reached.
            Return true to reject
        */
        bool        updateDragWindow();

        SP<ITarget> target() const;

        struct {
            CSignalT<> began; // Atmos: a drag taken up (src/atmos/drag.cpp)
            CSignalT<> motion;
            CSignalT<> ended;
        } m_events;

      private:
        void                               dragTo(const Vector2D& mousePos);

        WP<ITarget>                        m_target;
        std::optional<Vector2D>            m_resizeTo;
        struct SResized {
            PHLWINDOWREF        window;
            Layout::eRectCorner corner;
        };
        std::vector<SResized>              m_resized; // the windows last resized, until their apps have caught up
        std::vector<SAlong>                m_along;
        Vector2D                           m_alongLeast, m_alongMost; // how far the pointer can take them, from where it began

        eMouseBindMode                     m_dragMode             = MBIND_INVALID;
        bool                               m_wasDraggingWindow    = false;
        bool                               m_dragThresholdReached = false;
        bool                               m_exclusiveDeviceGrab  = false;

        Vector2D                           m_dragHotspot;
        Vector2D                           m_beginDragXY;
        Vector2D                           m_beginDragUntransformedXY;
        Vector2D                           m_lastDragXY;
        Vector2D                           m_beginDragPositionXY;
        Vector2D                           m_beginDragSizeXY;
        Layout::eRectCorner                m_grabbedCorner = sc<Layout::eRectCorner>(0) /* CORNER_NONE */;
        std::optional<Layout::eRectCorner> m_forcedGrabbedCorner;
    };
};
