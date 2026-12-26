export const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

const LEADING_GRADE_DOT_RE = /^(?:[🟢🔵🟠🔴⚪]|🛡\uFE0F?)\s*/u;
const LEADING_GRADE_DOT_CAPTURE_RE = /^([🟢🔵🟠🔴⚪]|🛡\uFE0F?)(\s*)/u;
const LEADING_FLAG_PAIR_RE = /^([\u{1F1E6}-\u{1F1FF}]{2})(\s*)/u;
const GRADE_DOT_META = Object.freeze({
  '🟢': { cls: 'clean', label: '纯净' },
  '🔵': { cls: 'moderate', label: '正常' },
  '🟠': { cls: 'elevated', label: '存疑' },
  '🔴': { cls: 'high-risk', label: '高风险' },
  '⚪': { cls: 'unknown', label: '未评分' },
  '🛡': { cls: 'exempt', label: '免测保护', shield: true },
  '🛡️': { cls: 'exempt', label: '免测保护', shield: true },
});
const GRADE_KEY_META = Object.freeze({
  clean: { cls: 'clean', label: '纯净' },
  moderate: { cls: 'moderate', label: '正常' },
  elevated: { cls: 'elevated', label: '存疑' },
  high_risk: { cls: 'high-risk', label: '高风险' },
  'high-risk': { cls: 'high-risk', label: '高风险' },
  unknown: { cls: 'unknown', label: '未评分' },
  exempt: { cls: 'exempt', label: '免测保护', shield: true },
});
const FLAG_PAIR_RE = /[\u{1F1E6}-\u{1F1FF}]{2}/gu;

