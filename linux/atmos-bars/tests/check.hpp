#pragma once
// A test runner small enough to need nothing: TEST(name) { CHECK(…); }, run by main().
#include <cstdio>
#include <functional>
#include <string>
#include <vector>

struct STest {
    const char*           name;
    std::function<void()> fn;
};
inline std::vector<STest>& tests() {
    static std::vector<STest> all;
    return all;
}
inline int& failures() {
    static int count = 0;
    return count;
}
struct SRegister {
    SRegister(const char* name, std::function<void()> fn) {
        tests().push_back({name, std::move(fn)});
    }
};
#define CONCAT_(a, b) a##b
#define CONCAT(a, b)  CONCAT_(a, b)
#define TEST(name)                                                                                                                                                                 \
    static void CONCAT(test_, __LINE__)();                                                                                                                                         \
    static SRegister CONCAT(reg_, __LINE__){name, CONCAT(test_, __LINE__)};                                                                                                      \
    static void      CONCAT(test_, __LINE__)()
#define CHECK(cond)                                                                                                                                                                \
    do {                                                                                                                                                                           \
        if (!(cond)) {                                                                                                                                                             \
            std::fprintf(stderr, "    %s:%d: %s\n", __FILE__, __LINE__, #cond);                                                                                               \
            ++failures();                                                                                                                                                          \
        }                                                                                                                                                                          \
    } while (0)

inline int runTests() {
    int failed = 0;
    for (auto& t : tests()) {
        const int before = failures();
        t.fn();
        const bool ok = failures() == before;
        std::printf("%s %s\n", ok ? "ok  " : "FAIL", t.name);
        failed += ok ? 0 : 1;
    }
    std::printf("%zu tests, %d failed\n", tests().size(), failed);
    return failed ? 1 : 0;
}
