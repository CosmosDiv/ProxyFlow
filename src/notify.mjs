// Human-friendly, sanitized Bark push notification builder & sender.
// Never includes node addresses, credentials, subscription URLs, or exit IPs.

export const NOTIFY_MODES = Object.freeze([
  Object.freeze({
    id: 'alerts',
    label: '仅异常与关键异动',
    badge: '推荐',
    desc: '生成失败、链式线路暂停、节点大幅减少或策略组意外变空时提醒。正常生成时不通知。',
  }),
  Object.freeze({
    id: 'always',
    label: '每次更新都通知',
    badge: '',
    desc: '正常生成时发送静默通知，失败或有异常变化时提醒。提示方式取决于系统设置。',
  }),
  Object.freeze({
    id: 'errors',
    label: '仅失败告警',
    badge: '',
    desc: '只在生成订阅失败时提醒。',
  }),
  Object.freeze({
    id: 'off',
    label: '暂停推送',
    badge: '',
    desc: '保留已加密的 Bark 地址。暂停自动通知后，仍可手动发送测试通知。',
  }),
]);

export const NOTIFY_MODE_IDS = new Set(NOTIFY_MODES.map(m => m.id));

const NOTIFY_MODE_LABELS = Object.freeze(
  Object.fromEntries(NOTIFY_MODES.map(m => [m.id, m.label]))
);

export function notifyModeLabel(mode) {
  return NOTIFY_MODE_LABELS[mode] ?? '仅异常与关键异动';
}

export function normalizeBarkUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.length > 512 || /[\s\x00-\x1f\x7f]/.test(trimmed) || /^FILL_/i.test(trimmed)) {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    if (!parsed.hostname) return '';
    // Require a device key path (e.g. https://api.day.app/<device_key>)
    const path = parsed.pathname.replace(/^\/+|\/+$/g, '');
    if (!path) return '';
    return `${parsed.origin}/${path}`;
  } catch {
    return '';
  }
}

export function isValidBarkUrl(raw) {
  return Boolean(normalizeBarkUrl(raw));
}

export function maskBarkHost(raw) {
  const norm = normalizeBarkUrl(raw);
  if (!norm) return '';
  try {
    return new URL(norm).host;
  } catch {
    return '';
  }
}

const ERROR_EXPLANATIONS = Object.freeze({
  E_COLLECTION_READ: {
    summary: '未能获取所有订阅来源，本次生成已停止。',
    advice: '请在 Sub-Store 逐个预览订阅。若只是偶尔超时，可尝试乐观缓存。',
  },
  E_SOURCE_FILE: {
    summary: '未能读取所需的模板或编排方案文件，已中止本次发布。',
    advice: '请检查 Sub-Store 中的模板与方案文件是否完整存在。',
  },
  E_EMPTY_GROUP: {
    summary: '有不允许留空的策略组没有可用成员，已停止生成。',
    advice: '请检查该组的成员、自动筛选条件和全局筛选。',
  },
  E_NO_ACCEPTED_NODES: {
    summary: '当前没有任何通过筛选的可用节点，已中止本次发布。',
    advice: '请检查上游机场订阅状态，或确认全局筛选是否过严。',
  },
  E_POLICY_SCHEMA: {
    summary: '编排方案格式校验未通过，已中止发布。',
    advice: '打开 ProxyFlow 工作台核对并重新保存方案。',
  },
  E_POLICY_PROFILE: {
    summary: '编排方案与当前工作区标识不匹配，已中止发布。',
    advice: '请检查输出文件参数中绑定的方案文件是否正确。',
  },
  E_TEMPLATE_STRUCTURE: {
    summary: 'YAML 模板结构存在错误，已中止发布。',
    advice: '打开工作台「YAML 模板」检查语法与策略组定义。',
  },
  E_TEMPLATE_GROUP_BINDING: {
    summary: '模板和方案不匹配，已停止生成。',
    advice: '请在工作台核对模板和方案，再点「保存模板和方案」。',
  },
  E_POLICY_CONFLICT: {
    summary: '策略组存在冲突规则（如同时手动加入与排除同一节点），已中止发布。',
    advice: '请在工作台打开「配置检查」，按提示解决冲突。',
  },
  E_MIHOMO_INVALID: {
    summary: '生成的配置未通过 Mihomo 内核校验，已中止发布。',
    advice: '打开工作台检查模板与策略组设置后重试。',
  },
});

