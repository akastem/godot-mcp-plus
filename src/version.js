import fs from 'node:fs';
export const VERSION=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
// Names used before the project was renamed keep working.
export const setting=name=>process.env['GODOT_PLUS_'+name]??process.env['GODOT_STUDIO_'+name];
