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
  return `<div class="guide-list">
    <div class="guide-item">
      <span class="guide-num">1</span>
      <div class="guide-body">
        <div class="guide-title">资源缓存有效期（<code>resourceCacheTtl</code>）</div>
        <div class="guide-desc">前往 <code>Sub-Store → 我的 → 缓存配置</code>，建议将默认 <code>3600</code>（1 小时）改为 <code>14400</code>（4 小时），与 IPLens 出口缓存对齐，减少频繁拉取机场订阅（修改后仅对新写入的缓存生效）。</div>
      </div>
    </div>
    <div class="guide-item">
      <span class="guide-num">2</span>
      <div class="guide-body">
        <div class="guide-title">偶发超时订阅兜底（<code>#cacheKey</code> 乐观缓存）</div>
        <div class="guide-desc">前往 <code>Sub-Store → 订阅</code>，编辑偶发超时的远程订阅，在链接末尾追加 <code>#cacheKey=自定义别名</code>（需该订阅实际成功下载一次、日志出现「写入自定义缓存」后完成初始化；此后缓存过期时先返回旧缓存并后台刷新）。</div>
      </div>
    </div>
    <div class="guide-item">
      <span class="guide-num">3</span>
      <div class="guide-body">
        <div class="guide-title">后端日志条数上限（<code>logsMaxCount</code>）</div>
        <div class="guide-desc">前往 <code>Sub-Store → 我的 → 缓存配置</code>，建议设为 <code>200</code>–<code>300</code>；既方便搜索 <code>[ProxyFlow]</code> / <code>[IPLens]</code> 定位问题，又避免持久化日志过大拖慢低内存容器。</div>
      </div>
    </div>
    <div class="guide-item">
      <span class="guide-num">4</span>
      <div class="guide-body">
        <div class="guide-title">编辑组合时保护脚本操作</div>
        <div class="guide-desc">在 Sub-Store 前端往组合增删机场时，请确保保留首项通用设置（<code>Quick Setting Operator</code>）与后面的 ProxyFlow 脚本操作，避免前端覆写脚本参数。</div>
      </div>
    </div>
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
      <div class="path info-banner small">
        <strong>每日 1 次全自动闭环：</strong>Sub-Store 定时触发 <code>${esc(outputName)}</code> → 自动拉取机场订阅、执行 IPLens 增量体检与 NodeForm 命名、编排策略组、推进工作台快照，并覆盖推送到你的 GitHub Gist（或 GitLab Snippet）。
      </div>
      <div class="ops-cron-grid">
        <div class="ops-cron-card recommended">
          <div class="row between wrap">
            <strong>每天 06:30（推荐）</strong>
            <span class="badge good">避峰 · 不扰眠</span>
          </div>
          <div class="ops-cron-code"><code>30 6 * * *</code>${b(draft.copiedCron === '30 6 * * *' ? '已复制' : '复制 Cron', 'ops-copy-cron', '30 6 * * *', 'ghost sm')}</div>
          <p class="small muted">避开整点 07:00 全球脚本与机场高峰；就算遇上 7 天情报批量刷新，7 点起床拿手机时也已推送就绪，且异常告警不会在凌晨吵醒你。</p>
        </div>
        <div class="ops-cron-card">
          <div class="row between wrap">
            <strong>每天 07:00（备选）</strong>
            <span class="badge">整点刷新</span>
          </div>
          <div class="ops-cron-code"><code>0 7 * * *</code>${b(draft.copiedCron === '0 7 * * *' ? '已复制' : '复制 Cron', 'ops-copy-cron', '0 7 * * *', 'ghost sm')}</div>
          <p class="small muted">每天早间 7 点准点运行 1 次；与 4 小时出口缓存、7–14 天 IP 情报缓存配合，日常个人使用每天 1 次已足够且最省 API 额度。</p>
        </div>
      </div>
      <div class="guide-list">
        <div class="guide-item">
          <span class="guide-num">1</span>
          <div class="guide-body">
            <div class="guide-title">只同步最终输出文件 <code>${esc(outputName)}</code></div>
            <div class="guide-desc">前往 <code>Sub-Store → 同步</code> 新建或编辑同步配置，目标选 GitHub Secret Gist（或 GitLab Snippet），<strong>同步项里只添加 <code>${esc(outputName)}</code></strong>；切勿把组合订阅、Snapshot 快照或 Workbench 工作台放进同步任务。</div>
          </div>
        </div>
        <div class="guide-item">
          <span class="guide-num">2</span>
          <div class="guide-body">
            <div class="guide-title">设置定时表达式并核对时区</div>
            <div class="guide-desc">在 Sub-Store 该同步任务的定时字段填入 <code>30 6 * * *</code>（或在 Docker 容器配置环境变量 <code>SUB_STORE_BACKEND_SYNC_CRON=30 6 * * *</code>，两者二选一以免撞车），同时确保容器环境变量包含 <code>TZ=Asia/Shanghai</code>，否则会按 UTC 时间执行。</div>
          </div>
        </div>
        <div class="guide-item">
          <span class="guide-num">3</span>
          <div class="guide-body">
            <div class="guide-title">后台定时不受 Cloudflare 100 秒（524）限制</div>
            <div class="guide-desc">定时同步由服务器本机 Sub-Store 进程直接跑完并直连 Gist API，不经过浏览器与 Cloudflare 网关；即使批量重测耗时数分钟也会完整推送。</div>
          </div>
        </div>
        <div class="guide-item">
          <span class="guide-num">4</span>
          <div class="guide-body">
            <div class="guide-title">失败自动保底 + 搭配 Bark 第一时间知情</div>
            <div class="guide-desc">若机场超时或策略校验阻断，脚本会中止发布并保留 Gist 上一版可用配置，客户端不断网；建议在上方切换到「Bark 推送通知」配置异常告警，避免静默停更。</div>
          </div>
        </div>
      </div>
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
        title: 'ProxyFlow · 订阅已更新（需关注）',
        sub: `${outputName} · 修订 15 · 92 可用`,
        body: '本次订阅已生成就绪，但发现以下需关注的变动：\n• 1 条链式线路已暂停：JP 家宽专线（前置节点已被全局筛选排除）\n概览：共 105 个节点（92 可用 / 13 全局排除），30 个策略组。',
        level: '普通提醒（失败时自动升级为穿透专注模式的重要提醒）',
      },
      always: {
        title: 'ProxyFlow · 每日订阅已更新',
        sub: `${outputName} · 修订 15`,
        body: '共 105 个节点（92 可用 / 13 全局排除），30 个策略组。\n质量分布：🟢纯净 42 · 🔵正常 38 · 🟠存疑 12 · 🛡免测 3。\n耗时 18 秒，配置已就绪，可安心使用。',
        level: 'iOS 静默卡片（passive，不亮屏不响铃；异常/失败时自动响铃提醒）',
      },
      errors: {
        title: 'ProxyFlow · 订阅更新失败',
        sub: `${outputName} · 旧配置仍正常运行`,
        body: '未能完整拉取全部机场订阅，已自动中止本次发布以防节点丢失。（E_COLLECTION_READ）\n现状：Gist 与客户端仍沿用上一版可用配置，日常使用不受影响。\n建议：检查订阅状态或追加 #cacheKey=别名 启用乐观缓存。',
        level: '穿透专注模式的重要提醒（timeSensitive）',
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
        <div><strong>端到端安全存储：</strong>Bark 地址与设备 Key 与 API 密钥一样，由用户自行填写并通过 <code>AES-256-GCM</code> 加密保存在 Sub-Store 私有 Secrets 文件中；<strong>绝不写入编排方案（Policy）、快照、备份或源码</strong>，推送正文也严格脱敏（不含节点地址、密钥、订阅链接与出口 IP）。</div>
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
          <label class="label">提醒频率与打扰策略</label>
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
        <div class="small muted">提示：配置此处后无需再在 Sub-Store Docker 中重复配置 <code>SUB_STORE_PUSH_SERVICE</code>，避免手机收到重复提醒。</div>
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
      <p class="small guide-intro">ProxyFlow 自动管理<strong>出口 IP（2–6 小时）</strong>、<strong>IP 情报（7–14 天）</strong>与<strong>最近成功快照</strong>；以下 4 项属于 Sub-Store 原生设置，建议在 Sub-Store 前端按需配置，无需改动服务器或脚本：</p>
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
          <div class="small muted mt1">ProxyFlow 在本地稳定运行（每日定时不依赖 GitHub）；需要升级时，直接在此点一下即可由服务器拉取 GitHub Release、核对全部 SHA-256 完整性并自动备份旧版，<strong>你的策略（Policy）、模板与密钥零改动</strong>。</div>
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

        ${draft.upgradeStage ? `<div class="path info-banner small" role="status">${esc(draft.upgradeStage)}</div>` : ''}
        ${draft.upgradeError ? `<div class="path error-banner small" role="alert">${esc(draft.upgradeError)}</div>` : ''}

        ${draft.upgradeDone ? `<div class="path good-banner small row between wrap" data-testid="ops-upgrade-done">
          <span>${draft.upgradeDone.kind === 'upgraded'
            ? `已升级至 <strong>v${esc(draft.upgradeDone.version)}</strong>（旧版已自动备份，策略与密钥零改动）。刷新页面即可启用新版。`
            : `已回退至上一版本 <strong>v${esc(draft.upgradeDone.version)}</strong>（策略与密钥零改动）。刷新页面即可生效。`}</span>
          ${b('立即刷新页面', 'ops-upgrade-reload', '', 'primary sm')}
        </div>` : ''}

        ${res && res.ok && !draft.upgradeDone ? (res.hasUpdate ? `<div class="ops-release-box" data-testid="ops-upgrade-available">
          <div class="row between wrap">
            <div class="row wrap">
              <strong>发现新版本：v${esc(res.latestVersion)}</strong>
              <span class="badge good">${esc(res.latestTag)}</span>
              ${res.publishedAt ? `<span class="small muted">${esc(formatShortTime(res.publishedAt))}</span>` : ''}
            </div>
            ${b(draft.upgradeApplying ? '升级中…' : '备份并一键升级', 'ops-upgrade-apply', '', 'primary sm', working)}
          </div>
          ${res.outdatedLabels?.length ? `<div class="small muted mt1">待更新模块：${esc(res.outdatedLabels.join('、'))}</div>` : ''}
          ${res.notes ? `<pre class="ops-release-notes mt1">${esc(res.notes)}</pre>` : ''}
        </div>` : `<div class="path good-banner small" data-testid="ops-upgrade-uptodate">
          当前已是最新版本（<strong>v${esc(res.latestVersion)}</strong> · ${esc(res.latestTag)}），全部核心与工作台文件校验一致，无需升级。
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
      ? '全程校验 SHA-256 · 永不触碰策略、模板与密钥 · 随时一键回退'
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