const PAUSE_REASON_ZH = Object.freeze({
  FRONT_MISSING: '前置节点未出现',
  FRONT_FILTERED: '前置节点已被全局筛选排除',
  FRONT_REJECTED: '前置节点已被来源排除',
  LANDING_MISSING: '落地节点未出现',
  LANDING_FILTERED: '落地节点已被全局筛选排除',
  LANDING_REJECTED: '落地节点已被来源排除',
});

export function parseErrorCode(err) {
  const raw = String(err?.message ?? err ?? '').trim();
  const match = /^(E_[A-Z0-9_]+)(?::\s*([^\r\n]{1,80}))?/.exec(raw);
  if (!match) return { code: '', detail: '' };
  const detail = (match[2] ?? '').trim();
  // Keep only safe identifier-like field names; never leak URLs or secrets.
  const safeDetail = /^[A-Za-z0-9._\-\u4e00-\u9fa5 /]{1,64}$/.test(detail) && !/:\/\//.test(detail) ? detail : '';
  return { code: match[1], detail: safeDetail };
}

function summarizeSnapshot(snapshot, compiled) {
  const nodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : [];
  const realNodes = nodes.filter(n => !n?.autoReason);
  const resList = Array.isArray(compiled?.resources) ? compiled.resources : [];
  const acceptedCount = resList.length
    ? resList.filter(r => !r?.reason && !r?.autoReason).length
    : realNodes.filter(n => n?.eligibility?.accepted !== false).length;
  const globalExcluded = resList.filter(r => r?.reason === 'GLOBAL_FILTER').length;
  const grades = { clean: 0, moderate: 0, elevated: 0, high_risk: 0, exempt: 0, failed: 0 };
  for (const n of realNodes) {
    if (n?.detection?.status === 'exempt' || n?.attributes?.grade === 'exempt') grades.exempt++;
    else if (n?.detection?.status === 'failed') grades.failed++;
    else {
      const g = n?.attributes?.grade;
      if (Object.hasOwn(grades, g)) grades[g]++;
    }
  }
  return { total: realNodes.length, accepted: acceptedCount, globalExcluded, grades };
}

function previousAcceptedCount(previousSnapshot) {
  if (!previousSnapshot || !Array.isArray(previousSnapshot.nodes)) return null;
  const realNodes = previousSnapshot.nodes.filter(n => !n?.autoReason);
  if (!realNodes.length) return null;
  return realNodes.filter(n => n?.eligibility?.accepted !== false).length;
}

