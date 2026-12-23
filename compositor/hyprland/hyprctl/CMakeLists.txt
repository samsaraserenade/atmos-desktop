cmake_minimum_required(VERSION 3.19)

project(
    hyprctl
    DESCRIPTION "Control utility for Hyprland"
)

set(READLINE readline)

if(CMAKE_SYSTEM_NAME MATCHES "OpenBSD")
    set(READLINE ereadline)
endif()

pkg_check_modules(hyprctl_deps REQUIRED IMPORTED_TARGET hyprutils>=0.2.4 re2 ${READLINE})

file(GLOB_RECURSE HYPRCTL_SRCFILES CONFIGURE_DEPENDS "src/*.cpp" "include/*.hpp")

add_executable(hyprctl ${HYPRCTL_SRCFILES})
set_target_properties(hyprctl PROPERTIES CXX_VISIBILITY_PRESET hidden)

target_link_libraries(hyprctl PUBLIC PkgConfig::hyprctl_deps)
# binary
install(TARGETS hyprctl)
