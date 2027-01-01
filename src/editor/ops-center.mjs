import { button as b, esc } from './draw.mjs';
import { NOTIFY_MODES, isValidBarkUrl, notifyModeLabel } from '../notify.mjs';

const BUILD_VERSIONS = Object.freeze({
  proxyflow: typeof PW_VERSION === 'string' ? PW_VERSION : 'dev',
  nodeform: typeof PW_NODEFORM_VERSION === 'string' ? PW_NODEFORM_VERSION : '2.3.0',
  iplens: typeof PW_IPLENS_VERSION === 'string' ? PW_IPLENS_VERSION : '2.3.8',
});

const UPGRADE_PREF_KEY = 'pw.ops.upgradePref.v1';

export function loadSavedUpgradePref() {
  try {
    const raw = localStorage.getItem(UPGRADE_PREF_KEY);
    if (!raw) return { repo: '', mirror: '' };
    const parsed = JSON.parse(raw);
    return {
      repo: typeof parsed?.repo === 'string' ? parsed.repo : '',
      mirror: typeof parsed?.mirror === 'string' ? parsed.mirror : '',
    };
  } catch {
    return { repo: '', mirror: '' };
  }
}

export function saveUpgradePref({ repo = '', mirror = '' } = {}) {
  try {
    localStorage.setItem(UPGRADE_PREF_KEY, JSON.stringify({
      repo: String(repo || '').trim(),
      mirror: String(mirror || '').trim(),
    }));
  } catch { /* ignore private browsing storage quota errors */ }
}

export function createOpsCenterDraft(tab = 'schedule', binding = {}, active = null) {
  const notify = binding?.notify ?? { barkConfigured: false, barkMode: 'alerts', barkHost: '' };
  const prefix = String(active?.policyFile || active?.collection || 'ProxyFlow').replace(/-Policy$/i, '').replace(/-Collection$/i, '');
  const pref = loadSavedUpgradePref();
  return {
    type: 'ops-center',
    center: true,
    tab: ['schedule', 'bark', 'cache', 'upgrade'].includes(tab) ? tab : 'schedule',
    barkUrlInput: '',
    barkMode: notify.barkMode || 'alerts',
    clearBark: false,
    revealInput: false,
    viewing: null, // { url, timer }
    targetFileName: `${prefix.slice(0, 55)}-Secrets`,
    saving: false,
    testing: false,
    error: '',
    feedback: null, // { ok: boolean, text: string }
    copiedCron: '',
    copiedCmd: '',
    // Plan B in-workbench one-click upgrade & rollback state
    upgradeRepo: pref.repo,
    upgradeMirror: pref.mirror,
    upgradeChecking: false,
    upgradeApplying: false,
    upgradeRollingBack: false,
    upgradeStage: '',
    upgradeResult: null, // result from checkUpgrade
    upgradeDone: null, // { kind: 'upgraded' | 'rolled-back', version }
    upgradeError: '',
    rollbackInfo: null, // { available, version, savedAt }
  };
}

export function hasBarkPendingChanges(draft, binding = {}) {
  if (!draft) return false;
  const notify = binding?.notify ?? { barkConfigured: false, barkMode: 'alerts' };
  if (draft.clearBark && notify.barkConfigured) return true;
  if (draft.barkUrlInput.trim()) return true;
  if (notify.barkConfigured && draft.barkMode !== (notify.barkMode || 'alerts')) return true;
  return false;
}

