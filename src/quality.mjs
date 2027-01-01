const states = new Set(['ok', 'unknown', 'exempt', 'failed']);
const ipTypes = new Set(['residential', 'datacenter', 'mobile', 'other', 'unknown']);
const grades = new Set(['clean', 'moderate', 'elevated', 'high_risk', 'unknown', 'exempt']);
const identities = new Set(['ISPIP', 'HostIP', 'UnkIP']);
const confidences = new Set(['high', 'medium', 'low', 'none']);
const aiLevels = new Set(['high', 'standard', 'caution', 'restricted', 'unknown']);
const ratingLevels = new Set(['Clean', 'Caution', 'Risk']);
const triStates = new Set(['yes', 'no', 'unknown']);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const country = value => typeof value === 'string' && /^[A-Z]{2}$/.test(value) ? value : null;
const token = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/.test(value);
const shortToken = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,31}$/.test(value);
const safeText = value => typeof value === 'string' && value.trim() && value.length <= 100 &&
  !/[\u0000-\u001f\u007f]/.test(value);
const timestamp = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) &&
  value.length <= 32 && Number.isFinite(Date.parse(value));

// Match subscription notice/metadata rows generically while guarding real proxy nodes.
const FLAG_EMOJI_RE = /[\u{1F1E6}-\u{1F1FF}]{2}/u;
const MULTIPLIER_RE = /(?:^|[\s|｜\-_/(\[【·])(?:\d+(?:\.\d+)?)\s*[xX倍](?:$|[\s|｜\-_/)】\]·])/;
const STRONG_ROUTE_RE = /(?:\b(?:IEPL|IPLC|CN2|GIA|CMI|CMIN2|CU9929|AS9929|BGP|Anycast|CDN|NAT|IPv6|IPv4|Relay|Vless|Vmess|Trojan|Hysteria2?|AnyTLS|Reality|gRPC)\b|(?:专线|家宽|住宅\s*IP|原生\s*IP|商宽|中转|直连|拉直|三网|移动\s*v6|电信|联通|落地|节点\s*\d+|线路\s*\d+))/i;
const STRONG_REGION_PREFIX_RE = /^(?:(?:日本|香港|台湾|臺灣|新加坡|狮城|美国|韩国|德国|英国|法国|加拿大|澳大利亚|澳洲|荷兰|印度|俄罗斯|巴西|意大利|土耳其|阿根廷|菲律宾|马来西亚|泰国|越南|印尼|印度尼西亚|瑞士|瑞典|芬兰|挪威|波兰|乌克兰|爱尔兰|西班牙|墨西哥|南非|尼日利亚|以色列|阿联酋|迪拜|朝鲜|澳门|东京|大阪|洛杉矶|硅谷|圣何塞|西雅图|法兰克福|伦敦|巴黎|首尔|台北|悉尼|孟买|圣保罗)(?:[\s\-_|｜·/(\[【\d]|$|[^人话语])|(?:HK|TW|SG|JP|US|KR|DE|GB|UK|FR|CA|AU|NL|IN|RU|BR|IT|TR|AR|PH|MY|TH|VN|ID|CH|SE|FI|NO|PL|UA|IE|ES|MX|ZA|NG|IL|AE)(?:[\s\-_|｜·/\d]|$))/;
const LEADING_DECOR_RE = /^(?:[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\u200D]|[!！?？*★☆●○◆◇■□▲△►▶➤➔➜➡📌📍📢📣📡📅⏳🔄💡✈️💬✨🌐👤💰🎉🔔ℹ️🔴🟡🟢🔵🟠⚪🛡⚡🔥👉🚩❗‼️])+\s*/u;
const TRAILING_DECOR_RE = /\s*(?:[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\u200D]|[!！*★☆●○◆◇])+$/u;

const NOTICE_QUOTA_RE = /(?:(?:剩余流量|流量剩余|可用流量|已用流量|总流量|剩余配额|流量|(?:Traffic|Data|Bandwidth)(?:\s*(?:Left|Remaining|Used))?|Remaining|Quota)\s*[:：\-—]?\s*(?:\d+(?:\.\d+)?\s*(?:[KMGTP]i?B?|字节|%|GB|TB|MB)|(?:已用完|已用尽|用完|用尽|不足|耗尽|清零|exhausted|depleted|out\s+of\s+traffic))|(?:流量(?:已)?(?:用完|用尽|耗尽|不足|清零)|out\s+of\s+traffic|traffic\s+exhausted)|(?:距离(?:下次)?(?:流量)?重置(?:剩余|还有)?|重置(?:剩余|倒计时|时间|日期)|(?:套餐|订阅|会员|账户)?(?:到期|过期|有效期|有效时间|续费)(?:时间|日期|剩余|还有)?|(?:Expire|Expires|Expiry|Expired|Reset|Renew|Valid)(?:\s*(?:in|after|until|thru|on))?)\s*[:：\-—]?\s*(?:\d+\s*(?:天|日|小时|days?|hrs?)|\d{4}[-/年.]\d{1,2}[-/月.]\d{1,2}(?:日)?(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?|\d{1,2}月\d{1,2}日|已过期|即将到期|永久|长期有效|无限制|never|unlimited|expired)|^(?:套餐|订阅|账户|账号|会员|余额|等级|Plan|Account|Subscription|Balance|User)\s*[:：]|^(?:套餐|订阅|账号|账户)(?:已过期|已失效|已暂停|已停用|异常|未购买|无有效订阅)$|^(?:Subscription\s+Expired|Account\s+Expired|No\s+Active\s+Plan)$)/i;

const NOTICE_CONTACT_RE = /(?:https?:\/\/\S+|(?:^|[\s:：/（(])t\.me\/[A-Za-z0-9_+/-]+|(?:TG|Telegram|电报)(?:群|群组|频道|通知|客服|交流)|(?:^|[\s:：])@[A-Za-z][A-Za-z0-9_]{3,}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|(?:(?:最新|永久|备用|防失联|官方)?(?:官网|网址|域名|地址|发布页|导航页|入口)|(?:官方|售后|交流|通知|客服)(?:群|群组|频道)|(?:联系|在线)?客服|官网地址请收藏|(?:Official\s+)?(?:Website|Site|Domain|Support|Channel|Group))\s*(?:[:：\-—]|$|请|为|是|[A-Za-z0-9]))/i;

const NOTICE_ADVISORY_RE = /(?:^(?:(?:官网|官方|重要|系统|最新|紧急)?(?:公告|通知|提示|提醒|说明|须知|声明|注意|维护|教程|优惠|活动|返利|邀请|续费|Notice|Announcement|Alert|Tips|Info|Warning|Maintenance))(?:$|[\s:：\-—|｜])|(?:请|节点异常请|无法使用请|断流请|失联请|定时|及时)?(?:更新|刷新|重新导入)(?:订阅|节点|配置)|(?:Please\s+)?(?:update|refresh)\s+(?:your\s+)?subscription|(?:严禁|禁止|请勿|切勿|不要)(?:使用)?(?:BT|PT|迅雷|下载|回国|共享|分享|测速|滥用|非法|政治|违规)|No\s+(?:BT|PT|Torrent|Sharing)|失联(?:请|访问|联系|群|地址)|防失联(?:地址|网址|域名|群|频道)|^(?:订阅|节点)?(?:更新|刷新|同步)时间\s*[:：]|^(?:Updated?|Last\s+Updated?)\s*[:：])/i;

function normalizeNoticeText(name) {
  let text = String(name ?? '').normalize('NFKC').trim();
  if (!text) return '';
  let prev;
  do {
    prev = text;
    text = text.replace(LEADING_DECOR_RE, '').replace(TRAILING_DECOR_RE, '').trim();
    text = text.replace(/^[【\[]\s*(?:公告|通知|提示|提醒|官网|信息|Notice|Info|Alert)\s*[】\]]\s*/i, '$&');
  } while (text !== prev);
  // Strip purely decorative brackets wrapping a whole notice label like 【公告】xxx -> 公告: xxx
  text = text.replace(/^[【\[]\s*([^】\]]{1,12})\s*[】\]]\s*(.+)$/, '$1: $2').trim();
  return text;
}

function hasStrongNodeSignal(raw, cleaned) {
  if (FLAG_EMOJI_RE.test(raw)) return true;
  if (MULTIPLIER_RE.test(raw) || MULTIPLIER_RE.test(cleaned)) return true;
  if (STRONG_ROUTE_RE.test(raw) || STRONG_ROUTE_RE.test(cleaned)) return true;
  if (STRONG_REGION_PREFIX_RE.test(cleaned)) return true;
  return false;
}

export function classifyNotice(name) {
  const raw = String(name ?? '').normalize('NFKC').trim();
  if (!raw || raw.length > 256) return null;
  const cleaned = normalizeNoticeText(raw);
  if (!cleaned) return null;
  if (hasStrongNodeSignal(raw, cleaned)) return null;
  if (NOTICE_QUOTA_RE.test(cleaned)) return { category: 'quota', label: '配额与到期' };
  if (NOTICE_CONTACT_RE.test(cleaned)) return { category: 'contact', label: '官网与社群' };
  if (NOTICE_ADVISORY_RE.test(cleaned)) return { category: 'advisory', label: '订阅公告' };
  return null;
}

export function isNotice(name) {
  return classifyNotice(name) !== null;
}

const ipv4OrV6 = value => {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s || s.length > 45) return null;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)) {
    return s.split('.').every(part => Number(part) >= 0 && Number(part) <= 255) ? s : null;
  }
  return s.includes(':') && /^[0-9a-fA-F:]{2,45}$/.test(s) ? s : null;
};

