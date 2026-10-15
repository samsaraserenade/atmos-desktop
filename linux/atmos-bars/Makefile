# atmos-bars, for working on it:
#   make          atmos-bars.so here, against the installed Hyprland's headers
#   make test     the parts that need no Hyprland (tests/*.test.cpp)
# The atmos-desktop package builds it with build.sh as it installs (linux/PKGBUILD).
CXX ?= g++
TESTS := look apps
BUILD := build

all: atmos-bars.so

atmos-bars.so: src/*.cpp src/*.hpp
	./build.sh $(CURDIR)

$(BUILD)/%: tests/%.test.cpp src/*.hpp src/apps.cpp
	@mkdir -p $(BUILD)
	$(CXX) -std=c++2b -Wall -Wextra -O1 $< src/apps.cpp -o $@

test: $(addprefix $(BUILD)/,$(TESTS))
	@for t in $(TESTS); do echo "── $$t"; ./$(BUILD)/$$t || exit 1; done

clean:
	rm -rf $(BUILD) atmos-bars.so atmos-bars.version

.PHONY: all test clean
