// Unified Data-First Pipeline: NodeForm Parse -> IPLens Measure/Verdict -> NodeForm Render (ONCE!)
// Never renames twice, never requires IPLens to regex-parse display names, and works with any preset.
import { combinedRiskDefaults, parseGeoMode } from '../iplens/schema.mjs';
import { runIPLens } from '../iplens/engine.mjs';
import { runNodeForm } from '../nodeform/engine.mjs';

function isTruthy(val, fallback = true) {
  if (val === undefined || val === null || val === '') return fallback;
  if (val === true || val === 1) return true;
  if (val === false || val === 0) return false;
  return ['1', 'true', 'yes', 'on', '是'].includes(String(val).trim().toLowerCase());
}

export async function runPipeline(proxies = [], runtime = {}) {
  const args = (runtime.args && typeof runtime.args === 'object') ? { ...runtime.args } : {};
  // The combined workflow keeps observations for review. Standalone NodeForm still supports removal.
  delete args['排除'];
  args.excludeKeywords = '';
  args.admissionMode = 'mark';
  // Preserve explicit native risk policies. New workflows let ProxyFlow decide.
  const ipArgs = combinedRiskDefaults(args);
  const enableNodeForm = isTruthy(args.enableNodeForm ?? args['启用NodeForm'], true);
  const enableIPLens = isTruthy(args.enableIPLens ?? args['启用IPLens'], true);

  let current = Array.isArray(proxies) ? proxies : [];
  let nodeformResult = null;
  let iplensResult = null;

  if (enableNodeForm && enableIPLens) {
    // Stage 1: Pure Parse (populates _pw.declared & _pw.display.originalName without renaming yet)
    const parsed = await runNodeForm(current, {
      args: { ...args, phase: 'parse-only', _allowExtraKeys: true },
      produce: runtime.produce,
      now: runtime.now,
    });
    current = parsed.proxies;

    // Stage 2: Exempt-First Gate -> Tiered Cache -> Smart Waterfall -> Structured _pw Verdict
    iplensResult = await runIPLens(current, {
      ...runtime,
      combined: true,
      args: { ...ipArgs, writeNameTags: false },
    });
    current = iplensResult.proxies;

    // Stage 3: Single Final Display Render + Deduplication + Reference Sync
    const geoMode = parseGeoMode(args.geoMode ?? args['地理模式']);
    const regionSource = geoMode === 'correct' ? args.regionSource ?? args['地区来源'] ?? 'measured-consensus' : 'declared';
    const finalNf = await runNodeForm(current, {
      args: { ...args, phase: 'full', regionSource, _allowExtraKeys: true },
      produce: runtime.produce,
      now: runtime.now,
    });
    current = finalNf.proxies;
    nodeformResult = {
      summary: {
        ...finalNf.summary,
        inputCount: parsed.summary.inputCount,
        excludedCount: parsed.summary.excludedCount,
      },
      diagnostics: [...parsed.diagnostics, ...finalNf.diagnostics],
    };
  } else if (enableNodeForm) {
    nodeformResult = await runNodeForm(current, {
      args: { ...args, _allowExtraKeys: true },
      produce: runtime.produce,
      now: runtime.now,
    });
    current = nodeformResult.proxies;
  } else if (enableIPLens) {
    iplensResult = await runIPLens(current, { ...runtime, combined: true, args: ipArgs });
    current = iplensResult.proxies;
  }

  return {
    proxies: current,
    nodeform: nodeformResult ? { summary: nodeformResult.summary, diagnostics: nodeformResult.diagnostics } : null,
    iplens: iplensResult ? { summary: iplensResult.summary } : null,
  };
}