export function renderSubStoreCacheGuideListHTML() {
  return `<details class="refs">
    <summary>订阅更新、超时与日志排查</summary>
    <div class="guide-list">
    <div class="guide-item"><div class="guide-body">
      <div class="guide-title">刷新后没看到新节点</div>
      <div class="guide-desc">Sub-Store 默认缓存订阅 1 小时。启用乐观缓存后，缓存到期时会先用旧节点，后台更新成功后，下次刷新才能看到新节点。</div>
    </div></div>
    <div class="guide-item"><div class="guide-body">
      <div class="guide-title">订阅经常超时</div>
      <div class="guide-desc">先在 Sub-Store 单独预览订阅。如果下载较慢，可在「我的 → 请求配置」将「默认超时」调至 <strong>15000</strong> 毫秒。</div>
    </div></div>
    <div class="guide-item"><div class="guide-body">
      <div class="guide-title">订阅偶尔超时</div>
      <div class="guide-desc">如能接受节点延迟更新，可启用乐观缓存。订阅链接没有 # 参数时，在末尾加 <code>#cacheKey=别名</code>，每个来源用不同别名。</div>
    </div></div>
    <div class="guide-item"><div class="guide-body">
      <div class="guide-title">需要查看后端日志</div>
      <div class="guide-desc">在「我的 → 缓存配置」将「最大保存日志条数」临时设为 <strong>200</strong>，重试后搜索 <code>[ProxyFlow]</code> 或 <code>[IPLens]</code>。日志可能含私密链接，排查后恢复原值。</div>
    </div></div>
    </div>
  </details>
  <div class="guide-list">
    <div class="guide-item"><div class="guide-body">
      <div class="guide-title">添加或移除机场</div>
      <div class="guide-desc">在 Sub-Store 编辑组合订阅，保留原有的通用设置和 ProxyFlow 脚本。保存后回到工作台刷新节点。</div>
    </div></div>
  </div>`;
}

function formatShortTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function buildOpsUpgradeCopyText(kind, draft, { workbenchName = '' } = {}) {
  const cleanRepo = String(draft?.upgradeRepo || '').trim()
    .replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  const repoArg = cleanRepo || 'OWNER/ProxyFlow';
  const wsFlag = workbenchName ? `--workbench-file ${workbenchName}` : '--prefix ProxyFlow';
  if (kind === 'upgrade') {
    return `SUB_STORE_BASE_URL="http://127.0.0.1:3001/你的后端路径" \\\n  node scripts/deploy-substore.mjs upgrade ${wsFlag} --repo ${repoArg} --version latest`;
  }
  const tag = draft?.upgradeResult?.latestTag || `v${BUILD_VERSIONS.proxyflow}`;
  return `https://github.com/${repoArg}/releases/download/${tag}/proxyflow-pipeline.js`;
}