// Compact zero-CDN inline SVG country flags (18x13 viewBox) so Windows Chrome/Edge renders crisp
// color flags instead of Microsoft's raw "TW"/"US"/"HK" two-letter Regional Indicator text.
const SVG_FLAGS = Object.freeze({
  HK: '<rect width="18" height="13" fill="#DE2910"/><g transform="translate(9 6.5)" fill="#fff"><circle r="1.4"/><ellipse cx="0" cy="-2.7" rx="0.9" ry="1.6"/><ellipse cx="2.6" cy="-0.8" rx="0.9" ry="1.6" transform="rotate(72 2.6 -0.8)"/><ellipse cx="1.6" cy="2.2" rx="0.9" ry="1.6" transform="rotate(144 1.6 2.2)"/><ellipse cx="-1.6" cy="2.2" rx="0.9" ry="1.6" transform="rotate(216 -1.6 2.2)"/><ellipse cx="-2.6" cy="-0.8" rx="0.9" ry="1.6" transform="rotate(288 -2.6 -0.8)"/></g>',
  TW: '<rect width="18" height="13" fill="#FE0000"/><rect width="9" height="6.8" fill="#000095"/><circle cx="4.5" cy="3.4" r="1.8" fill="#fff"/>',
  JP: '<rect width="18" height="13" fill="#fff"/><circle cx="9" cy="6.5" r="3.6" fill="#BC002D"/>',
  SG: '<rect width="18" height="6.5" fill="#EF3340"/><rect y="6.5" width="18" height="6.5" fill="#fff"/><circle cx="4.4" cy="3.25" r="2.1" fill="#fff"/><circle cx="5.2" cy="3.25" r="1.75" fill="#EF3340"/><circle cx="6.2" cy="2.5" r="0.45" fill="#fff"/><circle cx="7.4" cy="3.25" r="0.45" fill="#fff"/><circle cx="6.2" cy="4.0" r="0.45" fill="#fff"/>',
  US: '<rect width="18" height="13" fill="#fff"/><path d="M0 0h18v1H0zm0 2h18v1H0zm0 2h18v1H0zm0 2h18v1H0zm0 2h18v1H0zm0 2h18v1H0zm0 2h18v1H0z" fill="#B22234"/><rect width="8.5" height="7" fill="#3C3B6E"/><path d="M1.6 1.5h1v1h-1zm2.2 0h1v1h-1zm2.2 0h1v1h-1zM2.7 3.2h1v1h-1zm2.2 0h1v1h-1zM1.6 4.9h1v1h-1zm2.2 0h1v1h-1zm2.2 0h1v1h-1z" fill="#fff"/>',
  KR: '<rect width="18" height="13" fill="#fff"/><path d="M9 3.3a3.2 3.2 0 0 1 0 6.4 1.6 1.6 0 0 1 0-3.2 1.6 1.6 0 0 0 0-3.2z" fill="#CD2E3A"/><path d="M9 9.7a3.2 3.2 0 0 1 0-6.4 1.6 1.6 0 0 1 0 3.2 1.6 1.6 0 0 0 0 3.2z" fill="#0047A0"/><path d="M2.2 3.6 4.3 1.7m-1.5 2.6 2.1-1.9m8.8-.7 2.1 1.9m-2.7-1.2 2.1 1.9M2.2 9.4l2.1 1.9m8.8 0 2.1-1.9" stroke="#111" stroke-width="0.9"/>',
  GB: '<rect width="18" height="13" fill="#012169"/><path d="M0 0l18 13M18 0L0 13" stroke="#fff" stroke-width="2.4"/><path d="M0 0l18 13M18 0L0 13" stroke="#C8102E" stroke-width="1.1"/><path d="M9 0v13M0 6.5h18" stroke="#fff" stroke-width="3.6"/><path d="M9 0v13M0 6.5h18" stroke="#C8102E" stroke-width="2"/>',
  DE: '<rect width="18" height="4.33" fill="#111"/><rect y="4.33" width="18" height="4.34" fill="#DD0000"/><rect y="8.67" width="18" height="4.33" fill="#FFCE00"/>',
  FR: '<rect width="6" height="13" fill="#002395"/><rect x="6" width="6" height="13" fill="#fff"/><rect x="12" width="6" height="13" fill="#ED2939"/>',
  NL: '<rect width="18" height="4.33" fill="#AE1C28"/><rect y="4.33" width="18" height="4.34" fill="#fff"/><rect y="8.67" width="18" height="4.33" fill="#21468B"/>',
  CA: '<rect width="4.5" height="13" fill="#FF0000"/><rect x="4.5" width="9" height="13" fill="#fff"/><rect x="13.5" width="4.5" height="13" fill="#FF0000"/><path d="M9 2.6 9.8 5l1.6-.6-.6 1.8 1.2.8-1.8.8.2 1.2-1.1-.4v1.8h-.6V8.6l-1.1.4.2-1.2-1.8-.8 1.2-.8-.6-1.8L8.2 5Z" fill="#FF0000"/>',
  AU: '<rect width="18" height="13" fill="#00008B"/><path d="M0 0l9 6.5M9 0L0 6.5" stroke="#fff" stroke-width="1.3"/><path d="M4.5 0v6.5M0 3.25h9" stroke="#fff" stroke-width="2"/><path d="M4.5 0v6.5M0 3.25h9" stroke="#FF0000" stroke-width="1"/><circle cx="4.5" cy="9.8" r="1.2" fill="#fff"/><circle cx="13.8" cy="3.5" r="0.8" fill="#fff"/><circle cx="15.2" cy="6.2" r="0.7" fill="#fff"/><circle cx="13.5" cy="9.5" r="0.9" fill="#fff"/><circle cx="11.8" cy="6.6" r="0.7" fill="#fff"/>',
  CN: '<rect width="18" height="13" fill="#DE2910"/><polygon points="3.5,2 4.1,3.9 5.9,3.9 4.4,5 5,6.8 3.5,5.7 2,6.8 2.6,5 1.1,3.9 2.9,3.9" fill="#FFDE00"/><circle cx="7.2" cy="2" r="0.6" fill="#FFDE00"/><circle cx="8.2" cy="3.4" r="0.6" fill="#FFDE00"/><circle cx="8.2" cy="5.2" r="0.6" fill="#FFDE00"/><circle cx="7.2" cy="6.6" r="0.6" fill="#FFDE00"/>',
  MO: '<rect width="18" height="13" fill="#00785E"/><ellipse cx="9" cy="7.3" rx="2.6" ry="1.8" fill="#fff"/><circle cx="9" cy="3.2" r="0.75" fill="#FFDE00"/><circle cx="6.8" cy="4.2" r="0.55" fill="#FFDE00"/><circle cx="11.2" cy="4.2" r="0.55" fill="#FFDE00"/>',
  EU: '<rect width="18" height="13" fill="#003399"/><g fill="#FFCC00"><circle cx="9" cy="2.6" r="0.7"/><circle cx="11.8" cy="3.6" r="0.7"/><circle cx="12.9" cy="6.5" r="0.7"/><circle cx="11.8" cy="9.4" r="0.7"/><circle cx="9" cy="10.4" r="0.7"/><circle cx="6.2" cy="9.4" r="0.7"/><circle cx="5.1" cy="6.5" r="0.7"/><circle cx="6.2" cy="3.6" r="0.7"/></g>',
  RU: '<rect width="18" height="4.33" fill="#fff"/><rect y="4.33" width="18" height="4.34" fill="#0039A6"/><rect y="8.67" width="18" height="4.33" fill="#D52B1E"/>',
  IN: '<rect width="18" height="4.33" fill="#FF9933"/><rect y="4.33" width="18" height="4.34" fill="#fff"/><rect y="8.67" width="18" height="4.33" fill="#138808"/><circle cx="9" cy="6.5" r="1.4" fill="none" stroke="#000080" stroke-width="0.7"/>',
  TH: '<rect width="18" height="2.2" fill="#A51931"/><rect y="2.2" width="18" height="2.2" fill="#fff"/><rect y="4.4" width="18" height="4.2" fill="#2D2A4A"/><rect y="8.6" width="18" height="2.2" fill="#fff"/><rect y="10.8" width="18" height="2.2" fill="#A51931"/>',
  VN: '<rect width="18" height="13" fill="#DA251D"/><polygon points="9,2.8 10,5.6 13,5.6 10.6,7.3 11.5,10.2 9,8.4 6.5,10.2 7.4,7.3 5,5.6 8,5.6" fill="#FFFF00"/>',
  MY: '<rect width="18" height="13" fill="#fff"/><path d="M0 0h18v1.3H0zm0 2.6h18v1.3H0zm0 2.6h18v1.3H0zm0 2.6h18v1.3H0zm0 2.6h18v1.3H0z" fill="#CC0001"/><rect width="9" height="7" fill="#010066"/><circle cx="4.2" cy="3.5" r="2" fill="#FFCC00"/><circle cx="4.9" cy="3.5" r="1.65" fill="#010066"/>',
  PH: '<rect width="18" height="6.5" fill="#0038A8"/><rect y="6.5" width="18" height="6.5" fill="#CE1126"/><polygon points="0,0 7.5,6.5 0,13" fill="#fff"/><circle cx="2.7" cy="6.5" r="1.4" fill="#FCD116"/>',
  ID: '<rect width="18" height="6.5" fill="#CE1126"/><rect y="6.5" width="18" height="6.5" fill="#fff"/>',
  TR: '<rect width="18" height="13" fill="#E30A17"/><circle cx="7.5" cy="6.5" r="3" fill="#fff"/><circle cx="8.4" cy="6.5" r="2.4" fill="#E30A17"/><circle cx="11.2" cy="6.5" r="1" fill="#fff"/>',
  BR: '<rect width="18" height="13" fill="#009C3B"/><polygon points="9,1.8 16,6.5 9,11.2 2,6.5" fill="#FFDF00"/><circle cx="9" cy="6.5" r="2.3" fill="#002776"/>',
  AR: '<rect width="18" height="4.33" fill="#74ACDF"/><rect y="4.33" width="18" height="4.34" fill="#fff"/><rect y="8.67" width="18" height="4.33" fill="#74ACDF"/><circle cx="9" cy="6.5" r="1.4" fill="#F6B40E"/>',
  CH: '<rect width="18" height="13" fill="#D52B1E"/><path d="M9 3v7M5.5 6.5h7" stroke="#fff" stroke-width="2.4"/>',
  SE: '<rect width="18" height="13" fill="#006AA7"/><path d="M6.2 0v13M0 6.5h18" stroke="#FECC00" stroke-width="2.4"/>',
  IE: '<rect width="6" height="13" fill="#169B62"/><rect x="6" width="6" height="13" fill="#fff"/><rect x="12" width="6" height="13" fill="#FF883E"/>',
  IT: '<rect width="6" height="13" fill="#009246"/><rect x="6" width="6" height="13" fill="#fff"/><rect x="12" width="6" height="13" fill="#CE2B37"/>',
  ES: '<rect width="18" height="3.2" fill="#AA151B"/><rect y="3.2" width="18" height="6.6" fill="#F1BF00"/><rect y="9.8" width="18" height="3.2" fill="#AA151B"/>',
  PL: '<rect width="18" height="6.5" fill="#fff"/><rect y="6.5" width="18" height="6.5" fill="#DC143C"/>',
  FI: '<rect width="18" height="13" fill="#fff"/><path d="M6.2 0v13M0 6.5h18" stroke="#003580" stroke-width="2.6"/>',
  NO: '<rect width="18" height="13" fill="#BA0C2F"/><path d="M6.2 0v13M0 6.5h18" stroke="#fff" stroke-width="3.2"/><path d="M6.2 0v13M0 6.5h18" stroke="#00205B" stroke-width="1.6"/>',
  UA: '<rect width="18" height="6.5" fill="#005BBB"/><rect y="6.5" width="18" height="6.5" fill="#FFD500"/>',
  AE: '<rect width="4.8" height="13" fill="#FF0000"/><rect x="4.8" width="13.2" height="4.33" fill="#00732F"/><rect x="4.8" y="4.33" width="13.2" height="4.34" fill="#fff"/><rect x="4.8" y="8.67" width="13.2" height="4.33" fill="#111"/>',
  NZ: '<rect width="18" height="13" fill="#00247D"/><path d="M4.5 0v6.5M0 3.25h9" stroke="#fff" stroke-width="1.8"/><path d="M4.5 0v6.5M0 3.25h9" stroke="#CC142B" stroke-width="0.9"/><circle cx="13.8" cy="3.5" r="0.85" fill="#CC142B"/><circle cx="15.2" cy="6.2" r="0.8" fill="#CC142B"/><circle cx="13.5" cy="9.5" r="0.9" fill="#CC142B"/><circle cx="11.8" cy="6.6" r="0.75" fill="#CC142B"/>',
  MX: '<rect width="6" height="13" fill="#006847"/><rect x="6" width="6" height="13" fill="#fff"/><rect x="12" width="6" height="13" fill="#CE1126"/><circle cx="9" cy="6.5" r="1.4" fill="#8B5A2B"/>',
  CL: '<rect width="18" height="6.5" fill="#fff"/><rect y="6.5" width="18" height="6.5" fill="#D52B1E"/><rect width="6.5" height="6.5" fill="#0039A6"/><circle cx="3.25" cy="3.25" r="1.2" fill="#fff"/>',
  ZA: '<rect width="18" height="6.5" fill="#E03C31"/><rect y="6.5" width="18" height="6.5" fill="#001489"/><path d="M0 0l7 6.5L0 13M7 6.5h11" stroke="#007749" stroke-width="2.8" fill="none"/>',
});

