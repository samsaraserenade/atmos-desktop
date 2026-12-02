// A window's app icon (src/apps.cpp), found as Atmos's taskbar finds it (desktop-entries.cjs).
#include "check.hpp"
#include "../hyprland/src/atmos/apps.hpp"

#include <filesystem>
#include <fstream>
#include <unistd.h>

using namespace AtmosBars;
namespace fs = std::filesystem;

static const std::string PNG = std::string("\x89PNG\r\n\x1a\n", 8) + "rest";

static void write(const fs::path& file, const std::string& text) {
    fs::create_directories(file.parent_path());
    std::ofstream(file, std::ios::binary) << text;
}

struct SHome {
    fs::path root;
    SAppEnv  env;
    SHome() {
        char tmpl[] = "/tmp/atmos-bars-apps-XXXXXX";
        root        = mkdtemp(tmpl);
        env.home     = (root / "home").string();
        env.dataHome = "";
        env.dataDirs = (root / "usr/share").string();
        env.pixmaps  = {(root / "pixmaps").string()};
        env.desktops = {"Hyprland"};
        env.path     = {(root / "bin").string()};
    }
    ~SHome() {
        fs::remove_all(root);
    }
    fs::path user(const std::string& rel) const {
        return root / "home/.local/share" / rel;
    }
    fs::path sys(const std::string& rel) const {
        return root / "usr/share" / rel;
    }
};

static std::string app(const std::string& name, const std::string& icon, const std::string& extra = "") {
    return "[Desktop Entry]\nType=Application\nName=" + name + "\nExec=" + name + "\nIcon=" + icon + "\n" + extra;
}

TEST("a .desktop file's entry group: first of each key, comments and other groups skipped") {
    const auto e = parseDesktopEntry("# c\n[Other]\nName=No\n[Desktop Entry]\nName = Files \nName=Again\nName[de]=Dateien\nbad key=x\nIcon=folder\n[Desktop Action new]\nIcon=other\n");
    CHECK(e.at("Name") == "Files");
    CHECK(e.at("Name[de]") == "Dateien");
    CHECK(e.at("Icon") == "folder");
    CHECK(!e.contains("bad key"));
    CHECK(unescapeValue("a\\sb\\\\c\\r") == "a b\\c");
}

