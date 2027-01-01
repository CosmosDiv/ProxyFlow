import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = fileURLToPath(new URL('../', import.meta.url));
const { version, license } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const release = process.argv.includes('--release');
if (release && !license) throw new Error('Confirm the project license before preparing a public release.');

const destination = join(root, 'dist');
const prefix = `ProxyFlow-${version}${release ? '' : '-candidate'}`;
const stage = await mkdtemp(join(destination, '.package-'));
const folder = join(stage, prefix);
const artifacts = ['dist/install.html', 'dist/ProxyFlow-Install.json', 'dist/ProxyFlow-Offline.pfpack', 'dist/policy.js', 'dist/entry.js', 'dist/editor.html', 'dist/THIRD-PARTY-NOTICES.txt',
  'dist/host-editor.js', 'dist/rename.js', 'dist/quality-reference.js',
  'dist/nodeform.js', 'dist/iplens.js', 'dist/proxyflow-pipeline.js', 'dist/release-manifest.json'];
const sources = [
  '.github/workflows/verify.yml', '.github/workflows/release.yml', '.gitignore',
  'README.md', 'PUBLISH.md', 'RELEASE-NOTES.md', 'NOTICE.md', 'package.json', 'package-lock.json',
  'src/install/index.html', 'src/install/initial.mjs', 'src/install/mini.yaml', 'src/install/mini.policy.json', 'src/install/YYDS-LICENSE.txt',
  'src/install/quick.html', 'src/install/quick.mjs', 'src/install/host.js',
  'scripts/check-install.mjs', 'scripts/check-quick-install.mjs',
  'examples/base.yaml', 'examples/native.yaml', 'examples/policy.json', 'examples/workbench-policy.json',
  'examples/standard-base.yaml', 'examples/standard-policy.json',
  'examples/practice-a.yaml', 'examples/practice-b.yaml', 'examples/practice-c.yaml',
  'examples/practice-quality.js', 'examples/quality-practice-policy.json',
  'schemas/policy.v1.schema.json', 'schemas/policy.v2.schema.json', 'schemas/snapshot.v1.schema.json',
  'scripts/build.mjs', 'scripts/check-browser.mjs', 'scripts/check-workbench.mjs', 'scripts/check-maturity.mjs', 'scripts/check-experience.mjs',
  'scripts/check-standard.mjs', 'scripts/check-reliability.mjs', 'scripts/check-capacity.mjs', 'scripts/check-ux-045c.mjs', 'scripts/check-lifecycle-046a.mjs', 'scripts/check-usage-046b.mjs', 'scripts/check-membership-046c.mjs', 'scripts/check-engine-studio.mjs', 'scripts/check-ux-051.mjs', 'scripts/bench-pipeline.mjs',
  'scripts/deploy-substore.mjs', 'scripts/generate-validator.mjs', 'scripts/package.mjs',
  'scripts/test-chain.mjs', 'scripts/test-front-empty-reject.mjs', 'scripts/test-integration.mjs', 'scripts/test-standardization.mjs', 'scripts/test-protocol-chain.mjs',
  'scripts/test-iplens-recovery.mjs', 'scripts/test-validation-kernel.mjs', 'scripts/verify-ci.sh', 'scripts/verify-raw-keys-045d.mjs',
  'src/compile.mjs', 'src/conditions.mjs', 'src/quality-filter.mjs', 'src/data.mjs', 'src/engine-operator.mjs', 'src/identity.mjs', 'src/mihomo.mjs', 'src/notify.mjs', 'src/outbounds.mjs', 'src/references.mjs', 'src/release.mjs',
  'src/selectors.mjs', 'src/sort.mjs', 'src/substore.mjs', 'src/upgrade.mjs', 'src/rollback.mjs', 'src/workbench.mjs', 'src/resources.mjs', 'src/resource-refs.mjs', 'src/snapshots.mjs',
  'src/standard.mjs', 'src/platform-overlay.mjs', 'src/portable-template.mjs',
  'src/quality.mjs', 'src/quality-path.mjs', 'src/quality-reference.mjs', 'src/rename.mjs',
  'src/nodeform/dictionaries.mjs', 'src/nodeform/schema.mjs', 'src/nodeform/parser.mjs', 'src/nodeform/formatter.mjs', 'src/nodeform/engine.mjs', 'src/nodeform/substore-entry.mjs',
  'src/iplens/secrets.mjs', 'src/iplens/contract.mjs', 'src/iplens/schema.mjs', 'src/iplens/parser.mjs', 'src/iplens/aggregate.mjs', 'src/iplens/policy.mjs', 'src/iplens/cache.mjs', 'src/iplens/adapters.mjs', 'src/iplens/api-check.mjs', 'src/iplens/engine.mjs', 'src/iplens/substore-entry.mjs',
  'src/run-progress.mjs', 'src/pipeline/index.mjs', 'src/pipeline/substore-entry.mjs',
  'src/editor/substore.mjs', 'src/editor/host.js', 'src/editor/editor.mjs', 'src/editor/engine-studio.mjs', 'src/editor/ops-center.mjs', 'src/editor/index.html', 'src/editor/migrate.mjs', 'src/editor/rebind.mjs', 'src/editor/style.css',
  'src/editor/actions.mjs', 'src/editor/draw.mjs', 'src/editor/filter.mjs', 'src/editor/persistence.mjs', 'src/editor/workspace-backup.mjs', 'src/editor/project.mjs',
  'src/editor/changes.mjs', 'src/editor/feedback.mjs', 'src/editor/history.mjs', 'src/editor/local-state.mjs', 'src/editor/output.mjs', 'src/editor/standard-import.mjs', 'src/editor/template-review.mjs', 'src/editor/terms.mjs', 'src/editor/usage.mjs',
  'test/audit-021.test.mjs', 'test/core.test.mjs', 'test/empty-group-contract.test.mjs', 'test/experience.test.mjs', 'test/history-and-ui-045c.test.mjs', 'test/maturity.test.mjs', 'test/quality.test.mjs',
  'test/substore.test.mjs', 'test/workbench.test.mjs', 'test/standard.test.mjs', 'test/reliability.test.mjs',
  'test/pinned-and-portable-template.test.mjs', 'test/provider-and-multi-output.test.mjs',
  'test/validation-ownership.test.mjs', 'test/local-state.test.mjs', 'test/pair-workflow.test.mjs', 'test/lifecycle-identity-046a.test.mjs', 'test/usage-and-assignment-046b.test.mjs', 'test/front-members-046c.test.mjs', 'test/template-migration-046c.test.mjs', 'test/template-intent.test.mjs', 'test/nodeform.test.mjs', 'test/iplens.test.mjs', 'test/pipeline-joint.test.mjs', 'test/ux-and-resilience-051.test.mjs', 'test/release-and-link-mode.test.mjs',
];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const epoch = new Date(0);
const env = { ...process.env, LC_ALL: 'C', TAR_OPTIONS: '', COPYFILE_DISABLE: '1' };

