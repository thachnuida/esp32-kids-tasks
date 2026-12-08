# ESP32 Bonba Family

The PlatformIO firmware project is in [esp32/](esp32/README.md). Open the
`esp32` folder in PlatformIO, or build from the repository root with:

```powershell
pio run -d esp32
```

The family task server and Vietnamese parent management web interface are in
[server/](server/README.md). It uses Node.js 24+, Express and raw SQLite, and
provides one aggregate ESP32 API for all children. Daily tasks are generated
at midnight Vietnam time. A child marks a task done on the device, a parent
approves it on the web, and the stars are credited at once (no weekly
settlement). Children spend stars on a mini farm: each child has a 3-plot
garden where they buy seeds, water every day and sell the crop for a little
profit, capped per week. The pet game, gold and EXP were removed. Upgrading an
existing server: see "Nâng cấp từ game thú cưng" in [server/README.md](server/README.md).

## Screenshots

The device shows the two children's gardens side by side (seeds, prices and
tasks buttons under each garden) and a task list per child (hourglass = waiting
for approval, star = approved and locked). These images are **server renders**
made with the real renderer (`renderMainScreen` / `renderTaskScreen`) from demo
data, not photos of the device; a device photo will replace them later.

| Home (server render) | Tasks (server render) |
| --- | --- |
| ![Home screen](docs/images/home-screen.jpg) | ![Tasks screen](docs/images/tasks-screen.jpg) |
