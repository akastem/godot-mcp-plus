import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

const path=name=>fileURLToPath(new URL('../'+name,import.meta.url));
fs.chmodSync(path('build/index.js'),0o755);
fs.cpSync(path('src/scripts'),path('build/scripts'),{recursive:true});
fs.copyFileSync(path('licenses/godot-mcp-bridge.txt'),path('build/BRIDGE-LICENSE.txt'));
