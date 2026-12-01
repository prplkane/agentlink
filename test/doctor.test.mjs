import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { recordAuthentication } from '../src/auth-status.mjs';
import { doctor } from '../src/doctor.mjs';
import { AgentLink } from '../src/index.mjs';
import { setup, fixture, execute } from './support.mjs';

test('doctor reports missing launch files and stale locks without running agents or changing files', async t => {
  const c = await setup(t), log = join(c.root, 'never-started.jsonl');
  await c.manager.add('agent', { command: process.execPath, prefixArgs: [fixture], acpArgs: [],
    verify: false, launchEnv: { FIXTURE_LOG: log } });
  const profile = await c.manager.get('agent');
  await c.manager.store.save({ ...profile, name: 'broken', command: join(c.root, 'missing.exe') });
  const deadPid = Number((await execute(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'],
    { windowsHide: true })).stdout);
  const lock = join(c.home, 'management.lock'), contents = JSON.stringify({ pid: deadPid });
  await writeFile(lock, contents);
  const report = await doctor(c.manager);
  assert.equal(report.ok, false);
  assert.ok(report.checks.some(check => check.name === 'agent' && check.status === 'ok'));
  assert.ok(report.checks.some(check => check.name === 'broken' && check.status === 'error'));
  assert.ok(report.checks.some(check => check.code === 'STALE_LOCK' && check.pid === deadPid));
  assert.equal(await readFile(lock, 'utf8'), contents);
  await assert.rejects(readFile(log), { code: 'ENOENT' });
  await assert.rejects(c.command(['doctor', '--json']), cause => JSON.parse(cause.stdout).ok === false);
  await unlink(lock);
  await c.manager.remove('broken');
  assert.equal(JSON.parse((await c.command(['doctor', '--json'])).stdout).ok, true);
});

test('bridge login rejection survives refresh, is visible in status and doctor and clears after authentication', async t => {
  const c = await setup(t);
  const log = join(c.root, 'agent.jsonl');
  // Node acts as the local vendor CLI: "node auth status --json" runs the synthetic auth file.
  await writeFile(join(c.root, 'auth'), "console.log(JSON.stringify({ loggedIn: true, email: 'private@example.invalid' }));");
  const options = { command: process.execPath, prefixArgs: [join(dirname(fixture), 'agent-fixture.mjs'), 'auth', log], acpArgs: ['--acp'],
    provider: 'claude', launchEnv: { CLAUDE_CODE_EXECUTABLE: process.execPath } };
  await c.manager.add('work', options);
  await c.manager.add('other', options);
  const status = async name => {
    try { return JSON.parse((await c.command(['status', name, '--json'])).stdout); }
    catch (e) { assert.equal(e.code, 1); return JSON.parse(e.stdout); }
  };
  assert.equal((await status('work')).auth, 'credentials-present');
  const client = await c.client('work');
  await client.initialize();
  await assert.rejects(client.session(c.root), e => e.remote.code === -32000);
  const denied = await status('work');
  assert.equal(denied.source, 'bridge-rejection');
  assert.equal(denied.login, 'agentlink login work');
  assert.equal(denied.auth, 'login-required');
  assert.equal((await status('other')).auth, 'credentials-present');
  await recordAuthentication(c.home, await c.manager.get('work'), false, denied.requiredAt - 1);
  assert.equal((await status('work')).auth, 'login-required');
  await assert.rejects(c.command(['refresh', 'work']), e => e.code === 1 && /Login required\. agentlink login work/.test(e.stdout));
  await assert.rejects(c.command(['doctor']), e => /LOGIN_REQUIRED|agentlink login work/.test(e.stdout));
  await assert.rejects(c.command(['login', 'work']), e => /terminal/i.test(e.stderr));
  const tty = join(c.root, 'terminal.cjs');
  await writeFile(tty, "for (const stream of [process.stdin,process.stdout]) Object.defineProperty(stream,'isTTY',{value:true});");
  await writeFile(join(c.root, 'auth'), `
    import { writeFileSync } from 'node:fs';
    if (process.argv[2] === 'login') {
      writeFileSync('login-args', JSON.stringify(process.argv.slice(2)));
      console.log('Confirm fixture login');
      for await (const chunk of process.stdin) break;
    } else console.log(JSON.stringify({ loggedIn: true }));
  `);
  const login = c.command(['login', 'work'], { env: { ...process.env, AGENTLINK_HOME: c.home, NODE_OPTIONS: '--require=./terminal.cjs' } });
  const [notice] = await once(login.child.stdout, 'data');
  try {
    assert.match(String(notice), /Confirm fixture login/);
    await assert.rejects(client.session(c.root), e => e.remote.code === -32000);
  } finally { login.child.stdin.end('\n'); }
  const visible = await login;
  assert.match(visible.stdout, /Provider login completed/);
  assert.deepEqual(JSON.parse(await readFile(join(c.root, 'login-args'), 'utf8')), ['login']);
  assert.equal((await status('work')).auth, 'credentials-present');
  await assert.rejects(client.session(c.root), e => e.remote.code === -32000);
  await client.request('authenticate', { methodId: 'login' });
  assert.equal((await status('work')).auth, 'credentials-present');
  const all = (await c.command(['status', '--json'])).stdout;
  assert.equal(JSON.parse(all).length, 2);
  assert.doesNotMatch(all, /private@example|Authenticate the fixture|CLAUDE_CODE_EXECUTABLE/);
  await writeFile(join(c.root, 'auth'), "console.log(JSON.stringify({ loggedIn: false })); process.exitCode = 1;");
  assert.equal((await status('work')).auth, 'login-required');
  await assert.rejects(c.command(['doctor']), e => /Login required\. agentlink login work/.test(e.stdout));
  assert.match((await c.command(['doctor', '--local-only'])).stdout, /Login unverified/);
});

