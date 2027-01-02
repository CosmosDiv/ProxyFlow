import assert from 'node:assert/strict';
import test from 'node:test';
import { freshPolicy } from '../src/editor/project.mjs';
import { clearLocalDraft, clearPairJournal, createLocalDraft, localDraftMatchesWorkspace, localWorkspaceKey, maxLocalDraftBytes,
  readLocalDraft, readPairJournal, writeLocalDraft, writePairJournal } from '../src/editor/local-state.mjs';

const workspace = { origin: 'https://substore.example', profileId: 'local-state', outputFile: 'out',
  bundleFile: 'out', admission: 'upstream', policyFile: 'plan', templateFile: 'base', collection: 'sources', snapshotFile: 'checkpoint' };

test('local draft stores only schema-whitelisted Policy state and an identity-only template candidate', async () => {
  const policy = freshPolicy(workspace.profileId);
  policy.password = 'must-not-persist';
  policy.workbench.debugToken = 'must-not-persist';
  const template = { 'mixed-port': 7890, 'proxy-groups': [{ name: 'Daily', type: 'select' }],
    dns: { nameserver: ['https://user:secret@dns.example/dns-query'] }, rules: ['MATCH,Daily'] };
  const candidate = { ...template, 'mixed-port': 7891 };
  const record = await createLocalDraft({ policy, workspace, template, baselinePolicyContent: JSON.stringify(policy),
    templateCandidate: candidate, savedAt: '2026-12-15T00:00:00.000Z' });
  const text = JSON.stringify(record);
  assert.doesNotMatch(text, /must-not-persist|secret|dns\.example|7890|7891/);
  assert.equal(record.candidateTemplateId.length, 64);
  assert.equal(record.workspace.templateId.length, 64);
  assert.equal(record.policy.password, undefined);
  assert.equal(record.policy.workbench.debugToken, undefined);
});

test('local draft storage is scoped by bound workspace, manually readable, and removable', async () => {
  const policy = freshPolicy(workspace.profileId);
  const record = await createLocalDraft({ policy, workspace, template: { 'proxy-groups': [], rules: [] },
    baselinePolicyContent: JSON.stringify(policy), savedAt: '2026-12-15T00:00:00.000Z' });
  const data = new Map();
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
  const key = await localWorkspaceKey(workspace);
  assert.notEqual(key, await localWorkspaceKey({ ...workspace, profileId: 'other' }));
  const reinstalled = { ...workspace, snapshotId: '11111111-1111-4111-8111-111111111111' };
  assert.notEqual(key, await localWorkspaceKey(reinstalled));
  assert.equal(localDraftMatchesWorkspace(record, reinstalled), false);
  writeLocalDraft(storage, key, record);
  assert.deepEqual(readLocalDraft(storage, key), record);
  assert.equal(readLocalDraft(storage, await localWorkspaceKey({ ...workspace, policyFile: 'other-plan' })), null);
  clearLocalDraft(storage, key);
  assert.equal(readLocalDraft(storage, key), null);
});

test('local draft rejects storage failure, size overflow, corrupt records, and workspace mismatch', async () => {
  const policy = freshPolicy(workspace.profileId);
  const record = await createLocalDraft({ policy, workspace, template: { 'proxy-groups': [], rules: [] },
    baselinePolicyContent: JSON.stringify(policy), savedAt: '2026-12-15T00:00:00.000Z' });
  const key = await localWorkspaceKey(workspace);
  assert.equal(localDraftMatchesWorkspace(record, workspace), true);
  assert.equal(localDraftMatchesWorkspace(record, { ...workspace, templateFile: 'other-base' }), false);

  const failingStorage = {
    getItem: () => { throw new Error('quota'); },
    setItem: () => { throw new Error('quota'); },
    removeItem: () => { throw new Error('quota'); },
  };
  assert.throws(() => writeLocalDraft(failingStorage, key, record), /E_LOCAL_DRAFT_STORAGE/);
  assert.throws(() => readLocalDraft(failingStorage, key), /E_LOCAL_DRAFT_STORAGE/);
  assert.throws(() => clearLocalDraft(failingStorage, key), /E_LOCAL_DRAFT_STORAGE/);

  const data = new Map([[key + ':draft', '{bad-json']]);
  const storage = { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
  assert.throws(() => readLocalDraft(storage, key), /E_LOCAL_DRAFT_FORMAT/);
  data.set(key + ':draft', 'x'.repeat(maxLocalDraftBytes + 1));
  assert.throws(() => readLocalDraft(storage, key), /E_LOCAL_DRAFT_SIZE/);
});

test('pair journal persists whitelisted recovery state and validates digests', async () => {
  const policy = freshPolicy(workspace.profileId);
  policy.secretLeak = 'must-not-persist';
  const digest = 'a'.repeat(64);
  const key = await localWorkspaceKey(workspace);
  const data = new Map();
  const storage = { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
  writePairJournal(storage, key, {
    stage: 'template-written', startedAt: '2026-12-15T00:00:00.000Z',
    profileId: workspace.profileId, policyFile: workspace.policyFile, templateFile: workspace.templateFile,
    baselinePolicyDigest: digest, baselineTemplateDigest: digest, targetPolicyDigest: digest, targetTemplateDigest: digest,
    targetPolicyContent: JSON.stringify(policy),
  });
  const stored = readPairJournal(storage, key);
  assert.equal(stored.stage, 'template-written');
  assert.doesNotMatch(stored.targetPolicyContent, /secretLeak|must-not-persist/);
  assert.throws(() => writePairJournal(storage, key, {
    stage: 'invalid', startedAt: '2026-12-15T00:00:00.000Z',
    profileId: workspace.profileId, policyFile: workspace.policyFile, templateFile: workspace.templateFile,
    baselinePolicyDigest: digest, baselineTemplateDigest: digest, targetPolicyDigest: digest, targetTemplateDigest: digest,
    targetPolicyContent: JSON.stringify(policy),
  }), /E_PAIR_JOURNAL_FORMAT/);
  clearPairJournal(storage, key);
  assert.equal(readPairJournal(storage, key), null);
});
