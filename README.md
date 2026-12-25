# godot-mcp-plus

MCP-сервер для Godot 4. Агент работает в открытом редакторе и запущенной игре: собирает сцены, пишет скрипты, играет, ставит точки останова и измеряет картинку, свет, шейдеры, анимацию и производительность.

[Руководство](GUIDE.md) · [Реестр команд](CATALOG.md) · [Матрица проверок](VERIFICATION.md) · [Живой редактор](docs/LIVE.md) · [Лаборатории](docs/LABS.md) · [Свет](docs/LIGHTING.md) · [Шейдеры](docs/SHADER_LAB.md)

## Подключение

Нужны Node.js 18.19 или новее и Godot 4.

```powershell
npm ci
```

```json
{
  "mcpServers": {
    "godot": {
      "command": "node",
      "args": ["C:/Projects/godot-mcp-plus/build/index.js"],
      "env": { "GODOT_PATH": "C:/Godot/Godot_v4.8-stable_win64_console.exe" }
    }
  }
}
```

## Происхождение

Проект продолжает [Coding-Solo/godot-mcp](https://github.com/Coding-Solo/godot-mcp) (Solomon Elias, MIT). Внутри используются [godot-mcp-bridge](https://github.com/TomasLucasUTN/godot-mcp-bridge) 1.3.0 (MIT, `BRIDGE-LICENSE.txt`) и дополнение [Godot MCP Pro](https://github.com/youichi-uda/godot-mcp-pro) 1.30.2 (MIT, `vendor/pro/LICENSE`). Раньше он назывался godot-mcp-studio.

Старые имена `studio_find`, `studio_call`, `studio_groups` и переменные `GODOT_STUDIO_*` продолжают работать.
