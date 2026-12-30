// Seeds the test database and its own search index once, before the integration tests.
import { execFileSync } from 'node:child_process';
import { TEST_ENV } from '../../vite.config';

export default function setup() {
  execFileSync('npx', ['tsx', 'scripts/seed.ts'], { stdio: 'inherit', env: { ...process.env, ...TEST_ENV } });
}
