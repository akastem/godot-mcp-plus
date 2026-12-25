# Contributing

Bug reports, ideas and pull requests are welcome.

## Reporting a bug

Open an [issue](https://github.com/akastem/godot-mcp-plus/issues) with:

- what you asked for, what happened and what you expected
- the output of `node build/index.js doctor <project>`
- your system, Godot version and MCP client
- errors from `.godot/live-editor.log` in the project, without private data

## Development

```sh
npm ci            # installs and builds
npm test          # needs no Godot
npm run watch     # rebuilds TypeScript on change
npm run inspector # calls the server by hand
```

`DEBUG=true` prints the server's debug messages to stderr.

### Structure

```
src/index.ts         Server and the standalone commands
src/catalog.js       Names, groups, schemas and search
src/live.js          Editor and game sessions, addon installation
src/addon.js         Changes to the bridge addon
src/shipped.js       Hashes of the addon files of earlier versions
src/progress.js      Progress and cancellation of a call
src/services.js      Commands that combine several steps
src/headless.js, src/gut.js, src/gdunit.js   Tests in a separate Godot
src/lighting.js, src/shader_lab.js, src/studio.js   Measurements
src/scripts/         GDScript added to the addon
vendor/pro/          Third-party plugin files, do not edit
tests/               Test suites and the test project
docs/                Documentation
build/               Compiled output, generated
```

### Test suites

`npm test` runs in CI on Windows, Linux and macOS, `tests/offline.mjs` on Linux with a real Godot. All suites below need `GODOT_PATH` and write only to `build/qa`. Most of them open a real editor:

| Command | Checks |
|---|---|
| `node tests/coverage.mjs build/qa` | Every bridge command. `GUT_DIR` and `TEST_RESTART=1` add GUT and the editor restart |
| `node tests/live.mjs build/qa` | Editing, undo, input, pictures, collisions |
| `node tests/studio.mjs build/qa` | Measurements and reports |
| `node tests/shader_lab.mjs build/qa` | Shader commands |
| `node tests/queue.mjs` | Parallel calls and merged commands |
| `node tests/editor_eval.mjs` | GDScript in the editor: errors, refusals, undo, checkpoints |
| `node tests/series.mjs` | A series of pictures: exact spacing, input, crop. `ADDONS_DIR` with the `addons` folder of an earlier version also checks the update |
| `node tests/ui_check.mjs` | Interface check: each kind of problem, no false ones, stretch settings |
| `node tests/script_profile.mjs` | Script profiler against functions of known cost |
| `node tests/cancel.mjs` | Progress and cancellation of commands in the game |
| `node tests/jobs.mjs` | The same for tests, exports and smoke tests, no process left behind |
| `node tests/steps.mjs` | Frozen start, exact steps, C# build |
| `node tests/attach.mjs` | Joining an open editor, installing into it, doctor, removal |
| `node tests/standalone.mjs build/qa` | Commands without an open editor |
| `node tests/offline.mjs` | The same commands on inherited and nested scenes, their UIDs, refusals, leftover processes |
| `node tests/stuck.mjs` | Breakpoints during a measurement, failed background jobs |
| `npm run test:leaks` | Breakpoint cleanup |
| `node tests/gdunit.mjs` | Real gdUnit4. Set `GDUNIT_DIR` to its `addons/gdUnit4` folder |
| `node tests/lighting.mjs <folder>`, `npm run test:writes` | Written for the maintainer's own game projects, which are not published |

`node tests/evidence.mjs` rebuilds `docs/VERIFICATION.md` from the traces of these suites. `node tests/reconnect.mjs` checks the registration of a client, pass it as JSON on stdin. `build/qa` can be deleted at any time.

Do not run two suites at once on projects with the same name in `project.godot`: they share `user://` and the Vulkan pipeline cache.

### Adding a command

First check whether an existing command can take a new parameter. If not:

1. Describe it in `src/catalog.js`: name, group, input schema, provider. Standalone commands are declared in `src/index.ts`.
2. Implement it in `src/services.js`, `src/scripts/workbench.gd` or the matching module. A command that writes needs `dry_run` or undo.
3. If a script of the addon changed, raise `marker` in `src/live.js`, add the hashes of the replaced files to `src/shipped.js` and update the digest in `tests/install.mjs`. Otherwise existing projects keep the old script.
4. Test the effect and the expected refusal on a disposable project.
5. If the command takes seconds in the game, create a `Job` before its first `await`, ask `job.over(done, total)` in its loop and restore everything before it answers `Job.CANCELLED`. In Node, waiting code calls `check()`.
6. Run `npm run audit` to refresh `docs/CATALOG.md`, then `npm test`.

Published names keep working. When you rename or merge a command, leave the old name as an alias.

## Pull requests

Keep one topic per pull request and say how you tested it. By contributing you agree that your work is published under the [MIT license](LICENSE).
