// Find and run all Node.js test files. The Deno test is run separately.
// Run all Node.js tests with: node tests/run-tests.js
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const directory = fileURLToPath(new URL('.', import.meta.url));
const files = readdirSync(directory).filter(name => name.endsWith('-test.js') && name !== 'remainder-test.js').sort();
const result = spawnSync(process.execPath, ['--test', ...files.map(name => join(directory, name))], { stdio: 'inherit' });
if (result.error) {
    console.error(result.error);
    process.exitCode = 1;
}
else
    process.exitCode = result.status ?? 1;
