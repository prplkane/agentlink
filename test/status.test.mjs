import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixture, setup } from './support.mjs';

async function failedStatus(context, args = []) {
  let stdout;
  await assert.rejects(context.command(['status', ...args]), cause => {
    stdout = cause.stdout;
    return cause.code === 1;
  });
  return stdout;
}

test('overall status reports fresh connections, login and faults in one inventory', async t => {
  const c = await setup(t);
  const log = join(c.root, 'handshakes.jsonl');
  await writeFile(join(c.root, 'auth'), `const loggedIn = process.env.FIXTURE_SIGNED_IN === 'yes';
    console.log(JSON.stringify({ loggedIn, email: 'private@example.invalid' }));
    process.exitCode = loggedIn ? 0 : 1;`);
  const base = { command: process.execPath, prefixArgs: [fixture], acpArgs: [], verify: false };
  const claude = { ...base, provider: 'claude', launchEnv: {
    CLAUDE_CODE_EXECUTABLE: process.execPath, FIXTURE_LOG: log, FIXTURE_SIGNED_IN: 'yes' } };
  await c.manager.add('good', claude);
  await c.manager.add('expired', { ...claude, launchEnv: { ...claude.launchEnv, FIXTURE_SIGNED_IN: 'no' } });
  await c.manager.add('custom', { ...base, launchEnv: { FIXTURE_LOG: log } });
  const entry = join(c.root, 'working-bridge.mjs');
  await copyFile(fixture, entry);
  await c.manager.add('broken', { ...claude, prefixArgs: [entry], verify: true });
  await unlink(entry);
  await writeFile(c.manager.store.path('corrupt'), '{');
  await writeFile(log, '');

  const json = await failedStatus(c, ['--json']);
  const rows = JSON.parse(json);
  assert.deepEqual(rows.map(row => [row.name, row.status, row.connection, row.auth]), [
    ['broken', 'error', 'failed', 'credentials-present'],
    ['corrupt', 'error', 'unavailable', 'unknown'],
    ['custom', 'unverified', 'connected', 'unknown'],
    ['expired', 'login-required', 'connected', 'login-required'],
    ['good', 'ok', 'connected', 'credentials-present']
  ]);
  assert.equal(rows[0].bridgeVerification, 'initialize-passed');
  assert.equal(rows[1].code, 'INVALID_PROFILE');
  assert.equal(rows[4].bridgeVerification, 'pending');
  assert.equal((await c.manager.get('good')).verification.status, 'pending');
  assert.doesNotMatch(json, /private@example|CLAUDE_CODE_EXECUTABLE/);

  const traffic = await readFile(log, 'utf8');
  const methods = traffic.trim().split('\n').map(line => JSON.parse(line).rpc?.method).filter(Boolean);
  assert.deepEqual(methods, ['initialize', 'initialize', 'initialize']);
  const single = JSON.parse((await c.command(['status', 'good', '--json'])).stdout);
  assert.equal(single.auth, 'credentials-present');
  assert.equal(await readFile(log, 'utf8'), traffic);

  const table = await failedStatus(c);
  assert.match(table, /PROFILE\s+STATUS\s+BRIDGE\s+DETAILS/);
  assert.match(table, /good\s+OK\s+connected/);
  assert.match(table, /expired\s+LOGIN REQUIRED\s+connected\s+agentlink login expired/);
  assert.match(table, /custom\s+UNVERIFIED\s+connected\s+Login check unavailable/);
  assert.match(table, /broken\s+ERROR\s+failed[^\n]+agentlink check broken/);
  assert.match(table, /corrupt\s+ERROR\s+unavailable[^\n]+agentlink doctor/);
  assert.match(table, /5 profiles \| 1 OK \| 1 LOGIN REQUIRED \| 1 UNVERIFIED \| 2 ERROR/);
});

test('empty and unverified-only inventories succeed and report the evidence available', async t => {
  const c = await setup(t);
  assert.equal((await c.command(['status'])).stdout.trim(), 'No saved profiles.');
  assert.deepEqual(JSON.parse((await c.command(['status', '--json'])).stdout), []);
  await c.manager.add('custom', { command: process.execPath, prefixArgs: [fixture], acpArgs: [], verify: false });
  assert.match((await c.command(['status'])).stdout, /1 profile \| 1 UNVERIFIED/);
});

test('overall status explains a handshake login rejection and a timed-out bridge', async t => {
  const c = await setup(t);
  const base = { command: process.execPath, acpArgs: [], verify: false };
  const file = join(c.root, 'requires-login.cjs');
  await writeFile(file, `process.stdin.once('data', line => {
    const { id } = JSON.parse(line);
    console.log(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: 'private provider output' } }));
  });`);
  await c.manager.add('denied', { ...base, prefixArgs: [file] });
  await c.manager.add('stalled', { ...base, prefixArgs: ['-e', 'process.stdin.resume()'] });
  const json = await failedStatus(c, ['--json', '--timeout', '1500']);
  const [denied, stalled] = JSON.parse(json);
  assert.equal(denied.status, 'login-required');
  assert.equal(denied.source, 'bridge-rejection');
  assert.equal(stalled.status, 'error');
  assert.equal(stalled.code, 'INITIALIZE_TIMEOUT');
  assert.doesNotMatch(json, /private provider output/);
});
