# godot-mcp-plus

[![test](https://github.com/akastem/godot-mcp-plus/actions/workflows/test.yml/badge.svg)](https://github.com/akastem/godot-mcp-plus/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Godot 4.8](https://img.shields.io/badge/Godot-4.8-478cbf?logo=godotengine&logoColor=white)
![Node 18.19+](https://img.shields.io/badge/Node.js-18.19%2B-339933?logo=nodedotjs&logoColor=white)

An [MCP](https://modelcontextprotocol.io) server that lets an AI assistant work in Godot 4 the way a developer does: edit scenes in the open editor, run the game, press keys, look at the picture, stop on breakpoints, measure and check the result.

**Quick install.** Copy this text and give it to your AI assistant, it will do the rest:

```text
Install the Godot MCP server for me: https://github.com/akastem/godot-mcp-plus

Read https://raw.githubusercontent.com/akastem/godot-mcp-plus/main/README.md
and follow the sections "Install" and "Connect your client":
1. Check Node.js and find my Godot. If one is missing or too old, ask me before you install anything.
2. Clone the repository into a permanent folder outside my game projects and run npm ci there.
3. Run doctor. If it does not find my Godot, set GODOT_PATH and run it again.
4. Connect the server to the client you are running in. Keep my other MCP servers and settings.
5. Tell me what you changed and whether I need to restart the client.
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
git clone https://github.com/akastem/godot-mcp-plus.git
cd godot-mcp-plus
npm ci
```

`npm ci` also builds the server. It works the same way on Windows, macOS and Linux.

### Connect with one command

```sh
node build/index.js connect claude-code
```

Instead of `claude-code` you can write `codex`, `cursor`, `claude-desktop`, `windsurf` or `gemini`. Then restart the client and go on to the [first run](#first-run).

The command finds Godot and adds the server to the settings of the client. Your other servers stay. If the settings are a JSON file, it keeps a backup next to it. If there is already another server named `godot`, it changes nothing and says so.

The rest of this section is for other clients and for a Godot that was not found.

### Find your Godot

The server looks for Godot in `PATH`, in the usual folders for programs, in folders that start with `Godot` in your home folder and on the system drive, and in Steam. It takes the newest stable version. It does not look in `Downloads`.

To choose another one, set `GODOT_PATH` to the full path of the executable before `connect`, `setup` or `doctor`:

| System | Usual path |
|---|---|
| Windows | `C:/Godot/Godot_v4.8-stable_win64_console.exe`, the file with `_console` in its name |
| macOS | `/Applications/Godot.app/Contents/MacOS/Godot` |
| Linux | `/home/you/Godot/Godot_v4.8-stable_linux.x86_64`, or the output of `which godot` if you installed a package |

On Linux make a downloaded file executable first: `chmod +x <file>`.

### Get ready-made settings

`setup` changes nothing in your clients. It prints the connection commands with your real paths, so you can copy them:

```sh
# macOS, Linux
GODOT_PATH="/path/to/godot" node build/index.js setup
```

```powershell
# Windows PowerShell
$env:GODOT_PATH = "C:/path/to/godot_console.exe"; node build/index.js setup
```

## Connect your client

[One command](#connect-with-one-command) does this for six clients. To do it by hand, replace `/path/to/godot` and `/path/to/godot-mcp-plus` with your full paths. On Windows they start with a drive, for example `C:/Tools/godot-mcp-plus`. Write them with forward slashes, a single `\` breaks JSON and TOML.

### Claude Code

```sh
claude mcp add godot -s user -e "GODOT_PATH=/path/to/godot" -- node "/path/to/godot-mcp-plus/build/index.js"
```

### Codex

```sh
codex mcp add godot --env "GODOT_PATH=/path/to/godot" -- node "/path/to/godot-mcp-plus/build/index.js"
```

Or in `~/.codex/config.toml`:

```toml
[mcp_servers.godot]
command = "node"
args = ["/path/to/godot-mcp-plus/build/index.js"]
env = { GODOT_PATH = "/path/to/godot" }
```

### Cursor, Claude Desktop, Windsurf, Cline, Gemini CLI

They all read the same JSON:

```json
{
  "mcpServers": {
    "godot": {
      "command": "node",
      "args": ["/path/to/godot-mcp-plus/build/index.js"],
      "env": { "GODOT_PATH": "/path/to/godot" }
    }
  }
}
```

| Client | Where to put it |
|---|---|
| Cursor | `~/.cursor/mcp.json`, or `.cursor/mcp.json` in the project |
| Claude Desktop | Settings → Developer → Edit Config |
| Windsurf | Open the MCP config file from the Cascade settings |
| Cline | MCP Servers → Configure |
| Gemini CLI | `~/.gemini/settings.json` |

`~` is your home folder, on Windows `C:/Users/<you>`.

### VS Code

Create `.vscode/mcp.json` in the project. The top key here is `servers`:

```json
{
  "servers": {
    "godot": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/godot-mcp-plus/build/index.js"],
      "env": { "GODOT_PATH": "/path/to/godot" }
    }
  }
}
```

### Zed

In `settings.json`:

```json
{
  "context_servers": {
    "godot": {
      "command": "node",
      "args": ["/path/to/godot-mcp-plus/build/index.js"],
      "env": { "GODOT_PATH": "/path/to/godot" }
    }
  }
}
```

### OpenCode

```sh
opencode mcp add godot --env "GODOT_PATH=/path/to/godot" -- node "/path/to/godot-mcp-plus/build/index.js"
```

Any other client that starts stdio servers works too: the command is `node <path>/build/index.js`.

If a desktop client says that it cannot find `node`, put the full path to Node.js in `command`. `which node` prints it on macOS and Linux, `where.exe node` on Windows. This often happens on macOS when Node.js comes from a version manager.

## First run

Close the project in Godot and ask the assistant:

> Open my project /path/to/my-game in Godot, install the addon, run the main scene and show me a screenshot.

It calls `live_open` with `install: true`. This copies the addon to `addons/godot_mcp`, enables it in `project.godot` and keeps a backup of that file in `.godot`. Later sessions just open the project, or join the editor if it is already open.

If something does not work, check the setup:

```sh
node build/index.js doctor "/path/to/my-game"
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
- before you export a release, [remove the addon](docs/LIVE.md#updating-and-removing): `node build/index.js remove "/path/to/my-game"`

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
