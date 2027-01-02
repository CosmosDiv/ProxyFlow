import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { digestIdentity } from '../src/identity.mjs';
import { snapshotHeader } from '../src/snapshots.mjs';

const htmlPath = new URL('../dist/editor.html', import.meta.url);
const entryPath = new URL('../dist/entry.js', import.meta.url);
const chrome = process.env.PW_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const work = await mkdtemp(join(tmpdir(), 'pw-ux-051-'));
const browser = await chromium.launch({ executablePath: chrome, headless: true });

try {
  // === Part 1: Offline Browser Verification (Notice Auto-Exclude, Node Sorting, Unified Filter + Single-Box Combobox) ===
  const templateObj = {
    mode: 'rule',
    'proxy-groups': [
      { name: 'Proxy', type: 'select' },
      { name: 'HK', type: 'select' },
    ],
    rules: ['MATCH,Proxy'],
  };
  const baseText = JSON.stringify(templateObj, null, 2);
  const templateId = await digestIdentity(templateObj);
  const mkNode = (id, name, extra = {}) => ({
    id: 'n1-' + id.repeat(64).slice(0, 64),
    name,
    providerName: extra.providerName ?? name,
    protocol: 'vless',
    sourceId: extra.sourceId ?? 'SubA',
    attributes: {
      country: extra.country ?? null,
      regionCode: extra.regionCode ?? extra.country ?? null,
      ipType: extra.ipType ?? 'datacenter',
      grade: extra.grade ?? 'clean',
      riskScore: extra.riskScore ?? 10,
      ...(extra.attributes ?? {}),
    },
    detection: extra.detection ?? { status: 'ok', provider: 'iplens', path: 'direct' },
    eligibility: { accepted: true },
    ...(extra.autoReason ? { autoReason: extra.autoReason } : {}),
  });

  const nodes = [
    mkNode('1', '🔵 🇺🇸 US LA 1x', { country: 'US', sourceId: 'SubB', grade: 'moderate', riskScore: 40 }),
    mkNode('2', '🟢 🇭🇰 HK 10 常规', { country: 'HK', sourceId: 'SubA', grade: 'clean', riskScore: 8 }),
    mkNode('3', '🟠 🇭🇰 HK 2 IPLC', { country: 'HK', sourceId: 'SubB', grade: 'elevated', riskScore: 68 }),
    mkNode('4', '上海中转', { country: 'HK', sourceId: 'SubA', grade: 'clean', riskScore: 5 }),
    mkNode('5', '北京入口', { country: 'JP', sourceId: 'SubC', grade: 'clean', riskScore: 12 }),
    mkNode('6', '🟢 🇦🇺 AU 01', { country: 'AU', sourceId: 'SubC', grade: 'clean', riskScore: 6 }),
    mkNode('7', '🇭🇰 HK 三网各自优化', {
      country: null, regionCode: 'HK', sourceId: 'SubB', grade: 'unknown', riskScore: null,
      detection: { status: 'failed', provider: 'iplens', path: 'direct', errorReason: 'timeout', ipv4Error: 'timeout', ipv6Error: 'tls' },
    }),
    mkNode('8', '🇭🇰 HK 移动v6 率-15日重置 IPv6 1.5x', { country: 'HK', sourceId: 'SubB', grade: 'clean', riskScore: 15 }),
    mkNode('9', '🇭🇰 HK K CDN 防失联 0.8x', { country: 'HK', sourceId: 'SubA', grade: 'moderate', riskScore: 30 }),
    mkNode('a', '📡 剩余流量：120.5 GB', { country: null, regionCode: null, autoReason: 'notice', detection: { status: 'unknown' } }),
    mkNode('b', '⚠️ 官网：https://example.org', { country: null, regionCode: null, autoReason: 'notice', detection: { status: 'unknown' } }),
  ];

  const draftObj = {
    kind: 'proxy-workflow-standard-draft',
    schemaVersion: 1,
    policy: {
      schemaVersion: 2,
      identityVersion: 'native-sha256-v1',
      profileId: 'ux051',
      revision: 1,
      groups: {},
      workbench: {
        contract: 'explicit-members-v1',
        resourceIdentity: 'connection-v1',
        templateId,
        memberships: { Proxy: { fixed: ['HK', 'DIRECT'], order: ['HK', 'DIRECT'] }, HK: {} },
      },
    },
    baseText,
    sources: {},
    snapshot: {
      schemaVersion: 1, kind: 'preview', identityVersion: 'native-sha256-v1',
      profileId: 'ux051', admission: 'upstream', completeness: 'complete',
      capturedAt: '2026-12-22T02:00:00.000Z', nodes,
    },
  };
  const draftFile = join(work, 'ux051-draft.json');
  await writeFile(draftFile, JSON.stringify(draftObj));

  const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 860 }, offline: true });
  const page = await ctx1.newPage();
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.on('dialog', d => d.accept());
  await page.goto(pathToFileURL(htmlPath.pathname).href);
  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('[data-file="backup"]').setInputFiles(draftFile);
  await page.locator('.notice').getByText('未验证草稿').waitFor();

  // 1) Auto-exclude: only the 2 notices with semantic categories; failed probe & real nodes NOT excluded
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="auto"]').click();
  const autoText = await page.locator('.workspace-main').innerText();
  assert.match(autoText, /配额与到期/);
  assert.match(autoText, /官网与社群/);
  assert.doesNotMatch(autoText, /三网各自优化/);
  assert.doesNotMatch(autoText, /复检失效/);

  // 2) Node list sorting: default alpha/pinyin strips emoji prefixes & groups countries naturally
  await page.locator('[data-act="node-sub"][data-id="list"]').click();
  const defaultOrder = await page.locator('.sidelist .navitem').evaluateAll(els => els.map(el => el.getAttribute('aria-label')));
  assert.equal(defaultOrder.length, 9, 'all 9 non-notice nodes (including failed probe) stay visible');
  assert.ok(defaultOrder[0].includes('AU 01'), `expected AU first, got: ${defaultOrder[0]}`);
  assert.ok(defaultOrder[1].includes('北京入口'), `expected 北京 (B) second, got: ${defaultOrder[1]}`);
  const hk2Idx = defaultOrder.findIndex(t => t.includes('HK 2'));
  const hk10Idx = defaultOrder.findIndex(t => t.includes('HK 10'));
  const shIdx = defaultOrder.findIndex(t => t.includes('上海中转'));
  const usIdx = defaultOrder.findIndex(t => t.includes('US LA'));
  assert.ok(hk2Idx < hk10Idx && hk10Idx < shIdx && shIdx < usIdx, `unexpected alpha/pinyin order: ${JSON.stringify(defaultOrder)}`);

  // Failed probe shows clear server-perspective notice in IP report
  await page.locator('.sidelist button', { hasText: '三网各自优化' }).click();
  assert.match(await page.locator('.detail-pane').innerText(), /探测未通（服务器视角）/);

  // Switch sort mode to IP quality
  await page.locator('select[data-field="nodeSort"]').selectOption('grade');
  const gradeOrder = await page.locator('.sidelist .navitem').evaluateAll(els => els.map(el => el.getAttribute('aria-label')));
  assert.ok(gradeOrder[0].includes('上海中转'), `lowest risk clean node should sort first in grade mode, got: ${gradeOrder[0]}`);

  // Optional setup belongs in Settings, away from normal node refresh.
  await page.locator('[role="tab"][data-act="node-sub"][data-id="sources"]').click();
  assert.equal(await page.locator('[data-testid="substore-cache-log-guide"]').count(), 0);
  await page.locator('[data-testid="sidebar-settings-btn"]').click();
  await page.locator('[data-act="settings-tab"][data-id="guide"]').click();
  const guide = page.locator('[data-testid="ops-tab-cache"]');
  assert.match(await guide.innerText(), /默认设置.*IP 检测缓存/);
  assert.equal(await guide.locator('details').evaluate(el => el.open), false);
  await guide.locator('summary').click();
  const guideText = await guide.innerText();
  assert.match(guideText, /15000/);
  assert.match(guideText, /下次刷新/);
  assert.match(guideText, /#cacheKey/);
  assert.match(guideText, /200/);
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 800 });
  for (const tab of ['guide', 'schedule']) {
    await page.locator(`[data-act="settings-tab"][data-id="${tab}"]`).click();
    if (tab === 'guide' && !(await guide.locator('details').evaluate(el => el.open))) await guide.locator('summary').click();
    const overflow = await page.locator('.workspace-main').evaluate(el => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 1, tab + ' overflow by ' + overflow);
  }
  await page.locator('[data-act="settings-tab"][data-id="guide"]').click();
  assert.ok(await page.locator('.guide-body:visible').first().evaluate(el => el.clientWidth > 180));
  await page.setViewportSize(desktop);
  await page.locator('[data-act="view"][data-id="node"]').click();

  // 2.6) Inspecting ungraded nodes must not relax the saved filter.
  const unratedDraft = structuredClone(draftObj);
  unratedDraft.policy.workbench.globalRule = {
    op: 'and',
    items: [{
      op: 'or',
      items: [
        { field: 'grade', op: 'equals', values: ['clean', 'moderate'] },
        { field: 'status', op: 'equals', values: ['exempt'] },
      ],
    }],
  };
  unratedDraft.snapshot.nodes = unratedDraft.snapshot.nodes.map(n => n.autoReason ? n : ({
    ...n,
    attributes: { ...n.attributes, grade: undefined, riskScore: null },
    detection: { status: 'unknown' },
  }));
  const unratedFile = join(work, 'unrated-draft.json');
  await writeFile(unratedFile, JSON.stringify(unratedDraft));
  const ctxZero = await browser.newContext({ viewport: { width: 1280, height: 860 }, offline: true });
  const pZero = await ctxZero.newPage();
  pZero.on('dialog', d => d.accept());
  await pZero.goto(pathToFileURL(htmlPath.pathname).href);
  await pZero.locator('[data-act="view"][data-id="settings"]').click();
  await pZero.locator('[data-file="backup"]').setInputFiles(unratedFile);
  await pZero.locator('.notice').getByText('未验证草稿').waitFor();
  await pZero.locator('[data-act="view"][data-id="node"]').click();
  const zeroBanner = pZero.locator('[data-testid="zero-rated-filter-banner"]');
  await zeroBanner.waitFor();
  assert.equal(await pZero.locator('[data-act="quick-relax-quality"]').count(), 0);
  await zeroBanner.locator('[data-act="browse-excluded-source"]').click();
  assert.equal(await pZero.locator('.sidelist .navitem').count(), 9);
  await zeroBanner.locator('[data-act="node-sub-open"]').click();
  assert.equal(await pZero.locator('[data-act="f-quality-preset"][data-id="clean-moderate"]').getAttribute('aria-checked'), 'true');
  await pZero.locator('[data-act="f-quality-preset"][data-id="none"]').click();
  await pZero.locator('[data-act="f-apply"][data-id="global"]').click();
  assert.equal(await zeroBanner.count(), 0);
  await ctxZero.close();

  // 2.7) Global filter allowlist: allow an excluded elevated node while keeping its real rating, then revoke in Filter tab
  const allowDraft = structuredClone(draftObj);
  allowDraft.policy.workbench.globalRule = {
    op: 'and',
    items: [{
      op: 'or',
      items: [
        { field: 'grade', op: 'equals', values: ['clean', 'moderate'] },
        { field: 'status', op: 'equals', values: ['exempt'] },
      ],
    }],
  };
  const allowFile = join(work, 'allow-draft.json');
  await writeFile(allowFile, JSON.stringify(allowDraft));
  const ctxAllow = await browser.newContext({ viewport: { width: 1280, height: 860 }, offline: true });
  const pAllow = await ctxAllow.newPage();
  pAllow.on('dialog', d => d.accept());
  await pAllow.goto(pathToFileURL(htmlPath.pathname).href);
  await pAllow.locator('[data-act="view"][data-id="settings"]').click();
  await pAllow.locator('[data-file="backup"]').setInputFiles(allowFile);
  await pAllow.locator('.notice').getByText('未验证草稿').waitFor();
  await pAllow.locator('[data-act="view"][data-id="node"]').click();
  // Pre-emptive allowlist on a currently retained node (US LA, moderate): exempt before score ever fluctuates
  await pAllow.locator('.sidelist button', { hasText: 'US LA' }).click();
  await pAllow.locator('.prop-grid [data-act="toggle-global-allow"]', { hasText: '跳过全局筛选' }).click();
  await pAllow.locator('[data-testid="global-allow-banner"]').waitFor();
  assert.match(await pAllow.locator('[data-testid="global-allow-banner"]').innerText(), /已跳过全局筛选/);
  // Also allow an already-excluded elevated node (HK 2 IPLC) while keeping its real rating
  await pAllow.locator('[data-act="togglefiltered"]').click();
  await pAllow.locator('.sidelist button', { hasText: 'HK 2 IPLC' }).click();
  await pAllow.locator('[data-testid="global-excluded-banner"]').waitFor();
  await pAllow.locator('[data-testid="global-excluded-banner"] [data-act="toggle-global-allow"]').click();
  await pAllow.locator('[data-testid="global-allow-banner"]').waitFor();
  assert.match(await pAllow.locator('.detail-pane').innerText(), /存疑/);
  await pAllow.locator('[role="tab"][data-act="node-sub"][data-id="filter"]').click();
  await pAllow.locator('[data-testid="global-allow-list"]').waitFor();
  assert.equal(await pAllow.locator('[data-testid="global-allow-list"] [data-act="toggle-global-allow"]').count(), 2);
  await pAllow.locator('[data-testid="global-allow-list"] [data-act="toggle-global-allow"]').first().click();
  await pAllow.locator('[data-testid="global-allow-list"] [data-act="toggle-global-allow"]').first().click();
  assert.equal(await pAllow.locator('[data-testid="global-allow-list"]').count(), 0);
  await ctxAllow.close();

  // 3) Group unified filter builder + single-box searchable combobox + coexisting name filter
  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('[data-act="navgroup"][data-id="group:HK"]').click();
  await page.locator('[data-act="g-filter-toggle"][data-id="HK"]').first().click();
  await page.locator('[data-field="g-auto-enabled:HK"]').check();

  // Add region condition -> single-box combobox opens automatically -> search pinyin "xianggang" + Enter
  await page.locator('[data-act="f-quick-add"][data-id="group:HK:root:regionCode:equals"]').click();
  const regionInput = page.locator('input[data-field="f-tentry:group:HK:0"]');
  await regionInput.fill('xianggang');
  await regionInput.press('Enter');
  assert.equal(await page.locator('.rule-row').first().locator('.chip', { hasText: 'HK' }).count(), 1);

  // Add coexisting name exclusion in the exact same flat builder (no basic/advanced mode switch!)
  await page.locator('[data-act="f-quick-add"][data-id="group:HK:root:name:not-contains"]').click();
  const nameExc = page.locator('input[data-field="f-tentry:group:HK:1"]');
  await nameExc.fill('防失联');
  await nameExc.press('Enter');
  assert.equal(await page.locator('.rule-row').count(), 2);
  assert.doesNotMatch(await page.locator('.filter-layout').innerText(), /已使用进阶筛选/);

  // Test Backspace removes chip in empty combobox & undo restores it
  await regionInput.click();
  await regionInput.press('Backspace');
  assert.equal(await page.locator('.rule-row').first().locator('.chip').count(), 0);
  await page.locator('[data-act="f-tval-undo"][data-id="group:HK"]').click();
  assert.equal(await page.locator('.rule-row').first().locator('.chip', { hasText: 'HK' }).count(), 1);

  // Apply and verify exact matched members (HK nodes except 防失联)
  await page.locator('[data-act="f-apply"][data-id="group:HK"]').click();
  const membersText = await page.locator('.detail-pane').innerText();
  assert.match(membersText, /HK 2 IPLC/);
  assert.match(membersText, /HK 10 常规/);
  assert.doesNotMatch(membersText, /HK K CDN 防失联/);

  // === ux060/061/063/064 offline checks ===
  // 0. ux064: Top-right 3-mode theme switcher (自动 / 浅色 / 深色) works in 1 click under dark OS colorScheme & persists
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.locator('[data-testid="topbar-theme-seg"]').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), null, 'default auto mode leaves data-theme unset');
  await page.locator('[data-act="theme-set"][data-id="light"]').click();
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'light', '1 click must switch to light even on dark OS');
  assert.equal(await page.evaluate(() => localStorage.getItem('pw.theme.v1')), 'light');
  await page.locator('[data-act="theme-set"][data-id="dark"]').click();
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
  await page.locator('[data-act="theme-set"][data-id="auto"]').click();
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), null);
  await page.emulateMedia({ colorScheme: 'light' });

  // 0b. ux064/ux082: Strategy group members render unified .pf-name (quality dot + inline SVG flag) without duplicating emoji dot
  const hkRowCheck = await page.locator('.detail-pane .item:has(.member-index)', { hasText: 'HK 2 IPLC' }).first().evaluate(el => ({
    hasUiDot: Boolean(el.querySelector('.pf-grade-dot, .pf-grade-shield')),
    hasSvgFlag: Boolean(el.querySelector('.pf-flag svg')),
    titleText: el.querySelector('.name')?.innerText || '',
  }));
  assert.equal(hkRowCheck.hasUiDot, true, 'member row must render UI quality dot');
  assert.equal(hkRowCheck.hasSvgFlag, true, 'member row must render zero-CDN inline SVG flag');
  assert.doesNotMatch(hkRowCheck.titleText, /^[🟢🔵🟠🔴⚪🛡]/u, 'member row title must not duplicate leading emoji grade dot');

  // 1. ux075: Duplicate top-bar & sidebar "使用前必看" removed; unified 4-tab "系统设置" hosts Connection / Schedule+Bark / Upgrade / Guide
  assert.equal(await page.locator('[data-testid="topbar-ops-btn"]').count(), 0, 'duplicate topbar 使用前必看 button must be removed');
  assert.equal(await page.locator('[data-testid="sidebar-ops-btn"]').count(), 0, 'duplicate sidebar 使用前必看 button must be removed');
  await page.locator('[data-testid="sidebar-settings-btn"]').click();
  await page.locator('[data-testid="settings-page"]').waitFor();
  await page.locator('[data-act="settings-tab"][data-id="schedule"]').click();
  await page.locator('[data-testid="ops-tab-schedule"]').waitFor();
  await page.locator('[data-testid="ops-tab-bark"]').waitFor();
  assert.match(await page.locator('[data-testid="ops-tab-schedule"]').innerText(), /30 6 \* \* \*/);
  await page.locator('[data-act="settings-tab"][data-id="guide"]').click();
  await page.locator('[data-testid="ops-tab-cache"]').waitFor();
  const guideAlign = await page.locator('[data-testid="ops-tab-cache"] .guide-desc').first().evaluate(el => getComputedStyle(el).textAlign);
  assert.equal(guideAlign, 'left', 'Sub-Store guide descriptions must be left-aligned');
  await page.locator('[data-act="settings-tab"][data-id="upgrade"]').click();
  await page.locator('[data-testid="ops-tab-upgrade"]').waitFor();
  // Plan B human-friendly upgrade tab keeps CLI hidden inside collapsed advanced details
  assert.equal(await page.locator('[data-testid="ops-upgrade-advanced"]').evaluate(el => el.open), false);
  const upgradeOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert.equal(upgradeOverflow, false, 'Unified settings upgrade tab must not cause horizontal overflow');

  // 1a. ux075: Staged-edit away banner + jump + one-click discard & centered modal smart backdrop-close (clean closes, dirty warns)
  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('[data-act="navgroup"][data-id="group:HK"]').click();
  if (await page.locator('[data-act="g-filter-toggle"][data-id="HK"]').first().getAttribute('aria-expanded') !== 'true') {
    await page.locator('[data-act="g-filter-toggle"][data-id="HK"]').first().click();
  }
  await page.locator('[data-act="f-quick-add"][data-id="group:HK:root:name:contains"]').click();
  // Navigate away without clicking apply -> staged-away-bar must surface exact group name with jump & discard
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-testid="staged-away-bar"]').waitFor();
  assert.match(await page.locator('[data-testid="staged-away-bar"]').innerText(), /策略组「HK」自动筛选待应用/);
  await page.locator('[data-testid="staged-away-bar"] [data-act="staged-jump"]').click();
  await page.locator('[data-act="f-cancel"][data-id="group:HK"]').click();
  assert.equal(await page.locator('[data-testid="staged-away-bar"]').count(), 0, 'cancelling staged filter removes away bar');

  // Smart backdrop click on centered modal: clean modal closes on scrim click; dirty modal protects unsaved selection
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="list"]').click();
  // Enriched 2-line node list metadata shows non-duplicated IP/vendor/city info
  assert.match(await page.locator('.sidelist').innerText(), /家宽|机房|多来源|探测未通/);
  await page.locator('.list-pane [data-act="batch"]').click();
  await page.locator('.overlay.center .drawer.dialog').waitFor();
  await page.locator('.overlay.center').click({ position: { x: 10, y: 10 } });
  assert.equal(await page.locator('.overlay').count(), 0, 'clean modal must close immediately on backdrop click');
  await page.locator('.list-pane [data-act="batch"]').click();
  await page.locator('.drawerbody input[type="checkbox"]').first().check();
  await page.locator('.overlay.center').click({ position: { x: 10, y: 10 } });
  assert.equal(await page.locator('.overlay').count(), 1, 'dirty modal must stay open on accidental backdrop click');
  await page.locator('.modal-backdrop-hint').waitFor();
  await page.locator('.drawerhead [data-act="close"]').click();
  assert.equal(await page.locator('.overlay').count(), 0);

  // 1b. ux063/064: Resource Engine sticky header, source label, retained/all scope (no 有变化), SVG flags, & showFlag toggle
  await page.locator('[data-act="view"][data-id="engine"]').click();
  const namingCardText = await page.locator('[data-testid="engine-card-naming"]').innerText();
  assert.match(namingCardText, /仅看保留 \(9\)/);
  assert.match(namingCardText, /全部快照 \(11\)/);
  assert.doesNotMatch(namingCardText, /有变化/);
  const retainedPreviewText = await page.locator('[data-testid="engine-naming-preview"]').innerText();
  assert.doesNotMatch(retainedPreviewText, /剩余流量/, 'Default retained scope must exclude auto-excluded notice rows');
  await page.locator('[data-act="engine-nf-filter"][data-id="all"]').click();
  assert.match(await page.locator('[data-testid="engine-naming-preview"]').innerText(), /剩余流量/, 'All-snapshot scope shows full snapshot');
  await page.locator('[data-act="engine-nf-filter"][data-id="retained"]').click();
  assert.ok(await page.locator('[data-testid="engine-naming-preview"] .pf-flag svg').count() > 0, 'Live preview must render inline SVG flags');
  await page.locator('input[data-field="eng-nf-showFlag"]').uncheck();
  assert.equal(await page.locator('[data-testid="engine-naming-preview"] .engine-new-col .pf-flag svg').count(), 0, 'Unchecking showFlag must omit flags from generated names');
  await page.locator('input[data-field="eng-nf-showFlag"]').check();
  await page.locator('input[data-field="eng-nf-showSource"]').check();
  await page.locator('[data-testid="engine-source-aliases-panel"]').waitFor();
  await page.locator('input[data-field="eng-nf-src-alias:SubA"]').fill('DMIT');
  assert.match(await page.locator('[data-testid="engine-naming-preview"]').innerText(), /\[DMIT\]/);
  await page.locator('.engine-preview-wrap').scrollIntoViewIfNeeded();
  const origHeaderTopmost = await page.evaluate(() => {
    const wrap = document.querySelector('.engine-preview-wrap');
    if (!wrap) return false;
    wrap.scrollTop = wrap.scrollHeight;
    const th = wrap.querySelector('thead th:first-child');
    if (!th) return false;
    const rect = th.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return Boolean(hit && (hit === th || th.contains(hit)));
  });
  assert.equal(origHeaderTopmost, true, 'Original name header in live preview must remain topmost when scrolled');
  // ux067: Visual chip custom naming builder + sourceStyle ([简称]/@简称/简称) + separator spacing
  await page.locator('[data-eng-details="nf"] > summary').click();
  await page.locator('select[data-field="eng-nf-preset"]').selectOption('custom');
  await page.locator('[data-testid="engine-custom-active-blocks"]').waitFor();
  // Raw template input is collapsed inside advanced details
  assert.equal(await page.locator('.engine-raw-tpl-details').evaluate(el => el.open), false);
  // Switch separator to '·' in custom mode and verify clean spacing
  await page.locator('[data-act="engine-nf-sep"][data-id="·"]').click();
  await page.locator('[data-act="engine-nf-src-style"][data-id="at"]').click();
  assert.match(await page.locator('[data-testid="engine-naming-preview"]').innerText(), /@DMIT/);
  assert.doesNotMatch(await page.locator('[data-testid="engine-naming-preview"]').innerText(), /·[A-Za-z0-9]/, 'custom mode must never squeeze separator without space');
  await page.locator('[data-act="engine-nf-src-style"][data-id="brackets"]').click();
  assert.match(await page.locator('[data-testid="engine-naming-preview"]').innerText(), /\[DMIT\]/);
  // Reorder source chip left and remove tags chip directly via × button
  const srcChipIdx = await page.locator('[data-testid="engine-custom-active-blocks"] .engine-active-chip').evaluateAll(els =>
    els.findIndex(el => el.dataset.customBlock === 'source'));
  assert.ok(srcChipIdx > 0, 'source chip should be active in tray');
  await page.locator(`[data-act="engine-nf-block-move"][data-id="${srcChipIdx}:-1"]`).click();
  await page.locator('[data-act="engine-nf-block-remove"][data-id="tags"]').click();
  assert.equal(await page.locator('[data-custom-block="tags"]').count(), 0, 'removing tags chip closes it immediately');
  // Restore default modern preset, space separator, and clear alias so downstream node-name assertions remain untouched
  await page.locator('[data-act="engine-nf-preset"][data-id="modern"]').click();
  await page.locator('[data-act="engine-nf-sep"][data-id=" "]').click();
  await page.locator('input[data-field="eng-nf-src-alias:SubA"]').fill('');
  await page.locator('input[data-field="eng-nf-showSource"]').uncheck();

  // 1c. ux063: Front-only node with zero front groups displays clear contextual guidance + one-click revert to normal
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('button[role="tab"][data-act="node-sub"][data-id="list"]').click();
  await page.locator('.sidelist button', { hasText: 'US LA' }).click();
  await page.locator('[data-act="editnode"]').click();
  await page.locator('select[data-field="role"]').selectOption('front');
  await page.locator('[data-act="node-apply"]').click();
  await page.locator('[data-testid="front-no-group-banner"]').waitFor();
  await page.locator('[data-act="node-role-normal"]').click();
  assert.equal(await page.locator('[data-testid="front-no-group-banner"]').count(), 0);

  // Sources do not prompt for optional settings.
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('button[role="tab"][data-act="node-sub"][data-id="sources"]').click();
  assert.equal(await page.locator('[data-testid="substore-cache-log-guide"]').count(), 0);

  // 2. Global filter pure 4-tier quality presets (zero conflicting sub-checkboxes) + context-aware IP report
  await page.locator('button[role="tab"][data-act="node-sub"][data-id="filter"]').click();
  await page.locator('[data-act="f-quality-preset"][data-id="clean-moderate"]').click();
  assert.equal(await page.locator('input[data-field^="f-quality-allow-"]').count(), 0, 'redundant retention sub-checkboxes must be removed');
  await page.locator('[data-act="f-apply"][data-id="global"]').click();
  await page.locator('button[role="tab"][data-act="node-sub"][data-id="list"]').click();
  // Ensure excluded nodes are visible and inspect failed node HK 三网各自优化
  const toggleFiltered = page.locator('[data-act="togglefiltered"]');
  if (await toggleFiltered.count() && (await toggleFiltered.innerText()).includes('显示')) {
    await toggleFiltered.click();
  }
  await page.locator('.sidelist button', { hasText: '三网各自优化' }).click();
  const reportText = await page.locator('[data-testid="node-ip-report"]').innerText();
  assert.match(reportText, /失败归类.*连接超时/);
  assert.match(reportText, /已被全局筛选排除/);
  assert.match(reportText, /仅排除已知高风险/);
  assert.doesNotMatch(reportText, /此状态不会自动排除节点/);

  // Switch to lightweight preset 「仅排除已知高风险」 (known-risk) -> failed node becomes retained while high_risk stays excluded!
  await page.locator('button[role="tab"][data-act="node-sub"][data-id="filter"]').click();
  await page.locator('[data-act="f-quality-preset"][data-id="known-risk"]').click();
  await page.locator('[data-act="f-apply"][data-id="global"]').click();
  await page.locator('button[role="tab"][data-act="node-sub"][data-id="list"]').click();
  await page.locator('.sidelist button', { hasText: '三网各自优化' }).click();
  assert.equal(await page.locator('[data-testid="global-excluded-banner"]').count(), 0, 'known-risk preset must retain failed node');
  // Disable global filter again so all nodes are available for group sort check
  await page.locator('button[role="tab"][data-act="node-sub"][data-id="filter"]').click();
  await page.locator('[data-act="f-disable"][data-id="global"]').click();

  // 3. Strategy group declarative auto-sort + partitioned fixed groups/nodes + manual move -> auto custom
  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: 'Proxy' }).click();
  await page.locator('[data-act="g-filter-toggle"][data-id="Proxy"]').click();
  await page.locator('input[data-field="g-auto-enabled:Proxy"]').check();
  await page.locator('[data-act="f-apply"][data-id="group:Proxy"]').click();
  const groupSortSel = page.locator('select[data-field="inline-group-sort"]');
  await groupSortSel.selectOption('alpha');
  // Partitioned sections appear when both fixed groups (HK, DIRECT) and nodes exist
  await page.locator('[data-testid="group-fixed-section"]').waitFor();
  await page.locator('[data-testid="group-nodes-section"]').waitFor();
  assert.equal(await groupSortSel.inputValue(), 'alpha');
  // Reordering fixed groups keeps node auto-sort in 'alpha'
  await page.locator('[data-act="member-move-fixed"][data-id="0:1"]').click();
  assert.equal(await groupSortSel.inputValue(), 'alpha', 'reordering fixed groups must NOT flip node auto-sort to custom');

  // ux066: Pinning a node to top keeps autoOrder intact (grade/alpha), supports reordering pinned nodes, & persists across autoOrder switches
  await groupSortSel.selectOption('grade');
  const pinTargetId = nodes[2].id; // HK 2 IPLC (elevated -> naturally near bottom in grade sort)
  const pinSecondId = nodes[0].id; // US LA (moderate)
  await page.locator(`[data-act="pin-top"][data-id="${pinTargetId}"]`).click();
  await page.locator('[data-testid="group-pinned-section"]').waitFor();
  assert.equal(await groupSortSel.inputValue(), 'grade', 'pinning a node must keep autoOrder in grade');
  const pinnedNames1 = await page.locator('.detail-pane .item:has(.member-index) .name').evaluateAll(els => els.map(e => e.getAttribute('title') || e.innerText));
  assert.match(pinnedNames1[2], /HK 2 IPLC/, 'pinned node must appear first right after fixed groups');
  await page.locator(`[data-act="pin-top"][data-id="${pinSecondId}"]`).click();
  assert.match(await page.locator('[data-testid="group-pinned-section"]').innerText(), /置顶节点（2）/);
  await page.locator('[data-act="pin-top-move"][data-id="0:1"]').click();
  assert.equal(await groupSortSel.inputValue(), 'grade', 'reordering pinned nodes must NOT flip autoOrder to custom');
  await groupSortSel.selectOption('alpha');
  assert.equal(await page.locator('[data-testid="group-pinned-section"]').count(), 1, 'switching autoOrder must preserve pinned nodes');
  await page.locator(`[data-act="unpin-top"][data-id="${pinSecondId}"]`).click();
  await page.locator(`[data-act="unpin-top"][data-id="${pinTargetId}"]`).click();
  assert.equal(await page.locator('[data-testid="group-pinned-section"]').count(), 0, 'unpinning all nodes removes pinned section');

  // Reordering a node automatically transitions selector to 'custom' and merges into flat list
  await page.locator('[data-act="member-move"][data-id="2:1"]').click();
  assert.equal(await groupSortSel.inputValue(), 'custom', 'manually moving a node must flip sort selector to custom');
  assert.equal(await page.locator('[data-testid="group-fixed-section"]').count(), 0, 'custom mode switches to unified flat list for cross-section ordering');

  // ux072: Template-origin group type can now be changed directly in "重命名 / 更多" & "修改类型" (select -> smart -> select)
  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: 'HK' }).click();
  await page.locator('[data-act="editgroup"]').click();
  const kindSel = page.locator('select[data-field="kind"]');
  await kindSel.waitFor();
  await kindSel.selectOption('smart');
  await page.locator('[data-act="group-apply"]').click();
  assert.match(await page.locator('.detail-pane').innerText(), /智能优选 · smart/);
  // Revert HK back to select via "修改类型" button so downstream expectations stay clean
  await page.locator('[data-act="editgroup-type"]').click();
  await page.locator('select[data-field="kind"]').selectOption('select');
  await page.locator('[data-act="group-apply"]').click();
  assert.match(await page.locator('.detail-pane').innerText(), /手动选择 · select/);

  // ux076: Optional strategy group icon URL editing, validation, dirty-backdrop guard, clear, and zero external <img> CSP compliance
  await page.locator('[data-act="editgroup-icon"][data-id="group:HK"]').click();
  await page.locator('.overlay .dialog input[data-field="icon"]').waitFor();
  await page.locator('.overlay .dialog input[data-field="icon"]').fill('javascript:alert(1)');
  await page.locator('.overlay .dialog .errtext').waitFor();
  assert.equal(await page.locator('.overlay .dialog [data-act="group-apply"]').isDisabled(), true, 'invalid icon URL must disable apply button');
  await page.locator('.overlay .dialog input[data-field="icon"]').fill('https://cdn.example.invalid/icons/hk-flag.svg');
  assert.equal(await page.locator('.overlay .dialog [data-act="group-apply"]').isDisabled(), false, 'valid https icon URL must enable apply button');
  await page.locator('.overlay').click({ position: { x: 8, y: 8 } });
  await page.locator('.overlay .modal-backdrop-hint').waitFor();
  await page.locator('.overlay .dialog [data-act="group-apply"]').click();
  await page.locator('.icon-url-summary').getByText('cdn.example.invalid / … / hk-flag.svg').waitFor();
  assert.equal(await page.locator('img').count(), 0, 'workbench must render ZERO external <img> elements to preserve strict CSP');
  // Clear and re-apply so both clear and export propagation are verified
  await page.locator('[data-act="editgroup-icon"][data-id="group:HK"]').click();
  await page.locator('.overlay .dialog [data-act="group-icon-clear"]').click();
  await page.locator('.overlay .dialog [data-act="group-apply"]').click();
  assert.equal(await page.locator('.icon-url-summary').count(), 0, 'cleared icon summary must disappear');
  await page.locator('[data-act="editgroup-icon"][data-id="group:HK"]').click();
  await page.locator('.overlay .dialog input[data-field="icon"]').fill('https://cdn.example.invalid/icons/hk-flag.svg');
  await page.locator('.overlay .dialog [data-act="group-apply"]').click();
  await page.locator('.icon-url-summary').waitFor();

  // ux066 + ux070: Export portable clean template YAML from Output -> 备份与迁移 tab (removes the node list and warns about retained template credentials)
  await page.locator('[data-act="view"][data-id="output"]').click();
  await page.locator('[data-act="output-tab"][data-id="backup"]').click();
  const [portableDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-act="export-portable-template"]').click(),
  ]);
  const portablePath = join(work, 'portable-out.yaml');
  await portableDownload.saveAs(portablePath);
  const portableYaml = await readFile(portablePath, 'utf8');
  assert.match(portableYaml, /name: Proxy/);
  assert.match(portableYaml, /name: HK/);
  assert.match(portableYaml, /icon: https:\/\/cdn\.example\.invalid\/icons\/hk-flag\.svg/, 'portable template must preserve strategy group icon URL');
  assert.doesNotMatch(portableYaml, /HK 2 IPLC/, 'portable template must strip all concrete node names');
  assert.doesNotMatch(portableYaml, /剩余流量/, 'portable template must not contain notice/node rows');

  // ux068 + ux070: Output -> 多端分发 tab -> 纯节点订阅 & 导出配套 YAML 配置文件
  await page.locator('[data-act="output-tab"][data-id="multi"]').click();
  await page.locator('[data-testid="multi-output-card"]').waitFor();
  const [providerDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-act="export-provider-template"]').click(),
  ]);
  const providerTplPath = join(work, 'provider-tpl.yaml');
  await providerDownload.saveAs(providerTplPath);
  const providerTplYaml = await readFile(providerTplPath, 'utf8');
  assert.match(providerTplYaml, /proxy-providers:/);
  assert.match(providerTplYaml, /use:\s*\n\s*- proxy1/);
  assert.match(providerTplYaml, /icon: https:\/\/cdn\.example\.invalid\/icons\/hk-flag\.svg/, 'provider template must preserve strategy group icon URL');
  assert.match(providerTplYaml, /exclude-filter:.*【\(\?:链\|前\)】\$/);
  assert.doesNotMatch(providerTplYaml, /HK 2 IPLC/, 'provider template must strip all concrete node names');
  await page.locator('[data-testid="provider-export-report"]').waitFor();

  // ux069 + ux070: Platform overlay tab defaults to BLANK draft (never scary live code), auto-diff from reference YAML, forbidden key guardrail, and overlaid YAML download
  await page.locator('[data-act="multi-output-tab"][data-id="overlay"]').click();
  await page.locator('[data-testid="platform-overlay-panel"]').waitFor();
  await page.locator('[data-testid="overlay-draft-banner"]').waitFor();
  assert.equal(await page.locator('textarea[data-field="overlay-yaml"]').inputValue(), '', 'new overlay draft must start blank');
  assert.equal(await page.locator('[data-act="export-overlaid-yaml"]').isDisabled(), true, 'blank draft must keep export disabled');
  const refOpenClashPath = join(work, 'ref-openclash-smart.yaml');
  await writeFile(refOpenClashPath, [
    'mode: rule',
    'redir-port: 7892',
    'tproxy-port: 7895',
    'allow-lan: true',
    'dns:',
    '  enable: true',
    '  listen: 0.0.0.0:7874',
    'proxies:',
    '  - name: PRIVATE-REF-LEAK',
    '    type: socks5',
    '    server: 198.51.100.77',
    '    port: 1080',
    'proxy-groups:',
    '  - name: Proxy',
    '    type: select',
    '  - name: HK',
    '    type: smart',
    '    uselightgbm: true',
    'rules:',
    '  - MATCH,Proxy',
  ].join('\n'));
  await page.locator('input[data-field="overlay-ref-file"]').setInputFiles(refOpenClashPath);
  const extractReportText = await page.locator('[data-testid="overlay-extract-report"]').innerText();
  assert.match(extractReportText, /redir-port/);
  assert.match(extractReportText, /已安全跳过.*proxies/);
  const extractedTextareaVal = await page.locator('textarea[data-field="overlay-yaml"]').inputValue();
  assert.match(extractedTextareaVal, /redir-port: 7892/);
  assert.doesNotMatch(extractedTextareaVal, /PRIVATE-REF-LEAK/);
  // Live security guardrail: typing forbidden `rules:` turns badge red and disables export
  await page.locator('textarea[data-field="overlay-yaml"]').fill('rules:\n  - MATCH,DIRECT\n');
  assert.match(await page.locator('[data-testid="overlay-validation-badge"]').getAttribute('class'), /error/);
  assert.equal(await page.locator('[data-act="export-overlaid-yaml"]').isDisabled(), true);
  // Load OpenClash Smart preset and export overlaid YAML
  await page.locator('[data-act="overlay-preset"][data-id="openclashSmart"]').click();
  assert.match(await page.locator('[data-testid="overlay-validation-badge"]').getAttribute('class'), /good/);
  assert.match(await page.locator('[data-act="export-overlaid-yaml"]').innerText(), /自动转 Smart/);
  const [overlaidDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-act="export-overlaid-yaml"]').click(),
  ]);
  const overlaidOutPath = join(work, 'overlaid-out.yaml');
  await overlaidDownload.saveAs(overlaidOutPath);
  const overlaidYaml = await readFile(overlaidOutPath, 'utf8');
  assert.match(overlaidYaml, /redir-port: 7892/);
  assert.match(overlaidYaml, /lgbm-auto-update: true/);
  assert.doesNotMatch(overlaidYaml, /proxyflow-overlay:/);
  assert.match(overlaidYaml, /type: select/, 'select groups must stay select even with convert-url-test-to-smart');

  // 390px mobile viewport: no horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  assert.equal(overflow, false, '390px viewport should not overflow horizontally');
  assert.deepEqual(pageErrors, []);
  await ctx1.close();

  // === ux065: Protected front-path pre-blocking with exact DIRECT path & picker batch preservation ===
  const ux065Template = {
    mode: 'rule',
    'proxy-groups': [
      { name: 'Proxy', type: 'select' },
      { name: 'Front Proxy', type: 'select' },
      { name: 'Chain', type: 'select' },
      { name: 'HK', type: 'select' },
      { name: 'JP', type: 'select' },
    ],
    rules: ['MATCH,Proxy'],
  };
  const ux065Draft = {
    kind: 'proxy-workflow-standard-draft',
    schemaVersion: 1,
    policy: {
      schemaVersion: 2,
      identityVersion: 'native-sha256-v1',
      profileId: 'ux065',
      revision: 1,
      groups: {
        'Front Proxy': { mode: 'hybrid', match: { anyOf: [] }, include: [nodes[1].id], exclude: [] },
        HK: { mode: 'hybrid', match: { anyOf: [] }, include: [nodes[1].id], exclude: [] },
        JP: { mode: 'hybrid', match: { anyOf: [] }, include: [nodes[4].id], exclude: [] },
        Chain: { mode: 'hybrid', match: { anyOf: [] }, include: ['i1-chain'], exclude: [] },
      },
      workbench: {
        contract: 'explicit-members-v1',
        resourceIdentity: 'connection-v1',
        templateId: await digestIdentity(ux065Template),
        nodeRoles: { [nodes[0].id]: 'landing' },
        derived: { 'i1-chain': { name: 'US Landing', nodeId: nodes[0].id, autoName: false } },
        memberships: {
          Proxy: { fixed: ['HK', 'JP', 'DIRECT'] },
          'Front Proxy': {},
          Chain: {},
          HK: {},
          JP: {},
        },
      },
      chains: { overrides: { 'i1-chain': { kind: 'group', name: 'Front Proxy' } } },
    },
    baseText: JSON.stringify(ux065Template, null, 2),
    sources: {},
    snapshot: {
      schemaVersion: 1, kind: 'preview', identityVersion: 'native-sha256-v1',
      profileId: 'ux065', admission: 'upstream', completeness: 'complete',
      capturedAt: '2026-12-24T02:00:00.000Z', nodes: [nodes[0], nodes[1], nodes[4]],
    },
  };
  const ux065File = join(work, 'ux065-draft.json');
  await writeFile(ux065File, JSON.stringify(ux065Draft));
  const ctx065 = await browser.newContext({ viewport: { width: 1280, height: 860 }, offline: true });
  const p065 = await ctx065.newPage();
  const p065Errors = [];
  p065.on('pageerror', err => p065Errors.push(err.message));
  await p065.goto(pathToFileURL(htmlPath.pathname).href);
  await p065.locator('[data-act="view"][data-id="settings"]').click();
  await p065.locator('input[data-file="backup"]').setInputFiles(ux065File);
  await p065.locator('[data-act="view"][data-id="group"]').click();
  await p065.locator('[data-act="navgroup"][data-id="group:Front Proxy"]').click();
  await p065.locator('[data-act="addmember"]').click();
  // Switching scope to 'group' automatically reveals blocked groups with exact DIRECT path
  await p065.locator('select[data-field="scope"]').selectOption('group');
  const proxyOpt = p065.locator('[data-choice="group:Proxy"]');
  assert.equal(await proxyOpt.isDisabled(), true, 'Proxy containing DIRECT must be pre-disabled for Front Proxy');
  assert.match(await proxyOpt.locator('xpath=..').innerText(), /Proxy → DIRECT/);
  // Select 2 valid groups (HK, JP) + forge disabled Proxy -> atomic reject keeps HK & JP checked!
  await p065.locator('[data-choice="group:HK"]').check();
  await p065.locator('[data-choice="group:JP"]').check();
  await proxyOpt.evaluate(el => { el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await p065.locator('[data-act="picker-apply"]').click();
  const errText065 = await p065.locator('.drawerbody').innerText();
  assert.match(errText065, /「Proxy」/);
  assert.match(errText065, /Proxy → DIRECT/);
  assert.match(errText065, /整批未写入/);
  assert.match(errText065, /其余 2 项/);
  assert.equal(await p065.locator('button[data-act="undo"]').isDisabled(), true, 'atomic rejection must not commit partial edits');
  assert.equal(await p065.locator('[data-choice="group:HK"]').isChecked(), true, 'valid group HK must stay checked');
  assert.equal(await p065.locator('[data-choice="group:JP"]').isChecked(), true, 'valid group JP must stay checked');
  assert.equal(await p065.locator('[data-choice="group:Proxy"]').isChecked(), false, 'conflicting group Proxy must be unchecked');
  // One more click adds the preserved 2 valid groups cleanly
  await p065.locator('[data-act="picker-apply"]').click();
  const fpText = await p065.locator('.detail-pane').innerText();
  assert.match(fpText, /HK/);
  assert.match(fpText, /JP/);
  assert.deepEqual(p065Errors, []);
  await ctx065.close();
  console.log('PASS UX-051/060 offline: generic notice auto-exclude, alpha/pinyin sort, strict allowFailed, partitioned group autoOrder & left-aligned guide');

  // === Part 2: Cloudflare 524 Gateway Timeout -> Safe Waiting Card -> Read-Only Snapshot Poll -> Fast YAML ===
  const rawHtml = await readFile(htmlPath, 'utf8');
  const entrySource = await readFile(entryPath, 'utf8');
  const onlineHtml = rawHtml.replace(
    '<script type="application/json" id="online-config">null</script>',
    '<script type="application/json" id="online-config">{"outputFile":"Out-051","snapshotFile":"Snap-051","engineBinding":true,"runStatus":true}</script>',
  );
  const policyContent = JSON.stringify(draftObj.policy, null, 2);
  const mockYaml = 'mode: rule\nproxies:\n  - name: "🟢 🇦🇺 AU 01"\n    type: vless\n    server: 198.51.100.1\n    port: 443\nproxy-groups:\n  - name: Proxy\n    type: select\n    proxies: [HK, DIRECT]\n  - name: HK\n    type: select\n    proxies: [REJECT]\nrules:\n  - MATCH,Proxy\n';
  const baseSnap = {
    ...draftObj.snapshot,
    kind: 'preview',
    revision: 1,
    generation: {
      fileName: 'Out-051',
      collection: 'Col-051',
      policyFile: 'Pol-051',
      templateFile: 'Tpl-051',
      configDigest: await digestIdentity([templateObj, draftObj.policy]),
      outputDigest: await digestIdentity(mockYaml.trim()),
    },
  };
  let currentSnap = baseSnap;
  let mismatchedReceipt = false;
  let generateCount = 0;
  let failFirstWith524 = true;
  let generationRunId = '';
  let platformRunId = '';
  let interruptPlatform = false;
  let platformResultReady = false;
  let statusUptimeMs = 600_000;
  let failInspectWith524 = false;
  let inspectRunState = null;
  let failNextBindingOnce = false;
  let lastInspectReqId = '';
  let inspectFetchHits = 0;
  let mockHasEngineOp = false;
  let engineRepairHits = 0;
  let apiTests = 0;

  const outFileRecord = {
    name: 'Out-051', source: 'local', content: '',
    process: [{ type: 'Script Operator', args: { mode: 'script', content: entrySource, arguments: {
      profileId: 'ux051', policyFile: 'Pol-051', templateFile: 'Tpl-051', collection: 'Col-051', snapshotFile: 'Snap-051',
    } } }],
  };
  const snapFileRecord = {
    name: 'Snap-051', source: 'local', content: '',
    process: [{ type: 'Script Operator', args: { mode: 'script', content: entrySource, arguments: {
      mode: 'snapshot', profileId: 'ux051', outputFile: 'Out-051', bundleFile: 'Out-051',
    } } }],
  };
  const polFileRecord = { name: 'Pol-051', source: 'local', content: policyContent, process: [] };
  const tplFileRecord = { name: 'Tpl-051', source: 'local', content: baseText, process: [] };
  const dynamicFiles = new Map();
  let forceNextCreate403 = false;

  const inspectQueries = [];
  let testBarkHits = 0;
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    // Enforce Sub-Store 2.44.46 applyCors rule: Origin: null MUST be rejected with HTTP 403
    if (req.headers.origin === 'null') {
      res.writeHead(403, { 'Content-Type': 'text/plain;charset=UTF-8' });
      return res.end('CORS origin not allowed');
    }
    const readReqBody = async () => {
      let body = '';
      for await (const chunk of req) body += chunk;
      return body;
    };
    if (u.pathname === '/api/files') {
      if (req.method === 'GET') {
        const list = [outFileRecord, snapFileRecord, polFileRecord, tplFileRecord, ...dynamicFiles.values()]
          .map(({ content: _c, ...rest }) => rest);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ status: 'success', data: list }));
      }
      if (req.method === 'POST') {
        await readReqBody().then(raw => {
          if (forceNextCreate403) {
            forceNextCreate403 = false;
            res.writeHead(403, { 'Content-Type': 'text/plain', 'cf-mitigated': 'challenge' });
            return res.end('Attention Required! | Cloudflare');
          }
          const rec = JSON.parse(raw);
          dynamicFiles.set(rec.name, rec);
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'success', data: rec }));
        });
        return;
      }
    }
    if (u.pathname.startsWith('/api/wholeFile/')) {
      const fName = decodeURIComponent(u.pathname.slice('/api/wholeFile/'.length));
      if (dynamicFiles.has(fName)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ status: 'success', data: dynamicFiles.get(fName) }));
      }
    }
    if (u.pathname.startsWith('/api/file/') && req.method === 'PATCH') {
      const fName = decodeURIComponent(u.pathname.slice('/api/file/'.length));
      if (dynamicFiles.has(fName)) {
        const patch = JSON.parse(await readReqBody());
        const updated = { ...dynamicFiles.get(fName), ...patch };
        dynamicFiles.set(fName, updated);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ status: 'success', data: updated }));
      }
    }
    if (u.pathname === '/api/file/WB-051') {
      if (u.searchParams.get('pwEngine') === 'repair') {
        if (String(req.headers['x-proxyflow-action'] || '').toLowerCase() !== 'repair') {
          res.writeHead(403, { 'Content-Type': 'text/plain' });
          return res.end('E_EDITOR_HOST_ROUTE');
        }
        engineRepairHits++;
        mockHasEngineOp = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, repaired: true, mode: 'restored-backup', collection: 'Col-051', subscriptionsCount: 5 }));
      }
      if (u.searchParams.get('pwEngine') === 'status') {
        if (failNextBindingOnce) {
          failNextBindingOnce = false;
          res.writeHead(502, { 'Content-Type': 'text/plain' });
          return res.end('Bad Gateway');
        }
        const requested = req.headers['x-proxyflow-request-id'];
        const generated = (requested === generationRunId && currentSnap !== baseSnap) ||
          (requested === platformRunId && platformResultReady);
        const runState = inspectRunState ?? (generated ? { requestId: requested, kind: 'generate', running: false, ok: true } : null);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ collection: 'Col-051', outputFile: 'Out-051', uptimeMs: statusUptimeMs,
          runState, resultReady: Boolean(runState?.ok && !runState.running) }));
      }
      if (u.searchParams.get('pwEngine') === 'test-api') {
        assert.equal(req.headers['x-proxyflow-action'], 'test-api');
        assert.equal(req.headers['x-proxyflow-provider'], 'abuseipdb');
        apiTests++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ collection: 'Col-051', configuredApis: ['abuseipdb'], secretsFileBound: true,
          testResult: 'parsed', apiUsage: { abuseipdb: { used: 2, cap: 800 } } }));
      }
      if (u.searchParams.get('pwEngine') === 'binding') {
        if (failNextBindingOnce) {
          failNextBindingOnce = false;
          res.writeHead(502, { 'Content-Type': 'text/plain' });
          return res.end('Bad Gateway');
        }
        // Deliberately delay binding endpoint to verify Ops Center opens instantaneously without blocking
        await new Promise(r => setTimeout(r, 400));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          collection: 'Col-051', configFile: '', hasEngineOperator: mockHasEngineOp,
          canRepairEngine: !mockHasEngineOp, repairReason: mockHasEngineOp ? '' : 'backup',
          engineMode: mockHasEngineOp ? 'script' : 'none', usesPolicyEngine: mockHasEngineOp,
          hasSecretsFile: true, secretsFileBound: true, configuredApiCount: 1, configuredApis: ['abuseipdb'], incompleteApis: {},
          apiUsage: { abuseipdb: { used: 1, cap: 800 } },
          notify: { barkConfigured: true, barkMode: 'alerts', barkHost: 'bark.example.invalid' },
          ...(inspectRunState ? { runState: inspectRunState } : {}),
        }));
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(onlineHtml);
    }
    if (u.pathname === '/api/wholeFile/Out-051') return res.end(JSON.stringify({ data: outFileRecord }));
    if (u.pathname === '/api/wholeFile/Snap-051') return res.end(JSON.stringify({ data: snapFileRecord }));
    if (u.pathname === '/api/wholeFile/Pol-051') return res.end(JSON.stringify({ data: polFileRecord }));
    if (u.pathname === '/api/wholeFile/Tpl-051') return res.end(JSON.stringify({ data: tplFileRecord }));
    if (u.pathname === '/api/file/Snap-051') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(currentSnap));
    }
    if (u.pathname === '/api/file/Out-051') {
      if (u.searchParams.has('pwNotifyTest')) {
        testBarkHits++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, status: 200, host: 'bark.example.invalid' }));
      }
      if (u.searchParams.get('pwUpgrade') === 'status') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, rollback: { available: true, version: '0.5.0-beta.3', savedAt: '2026-12-22T01:00:00Z' } }));
      }
      if (u.searchParams.get('pwUpgrade') === 'check') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          ok: true,
          repo: u.searchParams.get('pwRepo') || 'acme/Proxy-Workflow',
          currentVersion: '0.5.0-beta.4',
          latestVersion: '0.5.1',
          latestTag: 'v0.5.1',
          publishedAt: '2026-12-23T08:00:00Z',
          notes: '• 优化设计系统与一键升级体验',
          hasUpdate: true,
          outdatedLabels: ['核心引擎 (Core)', '工作台页面 (Workbench)'],
          rollback: { available: true, version: '0.5.0-beta.3', savedAt: '2026-12-22T01:00:00Z' },
        }));
      }
      if (u.searchParams.has('pwGenFetch')) {
        const fid = u.searchParams.get('pwGenFetch') || '';
        if (fid === platformRunId && platformResultReady) {
          const digest = await digestIdentity(mockYaml.trim());
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', [snapshotHeader]: `platform:${fid}:openclash:${digest}` });
          return res.end(mockYaml);
        }
        const digest = await digestIdentity(mismatchedReceipt ? baseSnap : currentSnap);
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', [snapshotHeader]: `advanced:${fid}:${digest}` });
        return res.end(mockYaml);
      }
      if (u.searchParams.has('pwInspectFetch')) {
        inspectFetchHits++;
        const fid = u.searchParams.get('pwInspectFetch') || '';
        if (fid !== lastInspectReqId) {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          return res.end('E_INSPECT_FETCH_EXPIRED');
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ...draftObj.snapshot, kind: 'preview', capturedAt: new Date(Date.now() + 9000).toISOString() }));
      }
      if (u.searchParams.has('pwInspect')) {
        lastInspectReqId = u.searchParams.get('pwInspect') || '';
        inspectQueries.push({
          scope: u.searchParams.get('pwRefresh') || '',
          target: u.searchParams.get('pwTarget') || '',
        });
        if (failInspectWith524) {
          failInspectWith524 = false;
          inspectRunState = {
            running: true,
            kind: 'inspect',
            phase: 'eip',
            done: 12,
            total: 241,
            startedAt: Date.now() - 2000,
            updatedAt: Date.now(),
            finishedAt: null,
            ok: null,
            requestId: lastInspectReqId,
            errorCode: '',
            logs: [
              { t: Date.now() - 2000, text: '开始同步订阅节点与检测状态' },
              { t: Date.now() - 1000, text: '来源「TAG」跨区抽样 12/12 全部超时，已快速跳过其余 218 个节点（可前往节点管理设为免测保护）' },
            ],
          };
          res.writeHead(524, { 'Content-Type': 'text/plain' });
          return res.end('Cloudflare 524: A Timeout Occurred');
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ...draftObj.snapshot, kind: 'preview', capturedAt: new Date(Date.now() + 2000).toISOString() }));
      }
      generateCount++;
      if (u.searchParams.get('pwPlatform') === 'openclash') {
        const id = u.searchParams.get('pwGeneration');
        if (interruptPlatform) {
          interruptPlatform = false;
          platformRunId = id;
          res.writeHead(524);
          return res.end('Cloudflare 524 fixture');
        }
        const digest = await digestIdentity(mockYaml.trim());
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', [snapshotHeader]: `platform:${id}:openclash:${digest}` });
        return res.end(mockYaml);
      }
      if (failFirstWith524) {
        failFirstWith524 = false;
        generationRunId = u.searchParams.get('pwGeneration');
        res.writeHead(524, { 'Content-Type': 'text/plain' });
        return res.end('Cloudflare 524: A Timeout Occurred');
      }
      const reqId = u.searchParams.get('pwGeneration') || '';
      currentSnap = { ...baseSnap, capturedAt: new Date(Date.now() + 5000).toISOString() };
      const digest = await digestIdentity(currentSnap);
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', [snapshotHeader]: `advanced:${reqId}:${digest}` });
      return res.end(mockYaml);
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const p2 = await ctx2.newPage();
    const errs2 = [];
    p2.on('pageerror', err => errs2.push(err.message));
    p2.on('dialog', d => d.accept());
    await p2.goto(`http://127.0.0.1:${port}/api/file/WB-051`);
    await p2.locator('.notice').getByText('已读取活动方案').waitFor();

    // Verify missing engine Script Operator banner surfaces immediately on Node view with 1-click self-healing repair
    await p2.locator('[data-act="view"][data-id="node"]').click();
    await p2.locator('[data-testid="missing-engine-op-banner"]').waitFor();
    await p2.locator('[data-act="repair-engine-operator"]').click();
    await p2.locator('.notice').getByText('已恢复组合').waitFor();
    assert.equal(engineRepairHits, 1, '1-click repair must call ?pwEngine=repair with x-proxyflow-action header');
    assert.equal(await p2.locator('[data-testid="missing-engine-op-banner"]').count(), 0, 'red banner must vanish immediately after repair');

    // ux083: switching nodes aligns scroll to .split-pane top (never yanking back to 0 above header/data-bar!)
    const nodeSplitTarget = await p2.evaluate(() => {
      const m = document.querySelector('.workspace-main');
      const s = m.querySelector('.split-pane');
      return Math.max(0, Math.round(s.getBoundingClientRect().top - m.getBoundingClientRect().top + m.scrollTop - 12));
    });
    if (nodeSplitTarget > 40) {
      await p2.locator('.workspace-main').evaluate((el, y) => { el.scrollTop = y; }, nodeSplitTarget);
      const otherNodeBtn = p2.locator('.sidelist button.navitem:not(.on)').first();
      if (await otherNodeBtn.count()) {
        await otherNodeBtn.click();
        const stayScroll = await p2.locator('.workspace-main').evaluate(el => el.scrollTop);
        assert.ok(Math.abs(stayScroll - nodeSplitTarget) <= 4, `switching node at split-pane top must not yank back to 0 (got ${stayScroll}, expected ~${nodeSplitTarget})`);
        // Scroll deeper inside node detail -> switch node -> snap cleanly to split-pane top (not 0!)
        await p2.locator('.workspace-main').evaluate((el, y) => { el.scrollTop = y + 260; }, nodeSplitTarget);
        const anotherNodeBtn = p2.locator('.sidelist button.navitem:not(.on)').first();
        if (await anotherNodeBtn.count()) {
          await anotherNodeBtn.click();
          const snapScroll = await p2.locator('.workspace-main').evaluate(el => el.scrollTop);
          assert.ok(Math.abs(snapScroll - nodeSplitTarget) <= 4, `switching node from deep detail must align to split-pane top (got ${snapScroll}, expected ~${nodeSplitTarget})`);
        }
      }
    }

    // Verify unified "系统设置" opens Schedule/Bark/Upgrade tabs instantaneously (<250ms even when binding takes 400ms),
    // Bark test triggers server-side ?pwNotifyTest without leaking any key,
    // and Plan B Upgrade tab checks GitHub updates cleanly in browser with zero CLI jargon
    const tOps = Date.now();
    await p2.locator('[data-testid="sidebar-settings-btn"]').click();
    await p2.locator('[data-act="settings-tab"][data-id="schedule"]').click();
    await p2.locator('[data-testid="ops-tab-schedule"]').waitFor();
    assert.ok(Date.now() - tOps < 350, `Unified settings schedule tab must open instantly without waiting for remote binding (took ${Date.now() - tOps}ms)`);
    await p2.locator('[data-act="settings-tab"][data-id="upgrade"]').click();
    await p2.locator('[data-testid="ops-tab-upgrade"]').waitFor();
    await p2.locator('[data-testid="ops-rollback-bar"]').waitFor();
    await p2.locator('input[data-field="ops-upgrade-repo"]').fill('acme/Proxy-Workflow');
    await p2.locator('[data-act="ops-upgrade-check"]').click();
    await p2.locator('[data-testid="ops-upgrade-available"]').waitFor();
    assert.match(await p2.locator('[data-testid="ops-upgrade-available"]').innerText(), /发现新版本：v0\.5\.1/);
    await p2.locator('[data-act="settings-tab"][data-id="schedule"]').click();
    await p2.locator('[data-act="ops-bark-test"]').click();
    await p2.locator('[data-testid="ops-tab-bark"]').getByText('测试通知已成功发送至 bark.example.invalid').waitFor();
    assert.equal(testBarkHits, 1);
    await p2.locator('[data-act="view"][data-id="node"]').click();

    await p2.locator('[data-act="view"][data-id="engine"]').click();
    await p2.locator('[data-act="engine-tab"][data-id="detection"]').click();
    await p2.locator('[data-act="engine-secrets-open"]').click();
    await p2.getByText('正在读取已保存的 API 设置…').waitFor();
    await p2.locator('.modal-close-btn').click();
    await p2.waitForTimeout(500);
    assert.equal(await p2.locator('.secrets-dialog').count(), 0);
    failNextBindingOnce = true;
    await p2.locator('[data-act="engine-secrets-open"]').click();
    await p2.getByRole('button', { name: '重试', exact: true }).click();
    const apiCard = p2.locator('[data-sec-provider="abuseipdb"]');
    await apiCard.getByText('今日调用 1 / 800').waitFor();
    assert.equal(apiTests, 0);
    await apiCard.locator('[data-act="sec-test"]').click();
    await apiCard.getByText(/测试成功/).waitFor();
    assert.equal(apiTests, 1);
    assert.match(await apiCard.textContent(), /今日调用 2 \/ 800/);
    await p2.locator('.modal-close-btn').click();
    await p2.locator('[data-act="view"][data-id="node"]').click();
    await p2.locator('[data-act="retry-failed"]').click();
    await p2.locator('.notice').getByText(/已完成 1 个探测未通节点/).waitFor();
    assert.deepEqual(inspectQueries.at(-1), { scope: 'node', target: nodes.find(n => n.detection?.status === 'failed').id });

    // Verify targeted single-node refresh + exit-only refresh pass exact pwRefresh / pwTarget query params
    await p2.locator('.sidelist button', { hasText: 'US LA' }).click();
    const singleBtn = p2.locator('[data-act="refresh-single-node"]');
    await singleBtn.waitFor();
    await singleBtn.click();
    await p2.locator('.notice').getByText('已完成节点').waitFor();
    assert.equal(inspectQueries.at(-1)?.scope, 'node');
    assert.ok(inspectQueries.at(-1)?.target?.startsWith('n1-'), 'single-node refresh must send target nodeId');

    await p2.locator('[data-testid="advanced-refresh-menu"] summary').click();
    await p2.locator('[data-act="refresh-eip-all"]').click();
    await p2.locator('.notice').getByText('出口重测').waitFor();
    assert.equal(inspectQueries.at(-1)?.scope, 'eip');

    await p2.locator('[data-act="view"][data-id="output"]').click();
    await p2.locator('[data-act="generate"]').click();

    // Live running card appears immediately with timestamped log, then transitions smoothly to calm 524 tracking
    const waitCard = p2.locator('[data-testid="bg-generation-card"]');
    await waitCard.waitFor();
    await waitCard.getByText('网页连接已断开，后台可能仍在运行').waitFor();
    assert.equal(generateCount, 1);

    // First read-only check before background finishes -> 0 extra generate requests!
    await p2.locator('[data-act="check-bg-generation"]').click();
    await waitCard.getByText('正在确认 Sub-Store 后台生成状态').waitFor();
    assert.equal(generateCount, 1, 'read-only check must NOT trigger generation');

    // A different task can advance the snapshot while this request is pending.
    mismatchedReceipt = true;
    currentSnap = { ...baseSnap, capturedAt: new Date(Date.now() + 3000).toISOString() };
    await p2.locator('[data-act="check-bg-generation"]').click();
    await waitCard.getByText('尚未核对本次生成回执').waitFor();
    assert.equal(await p2.locator('[data-act="download-yaml"]:enabled').count(), 0);
    mismatchedReceipt = false;
    // A matching receipt must work even if the client clock is one minute ahead.
    currentSnap = { ...baseSnap, capturedAt: new Date(Date.now() - 60000).toISOString() };
    await p2.locator('[data-act="check-bg-generation"]').click();
    await waitCard.getByText('已就绪', { exact: true }).waitFor();
    assert.equal(generateCount, 1, 'auto-fetch must deliver completed YAML with ZERO extra generate run');
    assert.equal(await p2.locator('[data-act="download-yaml"]').isDisabled(), false, 'download-yaml must light up automatically after background completion');
    assert.ok(await p2.locator('[data-testid="run-log-list"]').count() >= 1, 'live milestone log list must be visible');

    // ux078 online: unified ready card (no duplicate green banner), collapsed logs, flipped button hierarchy, floating semantic toast, and scroll anchoring / context reset!
    assert.match(await waitCard.innerText(), /正式订阅已在 Sub-Store 生成/);
    assert.equal(await p2.locator('.path.good-banner').count(), 0, 'completed generation must NOT render duplicate second green banner');
    assert.equal(await p2.locator('[data-act="download-yaml"]').evaluate(el => el.classList.contains('primary')), true, 'download-yaml must become primary CTA after completion');
    assert.match(await p2.locator('[data-act="generate"]').innerText(), /再生成一次/);
    assert.equal(await p2.locator('[data-act="generate"]').evaluate(el => el.classList.contains('primary')), false, 'generate button must downgrade to secondary after completion');
    assert.equal(await p2.locator('.notice').evaluate(el => getComputedStyle(el).position), 'absolute', 'toast notice must float out of flex flow');
    assert.equal(await p2.locator('.notice').getAttribute('data-notice-tone'), 'good', 'completion toast must use semantic good tone');

    const published = p2.locator('[data-file="compare-published"]');
    for (const [text, tone] of [[mockYaml + '# older upload', 'warn'], [mockYaml, 'good']]) {
      await published.setInputFiles({ name: 'published.yaml', mimeType: 'text/yaml', buffer: Buffer.from(text) });
      await p2.locator(`.notice[data-notice-tone="${tone}"]`).getByText(/所选文件与本次生成/).waitFor();
    }
    const testManualCopy = async (action, expected) => {
      await p2.locator(`[data-act="${action}"]`).first().click();
      const dialog = p2.getByRole('dialog', { name: /请手动复制/ });
      const value = await dialog.getByLabel('手动复制内容').inputValue();
      assert.match(value, expected);
      assert.equal(await p2.locator('.notice').filter({ hasText: '已复制' }).count(), 0);
      await dialog.locator('.drawerfoot [data-act="close"]').click();
    };
    await p2.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: async () => { throw new DOMException('denied', 'NotAllowedError'); } },
    }));
    await testManualCopy('copy-output-url', /\/api\/file\/Out-051$/);
    await p2.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async text => { window.copiedUrl = text; },
    } }));
    await p2.locator('[data-act="copy-output-url"]').click();
    await p2.locator('.notice').getByText(/已复制 Sub-Store/).waitFor();
    assert.match(await p2.evaluate(() => window.copiedUrl), /\/api\/file\/Out-051$/);
    await p2.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));

    // ux078 + ux082: verify unified .pf-name pixel alignment across ALL 5 views (Node Detail h2, Node List, Strategy Group, Matrix, Naming Preview)
    const measurePfNameAlignment = async (page, selector, label) => {
      const m = await page.locator(selector).first().evaluate(el => {
        const dot = el.querySelector('.pf-grade-dot, .pf-grade-shield');
        const flag = el.querySelector('.pf-flag');
        const text = el.querySelector('.pf-name-text');
        if (!dot || !flag || !text) return { ok: false, missing: { dot: !dot, flag: !flag, text: !text } };
        const dr = dot.getBoundingClientRect();
        const fr = flag.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(text);
        const lineRect = range.getClientRects()[0] || text.getBoundingClientRect();
        const dc = dr.top + dr.height / 2;
        const fc = fr.top + fr.height / 2;
        const tc = lineRect.top + lineRect.height / 2;
        return {
          ok: true,
          dotFlagDelta: Math.abs(dc - fc),
          flagTextDelta: Math.abs(fc - tc),
          dotTextDelta: Math.abs(dc - tc),
        };
      });
      assert.equal(m.ok, true, `${label}: missing dot/flag/text (${JSON.stringify(m)})`);
      assert.ok(m.dotFlagDelta <= 1.5, `${label}: dot & flag vertical center delta must be <=1.5px (got ${m.dotFlagDelta.toFixed(2)}px)`);
      assert.ok(m.flagTextDelta <= 2.5, `${label}: flag & text line 1 vertical center delta must be <=2.5px (got ${m.flagTextDelta.toFixed(2)}px)`);
      assert.ok(m.dotTextDelta <= 2.5, `${label}: dot & text line 1 vertical center delta must be <=2.5px (got ${m.dotTextDelta.toFixed(2)}px)`);
    };

    await p2.locator('[data-act="view"][data-id="node"]').click();
    await p2.locator('.detail-title-row h2 .pf-flag').first().waitFor();
    await measurePfNameAlignment(p2, '.detail-title-row h2 .pf-name', 'Node Detail h2');
    await measurePfNameAlignment(p2, '.sidelist .navitem .pf-name', 'Node List navitem');

    // ux082: refresh-nodes 524 -> transient binding 502 must NOT falsely mark complete -> finish -> pwInspectFetch auto-syncs with 0 second click and NO red failure text!
    const preInspectCount = inspectQueries.length;
    failInspectWith524 = true;
    await p2.locator('[data-act="refresh-nodes"]').click();
    const bgNodeCard = p2.locator('[data-testid="bg-generation-card"]');
    await bgNodeCard.waitFor();
    await bgNodeCard.getByText('网页连接已断开，后台可能仍在运行').waitFor();
    assert.doesNotMatch(await p2.locator('.data-bar').innerText(), /最近一次获取失败/, '524 background handoff must NOT show contradictory failure text');
    assert.match(await p2.locator('.data-bar').innerText(), /网页请求已断开，正在确认后台刷新结果/);

    await p2.locator('[data-act="check-bg-generation"]').click();
    await bgNodeCard.getByText(/当前进度.*正在探测节点出口 IP（12\/241）/).waitFor();
    const beforeReload = inspectQueries.length;
    await p2.reload();
    await p2.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
    await bgNodeCard.getByText(/当前进度.*正在探测节点出口 IP（12\/241）/).waitFor();
    assert.equal(inspectQueries.length, beforeReload, 'reload resumes the same task without starting another probe');
    // Transient binding 502 while backend is running must keep polling (never falsely mark completed!)
    failNextBindingOnce = true;
    await p2.locator('[data-act="check-bg-generation"]').click();
    await bgNodeCard.getByText('正在重新连接 Sub-Store').waitFor();
    await bgNodeCard.getByText(/上次同步的进度.*正在探测节点出口 IP（12\/241）/).waitFor();

    // Another recent run, even with a terminal status, cannot complete this inspection.
    const originalRun = inspectRunState;
    for (const mismatch of [{ requestId: 'aaaaaaaa-1111-4222-8333-444444444444' }, { kind: 'generate' }]) {
      inspectRunState = { ...originalRun, ...mismatch, running: false, ok: false, finishedAt: Date.now() };
      await p2.locator('[data-act="check-bg-generation"]').click();
      await bgNodeCard.locator('[data-act="check-bg-generation"]:enabled').waitFor();
      await bgNodeCard.getByText(/正在确认 Sub-Store 后台刷新状态/).waitFor();
      assert.equal(inspectFetchHits, 0);
    }
    await p2.clock.install({ time: new Date() });
    await p2.clock.setSystemTime(new Date(Date.now() + 60_000));
    await p2.locator('[data-act="check-bg-generation"]').click();
    await bgNodeCard.getByText(/正在确认 Sub-Store 后台刷新状态/).waitFor();
    assert.match(await bgNodeCard.innerText(), /持续自动追踪中/);
    assert.equal(inspectFetchHits, 0, 'a missing task does not trigger result downloads after 45 seconds');
    inspectRunState = originalRun;

    Object.assign(inspectRunState, { done: 85, total: 97, updatedAt: Date.now() });
    inspectRunState.logs.push({ t: Date.now() - 4000, text: '正在探测节点出口 IP（73/97）' });
    await p2.locator('[data-act="check-bg-generation"]').click();
    await bgNodeCard.getByText(/当前进度.*85\/97/).waitFor();
    assert.match(await bgNodeCard.locator('.run-log-item').last().innerText(), /85\/97/);
    inspectRunState.logs.push(...Array.from({ length: 14 }, (_, i) => ({ t: Date.now() + i, text: '测试日志 ' + i })));
    await p2.locator('[data-act="check-bg-generation"]').click();
    const runLogList = bgNodeCard.getByTestId('run-log-list');
    await runLogList.getByText('测试日志 13', { exact: true }).waitFor();
    assert.match(await bgNodeCard.innerText(), /当前进度[\s\S]*运行记录 · 关键阶段与事件/);
    const atLogEnd = log => log.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 4);
    assert.equal(await atLogEnd(runLogList), true, 'live log follows newest by default');
    await runLogList.evaluate(el => { el.scrollTop = 0; });
    inspectRunState.logs.push({ t: Date.now() + 20, text: '追加日志' });
    await p2.locator('[data-act="check-bg-generation"]').click();
    await runLogList.getByText('追加日志', { exact: true }).waitFor();
    assert.equal(await runLogList.evaluate(el => el.scrollTop), 0, 'new logs preserve older reading position');
    await bgNodeCard.getByText('跳到最新日志', { exact: true }).click();
    assert.equal(await atLogEnd(runLogList), true);

    // Backend finishes -> automatic pwInspectFetch delivers nodes with ZERO extra inspect run and NO "立即拉取已缓存节点" button!
    inspectRunState = {
      ...inspectRunState,
      running: false,
      phase: 'done',
      ok: true,
      finishedAt: Date.now(),
      updatedAt: Date.now(),
      logs: [
        ...inspectRunState.logs,
        { t: Date.now(), text: '出口统计：90 个有效（64 个唯一 IP），241 个探测未通（含快速跳过 218），缓存命中 101 / 实测 12' },
      ],
    };
    await p2.locator('[data-act="check-bg-generation"]').click();
    await bgNodeCard.locator('strong').filter({ hasText: '更新到本页' }).waitFor();
    assert.equal(inspectFetchHits, 1, 'must auto-fetch completed inspect result via pwInspectFetch');
    assert.equal(inspectQueries.length, preInspectCount + 1, 'auto-sync must NOT trigger a second inspect run');
    assert.equal(await p2.locator('[data-act="refresh-nodes-fast"]').count(), 0, 'completed auto-sync must NOT show manual pull button');
    assert.doesNotMatch(await p2.locator('.data-bar').innerText(), /最近一次获取失败/);
    await bgNodeCard.locator('details summary').click();
    assert.match(await bgNodeCard.innerText(), /出口统计：90 个有效/);
    await p2.waitForFunction(() => {
      const log = document.querySelector('[data-testid="run-log-list"]');
      return log && log.scrollHeight - log.clientHeight - log.scrollTop <= 4;
    });
    inspectRunState = null;

    failInspectWith524 = true;
    await p2.locator('[data-act="refresh-nodes"]').click();
    await bgNodeCard.getByText('等待确认后台结果', { exact: true }).waitFor();
    inspectRunState = null;
    statusUptimeMs = 0;
    // Advance only the page clock to put the request before the simulated process start.
    await p2.clock.setSystemTime(new Date(Date.now() + 90_000));
    await p2.locator('[data-act="check-bg-generation"]').click();
    await bgNodeCard.getByText('服务已重启', { exact: true }).waitFor();
    assert.equal(await bgNodeCard.getByText('重新刷新节点', { exact: true }).isVisible(), true);
    assert.equal(inspectFetchHits, 1, 'a restarted server must not be asked to fetch a missing result');
    const beforeRetry = inspectQueries.length;
    statusUptimeMs = 600_000;
    await bgNodeCard.getByText('重新刷新节点', { exact: true }).click();
    await bgNodeCard.locator('strong').filter({ hasText: '更新到本页' }).waitFor();
    assert.equal(inspectQueries.length, beforeRetry + 1);
    assert.equal(inspectQueries.at(-1).scope, '', 'manual retry uses the ordinary refresh and cache policy');



    await p2.locator('[data-act="view"][data-id="matrix"]').click();
    await measurePfNameAlignment(p2, 'table td .pf-name', 'Overview Matrix');

    await p2.locator('[data-act="view"][data-id="engine"]').click();
    await p2.locator('[data-act="engine-tab"][data-id="naming"]').click();
    await p2.locator('input[data-field="eng-nf-gradeDot"]').check();
    await p2.locator('[data-testid="engine-naming-preview"] .engine-new-col .pf-grade-dot').first().waitFor();
    await measurePfNameAlignment(p2, '[data-testid="engine-naming-preview"] .engine-new-col .pf-name', 'Naming Live Preview');
    await p2.locator('input[data-field="eng-nf-gradeDot"]').uncheck();
    await p2.locator('.foot-actions [data-act="undo"]').click();
    await p2.locator('.foot-actions [data-act="undo"]').click();

    await p2.locator('[data-act="view"][data-id="group"]').click();
    if (await p2.locator('.item .pf-name').count()) {
      await measurePfNameAlignment(p2, '.item .pf-name', 'Strategy Group Member');
    }
    assert.equal(await p2.locator('.list-pane').evaluate(el => getComputedStyle(el).position), 'sticky', 'desktop list-pane must be sticky');
    await p2.locator('.workspace-main').evaluate(el => { el.scrollTop = 180; });
    const sortSel = p2.locator('select[data-field="inline-group-sort"]');
    if (await sortSel.count()) {
      const beforeOffset = await p2.evaluate(() => {
        const m = document.querySelector('.workspace-main');
        const s = document.querySelector('select[data-field="inline-group-sort"]');
        return s.getBoundingClientRect().top - m.getBoundingClientRect().top;
      });
      await sortSel.selectOption('alpha');
      const afterOffset = await p2.evaluate(() => {
        const m = document.querySelector('.workspace-main');
        const s = document.querySelector('select[data-field="inline-group-sort"]');
        return s.getBoundingClientRect().top - m.getBoundingClientRect().top;
      });
      assert.ok(Math.abs(afterOffset - beforeOffset) <= 4, `inline-group-sort must keep visual anchor (before=${beforeOffset}, after=${afterOffset})`);
      await p2.locator('.foot-actions [data-act="undo"]').click();
    }
    const groupSplitTarget = await p2.evaluate(() => {
      const m = document.querySelector('.workspace-main');
      const s = m.querySelector('.split-pane');
      return Math.max(0, Math.round(s.getBoundingClientRect().top - m.getBoundingClientRect().top + m.scrollTop - 12));
    });
    await p2.locator('.workspace-main').evaluate((el, y) => { el.scrollTop = y + 180; }, groupSplitTarget);
    const otherGroupBtn = p2.locator('.sidelist button.navitem:not(.on)').first();
    if (await otherGroupBtn.count()) {
      await otherGroupBtn.click();
      const postSwitchScroll = await p2.locator('.workspace-main').evaluate(el => el.scrollTop);
      assert.ok(Math.abs(postSwitchScroll - groupSplitTarget) <= 4, `switching strategy group from deep detail must align to split-pane top (got ${postSwitchScroll}, expected ~${groupSplitTarget})`);
    }
    await p2.locator('[data-act="view"][data-id="output"]').click();

    // ux072 online: create pure-node file + single-file inlineOverlay + locked read-only edit/save + readable 403 error (never [object Object])
    await p2.locator('[data-act="output-tab"][data-id="multi"]').click();
    await p2.locator('[data-act="create-provider-output"]').click();
    await p2.locator('.notice').getByText('已在 Sub-Store 创建纯节点').waitFor();
    assert.ok(dynamicFiles.has('Out-051-Nodes'), 'POST /api/files must create pure-node file');
    assert.equal(dynamicFiles.get('Out-051-Nodes').process[0].args.arguments.mode, 'provider');

    await p2.locator('[data-act="multi-output-tab"][data-id="overlay"]').click();
    await p2.getByRole('button', { name: '下载本地配置（YAML）', exact: true }).waitFor();
    assert.equal(await p2.locator('textarea[data-field="overlay-yaml"]').count(), 0, 'managed OpenClash needs no YAML editor');
    const [managedDownload] = await Promise.all([
      p2.waitForEvent('download'),
      p2.getByRole('button', { name: '下载本地配置（YAML）', exact: true }).click(),
    ]);
    assert.match(managedDownload.suggestedFilename(), /^openclash-\d{8}-\d{6}\.yaml$/);
    assert.equal(dynamicFiles.size, 1, 'one-off downloads create no server file');
    interruptPlatform = true;
    await p2.getByRole('button', { name: '下载本地配置（YAML）', exact: true }).click();
    const platformCard = p2.getByTestId('bg-generation-card');
    await platformCard.getByText('等待确认后台结果', { exact: true }).waitFor();
    platformResultReady = true;
    const [resumedDownload] = await Promise.all([
      p2.waitForEvent('download'),
      platformCard.getByRole('button', { name: '立即刷新进度' }).click(),
    ]);
    assert.match(resumedDownload.suggestedFilename(), /^openclash-\d{8}-\d{6}\.yaml$/);
    assert.equal(dynamicFiles.size, 1);
    await p2.locator('[data-act="overlay-mode"][data-id="custom"]').click();
    assert.equal(await p2.getByRole('textbox', { name: '订阅文件名', exact: true }).count(), 0);
    await p2.getByTestId('platform-overlay-panel').getByText('Out-051-Platform', { exact: true }).waitFor();
    // ux084: verify upload CTA renders as a real primary button with upload icon & pointer cursor (never unstyled plain text!)
    const uploadStyle = await p2.locator('[data-testid="overlay-upload-btn"]').evaluate(el => {
      const cs = getComputedStyle(el);
      return {
        cursor: cs.cursor,
        bg: cs.backgroundColor,
        borderW: parseFloat(cs.borderTopWidth) || 0,
        hasSvg: Boolean(el.querySelector('svg')),
        text: el.innerText.trim(),
      };
    });
    assert.equal(uploadStyle.cursor, 'pointer', 'overlay upload label.btn must have cursor: pointer');
    assert.notEqual(uploadStyle.bg, 'rgba(0, 0, 0, 0)', 'overlay upload primary button must have solid background');
    assert.ok(uploadStyle.borderW >= 1, 'overlay upload button must have visible border');
    assert.equal(uploadStyle.hasSvg, true, 'overlay upload button must show upload SVG icon');
    assert.match(uploadStyle.text, /从已有 YAML 提取差异/);
    const presetBorder = await p2.locator('[data-act="overlay-preset"][data-id="openclash"]').evaluate(el => getComputedStyle(el).borderTopStyle);
    assert.notEqual(presetBorder, 'none', 'preset buttons must have visible border');
    assert.ok(await p2.locator('.seg [data-act="multi-output-tab"]').count() === 2, 'multi-output switcher must use unified .seg control');

    await p2.locator('[data-act="overlay-preset"][data-id="openclashSmart"]').click();
    await p2.locator('[data-act="create-overlay-output"]').click();
    await p2.locator('.notice').getByText('已在 Sub-Store 创建订阅文件').waitFor();
    assert.ok(dynamicFiles.has('Out-051-Platform'), 'POST /api/files must create single inlineOverlay file');
    assert.equal(dynamicFiles.get('Out-051-Platform').process[0].args.arguments.inlineOverlay, true);
    assert.equal(dynamicFiles.size, 2, 'single-file inlineOverlay must NOT create a second -Overlay file');

    await testManualCopy('copy-companion-url', /\/api\/file\/Out-051-(Nodes|Platform)$/);
    // Inspect created inlineOverlay file -> locked readonly by default -> unlock -> save PATCH
    await p2.getByTestId('platform-overlay-panel').locator('[data-act="edit-overlay-file"][data-id="Out-051-Platform"]').click();
    await p2.locator('[data-act="unlock-overlay-edit"]').waitFor();
    assert.equal(await p2.locator('textarea[data-field="overlay-yaml"]').getAttribute('readonly'), '', 'existing live overlay must open read-only');
    await p2.locator('[data-act="unlock-overlay-edit"]').click();
    await p2.locator('textarea[data-field="overlay-yaml"]').fill('redir-port: 7899\ntun: null\n');
    await p2.locator('[data-act="save-overlay-file"]').click();
    await p2.locator('.notice').getByText('已保存').waitFor();
    assert.match(dynamicFiles.get('Out-051-Platform').content, /redir-port: 7899/);

    // Simulate HTTP 403 (Cloudflare WAF) on POST /api/files -> MUST show readable Chinese + E_ONLINE_HTTP_403 · cloudflare-waf, NEVER [object Object]!
    await p2.locator('[data-act="cancel-overlay-edit"]').click();
    await p2.locator('[data-act="overlay-preset"][data-id="openclash"]').click();
    // A file from outside this workspace also reserves its name.
    dynamicFiles.set('Out-051-Platform-2', { name: 'Out-051-Platform-2', source: 'local', content: 'foreign', process: [] });
    forceNextCreate403 = true;
    await p2.locator('[data-act="create-overlay-output"]').click();
    await p2.locator('.notice').getByText('E_ONLINE_HTTP_403').waitFor();
    const err403Text = await p2.locator('.notice').innerText();
    assert.doesNotMatch(err403Text, /\[object Object\]/, 'error banner must NEVER display [object Object]');
    assert.match(err403Text, /E_ONLINE_HTTP_403/);
    assert.match(err403Text, /cloudflare-waf/);
    assert.match(err403Text, /Cloudflare WAF/);

    await p2.getByRole('button', { name: '另存为新文件', exact: true }).click();
    await p2.locator('.notice').getByText('Out-051-Platform-3').waitFor();
    assert.equal(dynamicFiles.get('Out-051-Platform-2').content, 'foreign');
    assert.match(dynamicFiles.get('Out-051-Platform').content, /redir-port: 7899/);
    assert.match(dynamicFiles.get('Out-051-Platform-3').content, /redir-port: 7892/);

    await p2.locator('[data-act="overlay-mode"][data-id="managed"]').click();
    const pane = p2.getByTestId('platform-overlay-panel');
    await pane.getByText('Out-051-OpenClash', { exact: true }).waitFor();
    assert.equal(await pane.getByRole('checkbox').count(), 0);
    await pane.getByRole('button', { name: '在 Sub-Store 创建订阅文件', exact: true }).click();
    await p2.locator('.notice').getByText('Out-051-OpenClash').waitFor();
    assert.deepEqual(JSON.parse(dynamicFiles.get('Out-051-OpenClash').content)['proxyflow-overlay'], { 'runtime-owner': 'openclash' });
    const oldManaged = structuredClone(dynamicFiles.get('Out-051-OpenClash'));
    oldManaged.content = JSON.stringify({ 'proxyflow-overlay': { 'runtime-owner': 'openclash', 'convert-url-test-to-smart': true } });
    dynamicFiles.set('Out-051-OpenClash', oldManaged);
    await pane.locator('[data-act="edit-overlay-file"][data-id="Out-051-OpenClash"]').click();
    await pane.getByText('此文件保留创建时的 Smart 转换设置。', { exact: false }).waitFor();
    assert.equal(await pane.locator('[data-act="unlock-overlay-edit"]').count(), 0);
    assert.equal(await pane.getByRole('checkbox').count(), 0);
    await pane.locator('[data-act="cancel-overlay-edit"]').click();
    assert.equal(dynamicFiles.get('Out-051-OpenClash').content, oldManaged.content);

    await p2.locator('[data-act="multi-output-tab"][data-id="provider"]').click();
    assert.equal(await p2.locator('[data-field="provider-create-name"]').count(), 0);
    const nodeFile = structuredClone(dynamicFiles.get('Out-051-Nodes'));
    await p2.getByRole('button', { name: '另存为新文件', exact: true }).click();
    await p2.locator('.notice').getByText('Out-051-Nodes-2').waitFor();
    assert.deepEqual(dynamicFiles.get('Out-051-Nodes'), nodeFile);

    // ux077 online: no manual "保存草稿" in footer, no "本机草稿" card in settings, silent auto-save + top recovery bar on reload,
    // and symmetric online Policy JSON export -> re-import preview modal -> apply (0 PATCH) -> 1-click Undo!
    assert.equal(await p2.locator('.foot-actions [data-act="draft-save"]').count(), 0, 'footer must not show redundant 保存草稿 button');
    assert.doesNotMatch(await p2.locator('.foot').innerText(), /无本机草稿/, 'footer must not show 无本机草稿 noise');
    await p2.locator('[data-act="view"][data-id="settings"]').click();
    assert.doesNotMatch(await p2.locator('.workspace-main').innerText(), /本机草稿与离线导出/, 'settings must not show redundant local draft card');

    // Save the edit locally and recover it on reload without leaving the current workflow.
    await p2.locator('[data-act="view"][data-id="group"]').click();
    await p2.locator('button[data-act="inline-group-hidden"][data-id="yes"]').click();
    await p2.waitForTimeout(750);
    assert.match(await p2.locator('.foot').innerText(), /本机已自动暂存/, 'dirty online edit should auto-cache to localStorage');
    await p2.reload();
    await p2.locator('.notice').getByText('已恢复上次未提交的本机编辑').waitFor();
    assert.equal(await p2.locator('[data-testid="settings-page"]').count(), 0);
    assert.equal(await p2.locator('[data-testid="local-draft-recovery-bar"]').count(), 0);

    // Output -> 备份与迁移: online mode hides disabled 完整项目备份 & 未验证草稿, exports Policy JSON, and imports it back via review modal!
    await p2.locator('[data-act="view"][data-id="output"]').click();
    await p2.locator('[data-act="output-tab"][data-id="backup"]').click();
    assert.equal(await p2.locator('[data-act="export-backup"]').count(), 0, 'online mode must hide permanently disabled 完整项目备份');
    assert.equal(await p2.locator('[data-act="export-draft"]').count(), 0, 'online mode must hide split 未验证草稿 button');
    await p2.locator('[data-testid="online-policy-import-card"]').waitFor();
    await p2.locator('[data-act="workspace-export"]').click();
    const [workspaceDl] = await Promise.all([
      p2.waitForEvent('download'),
      p2.locator('[data-act="workspace-submit"]').click(),
    ]);
    const workspacePath = join(work, 'workspace.json');
    assert.match(workspaceDl.suggestedFilename(), /^ProxyFlow-Workspace-\d{8}-\d{6}\.json$/);
    await workspaceDl.saveAs(workspacePath);
    await p2.locator('input[data-file="online-policy"]').setInputFiles(workspacePath);
    await p2.getByRole('dialog', { name: '核对工作区备份' }).waitFor();
    await p2.locator('.drawerfoot [data-act="close"]').click();
    const [policyDl] = await Promise.all([
      p2.waitForEvent('download'),
      p2.locator('[data-act="export-policy"]').click(),
    ]);
    const exportedPolicyPath = join(work, 'ux077-exported-policy.json');
    await policyDl.saveAs(exportedPolicyPath);
    // Undo the restored hidden change so current state differs from exported policy, then import it back!
    await p2.locator('.foot-actions [data-act="undo"]').click();
    await p2.locator('[data-testid="online-policy-import-card"] input[data-file="online-policy"]').setInputFiles(exportedPolicyPath);
    await p2.locator('[data-testid="policy-import-review-modal"]').waitFor();
    assert.match(await p2.locator('[data-testid="policy-import-review-modal"]').innerText(), /修改组属性/);
    await p2.locator('[data-act="policy-import-apply"]').click();
    await p2.locator('.notice').getByText('已将编排方案载入当前编辑').waitFor();
    // 1-click Undo reverts imported policy cleanly
    await p2.locator('.foot-actions [data-act="undo"]').click();
    await p2.locator('.notice').getByText('已撤销：导入编排方案 JSON').waitFor();

    assert.deepEqual(errs2, []);
    await ctx2.close();
    console.log('PASS UX-051 online: Cloudflare 524 calm wait card + live logs + zero-re-run auto-fetch + online file create/edit/403');
  } finally {
    server.close();
  }
} finally {
  await browser.close();
  await rm(work, { recursive: true, force: true });
}
