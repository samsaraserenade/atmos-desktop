// Atmos's own shaders (the glass's edges, its border, edge light): each a fragment shader drawn over one triangle that
// covers the whole framebuffer, its corners from the vertices' numbers alone (no buffers to keep), so a fragment's
// gl_FragCoord is its pixel in the framebuffer. Built once, on first use, with the GL context current.
#pragma once

#include <GLES3/gl32.h>

namespace AtmosBars::Program {
    // `fragment` linked with that triangle's vertex shader: the program, or 0 (what went wrong logged, as `what`'s).
    GLuint build(const char* what, const char* fragment);
}
