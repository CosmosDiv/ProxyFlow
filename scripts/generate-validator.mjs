import { mkdir, readFile, writeFile } from 'node:fs/promises';
import Ajv from 'ajv';
import standaloneCode from 'ajv/dist/standalone/index.js';

const ajv = new Ajv({ allErrors: true, code: { source: true } });
const output = new URL('../node_modules/.cache/proxy-workflow/', import.meta.url);
await mkdir(output, { recursive: true });
for (const name of ['policy', 'snapshot']) {
  const schema = JSON.parse(await readFile(new URL(`../schemas/${name}.v1.schema.json`, import.meta.url)));
  await writeFile(new URL(`validate-${name}.cjs`, output), standaloneCode(ajv, ajv.compile(schema)));
}
const workbench = JSON.parse(await readFile(new URL('../schemas/policy.v2.schema.json', import.meta.url)));
await writeFile(new URL('validate-policy-v2.cjs', output), standaloneCode(ajv, ajv.compile(workbench)));
