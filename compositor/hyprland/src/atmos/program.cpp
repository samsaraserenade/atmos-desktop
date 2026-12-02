#include "program.hpp"

#include "../debug/log/Logger.hpp"

#include <array>

namespace {
    constexpr const char* VERTEX = R"(#version 300 es
void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
)";

    GLuint compile(const char* what, GLenum type, const char* source) {
        const GLuint shader = glCreateShader(type);
        glShaderSource(shader, 1, &source, nullptr);
        glCompileShader(shader);
        GLint ok = GL_FALSE;
        glGetShaderiv(shader, GL_COMPILE_STATUS, &ok);
        if (ok == GL_TRUE)
            return shader;
        std::array<char, 1024> log{};
        glGetShaderInfoLog(shader, (GLsizei)log.size(), nullptr, log.data());
        LOG(Log::ERR, "[atmos-bars] {}'s shader: {}", what, log.data());
        glDeleteShader(shader);
        return 0;
    }
}

GLuint AtmosBars::Program::build(const char* what, const char* fragment) {
    const GLuint vertex = compile(what, GL_VERTEX_SHADER, VERTEX);
    const GLuint frag   = vertex ? compile(what, GL_FRAGMENT_SHADER, fragment) : 0;
    if (!vertex || !frag) {
        if (vertex)
            glDeleteShader(vertex);
        return 0;
    }
    const GLuint program = glCreateProgram();
    glAttachShader(program, vertex);
    glAttachShader(program, frag);
    glLinkProgram(program);
    glDeleteShader(vertex);
    glDeleteShader(frag);
    GLint ok = GL_FALSE;
    glGetProgramiv(program, GL_LINK_STATUS, &ok);
    if (ok != GL_TRUE) {
        LOG(Log::ERR, "[atmos-bars] {}'s shader didn't link", what);
        glDeleteProgram(program);
        return 0;
    }
    return program;
}
