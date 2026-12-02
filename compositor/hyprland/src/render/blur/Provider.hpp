#pragma once

#include "../../desktop/DesktopTypes.hpp"
#include "../../helpers/math/Math.hpp"
#include "../Framebuffer.hpp"
#include "../WindowRenderPresentation.hpp"

#include <optional>

namespace Render {
    class CRenderContext;
    struct SBlurShape {
        CBox  box;
        float radius        = 0.F;
        float roundingPower = 2.F;
    };

    struct SBlurContext {
        std::optional<CBox>               patternBox;
        PHLWINDOWREF                      owner;
        std::optional<SBlurShape>         shape;
        Render::SWindowRenderPresentation workspacePresentation;
    };

    // "Jaki kurwa provident????"
    class IBlurProvider {
      public:
        virtual ~IBlurProvider() = default;

        virtual void             expandDamage(CRegion& damage, float multiplier = 1.F) const                                                                         = 0;
        virtual SP<IFramebuffer> blur(CRenderContext& ctx, SP<IFramebuffer> source, float strength, const CRegion& originalDamage, const SBlurContext& context = {}) = 0;

      protected:
        IBlurProvider() = default;
    };
};
