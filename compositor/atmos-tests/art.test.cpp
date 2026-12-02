// Effects' pixel art on windows' tops (src/art.hpp): the file main.js writes, read or refused whole.
#include "check.hpp"
#include "../hyprland/src/atmos/art.hpp"

#include <cstring>
#include <string>

using namespace AtmosBars;

static std::vector<uint8_t> hex(const std::string& text) {
    std::vector<uint8_t> out;
    for (size_t i = 0; i + 1 < text.size(); i += 2) {
        if (text[i] == ' ') {
            --i;
            continue;
        }
        out.push_back(uint8_t(std::stoi(text.substr(i, 2), nullptr, 16)));
    }
    return out;
}

// What core/js/core/window-art.test.cjs has encodeWindowArt write for the same art (the two sides' one sample).
static const std::string SAMPLE = "41544d41 01000000 01000000 2a00000000000000 0300 0200 04 02 0000 00000000 f4f8ffff 000100 010101";

TEST("main.js's file: a window's art, its palette and pixels") {
    const auto read = readArt(hex(SAMPLE));
    CHECK(read && read->size() == 1);
    if (!read || read->empty())
        return;
    const auto& art = (*read)[0];
    CHECK(art.window == 42);
    CHECK(art.width == 3 && art.height == 2 && art.scale == 4);
    CHECK(art.tall() == 8);
    CHECK(art.palette[0] == 0x00000000 && art.palette[1] == 0xf4f8ffff);
    CHECK((art.pixels == std::vector<uint8_t>{0, 1, 0, 1, 1, 1}));
    CHECK(art.sum != 0);
}

TEST("no art at all: an empty list, drawn as nothing") {
    const auto read = readArt(hex("41544d41 01000000 00000000"));
    CHECK(read && read->empty());
}

TEST("the same art has the same sum; other pixels another") {
    auto       bytes = hex(SAMPLE);
    const auto one   = readArt(bytes);
    const auto two   = readArt(bytes);
    bytes.back()     = 0;
    const auto other = readArt(bytes);
    CHECK(one && two && other);
    if (one && two && other) {
        CHECK((*one)[0].sum == (*two)[0].sum);
        CHECK((*one)[0].sum != (*other)[0].sum);
    }
}

TEST("refused whole: a wrong name or version, cut short, a byte more") {
    auto bytes = hex(SAMPLE);
    auto wrong = bytes;
    wrong[0]   = 'X';
    CHECK(!readArt(wrong));
    wrong    = bytes;
    wrong[4] = 2;
    CHECK(!readArt(wrong));
    for (size_t n = 0; n < bytes.size(); ++n)
        CHECK(!readArt(std::span(bytes).first(n)));
    auto longer = bytes;
    longer.push_back(0);
    CHECK(!readArt(longer));
    CHECK(!readArt({}));
}

TEST("refused whole: a pixel past the palette, a count past the bytes") {
    auto bytes   = hex(SAMPLE);
    bytes.back() = 2; // two colours: 0 and 1
    CHECK(!readArt(bytes));
    bytes     = hex(SAMPLE);
    bytes[8]  = 2; // two entries, one there
    CHECK(!readArt(bytes));
    bytes     = hex(SAMPLE);
    bytes[8]  = 0xff;
    bytes[9]  = 0xff;
    bytes[10] = 0xff;
    bytes[11] = 0xff; // four billion
    CHECK(!readArt(bytes));
}

TEST("refused whole: sizes out of bounds") {
    // window id 0
    auto bytes = hex(SAMPLE);
    std::memset(bytes.data() + 12, 0, 8);
    CHECK(!readArt(bytes));
    const auto with = [](size_t at, uint8_t value) {
        auto b = hex(SAMPLE);
        b[at]  = value;
        return readArt(b);
    };
    CHECK(!with(20, 0));  // width 0
    CHECK(!with(22, 0));  // height 0
    CHECK(!with(24, 0));  // scale 0
    CHECK(!with(24, 9));  // scale past 8
    CHECK(!with(25, 0));  // no colours
    CHECK(!with(25, 17)); // more than 16
    CHECK(!with(26, 1));  // the reserved bytes aren't 0
    CHECK(with(24, 8));   // 2 high at 8 points a pixel: 16 points, fine
}

TEST("as tall as it may be, and no taller: height × scale ≤ 96 points") {
    // One colour, width 1: a column `h` high at `scale`.
    const auto column = [](uint16_t h, uint8_t scale) {
        std::vector<uint8_t> b = {'A', 'T', 'M', 'A', 1, 0, 0, 0, 1, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0, 1, 0, uint8_t(h & 0xff), uint8_t(h >> 8), scale, 1, 0, 0, 255, 255, 255, 255};
        b.resize(b.size() + h, 0);
        return readArt(b);
    };
    CHECK(column(12, 8).has_value());  // 96
    CHECK(!column(13, 8).has_value()); // 104
    CHECK(column(32, 3).has_value());  // 96
    CHECK(!column(33, 1).has_value()); // past 32 high
}

TEST("as cairo wants it: premultiplied ARGB words") {
    const auto read = readArt(hex("41544d41 01000000 01000000 0100000000000000 0200 0100 01 02 0000 ff000080 00000000 0001"));
    CHECK(read && read->size() == 1);
    if (!read || read->empty())
        return;
    uint32_t out[2] = {1, 1};
    artToArgb((*read)[0], reinterpret_cast<uint8_t*>(out), sizeof out);
    CHECK(out[0] == ((0x80u << 24) | (0x80u << 16))); // red at half: 0x80, 0x80 premultiplied
    CHECK(out[1] == 0);
}

int main() {
    return runTests();
}
