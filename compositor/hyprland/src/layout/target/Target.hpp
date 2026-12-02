#pragma once

#include "../../helpers/math/Math.hpp"
#include "../../helpers/memory/Memory.hpp"
#include "../../workspace/HLWorkspace.hpp"

#include <expected>
#include <cstdint>

namespace Layout {
    enum eGeometryFailure : uint8_t {
        GEOMETRY_NO_DESIRED      = 0,
        GEOMETRY_INVALID_DESIRED = 1,
    };

    enum eTargetUpdateFlags : uint8_t {
        TARGET_UPDATE_NONE                = 0,
        TARGET_UPDATE_NO_CLIENT_CONFIGURE = 1 << 0,
    };

    class CSpace;

    struct SGeometryRequested {
        Vector2D                size;
        std::optional<Vector2D> pos;
    };

    struct STargetBox {
        CBox logicalBox;
        CBox visualBox;
    };

    class ITarget {
      public:
        virtual ~ITarget() = default;

        // position is within its space
        virtual void                                                setPositionGlobal(const STargetBox& box, uint8_t flags = TARGET_UPDATE_NONE);
        void                                                        setPositionGlobal(const CBox& box, uint8_t flags = TARGET_UPDATE_NONE);
        virtual CBox                                                position() const;
        virtual void                                                assignToSpace(const SP<CSpace>& space, std::optional<Vector2D> focalPoint = std::nullopt);
        virtual SP<CSpace>                                          space() const;
        virtual PHLWORKSPACE                                        workspace() const;
        virtual PHLWINDOW                                           window() const = 0;
        virtual void                                                recalc();

        virtual void                                                rememberFloatingSize(const Vector2D& size);
        virtual Vector2D                                            lastFloatingSize() const;

        virtual void                                                swap(SP<ITarget> b);

        virtual std::expected<SGeometryRequested, eGeometryFailure> desiredGeometry()  = 0;
        virtual std::optional<Vector2D>                             minSize()          = 0;
        virtual std::optional<Vector2D>                             maxSize()          = 0;
        virtual void                                                damageEntire()     = 0;
        virtual void                                                warpPositionSize() = 0;
        virtual void                                                onUpdateSpace()    = 0;

      protected:
        ITarget() = default;

        STargetBox  m_box;
        SP<CSpace>  m_space;
        WP<ITarget> m_self;
        Vector2D    m_floatingSize;
    };
};
