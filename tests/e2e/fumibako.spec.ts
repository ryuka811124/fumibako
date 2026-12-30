// The main paths through the app in a real browser, on its own seeded database (scripts/e2e.sh).
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const files = path.resolve('var/e2e/demo-files');
const V1 = path.join(files, 'Web広告の運用業務委託契約書_あかね広告_v01.docx');
const V2 = path.join(files, 'Web広告の運用業務委託契約書_あかね広告_v02.docx');

async function signIn(page: Page, account: string) {
  await page.goto('/');
  await page.getByLabel('メールアドレス').fill(`${account}@fumibako.example`);
  await page.getByLabel('パスワード').fill('fumibako-demo');
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page.getByRole('navigation')).toBeVisible();
}

async function signOut(page: Page) {
  await page.getByRole('button', { name: 'ログアウト' }).click();
  await expect(page.getByLabel('メールアドレス')).toBeVisible();
}

test('registers a contract from its file, revises it and takes it through approval', async ({ page }) => {
  await signIn(page, 'ogawa');
  await page.goto('/contracts/new');
  await page.locator('input[type=file]').setInputFiles(V1);
  // the terms read out of the file, with the sentence they came from
  await expect(page.getByText('同一条件でさらに12か月間自動的に更新')).toBeVisible();
  await expect(page.getByLabel('契約名')).toHaveValue('Web広告の運用業務委託契約書');
  await expect(page.getByLabel('契約金額（円・税別）')).toHaveValue('14400000');
  await page.getByRole('button', { name: '下書きとして登録' }).click();
  await expect(page.getByRole('heading', { name: 'Web広告の運用業務委託契約書' })).toBeVisible();

  await page.getByRole('button', { name: 'チェックアウト' }).click();
  await page.getByRole('button', { name: /チェックイン（新しい版）/ }).click();
  await page.locator('.modal input[type=file]').setInputFiles(V2);
  await page.locator('.modal textarea').fill('先方コメント反映（損害賠償の上限を追加）');
  await page.getByRole('button', { name: '保存してチェックイン' }).click();
  await expect(page.locator('.head-badges, .page-head').getByText('版 0.2')).toBeVisible();

  await page.getByRole('tab', { name: /版の履歴/ }).click();
  const boxes = page.locator('table.versions input[type=checkbox]');
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.getByRole('button', { name: '選んだ2つの版を比較' }).click();
  await expect(page.getByText('追加 1')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: '承認を申請' }).click();
  await expect(page.getByText('役員決裁（契約金額 1,000万円以上')).toBeVisible();
  await page.getByRole('button', { name: '申請する' }).click();
  await expect(page.getByText('承認待ち').first()).toBeVisible();
  const url = page.url().replace(/\?.*/, '');
  await signOut(page);

  for (const who of ['ishida', 'morimoto', 'takagi']) {
    await signIn(page, who);
    await page.goto(url + '?tab=approval');
    await page.getByRole('button', { name: '承認する' }).click();
    await expect(page.getByText('承認しました').first()).toBeVisible();
    await signOut(page);
  }

  await signIn(page, 'ogawa');
  await page.goto(url + '?tab=versions');
  await expect(page.locator('table.versions tbody tr').first()).toContainText('1.0');
  await expect(page.locator('table.versions tbody tr').first()).toContainText('発行版');
});

test('search: prefixes, facets and highlights, trimmed to what the reader may see', async ({ page }) => {
  await signIn(page, 'morimoto');
  await page.goto('/search');
  const box = page.getByLabel('検索語', { exact: true });
  await box.fill('損害賠償 相手:青葉');
  await box.press('Enter');
  await expect(page.getByText('取引先＝株式会社青葉物流')).toBeVisible();
  await expect(page.locator('.hits mark').first()).toBeVisible();
  const count = Number((await page.locator('.results-head strong').first().innerText()).replace(/\D/g, ''));
  expect(count).toBeGreaterThan(0);
  await signOut(page);

  await signIn(page, 'ogawa');
  await page.goto('/search?q=' + encodeURIComponent('損害賠償 相手:青葉'));
  await expect(page.getByText(/一致する文書はありません/)).toBeVisible();
});

test('the audit report verifies the hash chain', async ({ page }) => {
  await signIn(page, 'fujii');
  await page.goto('/audit');
  await expect(page.getByText('操作の記録', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '改ざんを検証' }).click();
  await expect(page.getByText(/件の記録を検証：改ざんなし/)).toBeVisible();
});

test('a member cannot open confidential board minutes', async ({ page }) => {
  await signIn(page, 'fujii');
  await page.goto('/search?q=' + encodeURIComponent('取締役会議事録'));
  const link = page.locator('.hits a').first();
  const href = await link.getAttribute('href');
  await signOut(page);
  await signIn(page, 'ogawa');
  await page.goto(href!);
  await expect(page.getByText('文書が見つかりません')).toBeVisible();
});
