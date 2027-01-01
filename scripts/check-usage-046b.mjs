import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkMembership } from './check-membership-046c.mjs';
import { chromium } from 'playwright-core';
import { digestIdentity, identityVersion, stableNodeId } from '../src/identity.mjs';
import { sourceResourceId } from '../src/resources.mjs';

if (!process.env.PW_CHROME) throw new Error('Set PW_CHROME to the verified Chromium/Chrome binary.');

const editorUrl = pathToFileURL(resolve('dist/editor.html')).href;
const shotsDir = process.env.PW_SHOTS_DIR ? resolve(process.env.PW_SHOTS_DIR) : null;
const work = await mkdtemp(join(tmpdir(), 'proxy-workflow-046b-browser-'));

async function mkNode(name, port, source = 'Blue') {
  const proxy = { name, type: 'socks5', server: '192.0.2.8', port };
  const id = await stableNodeId(proxy);
  const resourceId = await sourceResourceId(id, source);
  return { id, resourceId, name, protocol: 'socks5', sourceId: source, attributes: {}, eligibility: { accepted: true } };
}

async function build046bDraft({ includeLanding = true, normalName = 'N', morningInclude = null, backupInclude = [], morningRule = null } = {}) {
  const f1 = await mkNode('F1', 5101, 'Blue');
  const f2 = await mkNode('F2', 5102, 'Blue');
  const landing = await mkNode('L', 5103, 'Home');
  const normal = await mkNode(normalName, 5104, 'Blue');
  const nodes = includeLanding ? [f1, f2, landing, normal] : [f1, f2, normal];

  const template = {
    mode: 'rule',
    'rule-providers': {
      晨光: { type: 'file', behavior: 'domain', path: './rules/morning.yaml' },
    },
    'proxy-groups': [
      { name: '汇总', type: 'select' },
      { name: '晨光', type: 'select' },
      { name: '晨光-备用', type: 'select' },
      { name: '自动普通组', type: 'select' },
      { name: '测速组', type: 'url-test', url: 'https://cp.cloudflare.com/generate_204', interval: 300 },
      { name: 'Entry', type: 'select' },
    ],
    'sub-rules': {
      晨光: ['DOMAIN,sub.example.invalid,汇总'],
      work: [
        'DOMAIN-SUFFIX,work.example.invalid,晨光',
        'DOMAIN-SUFFIX,work.example.invalid,晨光',
      ],
    },
    rules: [
      'DOMAIN,chat.example.invalid,晨光',
      'IP-CIDR,192.0.2.0/24,晨光,no-resolve',
      'AND,((DOMAIN,combo.example.invalid),(DST-PORT,443)),汇总',
      'DOMAIN,晨光.example.invalid,汇总',
      'RULE-SET,晨光,汇总',
      'SUB-RULE,(DOMAIN,branch.example.invalid),晨光',
      'MATCH,汇总',
    ],
  };

  const gSpec = (include = []) => ({ mode: 'hybrid', match: { anyOf: [] }, include, exclude: [] });
  const policy = {
    schemaVersion: 2,
    identityVersion,
    profileId: 'b-lab',
    revision: 1,
    groups: {
      晨光: gSpec(morningInclude ?? [normal.id, 'i1-jia']),
      '晨光-备用': gSpec(backupInclude),
      自动普通组: gSpec([]),
      测速组: gSpec([]),
      Entry: gSpec([f1.id, f2.id]),
    },
    workbench: {
      contract: 'explicit-members-v1',
      templateId: await digestIdentity(template),
      layout: template['proxy-groups'].map(({ name }) => ({ base: name, name })),
      memberships: {
        汇总: { fixed: ['晨光', 'DIRECT'] },
        晨光: morningRule ? { rule: morningRule } : {},
        '晨光-备用': {},
        自动普通组: { rule: { op: 'and', items: [{ field: 'name', op: 'equals', values: ['N'] }] } },
        测速组: {},
        Entry: {},
      },
      nodeRoles: { [f1.id]: 'front', [f2.id]: 'front', [landing.id]: 'landing' },
      groupRoles: ['Entry'],
      derived: {
        'i1-jia': { name: '线路甲', nodeId: landing.id, autoName: false },
        'i1-yi': { name: '线路乙', nodeId: landing.id, autoName: false },
      },
    },
    chains: {
      overrides: {
        'i1-jia': { kind: 'node', id: f1.id },
        'i1-yi': { kind: 'group', name: 'Entry' },
      },
    },
  };

  const snapshot = {
    schemaVersion: 1, kind: 'preview', identityVersion, profileId: 'b-lab',
    admission: 'upstream', completeness: 'complete', capturedAt: '2026-01-01T00:00:00.000Z', nodes,
  };
  return {
    draft: { kind: 'proxy-workflow-standard-draft', schemaVersion: 1, policy, baseText: JSON.stringify(template, null, 2), sources: {}, snapshot },
    ids: { f1: f1.id, f2: f2.id, landing: landing.id, normal: normal.id },
  };
}