export function buildGenerationNotification({
  ok,
  fileName = 'ProxyFlow',
  revision,
  durationMs = 0,
  errorCode = '',
  errorDetail = '',
  snapshot = null,
  previousSnapshot = null,
  compiled = null,
  mode = 'alerts',
} = {}) {
  const safeMode = NOTIFY_MODE_IDS.has(mode) ? mode : 'alerts';
  const targetLabel = typeof fileName === 'string' && fileName.trim() ? fileName.trim() : 'ProxyFlow';

  if (!ok) {
    const info = ERROR_EXPLANATIONS[errorCode] ?? {
      summary: '本次订阅生成未能完成，已自动中止发布以保护现有配置。',
      advice: '请打开 ProxyFlow 工作台或 Sub-Store 日志排查具体原因。',
    };
    const detailLine = errorDetail ? `受影响项：${errorDetail}\n` : '';
    const codeTag = errorCode ? `（${errorCode}）` : '';
    return {
      severity: 'error',
      shouldSend: safeMode !== 'off',
      payload: {
        title: 'ProxyFlow · 订阅生成失败',
        subtitle: `${targetLabel} · 请核对上次发布的配置`,
        body: `${info.summary}${codeTag}\n${detailLine}${info.advice}\n请核对客户端是否仍在使用旧配置。`,
        group: 'ProxyFlow',
        level: 'timeSensitive',
      },
    };
  }

  const stats = summarizeSnapshot(snapshot, compiled);
  const groups = Array.isArray(compiled?.groups) ? compiled.groups : [];
  const pausedLines = Array.isArray(compiled?.pausedLines) ? compiled.pausedLines : [];
  const emptyFallbackGroups = groups.filter(g => g?.emptyFallback);
  const unexpectedEmptyGroups = emptyFallbackGroups.filter(g =>
    g?.frontEmptyFallback || g?.emptyReason !== 'unconfigured');
  const alerts = [];

  if (pausedLines.length > 0) {
    const sample = pausedLines.slice(0, 3).map(pl => {
      const reason = PAUSE_REASON_ZH[pl.reason] ?? '依赖未生效';
      return `${pl.name || pl.id}（${reason}）`;
    }).join('、');
    const suffix = pausedLines.length > 3 ? ` 等 ${pausedLines.length} 条` : '';
    alerts.push(`• ${pausedLines.length} 条链式线路已暂停：${sample}${suffix}`);
  }

  if (unexpectedEmptyGroups.length > 0) {
    const names = unexpectedEmptyGroups.slice(0, 3).map(g => g.group).join('、');
    const suffix = unexpectedEmptyGroups.length > 3 ? ` 等 ${unexpectedEmptyGroups.length} 个` : '';
    alerts.push(`• ${unexpectedEmptyGroups.length} 个策略组暂无可用成员（已用 REJECT 兜底）：${names}${suffix}`);
  }

  const prevCount = previousAcceptedCount(previousSnapshot);
  if (prevCount !== null && prevCount >= 5 && stats.accepted < prevCount) {
    const drop = prevCount - stats.accepted;
    const pct = Math.round((drop / prevCount) * 100);
    if (pct >= 30) {
      alerts.push(`• 可用节点大幅减少：${prevCount} → ${stats.accepted}（减少 ${drop} 个 / -${pct}%）`);
    }
  }

  const gradeParts = [
    stats.grades.clean ? `🟢纯净 ${stats.grades.clean}` : '',
    stats.grades.moderate ? `🔵正常 ${stats.grades.moderate}` : '',
    stats.grades.elevated ? `🟠存疑 ${stats.grades.elevated}` : '',
    stats.grades.high_risk ? `🔴高风险 ${stats.grades.high_risk}` : '',
    stats.grades.exempt ? `🛡免测 ${stats.grades.exempt}` : '',
    stats.grades.failed ? `⚪未通 ${stats.grades.failed}` : '',
  ].filter(Boolean);
  const sec = durationMs > 0 ? `${(durationMs / 1000).toFixed(durationMs >= 10000 ? 0 : 1)} 秒` : '';
  const revLabel = Number.isInteger(revision) ? `修订 ${revision}` : '';

  if (alerts.length > 0) {
    const subtitleParts = [targetLabel, revLabel, `${stats.accepted} 可用`].filter(Boolean);
    const bodyLines = [
      '请留意以下变化',
      ...alerts,
      `概览：共 ${stats.total} 个节点（${stats.accepted} 可用${stats.globalExcluded ? ` / ${stats.globalExcluded} 全局排除` : ''}），${groups.length} 个策略组${sec ? `，耗时 ${sec}` : ''}。`,
      '可在工作台查看相关线路和筛选条件。',
    ];
    return {
      severity: 'warn',
      shouldSend: safeMode === 'alerts' || safeMode === 'always',
      payload: {
        title: 'ProxyFlow · 订阅已生成（需关注）',
        subtitle: subtitleParts.join(' · '),
        body: bodyLines.join('\n'),
        group: 'ProxyFlow',
        level: 'active',
      },
    };
  }

  const subtitleParts = [targetLabel, revLabel].filter(Boolean);
  const bodyLines = [
    `共 ${stats.total} 个节点（${stats.accepted} 可用${stats.globalExcluded ? ` / ${stats.globalExcluded} 全局排除` : ''}），${groups.length} 个策略组。`,
    ...(gradeParts.length ? [`质量分布：${gradeParts.join(' · ')}。`] : []),
    `${sec ? `生成耗时 ${sec}。` : '请在客户端核对订阅。'}`,
  ];
  return {
    severity: 'info',
    shouldSend: safeMode === 'always',
    payload: {
      title: 'ProxyFlow · 订阅已生成',
      subtitle: subtitleParts.join(' · '),
      body: bodyLines.join('\n'),
      group: 'ProxyFlow',
      level: 'passive',
    },
  };
}

