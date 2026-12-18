// The glass's border: see liquid.hpp. It was Liquid glass (11 Nov), a lens that bent what's around the window in at
// its edge; 15 Nov: "remove the liquid glass effect but keep the larger border it adds on the windows". Nothing is
// bent or split into colours now: each pixel is its own place behind the window, clear at the edge and the blur
// further in, with the light along the edge as it was.
#include "liquid.hpp"

#include "program.hpp"

#include "../output/Monitor.hpp"
#include "../render/OpenGL.hpp"
#include "../render/Renderer.hpp"
#include "../render/Texture.hpp"

#include <algorithm>

using namespace AtmosBars;
using namespace Render;

namespace {
    // In the framebuffer's pixels, as glass.cpp's boxes are (its blits use them as they are).
    constexpr const char* FRAGMENT = R"(#version 300 es
precision highp float;
uniform sampler2D sharp;    // the frame so far: what's behind the window, and around it
uniform sampler2D blurred;  // its blur, kept to the window (glass.cpp)
uniform vec2  size;         // the framebuffer's
uniform vec4  box;          // the window's: x, y, w, h
uniform float radius;       // its corners
uniform float band;         // how far in from the edge the border reaches
uniform float rim;          // the light along the edge
out vec4 colour;

float edge(vec2 p, vec2 half_, float r) {
    vec2 q = abs(p) - half_ + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec4 at(sampler2D tex, vec2 px) {
    return texture(tex, clamp(px / size, 0.5 / size, 1.0 - 0.5 / size));
}

void main() {
    vec2  px    = gl_FragCoord.xy;
    vec2  half_ = box.zw * 0.5;
    vec2  p     = px - (box.xy + half_);
    float r     = min(radius, min(half_.x, half_.y));
    float d     = edge(p, half_, r);   // < 0 inside
    if (-d >= band || d > 0.0) {
        colour = at(blurred, px);
        return;
    }
    // Outward, square to the edge (which way the edge faces, for its light).
    vec2 n = normalize(vec2(edge(p + vec2(0.5, 0.0), half_, r) - edge(p - vec2(0.5, 0.0), half_, r),
                            edge(p + vec2(0.0, 0.5), half_, r) - edge(p - vec2(0.0, 0.5), half_, r)) + 1e-6);
    float t = 1.0 + d / band;               // 1 at the edge, 0 where the border ends
    float k = t * t * (3.0 - 2.0 * t);
    // The blur all the way to the edge (17 Dec: "remove the glass border like clear at the edge effect, keep the
    // thicker border"): no clearing toward it any more, the band's light alone making the border.
    vec3  c = at(blurred, px).rgb;
    // Light catching the edge: a fine line, brighter where it faces up and to the left, and a little under it.
    float line   = smoothstep(1.6, 0.0, -d);
    float facing = 0.55 + 0.45 * dot(n, normalize(vec2(-0.45, -0.9)));
    c += rim * (line * 0.9 + 0.18 * k * k) * facing;
    colour = vec4(c, 1.0);
}
)";

    struct {
        GLuint program = 0;
        GLuint vao     = 0;
        bool   failed  = false; // once: a driver that won't build it isn't asked every frame
        GLint  sharp = -1, blurred = -1, size = -1, box = -1, radius = -1, band = -1, rim = -1;
    } g_lens;

    bool ready() {
        if (g_lens.program)
            return true;
        if (g_lens.failed)
            return false;
        g_lens.failed = true;
        const GLuint program = Program::build("the glass border", FRAGMENT);
        if (!program)
            return false;
        g_lens.program = program;
        g_lens.sharp   = glGetUniformLocation(program, "sharp");
        g_lens.blurred = glGetUniformLocation(program, "blurred");
        g_lens.size    = glGetUniformLocation(program, "size");
        g_lens.box     = glGetUniformLocation(program, "box");
        g_lens.radius  = glGetUniformLocation(program, "radius");
        g_lens.band    = glGetUniformLocation(program, "band");
        g_lens.rim     = glGetUniformLocation(program, "rim");
        glGenVertexArrays(1, &g_lens.vao);
        g_lens.failed = false;
        return true;
    }
}

Liquid::SReach Liquid::reach(double scale) {
    return {.band = 34.0 * std::clamp(scale, 0.5, 4.0)};
}