function flagPairToCode(pair) {
  const pts = [...pair].map(ch => ch.codePointAt(0) - 0x1F1E6 + 65);
  return pts.length === 2 ? String.fromCharCode(pts[0], pts[1]) : '';
}

export function stripLeadingGradeDot(name) {
  return String(name ?? '').replace(LEADING_GRADE_DOT_RE, '');
}

function renderFlagTokenHtml(pair, trailingSpace = '') {
  const code = flagPairToCode(pair);
  const svgBody = SVG_FLAGS[code];
  const spaceSr = trailingSpace ? `<span class="pf-flag-sr">${trailingSpace}</span>` : '';
  if (svgBody) {
    return `<span class="pf-flag" role="img" aria-label="${code}" title="${code}"><span class="pf-flag-sr">${pair}</span><svg viewBox="0 0 18 13" aria-hidden="true">${svgBody}</svg></span>${spaceSr}`;
  }
  return code ? `<span class="pf-flag-code" aria-label="${code}"><span class="pf-flag-sr">${pair}</span><span aria-hidden="true">${code}</span></span>${spaceSr}` : esc(pair + trailingSpace);
}

/**
 * Render a node/resource display name safely into HTML using a unified flex alignment component (.pf-name):
 * - Deduplicates leading grade dot / shield against an optional explicit `gradeKey` from node IP quality.
 * - Replaces Unicode flag emoji pairs with crisp zero-CDN inline SVG color flags (fixes Windows Chrome/Edge
 *   rendering flags as raw "TW"/"US"/"HK" letters) while keeping screen-reader/copy text out of flex flow.
 * - Locks leading [grade dot] + [flag] to the vertical centerline of Line 1 via `.pf-name-lead` so multi-line
 *   wrapping, headings, tables, and monospace previews align pixel-perfectly across all browsers and font sizes.
 */
