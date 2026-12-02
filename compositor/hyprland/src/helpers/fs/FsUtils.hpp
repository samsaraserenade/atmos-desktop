#pragma once
#include <optional>
#include <string>

namespace NFsUtils {
    std::optional<std::string> readFileAsString(const std::string& path);

    bool                       executableExistsInPath(const std::string& exe);
};
