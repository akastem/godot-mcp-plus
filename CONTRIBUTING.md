# Contributing

Bug reports, ideas and pull requests are welcome.

## Reporting a bug

Open an [issue](https://github.com/akastem/godot-mcp-plus/issues) with:

- what you asked for, what happened and what you expected
- the output of `npx -y godot-mcp-plus@latest doctor <project>`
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
src/index.ts         Server and the `cli_` commands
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
tests/               Test suites, their test projects (fixture, hall, hud), suites for GUT and gdUnit4 (suites) and stand-ins for both (frameworks)
docs/                Documentation
build/               Compiled output, generated
```

### Test suites

`npm test` runs in CI on Windows, Linux and macOS, `tests/offline.mjs` and `npm run test:frameworks` on Linux with a real Godot. The suites below need `GODOT_PATH` and nothing else: every project they open is in `tests`. They write only to `build/qa`. Most of them open a real editor:

| Command | Checks |
|---|---|
| `node tests/coverage.mjs` | Every bridge command. `TEST_RESTART=1` adds the editor restart |
| `node tests/first_game.mjs` | A small game built, run and checked with the default list alone |
| `node tests/live.mjs` | Editing, undo, input, pictures, collisions |
| `node tests/studio.mjs` | Measurements and reports |
| `node tests/shader_lab.mjs` | Shader commands |
| `node tests/queue.mjs` | Parallel calls and merged commands |
| `node tests/editor_eval.mjs` | GDScript in the editor: errors, refusals, undo, checkpoints |
| `node tests/series.mjs` | A series of pictures: exact spacing, input, crop. `ADDONS_DIR` with the `addons` folder of an earlier version also checks the update |
| `node tests/session.mjs` | Projects of another Godot version, events of the start, arguments for the game, closing the editor. `ADDONS_DIR` as above |
| `node tests/shots.mjs` | Pictures from a list of poses, light numbers of known pictures, sizes in a stretched window |
| `node tests/ui_check.mjs` | Interface check: each kind of problem, no false ones, stretch settings |
| `node tests/script_profile.mjs` | Script profiler against functions of known cost |
| `node tests/cancel.mjs` | Progress and cancellation of commands in the game |
| `node tests/jobs.mjs` | The same for tests, exports and smoke tests, no process left behind |
| `node tests/patience.mjs` | Very slow, hanging and rarely drawing games: long measurements, time limits, stopping |
| `node tests/results.mjs` | Answers against reality: colors with 2D HDR, edits inside instances, held keys, restored poses, stretched windows, two clients |
| `node tests/steps.mjs` | Frozen start, exact steps, C# build |
| `node tests/attach.mjs` | Joining an open editor, installing into it, doctor, removal |
| `node tests/standalone.mjs build/qa` | Commands without an open editor |
| `node tests/offline.mjs` | The same commands on inherited and nested scenes, their UIDs, refusals, leftover processes |
| `node tests/stuck.mjs` | Breakpoints during a measurement, failed background jobs |
| `npm run test:leaks` | Breakpoint cleanup |
| `npm run test:frameworks` | Downloads GUT and gdUnit4, runs both without an editor and compares them with the stand-ins |
| `node tests/gdunit.mjs` | gdUnit4 through the server: failures, skipped tests, orphans, broken and empty suites |
| `node tests/lighting.mjs` | Lighting commands in `tests/hall`: each effect must change the picture and come back |
| `npm run test:writes` | Commands that write, on copies of `tests/hall` and `tests/hud`, checked by a second Godot |

`node tests/evidence.mjs` rebuilds `docs/VERIFICATION.md` from the traces of these suites. `node tests/reconnect.mjs` checks the registration of a client, pass it as JSON on stdin. `build/qa` can be deleted at any time.

Suites that run GUT or gdUnit4 use the releases from `node scripts/frameworks.js`, or the small stand-ins in `tests/frameworks` without them. The script pins the commit and the checksum of each release and keeps them in `build/frameworks`. `GUT_DIR` and `GDUNIT_DIR` select another copy. To move to a new release, change its entry in the script and run `npm run test:frameworks`.

A suite may download a public release with a pinned checksum. It must not need a project that others cannot get.

Do not run two suites at once on projects with the same name in `project.godot`: they share `user://` and the Vulkan pipeline cache.

### Adding a command

First check whether an existing command can take a new parameter. If not:

1. Describe it in `src/catalog.js`: name, group, input schema, provider. `cli_` commands, which start a Godot process of their own, are declared in `src/index.ts`. A command of our own also needs a group in `ours`. Add it to the default list `base` if an ordinary game cannot be built, run or checked without it and no listed command does the same. Everything else has to be found by `catalog_find` with the words of a user.
2. Implement it in `src/services.js`, `src/scripts/workbench.gd` or the matching module. A command that writes needs `dry_run` or undo.
3. If a script of the addon changed, raise `marker` in `src/live.js`, add the hashes of the replaced files to `src/shipped.js` and update the digest in `tests/install.mjs`. Otherwise existing projects keep the old script.
4. Test the effect and the expected refusal on a disposable project.
5. If the command takes seconds in the game, create a `Job` before its first `await`, ask `job.over(done, total)` in its loop and restore everything before it answers `Job.CANCELLED`. In Node, waiting code calls `check()`.
6. Run `npm run audit` to refresh `docs/CATALOG.md`, then `npm test`.

Names say what happens: area and action (`live_scene_search`, `live_flicker_measure`) or, like the commands of the bridge, action and object (`live_set_mesh`). Avoid a bare noun such as `live_flicker`. `live_` is for the open editor and the running game, `cli_` for a separate Godot process.

Published names keep working. When you rename or merge a command, leave the old name as an alias.

## Releasing

1. `npm version <version> --no-git-tag-version`. A number that was published once cannot be used again.
2. `npm test`, then `npm publish --dry-run`. A warning about `bin` means that `npx` will not start the package.
3. Push and wait for the tests on three systems.
4. `npm publish`, then tag the commit and write the release notes.

## Pull requests

Keep one topic per pull request and say how you tested it. By contributing you agree that your work is published under the [MIT license](LICENSE).