export function renderOpsTabSection(tab, draft, binding = {}, { online = false, active = null, busy = false, workbenchName = '' } = {}) {
  const notify = binding?.notify ?? { barkConfigured: false, barkMode: 'alerts', barkHost: '' };
  const outputName = active?.outputFile || active?.output || '你的输出文件（如 ProxyFlow-Output）';
  let tabContent = '';
  let footerActions = '';

  if (tab === 'schedule') {
    tabContent = `<div class="stack-sm" data-testid="ops-tab-schedule">
      <p class="small">需要自动发布时，在 Sub-Store「同步」里选择 Gist 或 GitLab Snippet，添加主订阅 <code>${esc(outputName)}</code> 和需要的附属订阅。</p>
      <div class="ops-cron-grid">
        ${[['06:30', '30 6 * * *'], ['07:00', '0 7 * * *']].map(([time, cron]) =>
          `<div class="ops-cron-card"><strong>每天 ${time}</strong>
            <div class="ops-cron-code"><code>${cron}</code>${b(draft.copiedCron === cron ? '已复制' : '复制 Cron', 'ops-copy-cron', cron, 'ghost sm')}</div>
          </div>`).join('')}
      </div>
      <p class="small muted">复制一个表达式填入同步任务。时间按服务器时区计算。已在 Docker 设置定时同步时，避免重复配置。</p>
      <details class="small"><summary>在 Docker 中设置</summary>
        <p>例如每天北京时间 06:30 同步，设置 <code>TZ=Asia/Shanghai</code> 和 <code>SUB_STORE_BACKEND_SYNC_CRON=30 6 * * *</code>。</p>
      </details>
    </div>`;
  } else if (tab === 'bark') {
    const secretsBound = Boolean(binding?.secretsFileBound);
    const pending = hasBarkPendingChanges(draft, binding);
    const inputTrimmed = draft.barkUrlInput.trim();
    const urlInvalid = Boolean(inputTrimmed && !isValidBarkUrl(inputTrimmed));
    const canSave = Boolean(online && !busy && !draft.saving && !draft.testing && pending && !urlInvalid);
    const canTest = Boolean(online && !busy && !draft.saving && !draft.testing && !urlInvalid && (notify.barkConfigured || inputTrimmed) && !draft.clearBark);

    const statusBadge = notify.barkConfigured
      ? (notify.barkMode === 'off'
        ? `<span class="badge">已暂停 · ${esc(notify.barkHost)}</span>`
        : `<span class="badge good">已加密启用 · ${esc(notify.barkHost)} · ${esc(notifyModeLabel(notify.barkMode))}</span>`)
      : '<span class="badge">尚未配置</span>';

    const previewMap = {
      alerts: {
        title: 'ProxyFlow · 订阅已生成（需关注）',
        sub: `${outputName} · 修订 15 · 92 可用`,
        body: '请留意以下变化\n• 1 条链式线路已暂停：JP 家宽专线（前置节点已被全局筛选排除）\n概览：共 105 个节点（92 可用 / 13 全局排除），30 个策略组。',
        level: '普通提醒，生成失败时发送时效性通知',
      },
      always: {
        title: 'ProxyFlow · 订阅已生成',
        sub: `${outputName} · 修订 15`,
        body: '共 105 个节点（92 可用 / 13 全局排除），30 个策略组。\n质量分布：🟢纯净 42 · 🔵正常 38 · 🟠存疑 12 · 🛡免测 3。\n生成耗时 18 秒。',
        level: '正常时静默通知，异常时提醒。实际提示方式取决于系统设置',
      },
      errors: {
        title: 'ProxyFlow · 订阅生成失败',
        sub: `${outputName} · 请核对上次发布的配置`,
        body: '未能获取所有订阅来源，本次生成已停止。（E_COLLECTION_READ）\n请在 Sub-Store 逐个预览订阅。若只是偶尔超时，可尝试乐观缓存。\n请核对客户端是否仍在使用旧配置。',
        level: '时效性通知（能否在专注模式下提醒取决于系统设置）',
      },
      off: {
        title: '自动推送已暂停',
        sub: '仅保留已加密地址',
        body: '定时生成与手动生成都不会自动发送 Bark；你仍可随时点击「发送测试通知」验证通道。',
        level: '已暂停',
      },
    };
    const preview = previewMap[draft.barkMode] || previewMap.alerts;

    tabContent = `<div class="stack-sm" data-testid="ops-tab-bark">
      <div class="row between wrap">
        <strong>Bark 推送状态</strong>
        ${statusBadge}
      </div>
      <div class="sec-storage-box small">
        <div><strong>Bark 地址和设备密钥</strong>加密保存在 Sub-Store 私有文件中。<strong>请勿分享整库备份。</strong>通知可能包含文件名、线路名或策略组名。</div>
        ${online && !secretsBound ? `<div class="mt2">
          <label class="label">私有密钥文件名（将自动创建并绑定至当前组合）</label>
          <input type="text" data-field="ops-bark-filename" value="${esc(draft.targetFileName)}" placeholder="例如 ProxyFlow-Secrets" ${draft.saving ? 'disabled' : ''}>
        </div>` : ''}
      </div>
      ${!online ? '<div class="path warn-banner small">当前为离线模式。连接在线 Sub-Store 工作区后即可在此加密保存 Bark 地址并从服务端发送测试通知。</div>' : `
        <div class="stack-sm">
          <label class="label">Bark 推送地址（支持官方 api.day.app 或自建 Bark 服务器）</label>
          <div class="sec-input-row">
            <input type="${draft.revealInput ? 'text' : 'password'}" data-field="ops-bark-url"
              value="${esc(draft.barkUrlInput)}"
              placeholder="${notify.barkConfigured ? (draft.clearBark ? '已标记清除（输入新地址可取消清除）' : '已加密保存（留空保持原地址，输入新地址可更换）') : '例如 https://api.day.app/你的设备Key'}"
              autocomplete="off" spellcheck="false" ${draft.saving || draft.testing ? 'disabled' : ''}>
            <button type="button" class="ghost sm sec-eye-btn" data-act="ops-bark-reveal" ${draft.barkUrlInput ? '' : 'hidden'}>${draft.revealInput ? '隐藏' : '显示'}</button>
            ${notify.barkConfigured && !draft.clearBark ? b(draft.viewing ? '隐藏已存地址' : '查看', 'ops-bark-view', '', 'ghost sm', draft.saving || draft.testing) : ''}
            ${notify.barkConfigured && !draft.clearBark ? b('清除', 'ops-bark-clear', '', 'ghost danger sm', draft.saving || draft.testing) : ''}
            ${draft.clearBark ? b('撤销清除', 'ops-bark-unclear', '', 'ghost sm', draft.saving || draft.testing) : ''}
          </div>
          ${urlInvalid ? '<div class="small error">请输入完整的 http:// 或 https:// Bark 地址，并包含设备 Key 路径（如 https://api.day.app/你的Key）。</div>' : ''}
          ${draft.viewing ? `<div class="sec-saved small">
            <div class="row between wrap"><strong>当前已保存地址（30 秒后自动隐藏）</strong>${b('立即隐藏', 'ops-bark-view', '', 'ghost sm')}</div>
            <code class="mt1">${esc(draft.viewing.url)}</code>
          </div>` : ''}
        </div>
        <div class="stack-sm">
          <label class="label">何时发送通知</label>
          <div class="choice-cards cols-2" role="radiogroup" aria-label="Bark 推送策略">
            ${NOTIFY_MODES.map(m => {
              const activeCard = draft.barkMode === m.id;
              return `<div role="radio" tabindex="0" aria-checked="${activeCard ? 'true' : 'false'}"
                class="choice-card ${activeCard ? 'active' : ''}" data-act="ops-bark-mode" data-id="${esc(m.id)}">
                <div class="row between wrap">
                  <strong class="choice-title">${esc(m.label)}</strong>
                  ${m.badge ? `<span class="badge good">${esc(m.badge)}</span>` : ''}
                </div>
                <div class="choice-desc small muted">${esc(m.desc)}</div>
              </div>`;
            }).join('')}
          </div>
        </div>
        <div class="ops-bark-preview" data-testid="ops-bark-preview">
          <div class="row between wrap small">
            <strong>手机通知效果预览</strong>
            <span class="muted">${esc(preview.level)}</span>
          </div>
          <div class="ops-bark-bubble">
            <div class="ops-bark-title">${esc(preview.title)}</div>
            <div class="ops-bark-sub">${esc(preview.sub)}</div>
            <div class="ops-bark-body">${esc(preview.body)}</div>
          </div>
        </div>
        <div class="small muted">若收到重复提醒，请检查 Docker 是否也配置了 <code>SUB_STORE_PUSH_SERVICE</code>。</div>
      `}
      ${draft.error ? `<div class="path error-banner small" role="alert">${esc(draft.error)}</div>` : ''}
      ${draft.feedback ? `<div class="path ${draft.feedback.ok ? 'good-banner' : 'error-banner'} small" role="status">${esc(draft.feedback.text)}</div>` : ''}
    </div>`;

    if (online) {
      footerActions = `${b(draft.testing ? '发送中…' : (pending ? '保存并测试推送' : '发送测试通知'), 'ops-bark-test', '', '', !canTest)}
        ${b(draft.saving ? '加密保存中…' : '保存通知设置', 'ops-bark-save', '', 'primary', !canSave)}`;
    }
  } else if (tab === 'cache') {
    tabContent = `<div class="stack-sm" data-testid="ops-tab-cache">
      <p class="small guide-intro">保留 Sub-Store 默认设置即可。ProxyFlow 会自动管理 IP 检测缓存。</p>
      ${renderSubStoreCacheGuideListHTML()}
    </div>`;
  } else {
    // Plan B: Zero-CLI in-workbench check -> one-click upgrade -> one-click rollback
    const engineMode = binding?.engineMode || (binding?.hasEngineOperator ? 'script' : 'none');
    const linkPinned = binding?.engineLinkPinned;
    let engineBadge = '<span class="badge">离线模式</span>';
    if (online) {
      if (engineMode === 'script') engineBadge = '<span class="badge good">本地稳定模式（推荐）</span>';
      else if (engineMode === 'link' && linkPinned === true) engineBadge = '<span class="badge good">引擎：固定版本远程链接</span>';
      else if (engineMode === 'link' && linkPinned === false) engineBadge = '<span class="badge warn">引擎：浮动分支链接（建议锁定）</span>';
      else if (engineMode === 'link') engineBadge = '<span class="badge">引擎：自定义远程链接</span>';
      else if (engineMode === 'mixed') engineBadge = '<span class="badge warn">引擎：本地与远程混用</span>';
      else engineBadge = '<span class="badge warn">未检测到引擎脚本</span>';
    }

    const working = Boolean(draft.upgradeChecking || draft.upgradeApplying || draft.upgradeRollingBack || busy);
    const repoClean = String(draft.upgradeRepo || '').trim();
    const res = draft.upgradeResult;
    const rb = draft.rollbackInfo || res?.rollback || null;
    const cliUpgradeCmd = buildOpsUpgradeCopyText('upgrade', draft, { workbenchName });
    const remoteEngineUrl = buildOpsUpgradeCopyText('link', draft, { workbenchName });

    tabContent = `<div class="stack-sm" data-testid="ops-tab-upgrade">
      <div class="ops-version-strip">
        <div class="row wrap">
          <strong>当前已安装</strong>
          <span class="badge info">ProxyFlow v${esc(BUILD_VERSIONS.proxyflow)}</span>
          <span class="badge">NodeForm v${esc(BUILD_VERSIONS.nodeform)}</span>
          <span class="badge">IPLens v${esc(BUILD_VERSIONS.iplens)}</span>
        </div>
        ${engineBadge}
        <details class="small muted"><summary>许可证与源码</summary>
          © 2026 ProxyFlow contributors · AGPL-3.0-only · 不提供担保。
          你可以按照随包 LICENSE 中的条款修改和再分发。请在同版本发布页下载
          <code>ProxyFlow-v${esc(BUILD_VERSIONS.proxyflow)}-source.zip</code> 获取对应源码。第三方来源见 NOTICE.md。
        </details>
      </div>

      ${online && engineMode === 'link' && linkPinned === false ? `<div class="path warn-banner small" data-testid="ops-mutable-link-warn">
        <strong>建议锁定远程引擎版本：</strong>当前组合中的引擎脚本链接指向浮动分支（如 <code>main</code>）。建议改用固定 Release 标签链接，避免半夜定时同步受上游变动影响。
      </div>` : ''}

      <div class="ops-upgrade-card stack-sm">
        <div>
          <strong>在线检查与一键升级</strong>
          <div class="small muted mt1">升级或回退前，先单独备份 Sub-Store，暂停定时同步并等待进行中的任务结束。完成后验证主订阅和附属订阅，再恢复同步。</div>
        </div>

        ${!online ? `<div class="path warn-banner small">当前为离线打开模式。通过 Sub-Store 在线链接打开工作台后，即可在此直接检查更新、一键升级或回退旧版。</div>` : `
          <div class="ops-upgrade-bar">
            <input type="text" data-field="ops-upgrade-repo" value="${esc(draft.upgradeRepo)}"
              placeholder="填入你的 GitHub 仓库（如 owner/ProxyFlow）"
              autocomplete="off" spellcheck="false" ${working ? 'disabled' : ''}>
            ${b(draft.upgradeChecking ? '检查中…' : '检查新版本', 'ops-upgrade-check', '', 'primary', working || !repoClean)}
          </div>
          <details class="ops-mirror-details">
            <summary class="small muted">服务器直连 GitHub 较慢？可填下载加速镜像（可选）</summary>
            <div class="mt1">
              <input type="text" data-field="ops-upgrade-mirror" value="${esc(draft.upgradeMirror)}"
                placeholder="例如 https://gh-proxy.com/（留空直连 GitHub；下载后仍强制校验 SHA-256）"
                autocomplete="off" spellcheck="false" ${working ? 'disabled' : ''}>
            </div>
          </details>
        `}

        ${draft.upgradeApplying || draft.upgradeRollingBack ? '<p class="small" role="status">正在逐项写入并核对程序。请保持页面在前台，暂时不要刷新或关闭。</p>' : ''}
        ${draft.upgradeStage ? `<div class="path info-banner small" role="status">${esc(draft.upgradeStage)}</div>` : ''}
        ${draft.upgradeError ? `<div class="path error-banner small" role="alert">${esc(draft.upgradeError)}</div>` : ''}

        ${draft.upgradeDone ? `<div class="path good-banner small row between wrap" data-testid="ops-upgrade-done">
          <span>${draft.upgradeDone.kind === 'upgraded'
            ? `已升级至 <strong>v${esc(draft.upgradeDone.version)}</strong>（旧版已自动备份，策略与密钥零改动）。刷新页面即可启用新版。`
            : `已回退至上一版本 <strong>v${esc(draft.upgradeDone.version)}</strong>（策略与密钥零改动）。刷新页面即可生效。`}</span>
          ${b('立即刷新页面', 'ops-upgrade-reload', '', 'primary sm')}
        </div>` : ''}

        ${res && res.ok && !draft.upgradeDone ? ((res.hasUpdate || res.repair) ? `<div class="ops-release-box" data-testid="ops-upgrade-available">
          <div class="row between wrap">
            <div class="row wrap">
              <strong>${res.repair ? '安装内容与发布版不同，可修复：' : '发现新版本：'}v${esc(res.latestVersion)}</strong>
              <span class="badge good">${esc(res.latestTag)}</span>
              ${res.publishedAt ? `<span class="small muted">${esc(formatShortTime(res.publishedAt))}</span>` : ''}
            </div>
            ${b(draft.upgradeApplying ? '正在更新…' : res.repair ? '备份并修复' : '备份并一键升级', 'ops-upgrade-apply', '', 'primary sm', working)}
          </div>
          ${res.outdatedLabels?.length ? `<div class="small muted mt1">待更新模块：${esc(res.outdatedLabels.join('、'))}</div>` : ''}
          ${res.notes ? `<pre class="ops-release-notes mt1">${esc(res.notes)}</pre>` : ''}
        </div>` : `<div class="path ${res.unknownOrder ? 'warn-banner' : 'good-banner'} small" data-testid="ops-upgrade-uptodate">
          ${res.unknownOrder
            ? `无法自动比较当前版本（${esc(res.currentVersion)}）与发布版（v${esc(res.latestVersion)}）的顺序，已跳过升级入口。${res.outdatedLabels?.length ? '内容差异模块：' + esc(res.outdatedLabels.join('、')) + '。' : '文件校验一致。'}`
            : res.currentNewer
              ? '当前版本 v' + esc(res.currentVersion) + ' 比发布版 v' + esc(res.latestVersion) + ' 更新，无需升级。'
              : '当前版本 v' + esc(res.latestVersion) + ' 与发布版一致，无需升级。'}
        </div>`) : ''}

        ${online && rb?.available && !draft.upgradeDone ? `<div class="ops-rollback-bar" data-testid="ops-rollback-bar">
          <div class="small">
            <strong>上一版本备份可用</strong>
            <span class="muted"> · v${esc(rb.version || '未知')}${rb.savedAt ? `（备份于 ${esc(formatShortTime(rb.savedAt))}）` : ''}</span>
          </div>
          ${b(draft.upgradeRollingBack ? '回退中…' : '一键回退上一版', 'ops-upgrade-rollback', '', 'ghost danger sm', working)}
        </div>` : ''}
      </div>

      <details class="engine-advanced" data-testid="ops-upgrade-advanced">
        <summary class="small"><strong>进阶选项</strong>（独立脚本远程链接 / 命令行部署，普通用户无需查看）</summary>
        <div class="engine-advanced-body">
          <div class="small muted">若你在其他 Sub-Store 组合中单独使用 <code>proxyflow-pipeline.js</code> / <code>iplens.js</code> / <code>nodeform.js</code>，可复制固定版本 Release 链接粘贴至 Sub-Store「脚本操作 → 链接」：</div>
          <div class="ops-cmd-card">
            <div class="row between wrap">
              <strong class="small">引擎脚本固定版本链接</strong>
              ${b(draft.copiedCmd === 'link' ? '已复制' : '复制链接', 'ops-copy-cmd', 'link', 'ghost sm')}
            </div>
            <pre class="ops-cmd-pre" data-testid="ops-cmd-link"><code>${esc(remoteEngineUrl)}</code></pre>
          </div>
          <div class="ops-cmd-card">
            <div class="row between wrap">
              <strong class="small">CLI 命令行升级（私有仓库 / 批量自动化运维用）</strong>
              ${b(draft.copiedCmd === 'upgrade' ? '已复制' : '复制命令', 'ops-copy-cmd', 'upgrade', 'ghost sm')}
            </div>
            <pre class="ops-cmd-pre" data-testid="ops-cmd-upgrade"><code>${esc(cliUpgradeCmd)}</code></pre>
          </div>
        </div>
      </details>
    </div>`;
  }

  return { content: tabContent, footerActions };
}