export function renderDisplayNameHtml(name, { stripDot = false, gradeKey = '', fallbackIcon = '' } = {}) {
  const full = String(name ?? '');
  let dotHtml = '';
  let rest = full;
  const dotMatch = LEADING_GRADE_DOT_CAPTURE_RE.exec(full);
  const dotRaw = dotMatch ? dotMatch[1] : '';
  const dotSep = dotMatch ? (dotMatch[2] || '') : '';
  if (dotMatch) rest = full.slice(dotMatch[0].length);

  if (!stripDot) {
    const keyMeta = gradeKey && Object.hasOwn(GRADE_KEY_META, gradeKey) ? GRADE_KEY_META[gradeKey] : null;
    const rawMeta = dotRaw ? (GRADE_DOT_META[dotRaw] || GRADE_DOT_META[dotRaw.replace(/\uFE0F/g, '')]) : null;
    const meta = keyMeta || rawMeta;
    const srHtml = (!keyMeta && dotRaw) ? `<span class="pf-flag-sr">${dotRaw}</span>` : '';
    const dotSpaceSr = (!keyMeta && dotRaw && dotSep) ? `<span class="pf-flag-sr">${dotSep}</span>` : '';
    if (meta?.shield) {
      dotHtml = `<span class="pf-lead-slot"><span class="pf-grade-shield" role="img" aria-label="${meta.label}" title="${meta.label}">${srHtml}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons.shield}</svg></span></span>${dotSpaceSr}`;
    } else if (meta) {
      dotHtml = `<span class="pf-lead-slot"><span class="pf-grade-dot grade-${meta.cls}" role="img" aria-label="${meta.label}" title="${meta.label}">${srHtml}</span></span>${dotSpaceSr}`;
    } else if (fallbackIcon) {
      dotHtml = `<span class="pf-lead-slot"><span class="pf-lead-icon" aria-hidden="true">${icon(fallbackIcon)}</span></span>`;
    }
  }

  let leadFlagHtml = '';
  const leadFlagMatch = LEADING_FLAG_PAIR_RE.exec(rest);
  if (leadFlagMatch) {
    leadFlagHtml = renderFlagTokenHtml(leadFlagMatch[1], leadFlagMatch[2] || '');
    rest = rest.slice(leadFlagMatch[0].length);
  }

  const bodyHtml = esc(rest).replace(FLAG_PAIR_RE, pair => renderFlagTokenHtml(pair));
  const leadHtml = dotHtml + leadFlagHtml;
  if (!leadHtml) return bodyHtml;
  return `<span class="pf-name"><span class="pf-name-lead">${leadHtml}</span><span class="pf-name-text">${bodyHtml}</span></span>`;
}

