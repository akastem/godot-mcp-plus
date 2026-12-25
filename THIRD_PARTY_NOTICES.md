# Third-party notices

godot-mcp-plus is MIT-licensed and contains or uses the work of others. Their copyright notices and licenses stay in force.

| Project | Author | License | What is used here |
|---|---|---|---|
| [godot-mcp](https://github.com/Coding-Solo/godot-mcp) 0.1.1 | Solomon Elias and contributors | MIT, [LICENSE](LICENSE) | The base of this project: `src/index.ts`, `src/scripts/godot_operations.gd`, the standalone commands |
| [godot-mcp-bridge](https://github.com/TomasLucasUTN/godot-mcp-bridge) 1.3.0 | Tomer Yud, Tomas Lucas | MIT, [licenses/godot-mcp-bridge.txt](licenses/godot-mcp-bridge.txt) | npm dependency. Its Godot addon is copied into the user's project with changes made by `src/live.js` and `src/addon.js`, together with the license |
| [Godot MCP Pro](https://github.com/youichi-uda/godot-mcp-pro) 1.30.2, `addons/godot_mcp` only | Youichi Uda | MIT, [vendor/pro/LICENSE](vendor/pro/LICENSE) | 42 unmodified files of the editor plugin in `vendor/pro`, from commit [`47dc262`](https://github.com/youichi-uda/godot-mcp-pro/tree/47dc26224ceac19f1e885450c1807a1d250fb4f4/addons/godot_mcp) |

The server of Godot MCP Pro has a different license (PolyForm Shield 1.0.0). None of its code is included here.

Contributors of godot-mcp up to version 0.1.1: Solomon Elias, Brandon Chang, wcole3, iocron, Miguel Ripoll, Nikita, Lawrence Sinclair, raihaku. The full history is in the [original repository](https://github.com/Coding-Solo/godot-mcp/commits/main).

The other npm dependencies are not part of this repository. They are under the MIT, ISC, BSD-2-Clause and BSD-3-Clause licenses, and npm installs them with their own license files.

[GUT](https://github.com/bitwes/Gut) and [gdUnit4](https://github.com/godot-gdunit-labs/gdUnit4) are supported when the user has them installed. They are not included.
