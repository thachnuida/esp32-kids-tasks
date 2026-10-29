# ESP32 Bonba Family

The PlatformIO firmware project is in [esp32/](esp32/README.md). Open the
`esp32` folder in PlatformIO, or build from the repository root with:

```powershell
pio run -d esp32
```

The family task server and Vietnamese parent management web interface are in
[server/](server/README.md). It uses Node.js 24+, Express and raw SQLite, and
provides one aggregate ESP32 API for all children. Daily tasks are generated
at midnight Vietnam time; completed-task stars are credited weekly on Monday.

## Screenshots

The device shows the two children side by side. Home screen (pets, stats and
the Feed / Play / Care / Tasks buttons) and the daily task list:

| Home | Tasks |
| --- | --- |
| ![Home screen](docs/images/home-screen.jpg) | ![Tasks screen](docs/images/tasks-screen.jpg) |
