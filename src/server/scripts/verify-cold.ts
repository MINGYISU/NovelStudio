import { verifyColdBackupPath } from '../services/cold-backup.ts';

// `npm run verify:cold -- <backup>`: a v2 backup folder or a v1 `.novelstudio.json` file. Checks the
// checksums, the structure, the schemas and the counts. Reads only.
const target = process.argv[2];
if (!target) {
  console.error('Usage: npm run verify:cold -- <backup folder or file>');
  process.exit(2);
}
const result = await verifyColdBackupPath(target);
console.log(`checksum: ${result.checksum}`);
if (result.stats) console.log(`contents: ${JSON.stringify(result.stats)}`);
for (const problem of result.problems) console.error(`problem: ${problem}`);
console.log(result.ok ? 'OK' : 'FAILED');
process.exit(result.ok ? 0 : 1);