SP<IFramebuffer> Liquid::lens(CRenderContext& ctx, GL::CGLFramebuffer& sharp, const SP<IFramebuffer>& blurred, const CBox& box, double radius, const CBox& region,
                              const SReach& reach, const PHLMONITOR& monitor) {
    if (!blurred || !monitor || reach.band < 4 || box.w < 8 || box.h < 8 || region.w < 1 || region.h < 1 || !ready())
        return nullptr;
    // A work buffer as Hyprland's blur takes one (the frame's format).
    const auto out   = g_pHyprRenderer->getWorkBuffer(ctx);
    auto*      glOut = out ? dynamic_cast<GL::CGLFramebuffer*>(out.get()) : nullptr;
    const auto from  = sharp.getTexture();
    const auto blur  = blurred->getTexture();
    if (!glOut || !from || !blur || !from->m_texID || !blur->m_texID || out->m_size.x < 1 || out->m_size.y < 1)
        return nullptr;

    // Everything of GL's this changes, as it was: Hyprland keeps its own note of some of it.
    GLint program = 0, draw = 0, read = 0, vao = 0, active = 0, tex0 = 0, tex1 = 0;
    GLint viewport[4] = {};
    glGetIntegerv(GL_CURRENT_PROGRAM, &program);
    glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &draw);
    glGetIntegerv(GL_READ_FRAMEBUFFER_BINDING, &read);
    glGetIntegerv(GL_VERTEX_ARRAY_BINDING, &vao);
    glGetIntegerv(GL_VIEWPORT, viewport);
    glGetIntegerv(GL_ACTIVE_TEXTURE, &active);
    glActiveTexture(GL_TEXTURE0);
    glGetIntegerv(GL_TEXTURE_BINDING_2D, &tex0);
    glActiveTexture(GL_TEXTURE1);
    glGetIntegerv(GL_TEXTURE_BINDING_2D, &tex1);
    const bool blend = glIsEnabled(GL_BLEND);
    // Errors before ours, cleared (a few at most), so ours are ours.
    for (int i = 0; i < 16 && glGetError() != GL_NO_ERROR; ++i) {
    }

    glBindFramebuffer(GL_FRAMEBUFFER, glOut->getFBID());
    glViewport(0, 0, (GLsizei)out->m_size.x, (GLsizei)out->m_size.y);
    GL::g_pHyprOpenGL->scissor(ctx, region, false);
    GL::g_pHyprOpenGL->setCapStatus(GL_BLEND, false);
    glUseProgram(g_lens.program);
    glBindVertexArray(g_lens.vao);
    glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, from->m_texID);
    glActiveTexture(GL_TEXTURE1);
    glBindTexture(GL_TEXTURE_2D, blur->m_texID);
    glUniform1i(g_lens.sharp, 0);
    glUniform1i(g_lens.blurred, 1);
    glUniform2f(g_lens.size, (GLfloat)out->m_size.x, (GLfloat)out->m_size.y);
    glUniform4f(g_lens.box, (GLfloat)box.x, (GLfloat)box.y, (GLfloat)box.w, (GLfloat)box.h);
    glUniform1f(g_lens.radius, (GLfloat)std::max(0.0, radius));
    glUniform1f(g_lens.band, (GLfloat)reach.band);
    glUniform1f(g_lens.rim, 0.2F);
    glDrawArrays(GL_TRIANGLES, 0, 3);
    const bool drawn = glGetError() == GL_NO_ERROR;

    glBindTexture(GL_TEXTURE_2D, tex1);
    glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, tex0);
    glActiveTexture(active);
    glBindVertexArray(vao);
    glUseProgram(program);
    GL::g_pHyprOpenGL->setCapStatus(GL_BLEND, blend);
    GL::g_pHyprOpenGL->setCapStatus(GL_SCISSOR_TEST, false);
    glViewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    glBindFramebuffer(GL_READ_FRAMEBUFFER, read);
    glBindFramebuffer(GL_DRAW_FRAMEBUFFER, draw);
    return drawn ? out : nullptr;
}

void Liquid::stop() {
    // Forgotten, not deleted: the bars let go as the compositor ends, maybe with no GL context current, and one small
    // program left behind then is nothing.
    g_lens = {};
}
