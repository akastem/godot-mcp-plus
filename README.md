# godot-mcp-plus

[![test](https://github.com/akastem/godot-mcp-plus/actions/workflows/test.yml/badge.svg)](https://github.com/akastem/godot-mcp-plus/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Godot 4.8](https://img.shields.io/badge/Godot-4.8-478cbf?logo=godotengine&logoColor=white)
![Node 18.19+](https://img.shields.io/badge/Node.js-18.19%2B-339933?logo=nodedotjs&logoColor=white)

An [MCP](https://modelcontextprotocol.io) server that lets an AI assistant work in Godot 4 the way a developer does: edit scenes in the open editor, run the game, press keys, look at the picture, stop on breakpoints, measure and check the result.

**Quick install.** Copy this text and give it to your AI assistant, it will do the rest:

```text
Install this Godot MCP server for me and connect it to the client you are running in:
https://github.com/akastem/godot-mcp-plus#install
Ask me before you install Node.js or Godot.
```

The assistant needs access to the terminal. To do it by hand, see [Install](#install).

![Before, after and the difference, saved by live_scenario_run](docs/images/scenario.png)

*One `live_scenario_run` call on the test scene: press the right arrow, take both pictures, mark the pixels that changed and check that `moves` became 1.*

## What it can do

- **Editor.** Read and change scenes, nodes, scripts, resources and project settings, with undo and unsaved changes. Join an editor that is already open.
- **Running game.** Keyboard, mouse and UI input, screenshots, a series of moments in one picture, live properties, waiting for conditions. Start with time stopped and advance it by an exact number of physics frames.
- **Code.** Definitions, references, renames and diagnostics from Godot's language server. Breakpoints, call stack, variables and stepping through the debugger.
- **Speed.** Frame time, draw calls and GPU time, and which GDScript function takes the time.
- **Picture.** Flicker, z-fighting, shadows, light levels, overdraw. Compare shader variants and lighting settings on the same frame.
- **Interface.** Check a menu on several screens and in several languages: cut texts, overlaps, buttons over the edge.
- **Tests.** GUT and gdUnit4, scenarios with checks, bug recordings that replay, smoke tests with random input, image regression.
- **Project health.** Broken references with repair, unused files, signal cycles, file checkpoints with selective rollback.

329 commands in total. Clients see the 53 that an ordinary game needs, or 11 in the [compact mode](#how-many-commands-the-client-sees), and find the rest by search.

## Why another Godot MCP server?

A player walked into a cabin and turned to face the bed. The game still offered to close the door behind them, and pressing the key closed it.

An assistant could find the code and suggest a fix. We wanted it to walk into the cabin, reproduce the bug, prove that the fix works and repeat the same check after the next change. The servers we tried could edit scenes, press keys and take screenshots, but we still had to recreate the conditions by hand or write a script for every test. After doing that in several projects we turned those scripts into commands.

Three problems shaped them:

| Problem | What we learned | What the server does |
|---|---|---|
| **A screenshot misses a visual bug.** Embers in a stove looked fine in still images and shimmered when the player turned. | Freeze the animation and repeat the same camera turn before and after the fix. | [Measures flicker](docs/LABS.md#picture), traces a pixel to its surface, tests possible causes one at a time and [compares shaders](docs/SHADER_LAB.md) on the real object. |
| **The obvious suspect is not the cause.** The game slowed down in a blizzard, but hiding the snow barely changed the frame time. The cost was in the shadows of large terrain meshes. | Measure each part separately before changing anything. | [Isolates groups of objects](docs/LABS.md#cost), counts geometry in the shadow passes, compares shadow modes and restores the settings. |
| **A fix hides the symptom.** Without the prompt the cabin looks right, but the key may still close the door. | Check the picture and the game logic together. | [Replays input and checks the result](#play-and-check-in-one-call). With a [small adapter](docs/LABS.md#game-animation-sound) in your project it also asks the game which action is available. |

### Is it the right one for you?

Several Godot servers can edit scenes, control the game, debug or run tests. Choose this one if you want:

- **Proof, not only a patch.** Reproduce a bug, stop on the exact physics frame, fix it and [replay the recording](docs/GUIDE.md#tests) in a fresh process.
- **Answers about the picture and the frame time.** Flicker, z-fighting, shadows, overdraw, light levels and shader cost are measured in the running game.
- **One server for the whole loop.** Editor, game, debugger, language server, GUT and gdUnit4 share one connection to your client.
- **Changes you can take back.** Undo in the editor, temporary changes in the game, [file checkpoints](docs/GUIDE.md#files-and-references) that keep your own later edits.
- **Free and open source.** All commands are under the MIT license, there is no paid edition.

A smaller server may suit you better if you only need to edit scenes and run the project, or do not want an addon in the project. We test on Windows with Godot 4.8, see [what is not tested yet](#tested-with).

## Install

You need [Node.js](https://nodejs.org) 18.19 or newer and [Godot](https://godotengine.org/download) 4.5 or newer.

```sh
npx -y godot-mcp-plus@latest connect claude-code
```

Instead of `claude-code` you can write `codex`, `cursor`, `claude-desktop`, `windsurf` or `gemini`. Then restart the client and go on to the [first run](#first-run).

`connect` finds Godot and adds the server to the settings of the client. Your other servers stay, and a JSON file gets a backup next to it. If another server is already named `godot`, it changes nothing and says so.

To update, run the same command again. The client keeps the version it was connected with until then.

<details>
<summary><b>Godot was not found, or you want another version</b></summary>

The server looks in `PATH`, in the usual folders for programs, in folders that start with `Godot` in your home folder and on the system drive, and in Steam. It takes the newest stable version. It does not look in `Downloads`.

To choose a Godot yourself, set `GODOT_PATH` to the full path of the executable and run `connect` again:

```sh
# macOS, Linux
GODOT_PATH="/path/to/godot" npx -y godot-mcp-plus@latest connect claude-code
```

```powershell
# Windows PowerShell
$env:GODOT_PATH = "C:/path/to/godot_console.exe"; npx -y godot-mcp-plus@latest connect claude-code
```

| System | Usual path |
|---|---|
| Windows | `C:/Godot/Godot_v4.8-stable_win64_console.exe`, the file with `_console` in its name |
| macOS | `/Applications/Godot.app/Contents/MacOS/Godot` |
| Linux | `/home/you/Godot/Godot_v4.8-stable_linux.x86_64` |

On Linux make a downloaded file executable first: `chmod +x <file>`.

</details>

<details>
<summary><b>VS Code, Zed, OpenCode, Cline and other clients</b></summary>

This prints the settings for your computer and changes nothing:

```sh
npx -y godot-mcp-plus@latest setup
```

Most clients, Cline among them, read the JSON under "Other clients" as it is. In the examples below replace `/path/to/godot`. On Windows some clients cannot start `npx`: then write `cmd` as the command and put `/c` and `npx` in front of the arguments, as `setup` prints it.

VS Code reads `.vscode/mcp.json` in the project. The top key here is `servers`:

```json
{
  "servers": {
    "godot": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "godot-mcp-plus"],
      "env": { "GODOT_PATH": "/path/to/godot" }
    }
  }
}
```

In Zed the top key in `settings.json` is `context_servers`:

```json
{
  "context_servers": {
    "godot": {
      "command": "npx",
      "args": ["-y", "godot-mcp-plus"],
      "env": { "GODOT_PATH": "/path/to/godot" }
    }
  }
}
```

OpenCode has a command:

```sh
opencode mcp add godot --env "GODOT_PATH=/path/to/godot" -- npx -y godot-mcp-plus
```

Write paths with forward slashes, also on Windows: a single `\` breaks JSON. If a desktop client cannot find `npx`, put its full path in `command`. `which npx` prints it on macOS and Linux.

</details>

<details>
<summary><b>From the source code</b></summary>

```sh
git clone https://github.com/akastem/godot-mcp-plus.git
cd godot-mcp-plus
npm ci
node build/index.js connect claude-code
```

The client then starts this folder, so keep it where it is.

</details>

## First run

Close the project in Godot and ask the assistant:

> Open my project /path/to/my-game in Godot, install the addon, run the main scene and show me a screenshot.

It calls `live_open` with `install: true`. This copies the addon to `addons/godot_mcp`, enables it in `project.godot` and keeps a backup of that file in `.godot`. Later sessions just open the project, or join the editor if it is already open.

If something does not work, check the setup:

```sh
npx -y godot-mcp-plus@latest doctor "/path/to/my-game"
```

It checks Godot, the addon, the open editor and .NET, and says what to fix.

## Examples

Ask in your own words. In brackets are the commands the assistant is likely to use.

> The player sometimes gets stuck on the stairs. Reproduce it, stop on the line in `player.gd` that handles the step and show me the variables.
> (`live_debug_set_breakpoints`, `live_debug_launch`, `live_debug_stack_trace`)

> The floor flickers when the camera moves. Find out which light causes it.
> (`live_flicker_measure`, `live_shadow_analyze`, `live_artifact_bisect`)

> Try four values of `roughness` in this shader and show them side by side.
> (`live_shader_parameter_sweep`)

> Run the tests and fix what fails.
> (`live_run_gut_tests`)

> Find broken references in the project. Show me the repairs before you apply them.
> (`live_find_broken_references`, `live_repair_references`)

### Play and check in one call

`live_scenario_run` made the picture at the top:

```json
{
  "sequence": [
    { "at_frame": 0, "event": { "type": "key", "key": "Right", "pressed": true } },
    { "at_frame": 1, "event": { "type": "key", "key": "Right", "pressed": false } }
  ],
  "settle_frames": 10,
  "checks": [{ "node_path": "/root/Lab", "property": "moves", "equals": 1 }],
  "min_changed_pixels": 1000
}
```

### Movement in one picture

A single screenshot does not show how something moves. With `count`, `live_take_screenshot` joins several moments into one picture, here a jump in 9 steps:

```json
{
  "count": 9, "every": 4,
  "sequence": [
    { "at_frame": 0, "event": { "type": "key", "key": "Space", "pressed": true } },
    { "at_frame": 4, "event": { "type": "key", "key": "Space", "pressed": false } }
  ]
}
```

### Exact physics steps

Start with `live_run_scene` and `{"frozen": true}`, then move time with `live_step_frames`:

```json
{ "until": "node.is_on_floor()", "node_path": "/root/Main/Player" }
```

The game stops again on the frame where the player lands, at most 600 frames later.

### Several measurements in one report

`live_review_run` runs the steps in order, undoes temporary scene changes and writes an HTML report:

```json
{
  "steps": [
    { "tool": "take_screenshot" },
    { "tool": "drawcall_analyze" },
    { "tool": "gpu_profile", "args": { "frames": 100, "warmup": 40 } }
  ]
}
```

## How many commands the client sees

Set `GODOT_PLUS_CATALOG` in the `env` block of the client:

| Value | Commands | Context, about |
|---|---|---|
| `compact` | 11 | 3,100 tokens |
| `base`, default | 53 | 13,000 tokens |
| `all`, default in Codex | 329 | 68,000 tokens |

In every mode `catalog_find` searches all commands and `catalog_call` runs what it finds. `catalog_groups` adds a whole area to the list, for example `performance` or `lighting`.

## Security

The server runs on your computer and does what you could do in Godot yourself. That includes running GDScript and writing files, so:

- open only projects you trust and keep them in version control
- connect only clients you trust
- before you export a release, [remove the addon](docs/LIVE.md#updating-and-removing): `npx -y godot-mcp-plus@latest remove "/path/to/my-game"`

The editor, the game and the server talk over `127.0.0.1` on a random port with one-time keys. In a normal start of your project the addon stays passive.

## Tested with

Every command was called at least once on Windows 11 with Godot 4.8, see the [check table](docs/VERIFICATION.md). The commands that work without an open editor are also tested on Linux on every push. Not tested yet: the editor on Linux and macOS, C# projects in the .NET edition of Godot 4.8, a full game export.

## Documentation

- [Guide](docs/GUIDE.md): groups, naming, tests, time control
- [Editor and game](docs/LIVE.md), [Diagnostics](docs/LABS.md), [Lighting and effects](docs/LIGHTING.md), [Shaders](docs/SHADER_LAB.md)
- [All commands](docs/CATALOG.md)
- [Contributing](CONTRIBUTING.md)

## Credits

This project continues [godot-mcp](https://github.com/Coding-Solo/godot-mcp) by Solomon Elias. It uses [godot-mcp-bridge](https://github.com/TomasLucasUTN/godot-mcp-bridge) by Tomas Lucas and Tomer Yud, and the open-source editor plugin of [Godot MCP Pro](https://github.com/youichi-uda/godot-mcp-pro) by Youichi Uda. All three are under the MIT license, see [third-party notices](THIRD_PARTY_NOTICES.md).

## License

[MIT](LICENSE). Godot is a trademark of the Godot Foundation. This project is not affiliated with the Godot Foundation or with the authors of the projects above.
