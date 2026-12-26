#include "apps.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <regex>
#include <set>
#include <sstream>
#include <unistd.h>

namespace fs = std::filesystem;

namespace AtmosBars {
    namespace {
        constexpr std::uintmax_t MAX_FILE    = 64 * 1024;
        constexpr std::uintmax_t MAX_ICON    = 256 * 1024;
        constexpr size_t         MAX_ENTRIES = 2000;
        constexpr int            DEPTH       = 3;
        constexpr const char*    ICON_SIZES[] = {"scalable", "256x256", "192x192", "128x128", "96x96", "64x64", "48x48", "32x32", "24x24", "16x16"};

        std::string trim(std::string_view s) {
            const auto start = s.find_first_not_of(" \t\r\n");
            if (start == std::string_view::npos)
                return "";
            const auto end = s.find_last_not_of(" \t\r\n");
            return std::string{s.substr(start, end - start + 1)};
        }

        std::string lower(std::string s) {
            std::ranges::transform(s, s.begin(), [](unsigned char c) { return std::tolower(c); });
            return s;
        }

        /** desktop-entries.cjs clean(): control characters out, trimmed, 120 at most. */
        std::string clean(std::string_view s) {
            std::string out;
            for (unsigned char c : s) {
                if (c < 0x20 || c == 0x7f)
                    continue;
                out += static_cast<char>(c);
            }
            out = trim(out);
            return out.size() > 120 ? out.substr(0, 120) : out;
        }

        std::vector<std::string> split(std::string_view s, char by) {
            std::vector<std::string> out;
            size_t                   start = 0;
            while (start <= s.size()) {
                const auto at = s.find(by, start);
                const auto item = trim(s.substr(start, at == std::string_view::npos ? std::string_view::npos : at - start));
                if (!item.empty())
                    out.push_back(item);
                if (at == std::string_view::npos)
                    break;
                start = at + 1;
            }
            return out;
        }

        bool readable(const fs::path& file, std::uintmax_t max) {
            std::error_code ec;
            return fs::is_regular_file(file, ec) && fs::file_size(file, ec) <= max && !ec;
        }

        std::string readFile(const fs::path& file) {
            std::ifstream in(file, std::ios::binary);
            std::ostringstream text;
            text << in.rdbuf();
            return text.str();
        }

        /** desktop-entries.cjs iconData's checks: a PNG must look like one, an SVG must be XML text. */
        bool looksRight(const std::string& file) {
            std::ifstream in(file, std::ios::binary);
            char          head[256] = {};
            in.read(head, sizeof(head));
            const std::string_view start{head, static_cast<size_t>(in.gcount())};
            const auto             ext = lower(fs::path(file).extension().string());
            if (ext == ".png")
                return start.substr(0, 8) == std::string_view{"\x89PNG\r\n\x1a\n", 8};
            if (ext == ".svg") {
                static const std::regex SVG{R"(^\s*(<\?xml|<svg|<!--|<!DOCTYPE svg))", std::regex::icase};
                return std::regex_search(std::string{start}, SVG);
            }
            return false;
        }

        bool imageFile(std::string_view name) {
            const auto ext = lower(fs::path(name).extension().string());
            return ext == ".png" || ext == ".svg";
        }

        const std::regex DESKTOP_ID{R"(^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,200}\.desktop$)"};
        const std::regex ICON_NAME{R"(^[A-Za-z0-9][A-Za-z0-9._+-]{0,200}$)"};

        struct SFile {
            std::string id;
            fs::path    file;
        };

        /** Every .desktop file under `dir`, its id from the path ("/" as "-"). */
        void filesIn(const fs::path& dir, const std::string& prefix, int depth, std::vector<SFile>& out) {
            std::error_code ec;
            for (fs::directory_iterator it{dir, ec}, end; !ec && it != end; it.increment(ec)) {
                const auto& entry = *it;
                if (out.size() >= MAX_ENTRIES)
                    break;
                const auto name = entry.path().filename().string();
                std::error_code typeEc;
                if (entry.is_directory(typeEc) && depth < DEPTH && !name.starts_with('.'))
                    filesIn(entry.path(), prefix + name + "-", depth + 1, out);
                else if (entry.is_regular_file(typeEc) && name.ends_with(".desktop"))
                    out.push_back({prefix + name, entry.path()});
            }
        }
    }

    SAppEnv SAppEnv::fromProcess() {
        const auto get = [](const char* name) {
            const char* value = std::getenv(name);
            return std::string{value ? value : ""};
        };
        SAppEnv env;
        env.home     = get("HOME");
        env.dataHome = get("XDG_DATA_HOME");
        env.dataDirs = get("XDG_DATA_DIRS");
        env.desktops = split(get("XDG_CURRENT_DESKTOP"), ':');
        for (auto& dir : split(get("PATH"), ':')) {
            if (fs::path(dir).is_absolute())
                env.path.push_back(dir);
        }
        return env;
    }

