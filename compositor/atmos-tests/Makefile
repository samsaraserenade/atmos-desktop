# Unit tests for the parts of Atmos's window bars (hyprland/src/atmos) that need no compositor running:
# the look (look.hpp), app icons (apps.cpp) and which mode a screen gets (modes.hpp). They were the atmos-bars plugin's tests.
#   make -C compositor/atmos-tests test
CXX ?= g++
SRC := ../hyprland/src/atmos
TESTS := look apps modes
BUILD := build

$(BUILD)/%: %.test.cpp check.hpp $(SRC)/*.hpp $(SRC)/apps.cpp
	@mkdir -p $(BUILD)
	$(CXX) -std=c++2b -Wall -Wextra -O1 $< $(SRC)/apps.cpp -o $@

test: $(addprefix $(BUILD)/,$(TESTS))
	@for t in $(TESTS); do echo "── $$t"; ./$(BUILD)/$$t || exit 1; done

clean:
	rm -rf $(BUILD)

.PHONY: test clean
