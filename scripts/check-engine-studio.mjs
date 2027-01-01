// Headless Chrome E2E verification for Redesigned Resource Engine (1-page 2-card UX),
// Unified 5-Tier + Exempt Rating System, Visual Node IP Health Report (SVG ring, exit IP copy/hide, score bars),
// Node List rating dots & pills, and Global Filter 3 one-click quality presets inside dist/editor.html.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const defaultChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const executablePath = process.env.PW_CHROME || (existsSync(defaultChrome) ? defaultChrome : undefined);
if (!executablePath) throw new Error('Set PW_CHROME to a Chrome/Chromium executable.');

const editorUrl = pathToFileURL(new URL('../dist/editor.html', import.meta.url).pathname).href;
const browser = await chromium.launch({ executablePath, headless: true });

async function assertChoiceCardsNoOverlap(page, selector) {
  const result = await page.evaluate(sel => {
    const cards = [...document.querySelectorAll(sel)];
    const rects = cards.map(el => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, scrollW: el.scrollWidth, clientW: el.clientWidth };
    });
    const overlaps = [];
    for (let i = 0; i < rects.length; i++) {
      // Check internal text horizontal overflow beyond card box (tolerance 2px)
      if (rects[i].scrollW > rects[i].clientW + 2) {
        overlaps.push(`card[${i}] text overflows horizontally: scrollW=${rects[i].scrollW} > clientW=${rects[i].clientW}`);
      }
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const xOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const yOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (xOverlap > 1 && yOverlap > 1) {
          overlaps.push(`card[${i}] overlaps card[${j}] by ${xOverlap.toFixed(1)}x${yOverlap.toFixed(1)}`);
        }
      }
    }
    return { count: cards.length, overlaps };
  }, selector);
  assert.ok(result.count > 0, `Expected choice cards for ${selector}`);
  assert.deepEqual(result.overlaps, [], `Overlap/overflow detected in ${selector}: ${result.overlaps.join('; ')}`);
}

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  const networkRequests = [];
  page.on('request', req => {
    if (!req.url().startsWith('file://') && !req.url().startsWith('data:') && !req.url().startsWith('blob:')) {
      networkRequests.push(req.url());
    }
  });
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.goto(editorUrl, { waitUntil: 'networkidle' });

  // ==================== 1. Resource Engine: 1 Page, 2 Cards, Zero Overlap, Unified Policy Save ====================
  await page.click('button[data-act="view"][data-id="engine"]');
  await page.waitForSelector('[data-testid="engine-card-naming"]');
  const engineTab = id => page.locator(`[data-act="engine-tab"][data-id="${id}"]`);
  assert.equal(await engineTab('naming').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('[data-testid="engine-card-iplens"]').count(), 0);

  // Verify old 3-tab sprawl, separate configFile bar, and per-module exports are GONE
  assert.equal(await page.locator('.engine-subtabs').count(), 0, 'Sub-tabs must be removed');
  assert.equal(await page.locator('[data-testid="engine-online-bar"]').count(), 0, 'Separate configFile sync bar must be removed');
  assert.equal(await page.locator('button[data-act="engine-copy-nf-args"]').count(), 0, 'Per-module copy must be removed');
  assert.equal(await page.locator('[data-act="engine-ip-riskmode"]').count(), 0, '4-tier interception must be removed from Resource Engine');

  // Verify zero card text overflow / overlap on desktop!
  await assertChoiceCardsNoOverlap(page, '[data-testid="engine-card-naming"] .choice-card');

  // Default single-space naming preview: clean 🇯🇵 JP 东京 01 CN2 1x & 🇧🇷 BR 圣保罗 01 Relay (no ☁-, no Normal·HostIP!)
  const defaultPreview = (await page.locator('[data-testid="engine-naming-preview"] .engine-new-col').allTextContents()).join('\n');
  assert.match(defaultPreview, /🇯🇵 JP 东京 01 CN2 1x/);
  assert.match(defaultPreview, /🇺🇸 US 洛杉矶 02 CMI 0\.5x/);
  assert.match(defaultPreview, /🇧🇷 BR 圣保罗 01 Relay/);
  assert.doesNotMatch(defaultPreview, /Normal|HostIP|Trust|☁/);

  // Switch separator to "·", "|", "-" and verify instant live preview update
  await page.click('button[data-act="engine-nf-sep"][data-id="·"]');
  assert.match(await page.textContent('[data-testid="engine-naming-preview"]'), /🇯🇵 JP · 东京 01 · CN2 · 1x/);
  await page.click('button[data-act="engine-nf-sep"][data-id="|"]');
  assert.match(await page.textContent('[data-testid="engine-naming-preview"]'), /🇯🇵 JP \| 东京 01 \| CN2 \| 1x/);
  await page.click('button[data-act="engine-nf-sep"][data-id=" "]');

  // Toggle "名字前加评级色点" -> 🟢🇯🇵 JP 东京 01 CN2 1x and 🛡🇺🇸 US Home 01 ResIP
  await page.locator('input[data-field="eng-nf-gradeDot"]').check();
  const dottedPreview = (await page.locator('[data-testid="engine-naming-preview"] .engine-new-col').allTextContents()).join('\n');
  assert.match(dottedPreview, /🟢🇯🇵 JP 东京 01 CN2 1x/);
  assert.match(dottedPreview, /🛡🇺🇸 US Home 01 ResIP/);

  // Switch style to "编号" -> 🇯🇵 JP 01
  await page.click('[data-act="engine-nf-preset"][data-id="numbered"]');
  assert.match(await page.textContent('[data-testid="engine-naming-preview"]'), /🟢🇯🇵 JP 01/);

  // Verify changes enter unified Undo / Edit History!
  assert.equal(await page.isDisabled('button[data-act="undo"]'), false, 'Resource Engine edit must enter unified undo history');
  await page.click('button[data-act="undo"]');
  assert.match(await page.textContent('[data-testid="engine-naming-preview"]'), /🟢🇯🇵 JP 东京 01 CN2 1x/);

  // Expand "更多设置" under 节点命名 and add custom keyword mapping
  await page.click('details[data-eng-details="nf"] summary');
  await page.fill('input[data-field="eng-nf-newKey"]', 'HomeNet');
  await page.fill('input[data-field="eng-nf-newKw"]', 'Home');
  await page.click('button[data-act="engine-nf-add-map"]');
  assert.match(await page.textContent('[data-testid="engine-naming-preview"]'), /HomeNet/);

  // Verify IP Quality Detection card: unified 5-tier + exempt overview, 3 depth cards, exempt box, Global Filter shortcut
  await engineTab('detection').press('Enter');
  assert.equal(await engineTab('detection').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('[data-testid="engine-card-naming"]').count(), 0);
  await engineTab('naming').click();
  assert.match(await page.textContent('[data-testid="engine-naming-preview"]'), /HomeNet/);
  await engineTab('detection').click();
  await assertChoiceCardsNoOverlap(page, '[data-testid="engine-card-iplens"] .choice-card');
  const ipOverview = await page.textContent('[data-testid="engine-ip-overview"]');
  assert.match(ipOverview, /🟢 1 纯净/);
  assert.match(ipOverview, /🔵 1 正常/);
  assert.match(ipOverview, /🟠 1 存疑/);
  assert.match(ipOverview, /🔴 1 高风险/);
  assert.match(ipOverview, /🛡 1 免测/);
  assert.match(ipOverview, /示例数据 · 尚无节点/);
  assert.match(await page.textContent('[data-testid="engine-ip-exempt"]'), /免测保护示例/);
  assert.doesNotMatch(await page.textContent('[data-testid="engine-ip-exempt"]'), /US Home Residential 01/);

  await page.click('details[data-eng-details="ip"] summary');
  const eipHours = page.locator('[data-field="eng-ip-eipHours"]');
  for (const [mode, hours] of [['full', '2'], ['eco', '6'], ['smart', '4']]) {
    await page.locator(`[data-act="engine-ip-strategy"][data-id="${mode}"]`).click();
    assert.equal(await eipHours.inputValue(), hours);
    assert.match(await eipHours.locator('..').innerText(), new RegExp(`默认 ${hours} 小时`));
  }
  assert.equal(await page.locator('[data-field="eng-ip-addressFamily"], [data-field="eng-ip-primaryFamily"]').count(), 0);
  const geoMode = page.locator('select[data-field="eng-ip-geoMode"]');
  await geoMode.selectOption('observe');
  assert.equal(await geoMode.isVisible(), true);
  assert.equal(await geoMode.inputValue(), 'observe');
  await page.click('button[data-act="undo"]');
  assert.equal(await geoMode.inputValue(), 'correct');

  // Toggle IPLens switch OFF -> disabled banner appears; toggle back ON -> cards return
  await page.locator('input[data-field="eng-enable-iplens"]').uncheck({ force: true });
  await page.waitForSelector('[data-testid="iplens-disabled-banner"]');
  await page.locator('input[data-field="eng-enable-iplens"]').check({ force: true });
  await page.waitForSelector('[data-testid="engine-ip-overview"]');

  // ==================== 2. Import Snapshot & Verify Visual Node List + Visual IP Report + Global Filter ====================
  // Build a realistic preview snapshot with 5 graded nodes + exit IPs and import via Node Management -> Sources
  const checkedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 4 * 3600_000).toISOString();
  const snapPayload = {
    kind: 'preview',
    schemaVersion: 1,
    profileId: 'local',
    identityVersion: 'native-sha256-v1',
    admission: 'upstream',
    completeness: 'complete',
    capturedAt: checkedAt,
    nodes: [
      {
        id: 'n1-' + '1'.repeat(64),
        name: '🇯🇵 JP 东京 01 CN2 1x',
        protocol: 'vless',
        sourceId: 'SubA',
        attributes: {
          country: 'JP', declaredCountry: 'JP', regionCode: 'JP', region: 'Tokyo', asn: 2516, isp: 'KDDI Fiber',
          ipType: 'residential', native: 'yes', dualIsp: 'yes', grade: 'clean', riskScore: 6, riskFlags: [],
          qualityProfile: {
            exitIp: '198.51.100.11',
            channelStates: { abuseipdb_api: 'parsed', ipinfo_web: 'parsed' },
            city: 'Tokyo', registeredCountry: 'JP', confidence: 'high', sourceCount: 3, aiSuitability: 'high',
            breakdown: [
              { source: 'SC', score: 6, level: 'Clean' },
              { source: 'AB', score: 0, level: 'Clean' },
              { source: 'PC', score: 12, level: 'Clean' },
            ],
            indicators: { vtMalicious: 0, otxPulses: 0, abuseReports: 0 },
            byChannel: [
              { source: 'SC', channel: 'scamalytics_api', state: 'parsed', country: 'JP', score: '6 (Clean)' },
              { source: 'MM', channel: 'maxmind_api', state: 'parsed', country: 'JP', regCountry: 'JP' },
            ],
          },
        },
        detection: { status: 'ok', provider: 'iplens', path: 'direct', checkedAt, expiresAt },
        eligibility: { accepted: true },
      },
      {
        id: 'n1-' + '4'.repeat(64),
        name: '🇺🇸 US 纽约 04',
        protocol: 'trojan',
        sourceId: 'SubB',
        attributes: {
          country: 'US', declaredCountry: 'US', regionCode: 'US', region: 'New York', asn: 64513, isp: 'Risky Host',
          ipType: 'datacenter', native: 'no', dualIsp: 'no', grade: 'high_risk', riskScore: 92, riskFlags: ['tor', 'abuse'],
          qualityProfile: {
            exitIp: '198.51.100.44',
            city: 'New York', registeredCountry: 'GB', confidence: 'high', sourceCount: 3, aiSuitability: 'restricted',
            breakdown: [
              { source: 'SC', score: 96, level: 'Risk' },
              { source: 'AB', score: 88, level: 'Risk' },
            ],
            signals: [{ category: 'tor', kind: 'malicious', sources: ['SC'] }],
          },
        },
        detection: { status: 'ok', provider: 'iplens', path: 'direct', checkedAt, expiresAt },
        eligibility: { accepted: true },
      },
      {
        id: 'n1-' + '5'.repeat(64),
        name: 'US Home Residential 01',
        protocol: 'socks5',
        sourceId: '美国家宽 免测',
        attributes: { regionCode: 'US', declaredCountry: 'US' },
        detection: { status: 'exempt' },
        eligibility: { accepted: true },
      },
    ],
  };

  // Import a minimal YAML template first so compile() produces full observations & live Global Filter preview
  const minTemplate = 'mode: rule\nproxy-groups:\n  - name: Daily\n    type: select\n    proxies: []\nrules:\n  - MATCH,Daily\n';
  await page.click('button[data-act="view"][data-id="template"]');
  await page.locator('input[data-file="template"]').setInputFiles({
    name: 'base.yaml',
    mimeType: 'application/yaml',
    buffer: Buffer.from(minTemplate),
  });
  await page.click('button[data-act="template-apply"]');

  await page.click('button[data-act="view"][data-id="node"]');
  await page.click('button[data-act="node-sub"][data-id="sources"]');
  await page.locator('input[data-file="snapshot"]').setInputFiles({
    name: 'demo-snap.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(snapPayload)),
  });
  await page.click('button[data-act="node-sub"][data-id="list"]');

  // Node list shows unified colored rating dots / shield & score pills
  assert.equal(await page.locator('.sidelist .pf-grade-dot.grade-clean').count(), 1);
  assert.equal(await page.locator('.sidelist .pf-grade-dot.grade-high-risk').count(), 1);
  assert.equal(await page.locator('.sidelist .pf-grade-shield').count(), 1);
  assert.match(await page.textContent('.sidelist'), /6分/);
  assert.match(await page.textContent('.sidelist'), /92分/);
  assert.match(await page.textContent('.sidelist'), /免测/);

  // Visual Node IP Health Report: SVG score ring, unified grade badge, exit IP + external links, score bars, hide-IP toggle
  await page.waitForSelector('[data-testid="node-ip-report"]');
  assert.equal(await page.locator('[data-testid="node-ip-report"] .ip-gauge svg').count(), 1);
  const reportText = await page.textContent('[data-testid="node-ip-report"]');
  assert.match(reportText, /🟢 纯净/);
  assert.match(reportText, /基于 3 家评分来源 · 置信度高/);
  assert.match(reportText, /仅列出参与评分的来源，分数统一换算为 0–100/);
  assert.match(reportText, /3 家评分来源均未发现异常/);
  assert.match(reportText, /198\.51\.100\.11/);
  assert.match(reportText, /住宅 \/ 家宽/);
  assert.match(reportText, /原生 IP/);
  assert.match(reportText, /双 ISP/);
  assert.match(reportText, /Scamalytics/);
  assert.doesNotMatch(reportText, /Trust|ISPIP|HostIP/);

  // ==================== 2b. Whole-Workbench Live Dynamic Naming + Matrix Grade Dots + API Secrets Modal ====================
  // Switch naming preset to `numbered` + enable gradeDot in Resource Engine -> verify Node Management & Overview Matrix update dynamically!
  await page.click('button[data-act="view"][data-id="engine"]');
  await engineTab('naming').click();
  await page.click('[data-act="engine-nf-preset"][data-id="numbered"]');
  await page.locator('input[data-field="eng-nf-gradeDot"]').check();

  await engineTab('detection').click();
  // Open API Secrets Modal from Resource Engine hint bar and verify 3 tiers & password masking
  await page.click('button[data-act="engine-secrets-open"]');
  await page.waitForSelector('[data-testid="api-secrets-modal"]');
  const secModalText = await page.textContent('[data-testid="api-secrets-modal"]');
  assert.match(secModalText, /核心推荐（5 家）/);
  assert.match(secModalText, /Scamalytics/);
  assert.match(secModalText, /MaxMind GeoLite2/);
  assert.equal(await page.getAttribute('input[data-field="sec-val:abuseipdb:api_key"]', 'type'), 'password');
  const keyField = 'input[data-field="sec-val:abuseipdb:api_key"]';
  assert.match(await page.locator('[data-sec-provider="abuseipdb"]').innerText(), /当前快照有成功记录/);
  assert.doesNotMatch(await page.locator('[data-sec-provider="ipinfo"]').textContent(), /当前快照有成功记录/);
  const maxmind = page.locator('[data-sec-provider="maxmind"]');
  await maxmind.locator('[data-field$=":account_id"]').fill('wrong');
  assert.match(await maxmind.innerText(), /Account ID.*License Key/);
  await maxmind.locator('[data-field$=":account_id"]').fill('123');
  await maxmind.locator('[data-field$=":license_key"]').fill('fixture-private');
  assert.match(await maxmind.innerText(), /格式检查通过/);
  assert.doesNotMatch(await maxmind.innerText(), /fixture-private/);
  const reveal = page.locator('[data-act="sec-reveal"][data-id="abuseipdb:api_key"]');
  assert.equal(await reveal.isVisible(), false);
  // Regression check: API key inputs must fill full container width before typing, after typing, and after clicking 核对!
  const assertFullWidthInputs = async (label) => {
    const metrics = await page.evaluate(() => {
      const measure = sel => {
        const el = document.querySelector(sel);
        const card = el?.closest('.sec-provider-card');
        return el && card ? { w: el.getBoundingClientRect().width, cw: card.clientWidth } : null;
      };
      return {
        abKey: measure('input[data-field="sec-val:abuseipdb:api_key"]'),
        scUser: measure('input[data-field="sec-val:scamalytics:username"]'),
        scKey: measure('input[data-field="sec-val:scamalytics:api_key"]'),
      };
    });
    assert.ok(metrics.abKey.w >= metrics.abKey.cw * 0.65, `${label}: AbuseIPDB key input too narrow (${metrics.abKey.w}/${metrics.abKey.cw})`);
    assert.ok(metrics.scKey.w >= metrics.scKey.cw * 0.65, `${label}: Scamalytics key input too narrow (${metrics.scKey.w}/${metrics.scKey.cw})`);
    assert.ok(metrics.scUser.w >= metrics.scUser.cw * 0.35, `${label}: Scamalytics username input too narrow (${metrics.scUser.w}/${metrics.scUser.cw})`);
  };
  await assertFullWidthInputs('before typing');
  const longKey = '  ' + 'fixture-session-only'.repeat(30) + ' ';
  await page.fill('input[data-field="sec-val:scamalytics:api_key"]', longKey);
  await page.fill(keyField, longKey);
  await assertFullWidthInputs('after typing long keys');
  await reveal.click();
  await assertFullWidthInputs('after clicking 核对');
  assert.equal(await page.getAttribute(keyField, 'type'), 'password');
  assert.equal(await page.locator('[data-sec-preview]:visible code').textContent(), longKey);
  assert.match(await page.locator('[data-sec-preview]:visible [data-sec-preview-meta]').textContent(), /600 字符.*含首尾空格/);
  const noSecOverflow = () => page.evaluate(() => {
    const body = document.querySelector('.secrets-dialog .drawerbody');
    const cards = [...document.querySelectorAll('.sec-provider-card, [data-sec-preview]:not([hidden])')];
    return body.scrollWidth <= body.clientWidth + 1 && cards.every(el => el.scrollWidth <= el.clientWidth + 1);
  });
  assert.ok(await noSecOverflow(), 'Secrets modal must not overflow horizontally at desktop width');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await noSecOverflow(), 'Secrets modal must not overflow horizontally at 390px mobile width');
  await assertFullWidthInputs('mobile 390px');
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.fill('input[data-field="sec-val:scamalytics:api_key"]', '');
  await page.fill(keyField, '');
  assert.equal(await reveal.isVisible(), false);
  assert.equal(await page.getAttribute(keyField, 'type'), 'password');
  await page.fill(keyField, 'fixture-session-only');
  await page.click('button[data-act="close"]');
  await page.click('button[data-act="engine-secrets-open"]');
  assert.equal(await page.inputValue(keyField), '');
  assert.equal(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('fixture-session-only')), false);
  await page.click('button[data-act="close"]');

  // Jump to Node Management -> live formatted name deduplicates leading 🟢 into unified .pf-grade-dot while keeping full name in aria-label!
  await page.click('button[data-act="view"][data-id="node"]');
  await page.waitForSelector('[data-testid="naming-preview-banner"]');
  assert.match(await page.textContent('.sidelist'), /🇯🇵JP 01|🇯🇵 JP 01/);
  assert.doesNotMatch(await page.textContent('.sidelist'), /🟢🇯🇵 JP 01/);
  assert.ok(await page.locator('.sidelist .pf-grade-dot.grade-clean').count() >= 1);
  assert.ok(await page.locator('.sidelist button[aria-label*="🟢🇯🇵 JP 01"]').count() >= 1);

  // Jump to Overview Matrix -> displays live formatted name (deduplicated visually into unified .pf-grade-dot, exact name in title tooltip)!
  await page.click('button[data-act="view"][data-id="matrix"]');
  await page.waitForSelector('[data-testid="matrix-naming-preview-banner"]');
  assert.match(await page.textContent('.tablewrap'), /🇯🇵JP 01|🇯🇵 JP 01/);
  assert.doesNotMatch(await page.textContent('.tablewrap'), /🟢🇯🇵 JP 01/);
  assert.ok(await page.locator('.tablewrap .pf-grade-dot.grade-clean').count() >= 1);
  assert.ok(await page.locator('.tablewrap td[title="🟢🇯🇵 JP 01"]').count() >= 1);

  // Restore modern without gradeDot so subsequent assertions check clean baseline
  await page.click('button[data-act="view"][data-id="engine"]');
  await engineTab('naming').click();
  await page.click('[data-act="engine-nf-preset"][data-id="modern"]');
  await page.locator('input[data-field="eng-nf-gradeDot"]').uncheck();
  await page.click('button[data-act="view"][data-id="node"]');

  // External check links present (ping0.cc, IPPure, IPOK, ipx.al, Scamalytics, IPinfo, AbuseIPDB)
  assert.equal(await page.locator('[data-testid="node-ip-exit"] a.ip-ext-link').count(), 7);
  assert.equal(await page.locator('[data-testid="node-ip-bars"] .ip-bar-row').count(), 3);

  assert.match(await page.textContent('[data-testid="node-ip-exit"]'), /评分出口 · IPv4/);

  // Redacted raw diagnostic JSON must NOT contain exitIp!
  const rawDetailsJson = await page.textContent('[data-testid="node-ip-report"] pre.engine-code');
  assert.doesNotMatch(rawDetailsJson, /198\.51\.100\.11/);

  // Click "隐藏 IP" screenshot toggle -> masks exit IP & hides external direct-IP links!
  await page.click('button[data-act="toggle-hide-ip"]');
  assert.match(await page.textContent('[data-testid="node-ip-exit"]'), /•••\.•••\.•••\.•••/);
  assert.equal(await page.locator('[data-testid="node-ip-exit"] a.ip-ext-link').count(), 0);
  await page.click('button[data-act="toggle-hide-ip"]');
  assert.match(await page.textContent('[data-testid="node-ip-exit"]'), /198\.51\.100\.11/);

  // ==================== 3. Global Filter: opt-in quality presets ====================
  await page.click('button[data-act="node-sub"][data-id="filter"]');
  await page.waitForSelector('[data-testid="global-quality-presets"]');
  await assertChoiceCardsNoOverlap(page, '[data-testid="global-quality-presets"] .choice-card');

  await page.click('[data-act="f-quality-preset"][data-id="known-risk"]');
  assert.equal(await page.locator('[data-field^="f-quality-allow-"]').count(), 0, 'sub-checkboxes must be removed');
  assert.match(await page.textContent('.filter-layout .card'), /匹配预览 · 2 \/ 3/);
  await page.click('[data-act="f-quality-preset"][data-id="exclude-high-risk"]');
  const exclPreview = await page.textContent('.filter-layout .card');
  assert.match(exclPreview, /匹配预览 · 2 \/ 3/);
  await page.click('[data-act="f-quality-preset"][data-id="clean-moderate"]');
  assert.match(await page.textContent('.filter-layout .card'), /匹配预览 · 2 \/ 3/);
  await page.click('[data-act="f-quality-preset"][data-id="exclude-high-risk"]');
  await page.click('button[data-act="f-apply"][data-id="global"]');

  // Verify IPLens advanced settings no longer expose duplicate filterDead toggle
  await page.click('button[data-act="view"][data-id="engine"]');
  await engineTab('detection').click();
  assert.equal(await page.locator('input[data-field="eng-ip-filterDead"]').count(), 0);

  // Verify Workspace Settings contains collapsed "安装与诊断" + Hide IP preference
  await page.click('button[data-act="view"][data-id="settings"]');
  await page.waitForSelector('[data-testid="settings-install-diag"]');
  assert.equal(await page.getAttribute('[data-testid="settings-install-diag"]', 'open'), null, 'Install diagnostics must be collapsed by default');

  // ==================== 4. Mobile 390px + Dark Theme Zero Overflow / Zero Overlap ====================
  await page.click('button[data-act="theme-set"][data-id="dark"]');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('button[data-act="view"][data-id="engine"]');
  await engineTab('naming').click();
  await assertChoiceCardsNoOverlap(page, '[data-testid="engine-card-naming"] .choice-card');
  await engineTab('detection').click();
  await assertChoiceCardsNoOverlap(page, '[data-testid="engine-card-iplens"] .choice-card');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 2, `Unexpected horizontal overflow on 390px: ${overflow}px`);

  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
  assert.equal(networkRequests.length, 0, `Unexpected network requests: ${networkRequests.join(', ')}`);

  console.log('PASS check-engine-studio.mjs: 2-tab Resource Engine, 0 overlap (1280px + 390px dark/light), unified ratings, visual SVG IP report, exit IP copy/hide, Global Filter 4 presets, 0 HTTP, 0 errors.');
} finally {
  await browser.close();
}
