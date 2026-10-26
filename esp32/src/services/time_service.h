#pragma once

#include <time.h>

namespace BonbaUi {

void time_service_begin();
bool time_service_get_local_time(struct tm *localTime);

}  // namespace BonbaUi