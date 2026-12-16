// GUI エディタのブラウザ動作確認（Playwright が必要）。先に npm run harness を実行する。
// 使い方: node scripts/smoke.cjs <スクリーンショット出力先>
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1000, height: 600 } });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto('file://' + process.cwd() + '/harness/dist/index.html');
  await p.waitForSelector('.fd-node');
  await p.waitForTimeout(400);
  const shot = process.argv[2];
  await p.screenshot({ path: shot + '/1-initial.png' });
  // ノード D を選択 → 次(+)で追加 → ラベル入力
  await p.locator('.react-flow__node[data-id="D"]').click();
  await p.waitForTimeout(100);
  await p.screenshot({ path: shot + '/2-selected.png' });
  await p.locator('.react-flow__node[data-id="D"] .fd-plus-right').click();
  await p.waitForSelector('textarea.fd-node-input');
  await p.keyboard.type('対策');
  await p.keyboard.press('Shift+Enter');
  await p.keyboard.type('2行目');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(200);
  // B を選択して削除
  await p.locator('.react-flow__node[data-id="B"]').click();
  await p.keyboard.press('Delete');
  await p.waitForTimeout(100);
  // Undo → B が戻る
  await p.keyboard.press('Control+z');
  await p.waitForTimeout(100);
  const hasB = await p.locator('.react-flow__node[data-id="B"]').count();
  // ダブルクリックで C のラベル編集
  await p.locator('.react-flow__node[data-id="C"]').dblclick();
  await p.waitForSelector('textarea.fd-node-input');
  await p.keyboard.press('Control+a');
  await p.keyboard.type('原因2（改）');
  await p.keyboard.press('Enter');
  // ドラッグで A を移動 → 手動配置
  const a = await p.locator('.react-flow__node[data-id="A"]').boundingBox();
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 80, { steps: 8 });
  await p.mouse.up();
  await p.waitForTimeout(200);
  await p.screenshot({ path: shot + '/3-edited.png' });
  await p.getByRole('button', { name: '保存' }).click();
  await p.waitForTimeout(200);
  const saved = await p.evaluate(() => window.__save);
  console.log('hasB after undo:', hasB);
  console.log('---saved---\n' + saved);
  console.log('errors:', errs);
  await b.close();
})();