    std::map<std::string, std::string> parseDesktopEntry(std::string_view text) {
        static const std::regex            KEY{R"(^[A-Za-z0-9-]+(\[[A-Za-z0-9_@.-]+\])?$)"};
        std::map<std::string, std::string> entry;
        bool                               inGroup = false;
        size_t                             start   = 0;
        while (start < text.size()) {
            auto end = text.find('\n', start);
            if (end == std::string_view::npos)
                end = text.size();
            const auto line = trim(text.substr(start, end - start));
            start           = end + 1;
            if (line.empty() || line.starts_with('#'))
                continue;
            if (line.starts_with('[') && line.ends_with(']')) {
                inGroup = line == "[Desktop Entry]";
                continue;
            }
            if (!inGroup)
                continue;
            const auto at = line.find('=');
            if (at == std::string::npos || at == 0)
                continue;
            const auto key = trim(std::string_view{line}.substr(0, at));
            if (!std::regex_match(key, KEY) || entry.contains(key))
                continue;
            entry[key] = trim(std::string_view{line}.substr(at + 1));
        }
        return entry;
    }

    std::string unescapeValue(std::string_view value) {
        std::string out;
        for (size_t i = 0; i < value.size(); ++i) {
            if (value[i] != '\\' || i + 1 >= value.size()) {
                out += value[i];
                continue;
            }
            const char c = value[++i];
            switch (c) {
                case 's':
                case 'n':
                case 't': out += ' '; break;
                case 'r': break;
                case '\\': out += '\\'; break;
                default: out += c;
            }
        }
        return out;
    }

    static std::string dataHomeOf(const SAppEnv& env) {
        return !env.dataHome.empty() && fs::path(env.dataHome).is_absolute() ? env.dataHome : (fs::path(env.home) / ".local" / "share").string();
    }

    static std::vector<std::string> dataDirsOf(const SAppEnv& env) {
        std::vector<std::string> dirs;
        for (auto& dir : split(env.dataDirs.empty() ? "/usr/local/share:/usr/share" : env.dataDirs, ':')) {
            if (fs::path(dir).is_absolute())
                dirs.push_back(dir);
        }
        return dirs;
    }

    static void addUnique(std::vector<std::string>& list, const std::string& item) {
        if (std::ranges::find(list, item) == list.end())
            list.push_back(item);
    }

    std::vector<std::string> applicationDirs(const SAppEnv& env) {
        std::vector<std::string> dirs;
        addUnique(dirs, (fs::path(dataHomeOf(env)) / "applications").string());
        for (auto& dir : dataDirsOf(env))
            addUnique(dirs, (fs::path(dir) / "applications").string());
        return dirs;
    }

    std::vector<std::string> iconThemeRoots(const SAppEnv& env) {
        std::vector<std::string> roots;
        addUnique(roots, (fs::path(env.home) / ".icons").string());
        addUnique(roots, (fs::path(dataHomeOf(env)) / "icons").string());
        for (auto& dir : dataDirsOf(env))
            addUnique(roots, (fs::path(dir) / "icons").string());
        return roots;
    }

    std::string iconFile(std::string_view name, const SAppEnv& env) {
        if (name.empty())
            return "";
        if (fs::path(name).is_absolute())
            return imageFile(name) && readable(fs::path(name), MAX_ICON) ? std::string{name} : "";
        if (!std::regex_match(std::string{name}, ICON_NAME))
            return "";
        for (const auto& root : iconThemeRoots(env)) {
            for (const char* size : ICON_SIZES) {
                const bool scalable = std::string_view{size} == "scalable";
                for (const char* ext : scalable ? std::array{".svg", ".png"} : std::array{".png", ".svg"}) {
                    const auto file = fs::path(root) / "hicolor" / size / "apps" / (std::string{name} + ext);
                    if (readable(file, MAX_ICON))
                        return file.string();
                }
            }
        }
        for (const auto& dir : env.pixmaps) {
            for (const char* ext : {".svg", ".png"}) {
                const auto file = fs::path(dir) / (std::string{name} + ext);
                if (readable(file, MAX_ICON))
                    return file.string();
            }
        }
        return "";
    }

    CAppIcons::CAppIcons(SAppEnv env, std::chrono::milliseconds checkEvery) : m_env(std::move(env)), m_checkEvery(checkEvery) {
        ;
    }

    /**
     * What the index was built from, as times: each application folder and
     * its folders (as deep as the index looks), and each folder an icon is
     * looked for in (hicolor's apps at each size, the pixmaps). Something
     * installed or removed changes one of them; stat calls only, no reads.
     */
    std::string CAppIcons::stamp() const {
        std::string out;
        const auto  timeOf = [&](const fs::path& dir) {
            std::error_code ec;
            const auto      time = fs::last_write_time(dir, ec);
            out += ec ? "0," : std::to_string(time.time_since_epoch().count()) + ",";
        };
        const auto folders = [&](const auto& self, const fs::path& dir, int depth) -> void {
            timeOf(dir);
            if (depth >= DEPTH)
                return;
            std::error_code ec;
            for (fs::directory_iterator it{dir, ec}, end; !ec && it != end; it.increment(ec)) {
                const auto& entry = *it;
                std::error_code typeEc;
                if (entry.is_directory(typeEc) && !entry.path().filename().string().starts_with('.'))
                    self(self, entry.path(), depth + 1);
            }
        };
        for (const auto& dir : applicationDirs(m_env))
            folders(folders, dir, 0);
        for (const auto& root : iconThemeRoots(m_env)) {
            for (const char* size : ICON_SIZES)
                timeOf(fs::path(root) / "hicolor" / size / "apps");
        }
        for (const auto& dir : m_env.pixmaps)
            timeOf(dir);
        return out;
    }

