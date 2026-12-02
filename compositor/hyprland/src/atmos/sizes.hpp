#pragma once
// A window whose picture isn't the size of the window is told its size again
// (src/sizes.cpp).
#define WLR_USE_UNSTABLE

namespace AtmosBars::Sizes {
    /** Starts looking, twice a second. */
    void start();
    void stop();
}