let browser;
try {
  if (shotsDir) await mkdir(shotsDir, { recursive: true });
  const shot = async (page, name) => {
    if (shotsDir) await page.screenshot({ path: join(shotsDir, name), fullPage: false, animations: 'disabled' });
  };

  const { draft } = await build046bDraft({ includeLanding: true });
  const draftPath = join(work, 'b-sample.json');
  await writeFile(draftPath, JSON.stringify(draft, null, 2));

  browser = await chromium.launch({ executablePath: resolve(process.env.PW_CHROME), headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
  const page = await context.newPage();
  const requests = [];
  const errors = [];
  page.on('request', req => { if (!req.url().startsWith('file:')) requests.push(req.url()); });
  page.on('pageerror', err => errors.push(err.message));
  page.on('dialog', d => d.accept());

  await page.goto(editorUrl, { waitUntil: 'domcontentloaded' });
  await page.locator('.shell').waitFor();

  // Import 0.4.6-B draft
  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(draftPath);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();

  // 1. B01: Direct references on 晨光 (4 rules + 1 parent = 5), no false positives, locate duplicate rule preserving unsaved template text, return!
  await page.locator('[data-act="view"][data-id="template"]').click();
  const rawBefore = await page.locator('#template-yaml-editor').inputValue();
  const unsavedMarker = rawBefore + '\n# unsaved-note';
  await page.locator('#template-yaml-editor').fill(unsavedMarker);

  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: '晨光' }).first().click();
  const usageCard = page.locator('details[data-group-usage="晨光"]');
  assert.equal(await usageCard.evaluate(el => el.open), false);
  await usageCard.locator('summary').click();
  assert.match(await usageCard.locator('summary').innerText(), /谁在引用本组\s*5/);
  assert.match(await usageCard.locator('summary').innerText(), /4 条规则 · 1 个上级组/);
  const usageText = await usageCard.innerText();
  assert.match(usageText, /DOMAIN,chat\.example\.invalid,晨光/);
  assert.match(usageText, /IP-CIDR,192\.0\.2\.0\/24,晨光,no-resolve/);
  assert.match(usageText, /sub-rules · work 第 2 条/);
  assert.doesNotMatch(usageText, /RULE-SET,晨光,汇总/);
  assert.doesNotMatch(usageText, /SUB-RULE/);
  await shot(page, 'b01-group-usage-light.png');

  // Click locate-rule on the SECOND duplicate sub-rule (sub-rules:work:1)
  await usageCard.locator('[data-act="locate-rule"][data-id="sub-rules:work:1"]').click();
  const highlighted = page.locator('[data-rule-id="sub-rules:work:1"].rule-highlight');
  await highlighted.waitFor();
  assert.equal(await page.locator('[data-rule-id="sub-rules:work:0"].rule-highlight').count(), 0, 'Duplicate rules must highlight exact occurrence only');
  assert.equal(await page.locator('#template-yaml-editor').inputValue(), unsavedMarker, 'Locating rule must NEVER clear or overwrite unsaved templateText');
  await shot(page, 'b02-template-rule-locate.png');

  // Return to 晨光 and verify usage card remains open
  await page.locator('[data-act="nav-back"]').click();
  assert.match(await page.locator('.detail-pane h3, .detail-pane h2, .detail-pane').first().innerText(), /晨光/);
  assert.equal(await page.locator('details[data-group-usage="晨光"]').evaluate(el => el.open), true);

  // Zero-reference group 晨光-备用
  await page.locator('.sidelist button', { hasText: '晨光-备用' }).first().click();
  await page.locator('details[data-group-usage="晨光-备用"] summary').click();
  assert.match(await page.locator('details[data-group-usage="晨光-备用"]').innerText(), /暂未发现直接引用/);

  // Entry group usage shows 线路乙 -> jump directly to 线路乙 detail
  await page.locator('.sidelist button', { hasText: 'Entry' }).first().click();
  const entryUsage = page.locator('details[data-group-usage="Entry"]');
  await entryUsage.locator('summary').click();
  assert.match(await entryUsage.innerText(), /线路乙/);
  await entryUsage.locator('[data-act="open-line"][data-id="i1-yi"]').click();

  // 2. B02 & B03: 线路乙 initially unassigned (0 groups), create a new custom group, multi-search select, Esc cancels with 0 edits, Apply + 1-step Undo!
  assert.match(await page.locator('.detail-pane').innerText(), /尚未加入策略组/);
  await shot(page, 'b03-line-detail-unassigned.png');

  // Create a new arbitrary long Chinese group name
  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('[data-act="newgroup"]:visible').first().click();
  const longGroupName = '自选通道-超长中文名称用于窄屏与多选测试';
  await page.locator('input[data-field="name"]').fill(longGroupName);
  await page.locator('[data-act="group-apply"]').click();

  // Return to 链式线路 -> 线路乙 -> open ＋ 加入策略组
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="lines"]').click();
  await page.locator('.sidelist button', { hasText: '线路乙' }).first().click();
  await page.locator('[data-act="line-assign"][data-id="i1-yi"]').click();

  // Zero recommendations / zero checked initially; Apply disabled; Entry locked!
  assert.equal(await page.locator('input[data-assign-group]:checked').count(), 0, 'Must have 0 pre-selected groups');
  assert.equal(await page.locator('[data-act="line-assign-apply"]').isDisabled(), true, 'Apply must be disabled when unchanged');
  assert.equal(await page.locator('input[data-assign-group="Entry"]').isDisabled(), true, 'Own front group Entry must be disabled');

  // Cross-search selection: search longGroupName -> check; search 晨光-备用 -> check; clear search -> both stay checked!
  await page.locator('input[data-field="assignQuery"]').fill('自选通道');
  await page.locator(`input[data-assign-group="${longGroupName}"]`).check();
  await page.locator('input[data-field="assignQuery"]').fill('晨光-备用');
  await page.locator('input[data-assign-group="晨光-备用"]').check();
  await page.locator('input[data-field="assignQuery"]').fill('');
  assert.equal(await page.locator('input[data-assign-group]:checked').count(), 2, 'Hidden selections must survive search changes');
  await shot(page, 'b04-line-assign-modal.png');

  // Press Escape -> zero edits
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.drawer').count(), 0);
  assert.match(await page.locator('.detail-pane').innerText(), /尚未加入策略组/);

  // Re-open, select 晨光 + 晨光-备用 + 自动普通组 + 测速组, verify health-check notice, Apply in ONE step!
  await page.locator('[data-act="line-assign"][data-id="i1-yi"]').click();
  for (const g of ['晨光', '晨光-备用', '自动普通组', '测速组']) {
    await page.locator(`input[data-assign-group="${g}"]`).check();
  }
  assert.match(await page.locator('.drawerbody').innerText(), /健康检查/);
  await page.locator('[data-act="line-assign-apply"]').click();
  assert.match(await page.locator('.detail-pane').innerText(), /所在策略组\s*4/);
  await shot(page, 'b05-line-detail-assigned-light.png');

  // Undo ONCE restores 0 assigned groups atomically!
  // First reset unsaved templateText so guardStaged lets undo proceed (explicitly testing guardStaged too!)
  await page.locator('[data-act="undo"]').click();
  assert.match(await page.locator('.notice').innerText(), /模板原文待检查或应用/, 'guardStaged must protect unsaved templateText before undo');
  await page.locator('[data-act="view"][data-id="template"]').click();
  await page.locator('[data-act="template-reset-text"]').click();
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="lines"]').click();
  await page.locator('[data-act="undo"]').click();
  assert.match(await page.locator('.detail-pane').innerText(), /尚未加入策略组/, '1-step Undo must restore all 4 groups atomically');

  // 3. Many-to-many & cross-view sync (group -> line -> matrix -> remove last group)
  await page.locator('[data-act="line-assign"][data-id="i1-yi"]').click();
  for (const g of ['晨光', '晨光-备用', '自动普通组']) {
    await page.locator(`input[data-assign-group="${g}"]`).check();
  }
  await page.locator('[data-act="line-assign-apply"]').click();

  // Group page 晨光 has BOTH 甲 and 乙; remove 乙 from 晨光
  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: '晨光' }).first().click();
  const morningText = await page.locator('.detail-pane').innerText();
  assert.match(morningText, /线路甲/);
  assert.match(morningText, /线路乙/);
  await page.locator('[data-act="removemember"][data-id="线路乙"]').click();

  // Check 线路乙 detail synced (2 groups left: 晨光-备用 & 自动普通组)
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="lines"]').click();
  await page.locator('.sidelist button', { hasText: '线路乙' }).first().click();
  assert.match(await page.locator('.detail-pane').innerText(), /所在策略组\s*2/);

  // Remove remaining 2 groups -> verify emptied-group REJECT hint & line retained & 自动普通组 keeps N without exclude
  await page.locator('[data-act="line-assign"][data-id="i1-yi"]').click();
  await page.locator('input[data-assign-group="晨光-备用"]').uncheck();
  await page.locator('input[data-assign-group="自动普通组"]').uncheck();
  assert.match(await page.locator('.drawerbody').innerText(), /将变为空组/);
  assert.match(await page.locator('.drawerbody').innerText(), /线路、前置与落地仍会保留/);
  await page.locator('[data-act="line-assign-apply"]').click();
  assert.match(await page.locator('.detail-pane').innerText(), /尚未加入策略组/);
  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: '自动普通组' }).first().click();
  assert.match(await page.locator('.detail-pane').innerText(), /\bN\b/);
  assert.doesNotMatch(await page.locator('.detail-pane').innerText(), /人工排除/);

  // Check F1 node detail shows 用作前置的链式线路 -> 线路甲
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="list"]').first().click();
  await page.locator('.sidelist button', { hasText: 'F1' }).first().click();
  assert.match(await page.locator('.detail-pane').innerText(), /用作前置的链式线路/);
  assert.match(await page.locator('.detail-pane').innerText(), /线路甲/);

  // 4. Dark theme screenshot & 390px mobile responsive checks
  await page.locator('[data-act="theme-set"][data-id="dark"]').click();
  await page.locator('[data-act="node-sub"][data-id="lines"]').click();
  await page.locator('.sidelist button', { hasText: '线路甲' }).first().click();
  await shot(page, 'b06-line-detail-dark.png');

  // Switch to 390px mobile viewport
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'b07-mobile-390-line-dark.png');
  await page.locator('[data-act="line-assign"][data-id="i1-jia"]').click();
  await shot(page, 'b08-mobile-390-assign-modal-dark.png');
  await page.keyboard.press('Escape');
  await page.locator('[data-act="theme-set"][data-id="light"]').click();
  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('select[data-field="mobilegroup"]').selectOption('group:晨光');
  const mobileNewGroup = page.locator('.mobilepick [data-act="newgroup"]');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    // Intrinsic select width must not push the adjacent action off-screen.
    await page.locator('select[data-field="mobilegroup"] option:checked').evaluate(option => {
      option.textContent = '很长的策略组名称'.repeat(15);
    });
    const box = await mobileNewGroup.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width, `Mobile New button fits at ${width}px: ${JSON.stringify(box)}`);
    await mobileNewGroup.click();
    await page.keyboard.press('Escape');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles({
    name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{broken'),
  });
  const mobileError = page.locator('.notice[role="alert"]');
  await mobileError.waitFor();
  for (const [width, fontSize] of [[390, ''], [320, '20px']]) {
    await page.setViewportSize({ width, height: 844 });
    await page.locator('.foot .foot-status').evaluate((el, size) => {
      el.style.fontSize = size;
      for (const line of el.children) line.style.fontSize = size;
    }, fontSize);
    const gap = await mobileError.evaluate(el => {
      const foot = document.querySelector('.foot');
      return foot.getBoundingClientRect().top - el.getBoundingClientRect().bottom;
    });
    assert.ok(gap >= 8, 'Notice must sit above the entire wrapping footer');
  }
  await mobileError.getByRole('button', { name: '关闭提示' }).click();
  await mobileError.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-act="view"][data-id="group"]').click();
  await shot(page, 'b09-mobile-390-group-usage-light.png');

  // 5. Paused landing scenario (L absent): paused lines directly inspectable in 链式线路 + 暂未生效 in 策略组 + 0 enabled matrix cells
  await page.setViewportSize({ width: 1280, height: 860 });
  const { draft: pausedDraft } = await build046bDraft({ includeLanding: false });
  const pausedPath = join(work, 'b-paused.json');
  await writeFile(pausedPath, JSON.stringify(pausedDraft, null, 2));
  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(pausedPath);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();

  await page.locator('[data-act="view"][data-id="issues"]').click();
  await page.locator('details[data-stale-panel] summary').first().click();
  await page.locator('[data-act="open-line"][data-id="i1-jia"]').click();
  assert.match(await page.locator('.detail-pane').innerText(), /线路甲/);
  assert.match(await page.locator('.detail-pane').innerText(), /已暂停/);
  assert.match(await page.locator('.detail-pane').innerText(), /晨光/);
  assert.equal(await page.locator('[data-act="line-assign"]').count(), 0, 'Missing-node ghost line must NOT offer new group assignment');
  await shot(page, 'b10-paused-line-detail.png');

  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: '晨光' }).first().click();
  assert.match(await page.locator('.detail-pane').innerText(), /暂未生效（1）/);

  // Draft export & re-import round-trip
  await page.locator('[data-act="view"][data-id="output"]').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-act="export-draft"]').click()]);
  const exportedPath = join(work, 'b-exported.json');
  await dl.saveAs(exportedPath);
  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(exportedPath);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();

  // 6. B-R2 & B-R3 regressions in real Chrome:
  //    a) Fresh empty page still says "尚未载入模板"
  const emptyPage = await context.newPage();
  emptyPage.on('request', req => { if (!req.url().startsWith('file:')) requests.push(req.url()); });
  emptyPage.on('pageerror', err => errors.push(err.message));
  await emptyPage.goto(editorUrl, { waitUntil: 'domcontentloaded' });
  await emptyPage.locator('[data-act="view"][data-id="template"]').click();
  assert.match(await emptyPage.locator('.page').innerText(), /尚未载入模板/);
  await emptyPage.close();

  //    b) Reload control draft: verify loaded template title is NOT "尚未载入模板", clear YAML -> empty & whitespace-only preserved across navigation!
  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(draftPath);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();

  await page.locator('[data-act="view"][data-id="template"]').click();
  assert.doesNotMatch(await page.locator('.page').innerText(), /尚未载入模板/, 'Loaded offline template must NOT say 尚未载入模板');
  assert.match(await page.locator('.page').innerText(), /已载入的 YAML 模板/);

  // Clear YAML to empty string ''
  await page.locator('#template-yaml-editor').fill('');
  assert.equal(await page.locator('[data-act="template-check"]').isDisabled(), true, 'Empty candidate must disable template-check');
  assert.equal(await page.locator('[data-act="template-export-text"]').isDisabled(), true, 'Empty candidate must disable export');
  assert.match(await page.locator('.foot').innerText(), /模板原文待检查或应用/);

  // Navigate to 晨光 -> locate sub-rules:work:1 -> empty YAML stays empty, NOT overwritten by baseText!
  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: '晨光' }).first().click();
  if (!await usageCard.evaluate(el => el.open)) await usageCard.locator('summary').click();
  await page.locator('details[data-group-usage="晨光"] [data-act="locate-rule"][data-id="sub-rules:work:1"]').click();
  await page.locator('[data-rule-id="sub-rules:work:1"].rule-highlight').waitFor();
  assert.equal(await page.locator('#template-yaml-editor').inputValue(), '', 'Cleared templateText must survive cross-page rule locate');
  assert.doesNotMatch(await page.locator('.page-head').innerText(), /与当前方案一致/);
  assert.match(await page.locator('.page-head').innerText(), /模板内容为空/);
  assert.equal(await page.locator('[data-act="template-check"]').isDisabled(), true);

  // B-R3: Click 查看组 on highlighted rule -> ← 返回 YAML 模板 restores EXACT highlight on sub-rules:work:1 -> 2nd ← 返回 策略组「晨光」!
  await page.locator('[data-rule-id="sub-rules:work:1"] [data-act="open"][data-id="group:晨光"]').click();
  assert.match(await page.locator('.nav-return-bar').innerText(), /返回 YAML 模板/);
  await page.locator('[data-act="nav-back"]').click();
  await page.locator('[data-rule-id="sub-rules:work:1"].rule-highlight').waitFor();
  assert.equal(await page.locator('[data-rule-id="sub-rules:work:0"].rule-highlight').count(), 0);
  assert.match(await page.locator('.nav-return-bar').innerText(), /返回 策略组「晨光」/);
  await shot(page, 'b13-rule-back-highlight.png');
  await page.locator('[data-act="nav-back"]').click();
  assert.match(await page.locator('.detail-pane').innerText(), /晨光/);
  assert.equal(await page.locator('.nav-return-bar').count(), 0, '2nd consecutive back returns to 晨光 with empty nav stack');

  // B-R2 whitespace-only & explicit restore
  await page.locator('nav [data-act="view"][data-id="template"]').click();
  await page.locator('#template-yaml-editor').fill('   \n  ');
  await page.locator('nav [data-act="view"][data-id="group"]').click();
  await page.locator('nav [data-act="view"][data-id="template"]').click();
  assert.equal(await page.locator('#template-yaml-editor').inputValue(), '   \n  ', 'Whitespace-only candidate must be preserved verbatim');
  assert.equal(await page.locator('[data-act="template-check"]').isDisabled(), true, 'Whitespace-only candidate must disable template-check');
  await page.locator('[data-act="template-reset-text"]').click();
  assert.equal(await page.locator('#template-yaml-editor').inputValue(), rawBefore);
  assert.match(await page.locator('.page-head').innerText(), /与当前方案一致/);

  // 7. B-R1 same-name + B-R3 cross-draft navHistory isolation
  //    First locate a rule on control draft, THEN import same-name.json from Settings -> navHistory & highlight must be cleared!
  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: '晨光' }).first().click();
  if (!await usageCard.evaluate(el => el.open)) await usageCard.locator('summary').click();
  await page.locator('details[data-group-usage="晨光"] [data-act="locate-rule"][data-id="sub-rules:work:1"]').click();
  await page.locator('[data-rule-id="sub-rules:work:1"].rule-highlight').waitFor();

  const { draft: sameNameDraft, ids: sameIds } = await build046bDraft({
    includeLanding: false,
    normalName: '线路甲',
    morningInclude: [draft.policy.groups.晨光.include[0]],
    backupInclude: ['i1-jia'],
  });
  const sameNamePath = join(work, 'b-same-name.json');
  await writeFile(sameNamePath, JSON.stringify(sameNameDraft, null, 2));
  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(sameNamePath);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();

  // Verify B-R3 cross-draft isolation: no stale back bar or rule highlight on YAML 模板
  await page.locator('[data-act="view"][data-id="template"]').click();
  assert.equal(await page.locator('.nav-return-bar').count(), 0, 'Cross-draft restore must clear stale navHistory');
  assert.equal(await page.locator('.rule-highlight').count(), 0, 'Cross-draft restore must clear stale rule highlight');

  // Verify B-R1 same-name: i1-jia detail shows ONLY 晨光-备用 (1 group)
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="lines"]').click();
  await page.locator('.sidelist button', { hasText: '线路甲' }).first().click();
  const lineDetailText = await page.locator('.detail-pane').innerText();
  assert.match(lineDetailText, /所在策略组\s*1/);
  assert.match(lineDetailText, /晨光-备用/);
  assert.doesNotMatch(lineDetailText, /所在策略组[\s\S]*晨光\s/);

  // Verify B-R1 same-name: 晨光 actual member is normal node (节点 · 手动添加), 查看 jumps to normal node ID!
  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: '晨光' }).first().click();
  const sameMorningText = await page.locator('.detail-pane').innerText();
  assert.match(sameMorningText, /节点 · 手动添加/);
  assert.doesNotMatch(sameMorningText, /链式线路 · 手动添加/);
  await page.locator('[data-act="removemember"][data-id="线路甲"]').scrollIntoViewIfNeeded();
  await shot(page, 'b11-same-name-actual-member.png');
  await page.locator(`.detail-pane [data-act="open"][data-id="${sameIds.normal}"]`).click();
  assert.match(await page.locator('.detail-pane').innerText(), /节点属性/);
  assert.match(await page.locator('.detail-pane').innerText(), /线路甲/);

  // Verify B-R1 same-name Matrix: default available hides missing-node paused i1-jia; all & line show disabled unchecked paused i1-jia!
  await page.locator('[data-act="view"][data-id="matrix"]').click();
  await page.locator('[data-act="mxedit"]').click();
  const pausedCellSel = `input[data-cell='["group:晨光","i1-jia"]']`;
  assert.equal(await page.locator(pausedCellSel).count(), 0, 'Default available matrix must hide missing-node paused i1-jia');
  await page.locator('select[data-field="matrixScope"]').selectOption('all');
  assert.equal(await page.locator(pausedCellSel).count(), 1);
  assert.equal(await page.locator(pausedCellSel).isChecked(), false);
  assert.equal(await page.locator(pausedCellSel).isDisabled(), true);
  await shot(page, 'b12-same-name-matrix-all.png');
  await page.locator('select[data-field="matrixScope"]').selectOption('line');
  assert.equal(await page.locator(pausedCellSel).isChecked(), false);
  assert.equal(await page.locator(pausedCellSel).isDisabled(), true);
  await page.locator('[data-act="mxcancel"]').click();

  // 8. B-R1 overlap: both normal node & paused i1-jia in 晨光 -> click 移除 -> removes ONLY normal node, retains i1-jia, Undo restores!
  const { draft: overlapDraft, ids: overlapIds } = await build046bDraft({
    includeLanding: false,
    normalName: '线路甲',
    morningInclude: [draft.policy.groups.晨光.include[0], 'i1-jia'],
    backupInclude: ['i1-jia'],
  });
  const overlapPath = join(work, 'b-overlap.json');
  await writeFile(overlapPath, JSON.stringify(overlapDraft, null, 2));
  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(overlapPath);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();

  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: '晨光' }).first().click();
  assert.match(await page.locator('.detail-pane').innerText(), /节点 · 手动添加/);
  assert.match(await page.locator('.detail-pane').innerText(), /暂未生效（1）/);
  await page.locator('[data-act="removemember"][data-id="线路甲"]').click();
  assert.match(await page.locator('.detail-pane').innerText(), /实际成员\s*0/);
  assert.match(await page.locator('.detail-pane').innerText(), /暂未生效（1）/);

  // Export draft & verify exact JSON: 晨光.include === ['i1-jia'], 晨光-备用 & chains unchanged!
  await page.locator('[data-act="view"][data-id="output"]').click();
  const [dlOverlap] = await Promise.all([page.waitForEvent('download'), page.locator('[data-act="export-draft"]').click()]);
  const overlapOutPath = join(work, 'b-overlap-after.json');
  await dlOverlap.saveAs(overlapOutPath);
  const overlapExported = JSON.parse(await readFile(overlapOutPath, 'utf8'));
  assert.deepEqual(overlapExported.policy.groups.晨光.include, ['i1-jia']);
  assert.deepEqual(overlapExported.policy.groups['晨光-备用'].include, ['i1-jia']);
  assert.deepEqual(overlapExported.policy.chains.overrides['i1-jia'], overlapDraft.policy.chains.overrides['i1-jia']);

  // Undo restores normal node in 晨光!
  await page.locator('[data-act="undo"]').click();
  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: '晨光' }).first().click();
  assert.match(await page.locator('.detail-pane').innerText(), /实际成员\s*1/);
  assert.match(await page.locator('.detail-pane').innerText(), /节点 · 手动添加/);

  // 9. B-R1 auto-matching same-named normal node control: pin & exclude target normal node ID, never paused i1-jia!
  const { draft: autoSameDraft, ids: autoIds } = await build046bDraft({
    includeLanding: false,
    normalName: '线路甲',
    morningInclude: ['i1-jia'],
    backupInclude: ['i1-jia'],
    morningRule: { op: 'and', items: [{ field: 'name', op: 'equals', values: ['线路甲'] }] },
  });
  const autoSamePath = join(work, 'b-auto-same.json');
  await writeFile(autoSamePath, JSON.stringify(autoSameDraft, null, 2));
  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(autoSamePath);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();

  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: '晨光' }).first().click();
  assert.match(await page.locator('.detail-pane').innerText(), /节点 · 自动添加/);
  await page.locator('[data-act="pin-member"][data-id="线路甲"]').click();
  assert.match(await page.locator('.detail-pane').innerText(), /自动匹配 · 已固定在此组/);
  await page.locator('[data-act="undo"]').click();
  await page.locator('[data-act="removemember"][data-id="线路甲"]').click();
  await page.locator('[data-act="view"][data-id="output"]').click();
  const [dlAuto] = await Promise.all([page.waitForEvent('download'), page.locator('[data-act="export-draft"]').click()]);
  const autoOutPath = join(work, 'b-auto-after.json');
  await dlAuto.saveAs(autoOutPath);
  const autoExported = JSON.parse(await readFile(autoOutPath, 'utf8'));
  assert.deepEqual(autoExported.policy.groups.晨光.include, ['i1-jia']);
  assert.deepEqual(autoExported.policy.groups.晨光.exclude, [autoIds.normal]);
  assert.ok(overlapIds.normal === autoIds.normal);

  await checkMembership(page, build046bDraft, shot);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log('CHECK_USAGE_046B_BROWSER_PASS');
} finally {
  if (browser) await browser.close();
  await rm(work, { recursive: true, force: true });
}
