// Writes the files used in the walkthrough into var/demo-files: a new outsourcing contract
// (draft 1) and the revision the partner sent back (draft 2: a cap on damages).
//   npx tsx scripts/demo-files.ts
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../server/config.js';
import { docx } from './lib/docgen.js';
import { PARTNERS } from './lib/seed-data.js';
import { contractDoc, type Edit, type Terms } from './lib/templates.js';

const partner = PARTNERS.find((p) => p.name === '株式会社あかね広告');
if (!partner) throw new Error('partner not found');
const title = 'Web広告の運用業務委託契約書';
const terms: Terms = { start: '2027-02-01', end: '2028-01-31', amount: 14_400_000, autoRenew: true, renewalMonths: 12, noticeDays: 90, signedOn: '2027-01-25' };
const dir = path.join(config.varDir, 'demo-files');
await mkdir(dir, { recursive: true });
const drafts: [string, Edit[]][] = [
  ['v01', []],
  ['v02', ['cap']]
];
for (const [v, edits] of drafts) {
  const file = path.join(dir, `${title}_あかね広告_${v}.docx`);
  await writeFile(file, await docx(contractDoc('SVC', title, partner, terms, new Set(edits))));
  console.log(file);
}
