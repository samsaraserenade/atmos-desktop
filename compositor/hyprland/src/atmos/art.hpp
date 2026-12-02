#pragma once
// Pixel art that extensions' effects put on top of apps' windows (SDK 1.12
// atmos.surface.setWindowArt: Skyfall's settled snow), drawn here with the
// window so it moves with it exactly and is hidden by what's over it.
// main.js (window-art.cjs encodeWindowArt) writes it all to one file,
// $XDG_RUNTIME_DIR/atmos/window-art, and runs hl.atmos.art(),
// which reads it with readArt. Pure, so tests/art.test.cpp checks it with
// plain g++; anything out of bounds and the whole file is refused.
//
// The file, little-endian:
//   "ATMA", u32 version (1), u32 count
//   count × { u64 window (Hyprland's stable id), u16 width, u16 height,
//             u8 scale, u8 colours, u16 0,
//             colours × RGBA (one byte each),
//             width × height bytes, each a colour's index, rows top to bottom }
// The art sits on the window's top, its left at the window's left, each of
// its pixels `scale` points square; cut at the window's right.
#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <vector>

namespace AtmosBars {
    constexpr uint32_t ART_VERSION     = 1;
    constexpr size_t   ART_MAX_ENTRIES = 128;
    constexpr size_t   ART_MAX_WIDTH   = 1024; // its pixels
    constexpr size_t   ART_MAX_HEIGHT  = 32;
    constexpr size_t   ART_MAX_SCALE   = 8;    // points to its pixel
    constexpr size_t   ART_MAX_TALL    = 96;   // height × scale, in points
    constexpr size_t   ART_MAX_COLOURS = 16;
    constexpr size_t   ART_MAX_FILE    = 4 * 1024 * 1024;

    struct SArt {
        uint64_t                              window  = 0;
        uint16_t                              width   = 0;
        uint16_t                              height  = 0;
        uint8_t                               scale   = 1;
        std::array<uint32_t, ART_MAX_COLOURS> palette = {}; // 0xRRGGBBAA
        std::vector<uint8_t>                  pixels;       // width × height indices into palette
        uint64_t                              sum = 0;      // of its bytes (FNV-1a): the same art, the same sum

        /** Its height in points. */
        constexpr double tall() const {
            return double(height) * scale;
        }
    };

    namespace ArtDetail {
        struct SReader {
            std::span<const uint8_t> bytes;
            size_t                   at = 0;

            bool                     has(size_t n) const {
                return n <= bytes.size() && at <= bytes.size() - n;
            }
            uint64_t le(size_t n) {
                uint64_t value = 0;
                for (size_t i = 0; i < n; ++i)
                    value |= uint64_t(bytes[at + i]) << (8 * i);
                at += n;
                return value;
            }
        };
        constexpr uint64_t fnv1a(std::span<const uint8_t> bytes) {
            uint64_t sum = 0xcbf29ce484222325ULL;
            for (const auto byte : bytes)
                sum = (sum ^ byte) * 0x100000001b3ULL;
            return sum;
        }
    }

    /** The file's art, or nothing when anything in it is wrong (then nothing of it is drawn). */
    inline std::optional<std::vector<SArt>> readArt(std::span<const uint8_t> bytes) {
        if (bytes.size() > ART_MAX_FILE)
            return std::nullopt;
        ArtDetail::SReader in{bytes};
        if (!in.has(12) || bytes[0] != 'A' || bytes[1] != 'T' || bytes[2] != 'M' || bytes[3] != 'A')
            return std::nullopt;
        in.at = 4;
        if (in.le(4) != ART_VERSION)
            return std::nullopt;
        const auto count = in.le(4);
        if (count > ART_MAX_ENTRIES)
            return std::nullopt;
        std::vector<SArt> all;
        all.reserve(count);
        for (uint64_t n = 0; n < count; ++n) {
            const size_t start = in.at;
            if (!in.has(16))
                return std::nullopt;
            SArt art;
            art.window          = in.le(8);
            art.width           = uint16_t(in.le(2));
            art.height          = uint16_t(in.le(2));
            art.scale           = uint8_t(in.le(1));
            const auto colours  = in.le(1);
            const auto reserved = in.le(2);
            if (art.window == 0 || art.width < 1 || art.width > ART_MAX_WIDTH || art.height < 1 || art.height > ART_MAX_HEIGHT || art.scale < 1 ||
                art.scale > ART_MAX_SCALE || size_t(art.height) * art.scale > ART_MAX_TALL || colours < 1 || colours > ART_MAX_COLOURS || reserved != 0)
                return std::nullopt;
            if (!in.has(colours * 4))
                return std::nullopt;
            for (size_t c = 0; c < colours; ++c) {
                uint32_t rgba = 0;
                for (int i = 0; i < 4; ++i)
                    rgba = (rgba << 8) | bytes[in.at + i];
                art.palette[c] = rgba;
                in.at += 4;
            }
            const size_t area = size_t(art.width) * art.height;
            if (!in.has(area))
                return std::nullopt;
            art.pixels.assign(bytes.begin() + in.at, bytes.begin() + in.at + area);
            in.at += area;
            for (const auto index : art.pixels) {
                if (index >= colours)
                    return std::nullopt;
            }
            art.sum = ArtDetail::fnv1a(bytes.subspan(start, in.at - start));
            all.push_back(std::move(art));
        }
        if (in.at != bytes.size())
            return std::nullopt;
        return all;
    }

    /** The art as cairo's ARGB32 (premultiplied, native-endian words), `stride` bytes a row, into `out`. */
    inline void artToArgb(const SArt& art, uint8_t* out, size_t stride) {
        for (size_t y = 0; y < art.height; ++y) {
            auto* row = reinterpret_cast<uint32_t*>(out + y * stride);
            for (size_t x = 0; x < art.width; ++x) {
                const uint32_t rgba = art.palette[art.pixels[y * art.width + x]];
                const uint32_t a    = rgba & 0xff;
                const auto     pre  = [a](uint32_t c) { return (c * a + 127) / 255; };
                row[x]              = (a << 24) | (pre((rgba >> 24) & 0xff) << 16) | (pre((rgba >> 16) & 0xff) << 8) | pre((rgba >> 8) & 0xff);
            }
        }
    }
}
