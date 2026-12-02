#include "FsUtils.hpp"

#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <algorithm>

#include <hyprutils/string/String.hpp>
#include <hyprutils/string/VarList2.hpp>
using namespace Hyprutils::String;

std::optional<std::string> NFsUtils::readFileAsString(const std::string& path) {
    std::error_code ec;

    if (!std::filesystem::exists(path, ec) || ec)
        return std::nullopt;

    std::ifstream file(path);
    if (!file.good())
        return std::nullopt;

    return trim(std::string((std::istreambuf_iterator<char>(file)), (std::istreambuf_iterator<char>())));
}

bool NFsUtils::executableExistsInPath(const std::string& exe) {
    const char* const path = std::getenv("PATH");
    if (path == nullptr)
        return false;

    static CVarList2      paths(std::string{path}, 0, ':', true);

    std::filesystem::path fullPath;
    return std::ranges::any_of(paths, [&](std::string_view dir) -> bool {
        fullPath = dir;
        fullPath /= exe;

        std::error_code ec;
        auto            status = std::filesystem::status(fullPath, ec);

        if (ec || !std::filesystem::is_regular_file(status))
            return false;

        return (status.permissions() & std::filesystem::perms::others_exec) != std::filesystem::perms::none;
    });
}