async function writeEntry(name, bytes) {
  const target = join(folder, name);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
  await chmod(target, 0o644);
  await utimes(target, epoch, epoch);
}

try {
  const files = [...sources, ...artifacts, ...(license ? ['LICENSE'] : [])].sort();
  const manifest = [];
  for (const name of files) {
    const content = await readFile(join(root, name));
    await writeEntry(name, content);
    manifest.push(`${digest(content)}  ${name}`);
  }
  await writeEntry('SHA256SUMS', manifest.join('\n') + '\n');

  const entries = [...files, 'SHA256SUMS'].sort().map(name => `${prefix}/${name}`);
  const tarVersion = execFileSync('tar', ['--version'], { env, encoding: 'utf8' });
  const ownership = tarVersion.startsWith('bsdtar')
    ? ['--uid', '0', '--gid', '0', '--uname', 'root', '--gname', 'root']
    : ['--owner=0', '--group=0', '--numeric-owner'];
  const tarPath = join(stage, 'archive.tar');
  execFileSync('tar', ['--format=ustar', ...ownership, '-cf', tarPath, '-C', stage, '--', ...entries], { env });
  const compressed = gzipSync(await readFile(tarPath), { level: 9 });
  const archive = `${prefix}.tar.gz`;
  const checksum = `${digest(compressed)}  ${archive}\n`;
  await writeFile(join(stage, archive), compressed);
  await writeFile(join(stage, archive + '.sha256'), checksum);
  await rename(join(stage, archive), join(destination, archive));
  await rename(join(stage, archive + '.sha256'), join(destination, archive + '.sha256'));
  // Keep local history, development records and all unlisted dist entries out of both ZIPs.
  const common = ['README.md', 'NOTICE.md', 'PUBLISH.md', 'RELEASE-NOTES.md', ...(license ? ['LICENSE'] : [])];
  const install = Object.fromEntries(common.map(name => [name, name]));
  install['YYDS-LICENSE.txt'] = 'src/install/YYDS-LICENSE.txt';
  install['ProxyFlow-Offline.pfpack'] = 'dist/ProxyFlow-Offline.pfpack';
  install['手动安装.html'] = 'dist/install.html';
  install['ProxyFlow-Install.json'] = 'dist/ProxyFlow-Install.json';
  for (const name of artifacts) {
    if (!['dist/install.html', 'dist/ProxyFlow-Install.json', 'dist/ProxyFlow-Offline.pfpack', 'dist/rename.js', 'dist/quality-reference.js'].includes(name)) {
      install[name.replace('dist/', 'runtime/')] = name;
    }
  }
  const source = Object.fromEntries([...sources, ...(license ? ['LICENSE'] : [])].map(name => [name, name]));
  const stem = `ProxyFlow-v${version}`;
  for (const [name, mapping] of [[stem, install], [stem + '-source', source]]) {
    const zip = name + '.zip';
    execFileSync('python3', ['-c', `
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json, sys
with ZipFile(sys.argv[1], 'w') as out:
    for target, source in sorted(json.load(sys.stdin).items()):
        entry = ZipInfo(sys.argv[2] + '/' + target)
        entry.external_attr = 0o100644 << 16
        out.writestr(entry, Path(source).read_bytes(), compress_type=ZIP_DEFLATED)
`, join(stage, zip), name], { cwd: folder, input: JSON.stringify(mapping) });
    await rename(join(stage, zip), join(destination, zip));
  }
  const releaseAssets = [stem + '.zip', stem + '-source.zip', ...Object.values(install)
    .filter(name => name.startsWith('dist/') && name !== 'dist/install.html').map(name => name.slice(5))];
  const sums = await Promise.all(releaseAssets.map(async name => `${digest(await readFile(join(destination, name)))}  ${name}\n`));
  await writeFile(join(destination, 'SHA256SUMS.dist'), sums.join(''));
  console.log(checksum.trim());
} finally {
  await rm(stage, { recursive: true, force: true });
}
