// Which mode a screen gets when nobody chose one (modes.hpp).
#include "check.hpp"
#include "../hyprland/src/atmos/modes.hpp"
#include <memory>

struct Size { double x, y; };
struct SMode { Size pixelSize; unsigned int refreshRate; bool half = false; };
using Mode = std::shared_ptr<SMode>;

static Mode mode(double x, double y, unsigned int mhz, bool half = false) { return std::make_shared<SMode>(SMode{{x, y}, mhz, half}); }
static std::vector<unsigned int> faster(const std::vector<Mode>& modes) {
    std::vector<unsigned int> rates;
    for (const auto& m : AtmosBars::fasterModes(modes, modes.front(), [](const auto& m) { return m->half; })) rates.push_back(m->refreshRate);
    return rates;
}

TEST("a screen that names 60 first and can do 144 gets 144, then 120 if that's refused") {
    CHECK((faster({mode(2560, 1440, 59951), mode(2560, 1440, 143998), mode(2560, 1440, 119998)}) == std::vector<unsigned int>{119998, 143998}));
}
TEST("never another size, however fast") {
    CHECK(faster({mode(3840, 2160, 60000), mode(1920, 1080, 240000), mode(3840, 1080, 144000)}).empty());
}
TEST("59.94 stays when 60 is all that's faster, and its own choice stays when it's the fastest") {
    CHECK(faster({mode(1920, 1080, 59940), mode(1920, 1080, 60000)}).empty());
    CHECK(faster({mode(3840, 2160, 144000), mode(3840, 2160, 60000), mode(3840, 2160, 29970)}).empty());
}
TEST("never half a picture at a time") {
    CHECK(faster({mode(1920, 1080, 50000), mode(1920, 1080, 60000, true)}).empty());
}

int main() {
    return runTests();
}
