// Enlaces entre platform_esp32.cpp y device.cpp (solo en el ESP32).
#pragma once
#ifdef ARDUINO
#include <SPI.h>

#include "../platform/platform.h"

SPIClass& device_spi();
void device_storageBegin();      // monta la flash interna
void device_rescueSd();          // al arrancar, una vez: copia a la flash lo que hubiera en la SD y la suelta
void device_netInfo(SysInfo& o);
void device_timeInfo(SysInfo& o);
void device_envInfo(SysInfo& o);
bool device_restartPending();
#endif