function projectQualityProfile(rawProfile) {
  if (!isObject(rawProfile)) return null;
  const out = {};
  const exitIp = ipv4OrV6(rawProfile.ip ?? rawProfile.exitIp);
  if (exitIp) out.exitIp = exitIp;
  if (isObject(rawProfile.geo)) {
    if (safeText(rawProfile.geo.city)) out.city = rawProfile.geo.city.trim();
    const reg = country(rawProfile.geo.registeredCountry);
    if (reg) out.registeredCountry = reg;
    const asnC = country(rawProfile.geo.asnCountry);
    if (asnC) out.asnCountry = asnC;
  }
  if (isObject(rawProfile.network)) {
    if (identities.has(rawProfile.network.identity)) out.identity = rawProfile.network.identity;
    for (const k of ['asnType', 'companyType', 'usageType', 'connectionType']) {
      if (shortToken(rawProfile.network[k])) out[k] = rawProfile.network[k];
    }
    if (rawProfile.network.privacyRelay === true) out.privacyRelay = true;
    if (rawProfile.network.pseudoResidential === true) out.pseudoResidential = true;
  }
  if (isObject(rawProfile.reputation)) {
    if (['Trust', 'Normal', 'Risk', 'Unrated'].includes(rawProfile.reputation.legacyQuality)) {
      out.legacyQuality = rawProfile.reputation.legacyQuality;
    }
    if (confidences.has(rawProfile.reputation.confidence)) out.confidence = rawProfile.reputation.confidence;
    if (['weighted', 'outlier_damped', 'single_hard_floor', 'multi_hard_floor', 'severe_floor'].includes(rawProfile.reputation.scoreBasis)) {
      out.scoreBasis = rawProfile.reputation.scoreBasis;
    }
    if (Number.isInteger(rawProfile.reputation.sourceCount) && rawProfile.reputation.sourceCount >= 0 && rawProfile.reputation.sourceCount <= 25) {
      out.sourceCount = rawProfile.reputation.sourceCount;
    }
    if (Array.isArray(rawProfile.reputation.breakdown)) {
      const bd = rawProfile.reputation.breakdown
        .filter(item => isObject(item) && shortToken(item.source) && Number.isFinite(item.score) && item.score >= 0 && item.score <= 100 && ratingLevels.has(item.level))
        .slice(0, 25)
        .map(item => ({ source: item.source, score: Math.round(item.score), level: item.level }));
      if (bd.length) out.breakdown = bd;
    }
  }
  if (isObject(rawProfile.advisory) && aiLevels.has(rawProfile.advisory.aiSuitability)) {
    out.aiSuitability = rawProfile.advisory.aiSuitability;
  }
  if (isObject(rawProfile.signals)) {
    const merged = [];
    for (const [listKey, kind] of [['hardMalicious', 'malicious'], ['traits', 'trait']]) {
      const list = Array.isArray(rawProfile.signals[listKey]) ? rawProfile.signals[listKey] : [];
      for (const item of list) {
        if (!isObject(item) || !shortToken(item.category)) continue;
        const srcs = Array.isArray(item.sources) ? item.sources.filter(shortToken).slice(0, 15) : [];
        merged.push({ category: item.category, kind, sources: srcs });
        if (merged.length >= 25) break;
      }
      if (merged.length >= 25) break;
    }
    if (merged.length) out.signals = merged;
  }
  if (isObject(rawProfile.indicatorSummary)) {
    const indOut = {};
    for (const k of ['vtMalicious', 'vtSuspicious', 'otxPulses', 'abuseReports']) {
      const v = rawProfile.indicatorSummary[k];
      if (Number.isInteger(v) && v >= 0 && v <= 1_000_000) indOut[k] = v;
    }
    if (Object.keys(indOut).length) out.indicators = indOut;
  }
  if (Array.isArray(rawProfile.byChannel)) {
    const bcOut = [];
    for (const item of rawProfile.byChannel) {
      if (!isObject(item) || !shortToken(item.source) || !shortToken(item.channel) || !shortToken(item.state)) continue;
      const row = { source: item.source, channel: item.channel, state: item.state };
      const cc = country(item.country);
      if (cc) row.country = cc;
      const regC = country(item.regCountry);
      if (regC) row.regCountry = regC;
      if (safeText(item.type) && item.type.length <= 32) row.type = item.type.trim();
      if (safeText(item.score) && item.score.length <= 32) row.score = item.score.trim();
      if (Array.isArray(item.flags)) {
        const fl = item.flags.filter(shortToken).slice(0, 8);
        if (fl.length) row.flags = fl;
      }
      bcOut.push(row);
      if (bcOut.length >= 20) break;
    }
    if (bcOut.length) out.byChannel = bcOut;
  }
  if (isObject(rawProfile.channelStates)) {
    const statesOut = {};
    let count = 0;
    for (const [k, v] of Object.entries(rawProfile.channelStates)) {
      if (v === 'not_sampled') continue;
      if (shortToken(k) && shortToken(v)) {
        statesOut[k] = v;
        if (++count >= 25) break;
      }
    }
    if (count) out.channelStates = statesOut;
  }
  if (Array.isArray(rawProfile.quotaFallback)) {
    const qfOut = [];
    for (const item of rawProfile.quotaFallback) {
      if (!isObject(item) || !shortToken(item.source) ||
        (item.mode !== 'fresh_cache' && item.mode !== 'stale_cache') ||
        !shortToken(item.reason)) continue;
      const row = { source: item.source, mode: item.mode, reason: item.reason };
      if (timestamp(item.observedAt)) row.observedAt = item.observedAt;
      qfOut.push(row);
      if (qfOut.length >= 20) break;
    }
    if (qfOut.length) out.quotaFallback = qfOut;
  }
  if (timestamp(rawProfile.intelExpiresAt)) out.intelExpiresAt = rawProfile.intelExpiresAt;
  if (timestamp(rawProfile.eipExpiresAt)) out.eipExpiresAt = rawProfile.eipExpiresAt;
  return Object.keys(out).length ? out : null;
}

