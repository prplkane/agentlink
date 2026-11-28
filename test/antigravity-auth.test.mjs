import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { recordAuthentication } from '../src/auth-status.mjs';
import { fixture, setup } from './support.mjs';

async function antigravity(t) {
  const c = await setup(t);
  const script = join(c.root, 'native-agy.mjs'), log = join(c.root, 'commands.jsonl');
  const response = join(c.root, 'vendor.json'), user = join(c.root, 'vendor-user');
  await mkdir(user);
  await writeFile(script, `import { appendFileSync, readFileSync } from 'node:fs';
    const args = process.argv.slice(2);
    const reply = JSON.parse(readFileSync(process.env.TEST_VENDOR_REPLY, 'utf8'));
    appendFileSync(process.env.TEST_VENDOR_COMMANDS, JSON.stringify(args) + '\\n');
    if (args[0] === '--help') console.log(reply.help ?? 'Available subcommands:\\n  models     List available models');
    else if (args[0] === 'models') {
      if (reply.stall) setInterval(() => {}, 1000);
      process.stdout.write(reply.stdout ?? '');
      process.stderr.write(reply.stderr ?? '');
      process.exitCode = reply.code ?? 0;
    } else if (args[0] === 'acp' && !args.includes('--login')) await import(process.env.TEST_ACP_FIXTURE);
    else if (args[0] !== 'acp' || args.at(-1) !== '--login') process.exitCode = 99;
  `);
  const acpArgs = ['acp', '--include-default-customizations=false', '--disable-telemetry'];
  const options = { provider: 'antigravity', command: process.execPath, prefixArgs: [script], acpArgs, verify: false,
    launchEnv: { USERPROFILE: user, HOME: user, GEMINI_API_KEY: '', GOOGLE_API_KEY: '', GOOGLE_APPLICATION_CREDENTIALS: '',
      TEST_VENDOR_COMMANDS: log, TEST_VENDOR_REPLY: response, TEST_ACP_FIXTURE: pathToFileURL(fixture).href } };
  await c.manager.add('work', options);
  const reply = value => writeFile(response, JSON.stringify(value));
  await reply({ stdout: 'fixture-high\tFixture High\n', stderr: 'Fetching available models...\n' });
  async function query(args) {
    try { return { code: 0, output: (await c.command(args)).stdout }; }
    catch (cause) { assert.equal(cause.code, 1); return { code: 1, output: cause.stdout }; }
  }
  const commands = async () => (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  return { c, user, log, options, query, reply, commands };
}

test('Antigravity account catalogue confirms sign-in and its explicit sign-in message supplies recovery', async t => {
  const { c, options, query, reply, commands } = await antigravity(t);
  const one = JSON.parse((await c.command(['status', 'work', '--json'])).stdout);
  assert.equal(one.auth, 'credentials-present');
  assert.equal(one.source, 'antigravity-models');
  assert.deepEqual(await commands(), [['--help'], ['models']]);
  const [row] = JSON.parse((await c.command(['status', '--json'])).stdout);
  assert.equal(row.status, 'ok');
  assert.equal(row.connection, 'connected');
  assert.match(row.detail, /models available to this account/);
  assert.deepEqual((await commands()).at(-1), options.acpArgs);
  assert.doesNotMatch(JSON.stringify(row), /fixture-high|TEST_VENDOR_REPLY/);
  const beforeLocalOnly = await commands();
  await c.command(['doctor', '--local-only']);
  assert.deepEqual(await commands(), beforeLocalOnly);

  await reply({ code: 1, stderr: 'Fetching available models...\nError: Please sign in to view available models. Launch the CLI without arguments to sign in.\n' });
  const signedOut = await query(['status']);
  assert.equal(signedOut.code, 1);
  assert.match(signedOut.output, /work\s+LOGIN REQUIRED\s+connected\s+agentlink login work/);
  assert.match((await query(['doctor'])).output, /Login required\. agentlink login work/);
});

test('Antigravity network, cached, malformed and unsupported results stay unverified', async t => {
  const { c, reply, query, commands } = await antigravity(t);
  for (const response of [
    { code: 1, stderr: 'Fetching available models...\nError: timed out waiting for available models' },
    { code: 1, stdout: 'some-model\tSome Model\n', stderr: 'permission denied' },
    { code: 0, stderr: 'signed-in\tlooks like a model row' },
    { code: 0, stdout: 'some-model\tSome Model\n', stderr: 'Using cached models' },
    { code: 0, stdout: 'Usage: agy models\n' }, { code: 0, stdout: '' }
  ]) {
    await reply(response);
    const { code, output } = await query(['status', 'work', '--json']);
    assert.equal(code, 0);
    assert.equal(JSON.parse(output).auth, 'unknown');
    assert.doesNotMatch(output, /some-model|looks like a model row/);
  }
  await reply({ stall: true });
  assert.equal(JSON.parse((await c.command(['status', 'work', '--timeout', '300', '--json'])).stdout).auth, 'unknown');
  const before = (await commands()).length;
  await reply({ help: 'Usage: older CLI\n' });
  assert.equal(JSON.parse((await c.command(['status', 'work', '--json'])).stdout).auth, 'unknown');
  assert.deepEqual((await commands()).slice(before), [['--help']]);
});

test('Antigravity keeps alternate account settings and cached API-key catalogues out of the default OAuth check', async t => {
  const { c, user, log, options, commands } = await antigravity(t);
  await writeFile(log, '');
  const settingsDir = join(user, '.gemini', 'antigravity-cli');
  await mkdir(settingsDir, { recursive: true });
  await writeFile(join(settingsDir, 'settings.json'), JSON.stringify({ modelProvider: 'gemini', customModelsConfig: {} }));
  const status = async name => JSON.parse((await c.command(['status', name, '--json'])).stdout);
  assert.equal((await status('work')).source, 'auth-mode-unverified');
  await writeFile(join(settingsDir, 'settings.json'), '{}');
  await c.manager.add('api', { ...options, launchEnv: { ...options.launchEnv, GEMINI_API_KEY: 'offline-fixture-only' } });
  const api = await status('api');
  assert.equal(api.auth, 'unknown');
  assert.doesNotMatch(JSON.stringify(api), /offline-fixture-only/);
  const scoped = ['acp', '--app-data-dir', join(c.root, 'different-account')];
  await c.manager.add('other', { ...options, acpArgs: scoped });
  assert.equal((await status('other')).source, 'profile-scope');
  assert.deepEqual(await commands(), []);

  await recordAuthentication(c.home, await c.manager.get('other'), true);
  await assert.rejects(c.command(['status', 'other', '--json']), e => JSON.parse(e.stdout).source === 'bridge-rejection');
  await assert.rejects(c.command(['login', 'other']), e => /TERMINAL_REQUIRED/.test(e.stderr));
  const tty = join(c.root, 'terminal.cjs');
  await writeFile(tty, "for (const s of [process.stdin, process.stdout]) Object.defineProperty(s, 'isTTY', { value: true });");
  await c.command(['login', 'other'], { env: { ...process.env, AGENTLINK_HOME: c.home, NODE_OPTIONS: '--require=./terminal.cjs' } });
  assert.deepEqual(await commands(), [[...scoped, '--login']]);
  assert.equal((await status('other')).source, 'profile-scope');
});
