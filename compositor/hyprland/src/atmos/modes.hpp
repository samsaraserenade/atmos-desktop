#pragma once

#include <algorithm>
#include <vector>

// The modes a screen gets when nobody chose one: its own first choice for the size, at the fastest it offers there.
// Many screens name 60 Hz first and can do 144.
namespace AtmosBars {
    // How much faster counts as faster, in mHz: 59.94 and 60 are the same speed, and the screen's own choice stays.
    inline constexpr int FASTER_BY = 1000;

    // The modes faster than `preferred` at its size, slowest first (Monitor.cpp tries its list from the end). `interlaced`
    // says which are half a picture at a time: never those. The caller keeps `preferred` before them, to fall back to.
    template <typename Mode, typename Interlaced>
    std::vector<Mode> fasterModes(const std::vector<Mode>& modes, const Mode& preferred, Interlaced interlaced) {
        std::vector<Mode> faster;
        for (const auto& mode : modes) {
            if (mode->pixelSize.x == preferred->pixelSize.x && mode->pixelSize.y == preferred->pixelSize.y &&
                (long)mode->refreshRate >= (long)preferred->refreshRate + FASTER_BY && !interlaced(mode))
                faster.push_back(mode);
        }
        std::ranges::stable_sort(faster, [](const auto& a, const auto& b) { return a->refreshRate < b->refreshRate; });
        return faster;
    }
}
