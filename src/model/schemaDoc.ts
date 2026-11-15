import { FORMAT_VERSION, projectSchema } from './format';
import { toJsonSchema } from './schema';

/** The published JSON Schema document, as text. A test fails if the committed file differs from this. */
export function schemaDocument(): string {
  return `${JSON.stringify({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: `https://wayfarer-rescue.example/format/plan-v${FORMAT_VERSION}.schema.json`,
    title: `WayFarer R.E.S.C.U.E. project, format version ${FORMAT_VERSION}`,
    ...toJsonSchema(projectSchema),
  }, null, 2)}\n`;
}
