import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const cesiumBuildDir = path.join(rootDir, 'node_modules', 'cesium', 'Build', 'Cesium');
const targetDir = path.join(rootDir, 'public', 'cesiumStatic');

const subdirs = ['Workers', 'ThirdParty', 'Assets', 'Widgets'];

if (!fs.existsSync(cesiumBuildDir)) {
  console.warn('[syncCesiumAssets] node_modules/cesium not found, skipping.');
  process.exit(0);
}

fs.mkdirSync(targetDir, { recursive: true });

for (const dir of subdirs) {
  const src = path.join(cesiumBuildDir, dir);
  const dest = path.join(targetDir, dir);
  if (!fs.existsSync(dest)) {
    fs.cpSync(src, dest, { recursive: true });
  }
}
