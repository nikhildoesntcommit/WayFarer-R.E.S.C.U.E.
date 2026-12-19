/** Writes the app's predictions for the tests in Help (src/help/fieldTests.ts). Run after any change to the engine. */
import { writeFileSync } from 'node:fs';
import { predict } from '../src/help/fieldTests';

const p = predict();
writeFileSync('src/help/field-tests.json', `${JSON.stringify(p, null, 1)}\n`);
console.log(p);
