import { isAbsolute, join } from 'node:path';
import { readHelp } from './process.mjs';
import { readJson } from './storage.mjs';

const unavailable = { auth: 'unknown', source: 'probe-unavailable',
  detail: 'Antigravity could not confirm account access. Retry the model-list check.' };

// "agy models" takes no ACP account-directory or endpoint overrides. Dropping one
// would check the default account even when the profile launches another one.
function usesDefaultAccountPaths(launch) {
  return launch.acpArgs[0] === 'acp' && !launch.prefixArgs.some(arg => arg.startsWith('-')) &&
    launch.acpArgs.slice(1).every(arg =>
      /^--(?:stdio|sandbox|disable[-_]telemetry|include[-_]default[-_]customizations|process-per-session)(?:=(?:true|false))?$/.test(arg));
}

async function usesGoogleAccount(env) {
  // API-key and custom gateway modes can list built-in models with an invalid
  // key, fully offline. Only the Google account catalogue provides login evidence.
  const entries = Object.entries(env);
  if (entries.some(([key, value]) => value && /^(?:GEMINI_API_KEY|GOOGLE_API_KEY|GOOGLE_APPLICATION_CREDENTIALS)$/i.test(key))) return false;
  const userDir = process.platform === 'win32'
    ? entries.find(([key]) => key.toUpperCase() === 'USERPROFILE')?.[1] : env.HOME;
  if (!userDir || !isAbsolute(userDir)) return false;
  let settings;
  try { settings = await readJson(join(userDir, '.gemini', 'antigravity-cli', 'settings.json'), 1024 * 1024); }
  catch (cause) { if (cause.code === 'ENOENT') return true; throw cause; }
  return settings !== null && typeof settings === 'object' && !Array.isArray(settings) &&
    !settings.modelProvider && !settings.gcp && !settings.customModelsConfig && !settings.models &&
    (!settings.auth?.type || settings.auth.type === 'oauth-personal');
}

export async function antigravityLoginStatus(launch, env, { timeoutMs = 15000, signal } = {}) {
  if (!usesDefaultAccountPaths(launch)) return { auth: 'unknown', source: 'profile-scope',
    detail: 'The model-list command cannot verify this ACP launch configuration.' };
  try {
    if (!await usesGoogleAccount(env)) return { auth: 'unknown', source: 'auth-mode-unverified',
      detail: 'The model list cannot confirm this profile\'s credentials in its configured authentication mode.' };
    const deadline = Date.now() + timeoutMs;
    const options = { command: launch.command, env, signal, timeoutMs };
    // An older or non-native launcher may interpret a bare word as a prompt.
    const help = await readHelp({ ...options, args: [...launch.prefixArgs, '--help'] });
    if (help.code !== 0 || !/^[ \t]+models[ \t]{2,}List available models\.?[ \t]*\r?$/im.test(help.text)) return unavailable;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return unavailable;
    const { code, text, stderr } = await readHelp({ ...options, args: [...launch.prefixArgs, 'models'],
      timeoutMs: remaining, separateStderr: true });
    if (/^(?:Error: )?Please sign in to view available models\.(?: Launch the CLI without arguments to sign in\.)?[ \t]*\r?$/im.test(stderr + '\n' + text)) {
      return { auth: 'login-required', source: 'antigravity-models' };
    }
    const diagnostic = stderr.trim();
    if (code === 0 && (!diagnostic || diagnostic === 'Fetching available models...') &&
        text.trim().split(/\r?\n/).every(row => /^[a-z\d][\w./:-]*\t+[^\s\t][^\t]*$/i.test(row))) {
      return { auth: 'credentials-present', source: 'antigravity-models',
        detail: 'Antigravity returned the models available to this account.' };
    }
  } catch (cause) { if (signal?.aborted) throw cause; }
  return unavailable;
}
