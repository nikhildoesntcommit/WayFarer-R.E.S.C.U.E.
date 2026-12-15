// npm run native:model: fetches the depth model the iPhone app uses for the net on phones without LiDAR.
// Apple's Core ML build of Depth Anything V2 (small), Apache-2.0, a fixed revision, checked by its SHA-256.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const FROM = 'https://huggingface.co/apple/coreml-depth-anything-v2-small/resolve/cfef6f6f2a70783dedc0bfae40cecbc2052285d3/DepthAnythingV2SmallF16P6.mlpackage/';
const TO = join(import.meta.dirname, '../ios/App/Model/RoomDepth.mlpackage');
const FILES = {
  'Manifest.json': '70e469c0359c89851bde4cdc1d89bf13fa06d4fccd8907b9b5f744e548ecaadf',
  'Data/com.apple.CoreML/model.mlmodel': 'ee53b8f7e1682a66857b5a3d54cf04a97d89a98cf7b5979b5d726aaf9c24ad70',
  'Data/com.apple.CoreML/weights/weight.bin': '3e9bcccc9e35ae6f9759551f481a3b77226510bd74536e059ee9780dda618381',
};
const sha = (b) => createHash('sha256').update(b).digest('hex');
for (const [f, want] of Object.entries(FILES)) {
  const to = join(TO, f);
  if (existsSync(to) && sha(readFileSync(to)) === want) continue;
  const r = await fetch(FROM + f);
  if (!r.ok) throw new Error(`${f}: ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  if (sha(b) !== want) throw new Error(`${f} is not the file expected (SHA-256 ${sha(b)})`);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, b);
  console.log(`${f}: ${(b.length / 1e6).toFixed(1)} MB`);
}
console.log('The depth model is in place.');
