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

`node build/index.js setup` печатает готовые команды для Claude Code и Codex, а с папкой закрытого проекта ещё и ставит в него плагин. `node build/index.js doctor [проект]` проверяет Godot, плагин, открытый редактор и .NET и подсказывает, что исправить. То же самое агент получает через `live_status` с `projectPath`.

## Открытый редактор

`live_open` подключается к уже открытому редактору, если в нём включён плагин Godot MCP. Иначе он запускает редактор сам. Когда клиент закрывается, редактор остаётся открытым, и следующий сеанс подключается к нему снова.

Плагин в открытый проект ставится так: `live_open` с `attach:true, install:true`, затем вернитесь в окно редактора и включите Godot MCP в Project Settings > Plugins. Сервер при этом не трогает `project.godot`. В закрытый проект плагин ставит `live_open` с `install:true`.

## Сколько команд видит клиент

| `GODOT_PLUS_CATALOG` | Команд | Токенов, примерно |
|---|---|---|
| `compact` | 11 | 2,6 тыс. |
| `base`, по умолчанию | 108 | 20 тыс. |
| `all`, по умолчанию в Codex | 323 | 65 тыс. |

В любом режиме `catalog_find` ищет по всем командам, а `catalog_call` запускает найденное.

## Происхождение

Проект продолжает [Coding-Solo/godot-mcp](https://github.com/Coding-Solo/godot-mcp) (Solomon Elias, MIT). Внутри используются [godot-mcp-bridge](https://github.com/TomasLucasUTN/godot-mcp-bridge) 1.3.0 (MIT, `BRIDGE-LICENSE.txt`) и дополнение [Godot MCP Pro](https://github.com/youichi-uda/godot-mcp-pro) 1.30.2 (MIT, `vendor/pro/LICENSE`). Раньше он назывался godot-mcp-studio.

Старые имена `studio_find`, `studio_call`, `studio_groups` и переменные `GODOT_STUDIO_*` продолжают работать.