    bool CAppIcons::shownHere(const std::map<std::string, std::string>& entry) const {
        const auto list = [&](const char* key) { return entry.contains(key) ? split(entry.at(key), ';') : std::vector<std::string>{}; };
        const auto only = list("OnlyShowIn");
        const auto never = list("NotShowIn");
        const auto here = [&](const std::string& name) { return std::ranges::find(m_env.desktops, name) != m_env.desktops.end(); };
        if (!only.empty() && std::ranges::none_of(only, here))
            return false;
        return std::ranges::none_of(never, here);
    }

    bool CAppIcons::executable(const std::string& name) const {
        if (name.empty())
            return true;
        std::vector<fs::path> candidates;
        if (fs::path(name).is_absolute())
            candidates.emplace_back(name);
        else if (name.find('/') == std::string::npos) {
            for (const auto& dir : m_env.path)
                candidates.push_back(fs::path(dir) / name);
        }
        return std::ranges::any_of(candidates, [](const fs::path& file) {
            std::error_code ec;
            return access(file.c_str(), X_OK) == 0 && fs::is_regular_file(file, ec);
        });
    }

    void CAppIcons::build() {
        struct SListed {
            std::string name;
            SApp        app;
        };
        std::set<std::string> seen;
        std::vector<SListed>  listed;
        for (const auto& dir : applicationDirs(m_env)) {
            std::vector<SFile> files;
            filesIn(dir, "", 0, files);
            for (const auto& [id, file] : files) {
                if (seen.contains(id) || listed.size() >= MAX_ENTRIES)
                    continue;
                seen.insert(id); // the first of an id wins, a Hidden one included
                if (!std::regex_match(id, DESKTOP_ID) || !readable(file, MAX_FILE))
                    continue;
                const auto entry = parseDesktopEntry(readFile(file));
                const auto value = [&](const char* key) { return entry.contains(key) ? entry.at(key) : std::string{}; };
                if (value("Type") != "Application" || value("NoDisplay") == "true" || value("Hidden") == "true" || value("Terminal") == "true")
                    continue;
                if (value("Exec").empty() || !shownHere(entry) || !executable(unescapeValue(value("TryExec"))))
                    continue;
                const auto name = clean(unescapeValue(value("Name")));
                if (name.empty())
                    continue;
                auto icon = iconFile(unescapeValue(value("Icon")), m_env);
                if (!icon.empty() && !looksRight(icon))
                    icon.clear();
                listed.push_back({name, {id, lower(clean(value("StartupWMClass"))), icon}});
            }
        }
        // As the catalogue is sorted (by name, case aside), so the first match is the same one.
        std::ranges::stable_sort(listed, [](const SListed& a, const SListed& b) { return lower(a.name) < lower(b.name); });
        m_apps.clear();
        for (auto& item : listed)
            m_apps.push_back(std::move(item.app));
    }

    /**
     * Built again only when what it was built from changed (stamp), looked
     * at no more than every `m_checkEvery`: it runs in the compositor, as a
     * window maps, and reading every desktop entry and icon stalled it (it
     * was read again at any window opened over a minute after the last).
     */
    void CAppIcons::refresh() {
        const auto now = std::chrono::steady_clock::now();
        if (m_built && now - m_checkedAt < m_checkEvery)
            return;
        m_checkedAt        = now;
        const auto current = stamp();
        if (m_built && current == m_stamp)
            return;
        build();
        m_stamp = current;
        m_built = true;
        m_byClass.clear();
    }

    std::string CAppIcons::iconFor(const std::string& cls) {
        if (cls.empty() || cls.size() > 200)
            return "";
        refresh();
        if (const auto it = m_byClass.find(cls); it != m_byClass.end())
            return it->second;
        std::string found;
        static const std::regex GAME{R"(^steam_app_(\d{1,12})$)"};
        std::smatch             game;
        if (std::regex_match(cls, game, GAME)) {
            found = iconFile("steam_icon_" + game[1].str(), m_env);
            if (!found.empty() && !looksRight(found))
                found.clear();
        } else {
            const auto name = lower(cls);
            auto       app  = std::ranges::find_if(m_apps, [&](const SApp& a) { return a.wmClass == name; });
            if (app == m_apps.end())
                app = std::ranges::find_if(m_apps, [&](const SApp& a) {
                    const auto id = lower(a.id);
                    return id == name + ".desktop" || id.ends_with("." + name + ".desktop");
                });
            if (app != m_apps.end())
                found = app->icon;
        }
        if (m_byClass.size() >= 500)
            m_byClass.clear();
        m_byClass[cls] = found;
        return found;
    }
}
