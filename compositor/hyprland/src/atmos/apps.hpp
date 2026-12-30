#pragma once
// The icon of the app a window belongs to, found as Atmos's taskbar finds it
// (core/system/apps/desktop-entries.cjs: appFor and iconFile, the same rules in
// the same order), so a window's bar shows the icon its taskbar button does.
// Pure C++ (no Hyprland), so tests/apps.test.cpp checks it with plain g++.
#include <chrono>
#include <cstdint>
#include <map>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace AtmosBars {
    /** Where to look: the environment's say (HOME, XDG_DATA_HOME, XDG_DATA_DIRS, XDG_CURRENT_DESKTOP, PATH). */
    struct SAppEnv {
        std::string              home;
        std::string              dataHome; // empty: ~/.local/share
        std::string              dataDirs; // empty: /usr/local/share:/usr/share
        std::vector<std::string> desktops; // XDG_CURRENT_DESKTOP, split at ':'
        std::vector<std::string> path;     // PATH's absolute folders
        std::vector<std::string> pixmaps = {"/usr/share/pixmaps"};

        static SAppEnv           fromProcess();
    };

    /** The [Desktop Entry] group of a .desktop file's text: { key or key[locale]: value }, the first of each key. */
    std::map<std::string, std::string> parseDesktopEntry(std::string_view text);

    /** A string value as the spec escapes it (\s \n \t \r \\). */
    std::string unescapeValue(std::string_view value);

    /** The application folders, the user's first: ~/.local/share/applications, then $XDG_DATA_DIRS'. */
    std::vector<std::string> applicationDirs(const SAppEnv& env);

    /** The icon theme folders, in the Icon Theme specification's order. */
    std::vector<std::string> iconThemeRoots(const SAppEnv& env);

    /**
     * An icon's file by its name, as desktop-entries.cjs iconFile: an
     * absolute path to a PNG or SVG as it is; otherwise hicolor's apps at
     * each size from scalable down (SVG first for scalable, PNG first for
     * the rest), in each theme folder, then the pixmaps. At most 256 KB.
     * Empty when none.
     */
    std::string iconFile(std::string_view name, const SAppEnv& env);

    class CAppIcons {
      public:
        /** `checkEvery`: how often, at most, the folders are looked at for anything installed or removed. */
        explicit CAppIcons(SAppEnv env, std::chrono::milliseconds checkEvery = std::chrono::seconds(2));

        /**
         * The icon file of the app a window of class `cls` belongs to, or
         * empty: by its StartupWMClass (any case), else its desktop file's
         * id (cls.desktop, or one ending .cls.desktop); a Proton game
         * (steam_app_<id>) has Steam's icon for it (steam_icon_<id>).
         */
        std::string iconFor(const std::string& cls);

      private:
        struct SApp {
            std::string id;
            std::string wmClass; // lower case
            std::string icon;    // the file, or empty
        };

        SAppEnv                                      m_env;
        std::vector<SApp>                            m_apps;
        std::string                                  m_stamp;
        std::chrono::milliseconds                    m_checkEvery;
        std::chrono::steady_clock::time_point        m_checkedAt;
        bool                                         m_built = false;
        std::unordered_map<std::string, std::string> m_byClass;

        void                                         refresh();
        void                                         build();
        std::string                                  stamp() const;
        bool                                         shownHere(const std::map<std::string, std::string>& entry) const;
        bool                                         executable(const std::string& name) const;
    };
}