export function renderOpsCenterModal(draft, binding = {}, opts = {}) {
  const notify = binding?.notify ?? { barkConfigured: false, barkMode: 'alerts', barkHost: '' };
  const barkActive = Boolean(notify.barkConfigured && notify.barkMode !== 'off');
  const tabsHtml = `<div class="seg ops-tabs" role="tablist" aria-label="运行与通知配置分类">
    <button type="button" role="tab" aria-selected="${draft.tab === 'schedule' ? 'true' : 'false'}" class="${draft.tab === 'schedule' ? 'on' : ''}" data-act="ops-tab" data-id="schedule">定时自动运行</button>
    <button type="button" role="tab" aria-selected="${draft.tab === 'bark' ? 'true' : 'false'}" class="${draft.tab === 'bark' ? 'on' : ''}" data-act="ops-tab" data-id="bark">Bark 推送通知${barkActive ? ' · 已开启' : ''}</button>
    <button type="button" role="tab" aria-selected="${draft.tab === 'cache' ? 'true' : 'false'}" class="${draft.tab === 'cache' ? 'on' : ''}" data-act="ops-tab" data-id="cache">缓存与日志建议</button>
    <button type="button" role="tab" aria-selected="${draft.tab === 'upgrade' ? 'true' : 'false'}" class="${draft.tab === 'upgrade' ? 'on' : ''}" data-act="ops-tab" data-id="upgrade">版本与升级</button>
  </div>`;
  const { content: tabContent, footerActions } = renderOpsTabSection(draft.tab, draft, binding, opts);
  const body = `<div class="stack ops-center-body" data-testid="ops-center-modal">
    ${tabsHtml}
    ${tabContent}
  </div>`;

  const footerNote = draft.tab === 'bark'
    ? '仅在正式生成（含每日定时）时触发 · 预览刷新不打扰'
    : (draft.tab === 'upgrade'
      ? '升级校验 SHA-256 · 回退前检查绑定与兼容性'
      : '全部设置均复用 Sub-Store 原生能力，零额外常驻服务');

  const footer = `<div class="row between wrap" style="width:100%">
    <span class="small muted">${footerNote}</span>
    <div class="row wrap">
      ${footerActions}
      ${b('关闭', 'close', '', 'ghost')}
    </div>
  </div>`;

  return ['系统运维 · 定时、通知与升级', body, footer];
}