test('doctor detects a missing managed installation and leaves a live lock alone', async t => {
  const c = await setup(t);
  const bridge = await c.manager.installBridge('engine', { kind: 'binary', version: '1', url: fixture, bin: 'agent.mjs' }, { offline: true });
  await unlink(join(c.manager.bridges.installations, bridge.installKey, 'installation.json'));
  await writeFile(join(c.home, 'leases.lock'), JSON.stringify({ pid: process.pid }));
  const report = await doctor(c.manager);
  assert.equal(report.ok, false);
  assert.ok(report.checks.some(check => check.scope === 'bridge' && check.status === 'error'));
  assert.ok(report.checks.some(check => check.code === 'LOCK_HELD' && check.status === 'busy'));
  assert.equal(JSON.parse(await readFile(join(c.home, 'leases.lock'), 'utf8')).pid, process.pid);
});

test('doctor leaves dead-owner leases as notes and prune retains live leases', async t => {
  const c = await setup(t), directory = c.manager.bridges.leases;
  const deadPid = Number((await execute(process.execPath, ['-p', 'process.pid'], { windowsHide: true })).stdout);
  const installKey = 'a'.repeat(64);
  await mkdir(directory, { recursive: true });
  const stale = join(directory, 'stale.json'), live = join(directory, 'live.json');
  const contents = JSON.stringify({ pid: deadPid, installKey });
  await writeFile(stale, contents);
  await writeFile(live, JSON.stringify({ pid: process.pid, installKey }));
  const report = JSON.parse((await c.command(['doctor', '--json'])).stdout);
  assert.equal(report.ok, true);
  assert.deepEqual(report.checks.map(check => [check.code, check.status, check.pid]), [['STALE_LEASE', 'note', deadPid]]);
  assert.equal(await readFile(stale, 'utf8'), contents);
  await c.manager.pruneBridges();
  assert.deepEqual(await readdir(directory), ['live.json']);
  await writeFile(live, '{}');
  const invalid = await doctor(c.manager);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.checks[0].code, 'INVALID_LEASE');
  await assert.rejects(c.manager.pruneBridges(), { code: 'INVALID_BRIDGE' });
  assert.equal(await readFile(live, 'utf8'), '{}');
});

test('a lease whose owner cannot be checked counts as running for doctor and prune', async t => {
  const c = await setup(t), directory = c.manager.bridges.leases;
  await mkdir(directory, { recursive: true });
  const lease = join(directory, 'reused.json'), pid = 4;
  const contents = JSON.stringify({ pid, installKey: 'a'.repeat(64) });
  await writeFile(lease, contents);
  // Process IDs are reused. A protected process answers EPERM, which still
  // means a process with that ID exists.
  const kill = process.kill;
  t.mock.method(process, 'kill', (target, signal) => {
    if (target === pid && signal === 0) throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' });
    return kill.call(process, target, signal);
  });
  const report = await doctor(c.manager);
  assert.deepEqual(report.checks.filter(check => check.scope === 'lease'), []);
  assert.equal(report.ok, true);
  await c.manager.pruneBridges();
  assert.equal(await readFile(lease, 'utf8'), contents);
});

test('deep Windows Python paths fail before invoking an installer or activating a bridge',
  { skip: process.platform !== 'win32' }, async t => {
    const c = await setup(t), manager = new AgentLink({ home: join(c.root, 'nested-'.repeat(25)) });
    await assert.rejects(manager.installBridge('python', { kind: 'python', package: 'fixture', version: '1' },
      { offline: true }), cause => cause.code === 'PYTHON_PATH_TOO_LONG' && /shorter absolute --home/.test(cause.message));
    assert.deepEqual(await manager.bridges.list(), []);
    assert.deepEqual(await readdir(manager.bridges.installations), []);
  });
