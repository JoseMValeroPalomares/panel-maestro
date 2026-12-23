# Compila en el PC la lógica y la interfaz del firmware (sin ESP32) para tests y capturas.
#   make -C tools/host test            → tests de la lógica
#   make -C tools/host preview OUT=dir → PNG de cada pantalla
ROOT := ../..
ARDUINOJSON ?= $(HOME)/Arduino/libraries/ArduinoJson/src
BUILD ?= /tmp/esp32-host-build
CXXFLAGS := -std=c++17 -O1 -g -Wall -Wextra -Wno-unused-parameter -Wno-maybe-uninitialized -Wno-format-truncation -I$(ROOT)/src -isystem $(ARDUINOJSON) -DHOST_BUILD
SRC := $(ROOT)/src/gfx/scene.cpp $(ROOT)/src/gfx/font.cpp $(ROOT)/src/core/util.cpp \
       $(ROOT)/src/model/calendar.cpp $(ROOT)/src/model/rutina.cpp $(ROOT)/src/model/registro.cpp $(ROOT)/src/model/pomodoro.cpp \
       $(ROOT)/src/model/media.cpp $(ROOT)/src/model/notes.cpp $(ROOT)/src/app/protocol.cpp $(ROOT)/src/ui/anim.cpp $(ROOT)/src/ui/ui.cpp $(ROOT)/src/ui/screens.cpp \
       platform_host.cpp
OUT ?= $(BUILD)/capturas

SAN := -fsanitize=address,undefined
NAMES := $(notdir $(SRC:.cpp=))
vpath %.cpp . $(sort $(dir $(SRC)))
MAKEFLAGS += -j$(shell nproc)

$(BUILD)/n/%.o: %.cpp
	@mkdir -p $(@D)
	$(CXX) $(CXXFLAGS) -MMD -c -o $@ $<

$(BUILD)/s/%.o: %.cpp
	@mkdir -p $(@D)
	$(CXX) $(CXXFLAGS) $(SAN) -MMD -c -o $@ $<

$(BUILD)/preview: $(NAMES:%=$(BUILD)/n/%.o) $(BUILD)/n/preview.o
	$(CXX) -o $@ $^

$(BUILD)/tests: $(NAMES:%=$(BUILD)/s/%.o) $(BUILD)/s/tests.o
	$(CXX) $(SAN) -o $@ $^

preview: $(BUILD)/preview
	rm -rf $(OUT) && $(BUILD)/preview $(OUT)

test: $(BUILD)/tests
	$(BUILD)/tests

-include $(wildcard $(BUILD)/n/*.d $(BUILD)/s/*.d)
.PHONY: preview test