TEST("by StartupWMClass (any case), else by the desktop file's id") {
    SHome h;
    write(h.sys("applications/org.kde.dolphin.desktop"), app("Dolphin", "system-file-manager", "StartupWMClass=Dolphin\n"));
    write(h.sys("applications/kitty.desktop"), app("kitty", "kitty"));
    write(h.sys("applications/org.mozilla.firefox.desktop"), app("Firefox", "firefox"));
    write(h.sys("icons/hicolor/48x48/apps/system-file-manager.png"), PNG);
    write(h.sys("icons/hicolor/scalable/apps/kitty.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
    write(h.sys("icons/hicolor/256x256/apps/firefox.png"), PNG);
    CAppIcons icons(h.env);
    CHECK(icons.iconFor("dolphin") == h.sys("icons/hicolor/48x48/apps/system-file-manager.png").string());
    CHECK(icons.iconFor("kitty") == h.sys("icons/hicolor/scalable/apps/kitty.svg").string());
    CHECK(icons.iconFor("firefox") == h.sys("icons/hicolor/256x256/apps/firefox.png").string());
    CHECK(icons.iconFor("nothing-here").empty());
    CHECK(icons.iconFor("").empty());
}

TEST("the user's own files first; a Hidden one hides the system's") {
    SHome h;
    write(h.sys("applications/mpv.desktop"), app("mpv", "mpv"));
    write(h.sys("icons/hicolor/64x64/apps/mpv.png"), PNG);
    write(h.user("applications/mpv.desktop"), app("mpv", "my-mpv"));
    write(h.user("icons/hicolor/32x32/apps/my-mpv.png"), PNG);
    CHECK(CAppIcons(h.env).iconFor("mpv") == h.user("icons/hicolor/32x32/apps/my-mpv.png").string());
    write(h.user("applications/mpv.desktop"), app("mpv", "my-mpv", "Hidden=true\n"));
    CHECK(CAppIcons(h.env).iconFor("mpv").empty());
}

TEST("only apps the taskbar lists: not NoDisplay, not a terminal's, shown here, its TryExec there") {
    SHome h;
    write(h.sys("icons/hicolor/48x48/apps/a.png"), PNG);
    write(h.sys("applications/nodisplay.desktop"), app("Nd", "a", "NoDisplay=true\n"));
    write(h.sys("applications/term.desktop"), app("Term", "a", "Terminal=true\n"));
    write(h.sys("applications/kdeonly.desktop"), app("Kde", "a", "OnlyShowIn=KDE;\n"));
    write(h.sys("applications/notHere.desktop"), app("NotHere", "a", "NotShowIn=Hyprland;\n"));
    write(h.sys("applications/missing.desktop"), app("Missing", "a", "TryExec=not-installed\n"));
    write(h.sys("applications/present.desktop"), app("Present", "a", "TryExec=present\n"));
    write(h.root / "bin/present", "#!/bin/sh\n");
    fs::permissions(h.root / "bin/present", fs::perms::owner_all);
    CAppIcons icons(h.env);
    for (auto cls : {"nodisplay", "term", "kdeonly", "notHere", "missing"})
        CHECK(icons.iconFor(cls).empty());
    CHECK(!icons.iconFor("present").empty());
}

TEST("icons: hicolor from scalable down, SVG first only for scalable; then pixmaps; an absolute path as it is") {
    SHome h;
    write(h.sys("applications/one.desktop"), app("One", "one"));
    write(h.sys("icons/hicolor/16x16/apps/one.png"), PNG);
    write(h.sys("icons/hicolor/128x128/apps/one.svg"), "<svg/>");
    write(h.sys("icons/hicolor/128x128/apps/one.png"), PNG);
    CHECK(iconFile("one", h.env) == h.sys("icons/hicolor/128x128/apps/one.png").string());
    write(h.root / "pixmaps/two.png", PNG);
    CHECK(iconFile("two", h.env) == (h.root / "pixmaps/two.png").string());
    write(h.root / "abs/three.svg", "<svg/>");
    CHECK(iconFile((h.root / "abs/three.svg").string(), h.env) == (h.root / "abs/three.svg").string());
    CHECK(iconFile((h.root / "abs/three.xpm").string(), h.env).empty());
    CHECK(iconFile("../../etc/passwd", h.env).empty());
    CHECK(iconFile("", h.env).empty());
}

TEST("an icon that isn't what it says, or too big, is none") {
    SHome h;
    write(h.sys("applications/fake.desktop"), app("Fake", "fake"));
    write(h.sys("icons/hicolor/48x48/apps/fake.png"), "not a png");
    CHECK(CAppIcons(h.env).iconFor("fake").empty());
    write(h.sys("applications/big.desktop"), app("Big", "big"));
    write(h.sys("icons/hicolor/48x48/apps/big.png"), PNG + std::string(300 * 1024, 'x'));
    CHECK(CAppIcons(h.env).iconFor("big").empty());
}

TEST("a Proton game has Steam's icon for it; ids in folders use '-'") {
    SHome h;
    write(h.sys("icons/hicolor/32x32/apps/steam_icon_620.png"), PNG);
    CHECK(CAppIcons(h.env).iconFor("steam_app_620") == h.sys("icons/hicolor/32x32/apps/steam_icon_620.png").string());
    write(h.sys("applications/kde/konsole.desktop"), app("Konsole", "utilities-terminal"));
    write(h.sys("icons/hicolor/48x48/apps/utilities-terminal.png"), PNG);
    CHECK(!CAppIcons(h.env).iconFor("kde-konsole").empty());
}

TEST("installed later: found once its folder changes") {
    SHome h;
    fs::create_directories(h.sys("applications"));
    CAppIcons icons(h.env, std::chrono::milliseconds(0));
    CHECK(icons.iconFor("later").empty());
    write(h.sys("icons/hicolor/48x48/apps/later.png"), PNG);
    write(h.sys("applications/later.desktop"), app("Later", "later"));
    // The folder's time moves on (a filesystem with coarse times: bump it).
    fs::last_write_time(h.sys("applications"), fs::last_write_time(h.sys("applications")) + std::chrono::seconds(5));
    CHECK(!icons.iconFor("later").empty());
}

TEST("installed later in a folder of its own, or only its icon: found too") {
    SHome h;
    fs::create_directories(h.sys("applications/wine"));
    write(h.sys("applications/iconless.desktop"), app("Iconless", "iconless"));
    CAppIcons icons(h.env, std::chrono::milliseconds(0));
    CHECK(icons.iconFor("wine-later").empty());
    CHECK(icons.iconFor("iconless").empty());
    write(h.sys("applications/wine/later.desktop"), app("Later", "later"));
    write(h.sys("icons/hicolor/48x48/apps/later.png"), PNG);
    fs::last_write_time(h.sys("applications/wine"), fs::last_write_time(h.sys("applications/wine")) + std::chrono::seconds(5));
    CHECK(!icons.iconFor("wine-later").empty());
    write(h.sys("icons/hicolor/32x32/apps/iconless.png"), PNG);
    fs::last_write_time(h.sys("icons/hicolor/32x32/apps"), fs::last_write_time(h.sys("icons/hicolor/32x32/apps")) + std::chrono::seconds(5));
    CHECK(!icons.iconFor("iconless").empty());
}

TEST("nothing changed: the folders looked at no more than every checkEvery, nothing read again") {
    SHome h;
    write(h.sys("applications/kept.desktop"), app("Kept", "kept"));
    write(h.sys("icons/hicolor/48x48/apps/kept.png"), PNG);
    CAppIcons icons(h.env, std::chrono::hours(1));
    CHECK(!icons.iconFor("kept").empty());
    // Gone, but within checkEvery: the index as it was (no stat, no read).
    fs::remove(h.sys("applications/kept.desktop"));
    fs::last_write_time(h.sys("applications"), fs::last_write_time(h.sys("applications")) + std::chrono::seconds(5));
    CHECK(!icons.iconFor("kept").empty());
}

int main() {
    return runTests();
}
