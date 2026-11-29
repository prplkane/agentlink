import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { readJson, withLock, writeJson } from './storage.mjs';
import { error, profileName } from './profiles.mjs';
import { codexAgentName } from './session-history.mjs';
import { readHelp, resolveCommand } from './process.mjs';

const commands = new Map([
  ['claude', { status: ['auth', 'status', '--json'], login: ['auth', 'login'] }],
  ['codex', { status: ['login', 'status'], login: ['login'] }],
  ['antigravity', { login: ['--login'] }]
]);

// A bridge handshake can succeed with an expired OAuth session. Save only the
// last rejection time for this launch identity, never a provider response.
function rejectionPath(home, profile) {
  const env = Object.entries(profile.env || {}).sort(([a], [b]) => a.localeCompare(b));
  const identity = [profile.createdAt, profile.provider, profile.command, profile.prefixArgs, profile.acpArgs, env];
  const hash = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  return join(home, 'auth', profileName(profile.name) + '-' + hash + '.json');
}

export async function lastRejection(home, profile) {
  try { return (await readJson(rejectionPath(home, profile), 256)).requiredAt; }
  catch (cause) { if (cause.code !== 'ENOENT') throw cause; }
}

export async function recordAuthentication(home, profile, required, since = Date.now()) {
  const file = rejectionPath(home, profile);
  if (!required && await lastRejection(home, profile) == null) return;
  await withLock(file + '.lock', async () => {
    if (required) return writeJson(file, { requiredAt: Date.now() });
    if (await lastRejection(home, profile) <= since) {
      await unlink(file).catch(cause => { if (cause.code !== 'ENOENT') throw cause; });
    }
  }, 2000);
}

function loginSupported(profile) {
  return commands.has(profile.provider) && (profile.provider !== 'antigravity' || profile.acpArgs[0] === 'acp');
}

export function loginHint(profile) {
  return loginSupported(profile) ? 'agentlink login ' + profileName(profile.name)
    : 'Sign in through the provider for profile ' + profileName(profile.name) + '.';
}

function nativeEnvironment(launch) {
  const env = { ...process.env };
  for (const [key, value] of Object.entries(launch.env || {})) {
    if (process.platform === 'win32') {
      const original = Object.keys(env).find(k => k.toLowerCase() === key.toLowerCase());
      if (original) delete env[original];
    }
    env[key] = value;
  }
  return env;
}

function nativeCommand(launch, env) {
  if (launch.provider === 'antigravity') return { command: launch.command, prefixArgs: launch.prefixArgs };
  const variable = launch.provider === 'codex' ? 'CODEX_PATH' : 'CLAUDE_CODE_EXECUTABLE';
  const key = process.platform === 'win32' ? Object.keys(env).find(k => k.toUpperCase() === variable) : variable;
  if (env[key]) return resolveCommand(env[key], [], env);
  if (launch.provider === 'codex' && launch.verification?.agentInfo?.name === codexAgentName) {
    return { command: launch.command, prefixArgs: [...launch.prefixArgs, ...launch.acpArgs, 'cli'] };
  }
  return resolveCommand(launch.provider, [], env);
}

export async function profileStatus(runtime, profile, options) {
  return launchLoginStatus(runtime.home, await runtime.resolveProfile(profile), options);
}

export async function launchLoginStatus(home, launch, { timeoutMs, signal, probe = true } = {}) {
  const base = { name: launch.name, provider: launch.provider, bridgeVerification: launch.verification.status, login: loginHint(launch) };
  const requiredAt = await lastRejection(home, launch);
  if (requiredAt != null) return { ...base, auth: 'login-required', source: 'bridge-rejection', requiredAt };
  if (!probe) return { ...base, auth: 'unknown', source: 'not-probed' };
  if (launch.provider === 'antigravity') {
    const { antigravityLoginStatus } = await import('./antigravity-auth.mjs');
    return { ...base, ...await antigravityLoginStatus(launch, nativeEnvironment(launch), { timeoutMs, signal }) };
  }
  const recipe = commands.get(launch.provider);
  if (recipe) {
    try {
      const env = nativeEnvironment(launch);
      const bin = await nativeCommand(launch, env);
      const { code, text } = await readHelp({ command: bin.command, args: [...bin.prefixArgs, ...recipe.status], env,
        timeoutMs: timeoutMs ?? 5000, signal });
      let signedIn;
      if (launch.provider === 'claude') signedIn = JSON.parse(text).loggedIn;
      else if (/^not logged in\b/im.test(text)) signedIn = false;
      else if (/^logged in\b/im.test(text)) signedIn = true;
      if (signedIn === false || (signedIn === true && code === 0)) {
        return { ...base, auth: signedIn ? 'credentials-present' : 'login-required', source: 'vendor-cli' };
      }
    } catch (cause) { if (signal?.aborted) throw cause; }
  }
  return { ...base, auth: 'unknown', source: recipe ? 'probe-unavailable' : 'no-provider-probe' };
}

export async function loginProfile(runtime, name, { signal } = {}) {
  const launch = await runtime.resolveProfile(await runtime.get(name));
  const recipe = commands.get(launch.provider);
  if (!loginSupported(launch)) throw error('LOGIN_UNSUPPORTED', loginHint(launch));
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw error('TERMINAL_REQUIRED', 'Open a terminal and run ' + loginHint(launch) + '.');
  const env = nativeEnvironment(launch);
  const bin = await nativeCommand(launch, env);
  const args = launch.provider === 'antigravity' ? [...bin.prefixArgs, ...launch.acpArgs, ...recipe.login] : [...bin.prefixArgs, ...recipe.login];
  const code = await new Promise((resolve, reject) => {
    const child = spawn(bin.command, args, { env, signal, shell: false, stdio: 'inherit' });
    child.once('error', reject);
    child.once('close', resolve);
  });
  if (code !== 0) throw error('LOGIN_INCOMPLETE', 'The provider login did not complete.');
  // The credentials changed when sign-in completed. Other sessions may have failed while it was open.
  await recordAuthentication(runtime.home, launch, false);
  return { name, completed: true };
}
