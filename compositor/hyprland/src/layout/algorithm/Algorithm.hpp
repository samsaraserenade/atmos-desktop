#pragma once

#include "../../helpers/math/Math.hpp"
#include "../../helpers/math/Direction.hpp"
#include "../../helpers/memory/Memory.hpp"

#include "../LayoutManager.hpp"
#include "../space/Space.hpp"

#include <optional>

namespace Layout {
    class ITarget;
    class IFloatingAlgorithm;
    class CSpace;

    // Atmos: every window floats, so a space has one algorithm, the floating one.
    class CAlgorithm {
      public:
        static SP<CAlgorithm> create(UP<IFloatingAlgorithm>&& floating, SP<CSpace> space);
        ~CAlgorithm() = default;

        void                          addTarget(SP<ITarget> target);
        void                          moveTarget(SP<ITarget> target, std::optional<Vector2D> focalPoint = std::nullopt);
        void                          removeTarget(SP<ITarget> target);

        void                          swapTargets(SP<ITarget> a, SP<ITarget> b);
        void                          moveTargetInDirection(SP<ITarget> t, Math::eDirection dir, bool silent);

        SP<ITarget>                   getNextCandidate(SP<ITarget> old);

        void                          recalculate();
        void                          recenter(SP<ITarget> t);

        void                          resizeTarget(const Vector2D& Δ, SP<ITarget> target, eRectCorner corner = CORNER_NONE);
        void                          moveTarget(const Vector2D& Δ, SP<ITarget> target);

        void                          setTargetGeom(const CBox& box, SP<ITarget> target);

        const UP<IFloatingAlgorithm>& floatingAlgo() const;

        SP<CSpace>                    space() const;

      private:
        CAlgorithm(UP<IFloatingAlgorithm>&& floating, SP<CSpace> space);

        UP<IFloatingAlgorithm>   m_floating;
        WP<CSpace>               m_space;
        WP<CAlgorithm>           m_self;

        std::vector<WP<ITarget>> m_floatingTargets;
    };
}
