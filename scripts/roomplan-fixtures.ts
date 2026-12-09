/** Writes the SYNTHETIC RoomPlan captures used by the converter's tests (src/scan/roomplan/__tests__/fixtures). */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES } from '../src/scan/roomplan/__tests__/fixtures/make';

const dir = join(process.cwd(), 'src/scan/roomplan/__tests__/fixtures');
for (const [name, f] of Object.entries(FIXTURES)) writeFileSync(join(dir, `${name}.json`), JSON.stringify(f(), null, 1) + '\n');
console.log(`wrote ${Object.keys(FIXTURES).length} synthetic RoomPlan captures to ${dir}`);
