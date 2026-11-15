/** Writes docs/format/plan-v3.schema.json from the description in src/model/format.ts. usage: npm run gen:schema */
import { writeFileSync } from 'node:fs';
import { schemaDocument } from '../src/model/schemaDoc';

writeFileSync('docs/format/plan-v3.schema.json', schemaDocument());
console.log('docs/format/plan-v3.schema.json written');
