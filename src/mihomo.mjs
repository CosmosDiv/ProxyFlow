export async function validateWithMihomo(text) {
  const runtime = globalThis.process;
  const binary = runtime?.env?.PROXY_WORKFLOW_MIHOMO;
  const path = runtime?.getBuiltinModule?.('node:path');
  if (!binary || !path?.isAbsolute(binary)) throw new Error('E_MIHOMO_UNAVAILABLE');

  const { mkdtemp, rm } = runtime.getBuiltinModule('node:fs/promises');
  const { tmpdir } = runtime.getBuiltinModule('node:os');
  const { execFile } = runtime.getBuiltinModule('node:child_process');
  let work;
  try {
    work = await mkdtemp(path.join(tmpdir(), 'pw-mihomo-'));
    await new Promise((resolve, reject) => {
      let inputFailed = false;
      const child = execFile(binary, ['-t', '-d', work, '-f', '-'], {
        cwd: work,
        env: { HOME: work },
        timeout: 10_000,
        killSignal: 'SIGKILL',
        maxBuffer: 256 * 1024,
      }, error => {
        if (!error && !inputFailed) resolve();
        else if (error?.killed) reject(new Error('E_MIHOMO_TIMEOUT'));
        else if (typeof error?.code === 'number') reject(new Error('E_MIHOMO_INVALID'));
        else reject(new Error('E_MIHOMO_UNAVAILABLE'));
      });
      child.stdin.on('error', () => { inputFailed = true; });
      child.stdin.end(text, 'utf8');
    });
  } catch (error) {
    if (['E_MIHOMO_TIMEOUT', 'E_MIHOMO_INVALID', 'E_MIHOMO_UNAVAILABLE'].includes(error.message)) throw error;
    throw new Error('E_MIHOMO_UNAVAILABLE');
  } finally {
    if (work) await rm(work, { recursive: true, force: true });
  }
}