// This projection is shared by the naming script and the production adapter.
export function readQuality(node, now, expectedPath) {
  const raw = isObject(node._pw) ? node._pw : {};
  const legacy = raw.schemaVersion === undefined;
  const supported = legacy || raw.schemaVersion === 1;
  const hasWindow = timestamp(raw.checkedAt) && timestamp(raw.expiresAt) &&
    Date.parse(raw.checkedAt) < Date.parse(raw.expiresAt) && Date.parse(raw.checkedAt) <= now;
  const expired = hasWindow && Date.parse(raw.expiresAt) <= now;
  const hasProvenance = token(raw.provider) && (raw.path === 'direct' || raw.path === 'chain') &&
    typeof raw.pathId === 'string' && /^[a-f0-9]{64}$/.test(raw.pathId);
  const pathMatches = expectedPath === undefined || (expectedPath?.id === raw.pathId && expectedPath?.kind === raw.path);
  const fresh = supported && raw.status === 'ok' && hasWindow && !expired && (legacy || (hasProvenance && pathMatches));
  let status = 'unknown';
  if (fresh) status = 'ok';
  else if (supported && raw.status === 'ok' && expired) status = 'expired';
  else if (supported && raw.status !== 'ok' && states.has(raw.status)) status = raw.status;
  const measured = fresh && isObject(raw.attributes) ? raw.attributes : {};
  const attributes = {
    country: country(measured.country),
    ipType: ipTypes.has(measured.ipType) ? measured.ipType : 'unknown',
    riskScore: (legacy || token(raw.riskModel)) && Number.isFinite(measured.riskScore) &&
      measured.riskScore >= 0 && measured.riskScore <= 100 ? measured.riskScore : null,
  };
  if (fresh && !legacy && token(raw.riskModel) && (attributes.riskScore !== null || raw.iplens?.grade)) attributes.riskModel = raw.riskModel;
  for (const field of ['native', 'dualIsp']) {
    if (triStates.has(measured[field])) attributes[field] = measured[field];
  }
  if (fresh && !legacy) {
    for (const field of ['region', 'isp']) {
      if (safeText(measured[field])) attributes[field] = measured[field];
    }
    if (Number.isInteger(measured.asn) && measured.asn > 0 && measured.asn <= 4294967295) attributes.asn = measured.asn;
    const gradeVal = raw.iplens?.grade ?? measured.grade;
    if (grades.has(gradeVal)) attributes.grade = gradeVal;
    const qp = projectQualityProfile(raw.iplens?.profile ?? measured.qualityProfile);
    if (qp) attributes.qualityProfile = qp;
    if (typeof measured.vendor === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._ -]{0,31}$/.test(measured.vendor.trim())) {
      attributes.vendor = measured.vendor.trim();
    }
  }
  if (supported) {
    const declarations = legacy ? raw.attributes : raw.declared;
    if (typeof declarations?.lineType === 'string' && /^[a-zA-Z0-9\u4e00-\u9fa5._-]{1,32}$/.test(declarations.lineType)) {
      attributes.lineType = declarations.lineType;
    }
    if (!legacy && country(declarations?.country)) attributes.declaredCountry = declarations.country;
    if (!legacy && isObject(declarations?.nodeform)) {
      const nf = declarations.nodeform;
      const multiplier = /^(\d+(?:\.\d+)?)x$/i.exec(nf.multiplier);
      if (multiplier && Number.isFinite(Number(multiplier[1]))) attributes.multiplier = Number(multiplier[1]);
      const combinedRoutes = [
        ...(Array.isArray(nf.routeTags) ? nf.routeTags : []),
        ...(Array.isArray(nf.customTags) ? nf.customTags : []),
      ].filter(value => typeof value === 'string' && /^[a-zA-Z0-9\u4e00-\u9fa5._-]{1,32}$/.test(value));
      if (combinedRoutes.length > 0 && combinedRoutes.length <= 16) {
        attributes.routes = [...new Set(combinedRoutes)];
      }
    }
  }
  if (Array.isArray(measured.riskFlags) && measured.riskFlags.length <= 50 &&
      measured.riskFlags.every(value => typeof value === 'string' && /^[a-z\d_-]{1,32}$/i.test(value))) {
    attributes.riskFlags = measured.riskFlags;
  }
  if (supported && raw.display?.regionOrigin) {
    const measuredRegion = raw.display.regionOrigin !== 'declared';
    const code = measuredRegion && !fresh ? attributes.declaredCountry : country(raw.display.regionCode);
    attributes.regionCode = code === 'UK' ? 'GB' : code ?? null;
    if (code && ['declared', 'measured-consensus', 'measured-fallback', 'history'].includes(raw.display.regionOrigin)) {
      attributes.regionOrigin = measuredRegion && !fresh ? 'declared' : raw.display.regionOrigin;
    }
  }
  const detection = { status };
  if (raw.simulated === true) detection.simulated = true;
  if (status === 'failed') {
    const reasons = ['timeout', 'connect', 'tls', 'dns', 'http', 'invalid_response', 'probe_failed', 'deferred'];
    for (const key of ['errorReason', 'ipv4Error', 'ipv6Error']) {
      if (reasons.includes(raw[key])) detection[key] = raw[key];
    }
  }
  if (supported && !legacy) {
    if (token(raw.provider)) detection.provider = raw.provider;
    if (hasProvenance) detection.path = raw.path;
    if (hasWindow) Object.assign(detection, { checkedAt: raw.checkedAt, expiresAt: raw.expiresAt });
  }
  return { attributes, detection, fresh, supported, strict: !legacy && supported && fresh && raw.simulated === false && isObject(raw.attributes), accepted: raw.accepted };
}
