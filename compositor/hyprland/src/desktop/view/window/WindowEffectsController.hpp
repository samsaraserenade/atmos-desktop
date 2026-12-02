#pragma once

#include "../../../render/transformer/Transformer.hpp"

namespace Render {
    class CWindowTransformerList;
}

namespace Desktop::View {
    class CWindowEffectsController {
      public:
        CWindowEffectsController();
        ~CWindowEffectsController();

        CWindowEffectsController(const CWindowEffectsController&)                            = delete;
        CWindowEffectsController(CWindowEffectsController&&)                                 = delete;
        CWindowEffectsController&                 operator=(const CWindowEffectsController&) = delete;
        CWindowEffectsController&                 operator=(CWindowEffectsController&&)      = delete;

        bool                                      hasActiveTransformers() const;
        bool                                      blocksDirectScanout() const;
        CBox                                      transformedExtents(const CBox& currentBox) const;
        CBox                                      transformBoxForDamage(const CBox& currentBox) const;
        void                                      preWindowRender(Render::CRenderContext& ctx, CSurfacePassElement::SRenderData* renderData) const;
        const UP<Render::CWindowTransformerList>& transformers() const;

      private:
        UP<Render::CWindowTransformerList> m_transformers;
    };
}
