import { launchLoginStatus } from './auth-status.mjs';
import { inProbeDirectory } from './discovery.mjs';
import { probeAcp } from './probe.mjs';

const labels = { ok: 'OK', 'login-required': 'LOGIN REQUIRED', unverified: 'UNVERIFIED', error: 'ERROR' };

async function checkConnection(home, launch, options) {
  const login = await launchLoginStatus(home, launch, options);
  try {
    await inProbeDirectory(cwd => probeAcp(launch, { ...options, timeoutMs: options.timeoutMs ?? 5000, cwd }));
  } catch (cause) {
    options.signal?.throwIfAborted();
    if (cause.remoteCode === -32000) {
      return { ...login, connection: 'rejected', auth: 'login-required', source: 'bridge-rejection',
        status: 'login-required', detail: login.login };
    }
    const code = cause.code || 'INITIALIZE_FAILED';
    const detail = 'Bridge check failed (' + code + '). Run agentlink check ' + launch.name + '.';
    return { ...login, connection: 'failed', status: 'error', code,
      detail: login.auth === 'login-required' ? detail + ' ' + login.login : detail };
  }
  const connected = { ...login, connection: 'connected' };
  if (login.auth === 'credentials-present') return { ...connected, status: 'ok', detail: login.detail ?? 'Local credentials present.' };
  if (login.auth === 'login-required') return { ...connected, status: 'login-required', detail: login.login };
  return { ...connected, status: 'unverified', detail: login.detail ?? (login.source === 'no-provider-probe'
    ? 'Login check unavailable for this provider.' : 'Provider login check was inconclusive.') };
}

async function checkProfile(manager, profile, options) {
  try {
    if (profile.error) throw profile.error;
    const { launch, release } = await manager.acquire(profile.name);
    try { return await checkConnection(manager.home, launch, options); }
    finally { await release(); }
  } catch (cause) {
    options.signal?.throwIfAborted();
    const code = cause.code || 'PROFILE_CHECK_FAILED';
    return { name: profile.name, provider: profile.provider, bridgeVerification: profile.verification?.status,
      connection: 'unavailable', auth: 'unknown', source: 'invalid-profile', status: 'error', code,
      detail: 'Could not check this profile (' + code + '). Run agentlink doctor.' };
  }
}

export async function allProfileStatuses(manager, { signal, timeoutMs } = {}) {
  const profiles = await manager.list();
  const rows = [];
  // Bound the number of vendor processes on machines with many saved profiles.
  const batchSize = 4;
  for (let i = 0; i < profiles.length; i += batchSize) {
    signal?.throwIfAborted();
    const batch = profiles.slice(i, i + batchSize);
    rows.push(...await Promise.all(batch.map(profile => checkProfile(manager, profile, { timeoutMs, signal }))));
  }
  return rows;
}

export function formatProfileStatuses(rows) {
  if (!rows.length) return 'No saved profiles.\n';
  const table = [['PROFILE', 'STATUS', 'BRIDGE', 'DETAILS'],
    ...rows.map(row => [row.name, labels[row.status], row.connection, row.detail])];
  const widths = [0, 1, 2].map(i => table.reduce((width, row) => Math.max(width, row[i].length), 0));
  const lines = table.map(row => row.map((cell, i) => cell.padEnd(widths[i])).join('  '));
  const counts = [];
  for (const [status, label] of Object.entries(labels)) {
    const count = rows.filter(row => row.status === status).length;
    if (count) counts.push(count + ' ' + label);
  }
  const total = rows.length + (rows.length === 1 ? ' profile' : ' profiles');
  return lines.join('\n') + '\n\n' + [total, ...counts].join(' | ') + '\n';
}