export const button = (label, action, id = '', css = '', disabled = false, extra = '') =>
  `<button type="button" data-act="${action}" data-id="${esc(id)}" class="${css}" ${disabled ? 'disabled' : ''}${extra ? ' ' + extra : ''}>${esc(label)}</button>`;

export const iconButton = (svgKind, label, action, id = '', css = '', disabled = false, extra = '') =>
  `<button type="button" data-act="${action}" data-id="${esc(id)}" class="${css}" aria-label="${esc(label)}" title="${esc(label)}" ${disabled ? 'disabled' : ''}${extra ? ' ' + extra : ''}>${icon(svgKind)}</button>`;

export const input = (field, value, label, extra = '') =>
  `<input class="full" data-field="${field}" value="${esc(value)}" placeholder="${esc(label)}" aria-label="${esc(label)}"${extra ? ' ' + extra : ''}>`;

export const textarea = (field, value, label, className = '') =>
  `<textarea class="full ${className}" data-field="${field}" aria-label="${esc(label)}">${esc(value)}</textarea>`;

export const select = (field, value, label, options, extra = '') =>
  `<select data-field="${field}" aria-label="${esc(label)}"${extra ? ' ' + extra : ''}>${options.map(([key, text]) =>
    `<option value="${esc(key)}" ${key === value ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>`;

export const field = (label, content) => `<div class="field"><span>${esc(label)}</span><span>${content}</span></div>`;

export const propRow = (labelHtml, valueHtml, forId = '') =>
  `${forId ? `<label class="prop-label" for="${esc(forId)}">${labelHtml}</label>` : `<span class="prop-label">${labelHtml}</span>`}<div class="prop-value">${valueHtml}</div>`;

export const title = (name, detail) =>
  `<div class="grow"><h2>${renderDisplayNameHtml(name)}</h2>${detail ? `<div class="small mt1">${esc(detail)}</div>` : ''}</div>`;

export const section = (name, content) => `<div class="section"><h3>${esc(name)}</h3>${content}</div>`;

export const card = (heading, body, actions = '', extraClass = '') =>
  `<section class="card ${extraClass}"><div class="card-head"><h3>${heading}</h3>${actions ? `<div class="row wrap">${actions}</div>` : ''}</div>${body}</section>`;

export const fileInput = (action, label, accept) =>
  `<label class="file-label"><span>${esc(label)}</span><input type="file" data-file="${action}" class="workspace-file" accept="${accept}"></label>`;

/**
 * Unified custom linear SVG icon library (16px/20px, 1.65px stroke, MIT/original inline vectors).
 * No emoji or mixed Unicode symbols are used as functional icons.
 */
const icons = {
  // Original ProxyFlow geometric brand mark: two routing endpoints bridged through an orchestration flow.
  logo: '<circle cx="6.5" cy="6.5" r="2.75"/><circle cx="17.5" cy="17.5" r="2.75"/><path d="M9.25 6.5h4.25a4 4 0 0 1 4 4v4.25"/><path d="M6.5 9.25v4.25a4 4 0 0 0 4 4h4.25"/><circle cx="17.5" cy="6.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="6.5" cy="17.5" r="1.4" fill="currentColor" stroke="none"/>',
  matrix: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  nodes: '<circle cx="12" cy="5.5" r="2.5"/><circle cx="5.5" cy="17.5" r="2.5"/><circle cx="18.5" cy="17.5" r="2.5"/><path d="M10.7 7.7 6.8 15.3M13.3 7.7l3.9 7.6M8 17.5h8"/>',
  groups: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><rect x="3" y="11" width="18" height="5" rx="1.5"/><path d="M3 19.5h18"/>',
  template: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  issues: '<path d="M12 3 2.8 19a1.2 1.2 0 0 0 1 1.8h16.4a1.2 1.2 0 0 0 1-1.8L12 3Z"/><path d="M12 9.5v4.5"/><circle cx="12" cy="17" r=".9" fill="currentColor" stroke="none"/>',
  output: '<path d="M12 4v11m0 0-4-4m4 4 4-4"/><path d="M4 17.5v1.5a1.5 1.5 0 0 0 1.5 1.5h13a1.5 1.5 0 0 0 1.5-1.5v-1.5"/>',
  upload: '<path d="M12 15V4m0 0-4 4m4-4 4 4"/><path d="M4 17.5v1.5a1.5 1.5 0 0 0 1.5 1.5h13a1.5 1.5 0 0 0 1.5-1.5v-1.5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  group: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><rect x="3" y="11" width="18" height="5" rx="1.5"/><path d="M3 19.5h18"/>',
  node: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M7.5 9.5h9M7.5 14.5h4.5"/><circle cx="16.5" cy="14.5" r=".9" fill="currentColor" stroke="none"/>',
  line: '<path d="M10 13a4 4 0 0 0 5.7.3l2.8-2.8a4 4 0 0 0-5.7-5.7l-1.5 1.5M14 11a4 4 0 0 0-5.7-.3L5.5 13.5a4 4 0 0 0 5.7 5.7l1.5-1.5"/>',
  builtin: '<path d="M4 12h15m-5-5 5 5-5 5"/><path d="M4 5v14"/>',
  source: '<ellipse cx="12" cy="6.5" rx="7.5" ry="2.8"/><path d="M4.5 6.5v11c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8v-11"/><path d="M4.5 12c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8"/>',
  reference: '<path d="M4 12h16M15 7l5 5-5 5"/>',
  history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6L3.5 8.5"/><path d="M3.5 4v4.5H8"/><path d="M12 7.5V12l3 2"/>',
  undo: '<path d="M9 7 4 12l5 5"/><path d="M4 12h11a5 5 0 0 1 0 10h-2"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.3 2.3 4.8-4.8"/>',
  up: '<path d="m7 14 5-5 5 5"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  close: '<path d="M6 6 18 18M18 6 6 18"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>',
  themeAuto: '<circle cx="12" cy="12" r="8"/><path d="M12 4v16a8 8 0 0 0 0-16Z" fill="currentColor" stroke="none"/>',
  refresh: '<path d="M20 11a8 8 0 1 0 2 5.3"/><path d="M20 4v7h-7"/>',
  shield: '<path d="M12 3 4.5 6.2v5.3c0 4.6 3.2 8.5 7.5 9.8 4.3-1.3 7.5-5.2 7.5-9.8V6.2L12 3Z"/><path d="m9.2 12 2 2 3.8-4"/>',
};

export const icon = (kind, extraClass = '') =>
  `<svg class="resource-icon${extraClass ? ' ' + extraClass : ''}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${icons[kind] ?? icons.node}</svg>`;

export const entityMark = ({ kind, name }) =>
  `<span class="entity-mark">${icon(kind)}<span class="name">${renderDisplayNameHtml(name)}</span></span>`;
