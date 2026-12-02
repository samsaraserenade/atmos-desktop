#pragma once

#include "../../DesktopTypes.hpp"

namespace Desktop::View {
    class CWindow;

    class CWindowSwallowController {
      public:
        explicit CWindowSwallowController(CWindow& window);

        void      reserveCandidate();
        bool      activate();
        void      toggle();
        void      moveToWorkspace(PHLWORKSPACE workspace);
        PHLWINDOW onUnmap();
        void      onDestroy();

        PHLWINDOW swallowee() const;

      private:
        struct SRelation;

        PHLWINDOW     findCandidate() const;
        bool          activateStandalone(const SP<SRelation>& relation);
        bool          toggleStandalone(const SP<SRelation>& relation);
        PHLWINDOW     restoreAfterSwallower(const SP<SRelation>& relation);
        void          clear(const SP<SRelation>& relation);

        CWindow&      m_window;
        SP<SRelation> m_outgoingRelation;
        SP<SRelation> m_incomingRelation;
    };
}
