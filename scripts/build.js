import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';

// Get the directory name
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Make the build/index.js file executable
fs.chmodSync(path.join(__dirname, '..', 'build', 'index.js'), '755');

// Copy the scripts directory to the build directory
try {
  // Ensure the build/scripts directory exists
  for (const file of ['workbench.gd','watch.gd','attach.gd','step.gd','route.gd.inc']) fs.copySync(path.join(__dirname,'../src/scripts',file),path.join(__dirname,'../build/scripts',file));
  fs.ensureDirSync(path.join(__dirname, '..', 'build', 'scripts'));
  fs.copyFileSync(path.join(__dirname,'../src/scripts/shader_lab.gd'),path.join(__dirname,'../build/scripts/shader_lab.gd'));
  for(const file of ['studio.gd','studio_play.gd']) fs.copyFileSync(path.join(__dirname,'../src/scripts',file),path.join(__dirname,'../build/scripts',file));
  fs.copyFileSync(path.join(__dirname,'../src/scripts/flicker.gd'),path.join(__dirname,'../build/scripts/flicker.gd'));
  fs.copyFileSync(path.join(__dirname, '../src/scripts/lighting.gd'),
    path.join(__dirname, '../build/scripts/lighting.gd'));
  fs.copyFileSync(path.join(__dirname, '../licenses/godot-mcp-bridge.txt'),
    path.join(__dirname, '../build/BRIDGE-LICENSE.txt'));
  fs.copyFileSync(path.join(__dirname, '../src/scripts/live_probe.gd'),
    path.join(__dirname, '../build/scripts/live_probe.gd'));
  
  // Copy the godot_operations.gd file
  fs.copyFileSync(
    path.join(__dirname, '..', 'src', 'scripts', 'godot_operations.gd'),
    path.join(__dirname, '..', 'build', 'scripts', 'godot_operations.gd')
  );
  
  console.log('Successfully copied godot_operations.gd to build/scripts');
} catch (error) {
  console.error('Error copying scripts:', error);
  process.exit(1);
}

console.log('Build scripts completed successfully!');