export function buildTestNotification({ fileName = 'ProxyFlow' } = {}) {
  const targetLabel = typeof fileName === 'string' && fileName.trim() ? fileName.trim() : 'ProxyFlow';
  return {
    title: 'ProxyFlow · Bark 推送已接通',
    subtitle: `${targetLabel} · 测试通知`,
    body: '如果你看到这条消息，说明 Sub-Store 服务器到 Bark 的推送通道工作正常。\n后续在订阅更新失败、链式线路暂停或节点大幅波动时，将通过此通道第一时间提醒你。',
    group: 'ProxyFlow',
    level: 'active',
  };
}

export function shouldThrottleNotification(key, nowMs = Date.now(), windowMs = 15 * 60 * 1000) {
  if (!key || windowMs <= 0) return false;
  const map = (globalThis.__pwNotifyThrottle ??= new Map());
  const prev = map.get(key);
  if (Number.isFinite(prev) && nowMs - prev < windowMs) return true;
  map.set(key, nowMs);
  if (map.size > 64) {
    for (const [k, ts] of map) {
      if (nowMs - ts >= windowMs) map.delete(k);
    }
  }
  return false;
}

export async function sendBarkNotification(barkUrl, payload, { fetchFn = globalThis.fetch, timeoutMs = 5000 } = {}) {
  const target = normalizeBarkUrl(barkUrl);
  if (!target) return { ok: false, status: 0, host: '', error: 'Bark 地址格式无效' };
  const host = maskBarkHost(target);
  if (typeof fetchFn !== 'function') return { ok: false, status: 0, host, error: '当前运行环境不支持网络请求' };
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), Math.max(1000, timeoutMs)) : null;
  try {
    const res = await fetchFn(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        title: String(payload?.title ?? 'ProxyFlow 通知'),
        ...(payload?.subtitle ? { subtitle: String(payload.subtitle) } : {}),
        body: String(payload?.body ?? ''),
        group: String(payload?.group ?? 'ProxyFlow'),
        level: ['active', 'timeSensitive', 'passive'].includes(payload?.level) ? payload.level : 'active',
      }),
      ...(controller ? { signal: controller.signal } : {}),
    });
    const ok = Boolean(res?.ok);
    return {
      ok,
      status: Number(res?.status ?? 0),
      host,
      ...(ok ? {} : { error: `Bark 返回状态码 HTTP ${res?.status ?? 0}` }),
    };
  } catch (err) {
    const timedOut = err?.name === 'AbortError' || /timeout|abort/i.test(String(err?.message ?? ''));
    return {
      ok: false,
      status: 0,
      host,
      error: timedOut ? '连接 Bark 超时（5 秒），请检查服务器出站网络' : '无法连接到 Bark 服务器',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
