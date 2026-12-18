#!/usr/bin/env node
// AWS IAM Identity Center (SSO) login/logout with one isolated browser profile per
// Identity Center user (sso-session), so switching users never needs a portal sign-out.
//
//   node aws-sso.mjs status
//   node aws-sso.mjs login <profile> [--force]
//   node aws-sso.mjs logout <profile> [--wipe-browser]
//   node aws-sso.mjs logout --all [--wipe-browser]
//
// No dependencies. Needs AWS CLI v2 on PATH and Chrome (or Edge) installed.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------- config ----------

export function configPath(env = process.env) {
  return env.AWS_CONFIG_FILE || join(homedir(), '.aws', 'config');
}

/** Parse ~/.aws/config into { profiles, sessions }. Nested (indented) sub-settings are skipped. */
export function parseConfig(text) {
  const profiles = {};
  const sessions = {};
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const header = line.match(/^\[\s*(.+?)\s*\]$/);
    if (header) {
      const name = header[1];
      if (name === 'default') current = profiles.default = {};
      else if (name.startsWith('profile ')) current = profiles[name.slice(8).trim()] = {};
      else if (name.startsWith('sso-session ')) current = sessions[name.slice(12).trim()] = {};
      else current = null;
      continue;
    }
    if (/^\s/.test(raw)) continue; // nested value of a sub-section, e.g. "s3 =\n  max_concurrent_requests = 10"
    const kv = line.match(/^([^=]+?)\s*=\s*(.*)$/);
    if (kv && current) current[kv[1].trim()] = kv[2].trim();
  }
  return { profiles, sessions };
}

/** Profiles that log in through Identity Center, in config order. */
export function ssoProfiles(cfg) {
  return Object.keys(cfg.profiles).filter((name) => {
    const p = cfg.profiles[name];
    return p.sso_session || p.sso_start_url;
  });
}

/**
 * Resolve a profile to the Identity Center login behind it.
 * cacheKey is what the AWS CLI hashes for ~/.aws/sso/cache: the sso-session name,
 * or the start URL for legacy profiles without an sso-session.
 * browserKey names the browser profile folder: one per Identity Center user.
 */
export function resolveProfile(cfg, name) {
  const p = cfg.profiles[name];
  if (!p) {
    const known = ssoProfiles(cfg);
    throw new Error(
      `No profile "${name}" in ${configPath()}.` +
        (known.length ? ` SSO profiles: ${known.join(', ')}` : ' It has no SSO profiles.'),
    );
  }
  const base = { profile: name, accountId: p.sso_account_id, roleName: p.sso_role_name };
  if (p.sso_session) {
    const s = cfg.sessions[p.sso_session];
    if (!s) throw new Error(`Profile "${name}" uses sso_session "${p.sso_session}", but there is no [sso-session ${p.sso_session}] section.`);
    return { ...base, session: p.sso_session, startUrl: s.sso_start_url, cacheKey: p.sso_session, browserKey: p.sso_session };
  }
  if (p.sso_start_url) {
    return { ...base, session: null, startUrl: p.sso_start_url, cacheKey: p.sso_start_url, browserKey: name };
  }
  throw new Error(`Profile "${name}" is not an Identity Center (SSO) profile.`);
}

// ---------- token cache ----------

export function cacheFileName(cacheKey) {
  return createHash('sha1').update(cacheKey, 'utf8').digest('hex') + '.json';
}

export function tokenPath(cacheKey) {
  return join(homedir(), '.aws', 'sso', 'cache', cacheFileName(cacheKey));
}

function readToken(cacheKey) {
  try {
    return JSON.parse(readFileSync(tokenPath(cacheKey), 'utf8'));
  } catch {
    return null;
  }
}

/** valid: access token not expired; renewable: expired but the CLI can refresh it; expired; none. */
export function tokenState(token, now = Date.now()) {
  if (!token?.expiresAt) return { state: 'none' };
  const expiresAt = Date.parse(token.expiresAt);
  if (expiresAt > now) return { state: 'valid', expiresAt };
  const regExpires = token.registrationExpiresAt ? Date.parse(token.registrationExpiresAt) : 0;
  if (token.refreshToken && regExpires > now) return { state: 'renewable', expiresAt };
  return { state: 'expired', expiresAt };
}

// ---------- browser ----------

export function browserProfileDir(browserKey) {
  return join(homedir(), '.aws', 'browser-profiles', browserKey.replace(/[^\w.-]/g, '_'));
}

function findBrowser(env = process.env) {
  if (env.AWS_LOGIN_BROWSER) {
    if (existsSync(env.AWS_LOGIN_BROWSER)) return env.AWS_LOGIN_BROWSER;
    throw new Error(`AWS_LOGIN_BROWSER points to a missing file: ${env.AWS_LOGIN_BROWSER}`);
  }
  const pf = env.ProgramFiles || 'C:\\Program Files';
  const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  const candidates = {
    win32: [
      join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ],
    darwin: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ],
    linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'],
  }[platform()] ?? [];
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error('Chrome or Edge not found. Set AWS_LOGIN_BROWSER to the browser executable.');
  return found;
}

function openInProfile(url, browserKey) {
  const dir = browserProfileDir(browserKey);
  const isNew = !existsSync(dir);
  mkdirSync(dir, { recursive: true });
  const browser = findBrowser();
  const child = spawn(browser, [`--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', url], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  console.log(`Opened the login page in browser profile "${browserKey}"${isNew ? ' (new: sign in once, it stays signed in)' : ''}.`);
}

// ---------- aws cli ----------

function callerIdentity(profile) {
  const r = spawnSync('aws', ['sts', 'get-caller-identity', '--profile', profile, '--output', 'json'], { encoding: 'utf8' });
  if (r.error) throw new Error(`Could not run the AWS CLI: ${r.error.message}`);
  if (r.status !== 0) return null;
  try {
    return JSON.parse(r.stdout);
  } catch {
    return null;
  }
}

function ssoLogin(target) {
  return new Promise((resolve, reject) => {
    const child = spawn('aws', ['sso', 'login', '--profile', target.profile, '--no-browser'], {
      stdio: ['inherit', 'pipe', 'pipe'],
    });
    let buffered = '';
    let opened = false;
    const onData = (stream) => (chunk) => {
      stream.write(chunk);
      if (opened) return;
      buffered += chunk.toString();
      const url = buffered.match(/https:\/\/[^\s"'<>]+/)?.[0];
      // Wait until the URL is complete (followed by whitespace) before opening it.
      if (url && buffered.slice(buffered.indexOf(url) + url.length).match(/^\s/)) {
        opened = true;
        try {
          openInProfile(url, target.browserKey);
        } catch (e) {
          console.error(`Could not open the browser: ${e.message}\nOpen the URL above yourself.`);
        }
      }
    };
    child.stdout.on('data', onData(process.stdout));
    child.stderr.on('data', onData(process.stderr));
    child.on('error', (e) => reject(new Error(`Could not run the AWS CLI: ${e.message}`)));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`aws sso login exited with code ${code}.`))));
  });
}

// ---------- commands ----------

function loadConfig() {
  const path = configPath();
  if (!existsSync(path)) throw new Error(`No AWS config at ${path}.`);
  return parseConfig(readFileSync(path, 'utf8'));
}

const fmtTime = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });

function describeToken(cacheKey) {
  const t = tokenState(readToken(cacheKey));
  if (t.state === 'valid') return `valid until ${fmtTime(t.expiresAt)}`;
  if (t.state === 'renewable') return 'renewable';
  return t.state;
}

export function status() {
  const cfg = loadConfig();
  const names = ssoProfiles(cfg);
  if (!names.length) {
    console.log(`No SSO profiles in ${configPath()}.`);
    return;
  }
  const rows = [['PROFILE', 'SSO-SESSION', 'ACCOUNT', 'ROLE', 'TOKEN', 'BROWSER']];
  for (const name of names) {
    const t = resolveProfile(cfg, name);
    rows.push([
      name,
      t.session ?? '(legacy)',
      t.accountId ?? '',
      t.roleName ?? '',
      describeToken(t.cacheKey),
      existsSync(browserProfileDir(t.browserKey)) ? 'yes' : 'no',
    ]);
  }
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  for (const r of rows) console.log(r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd());
}

function printIdentity(target, id) {
  const t = tokenState(readToken(target.cacheKey));
  const until = t.expiresAt ? `, token valid until ${fmtTime(t.expiresAt)}` : '';
  console.log(`Logged in: ${target.profile} -> ${id.Arn} (account ${id.Account}${until}).`);
}

export async function login(profile, { force = false } = {}) {
  const target = resolveProfile(loadConfig(), profile);
  const { state } = tokenState(readToken(target.cacheKey));
  if (!force && (state === 'valid' || state === 'renewable')) {
    const id = callerIdentity(profile);
    if (id) {
      printIdentity(target, id);
      console.log('Already logged in, browser not opened. Use --force to log in again.');
      return;
    }
    console.log('The cached token was rejected, logging in again.');
  }
  await ssoLogin(target);
  const id = callerIdentity(profile);
  if (!id) throw new Error(`Login finished, but "aws sts get-caller-identity --profile ${profile}" still fails.`);
  printIdentity(target, id);
}

function removeBrowserDir(dir, label) {
  if (!existsSync(dir)) return;
  try {
    rmSync(dir, { recursive: true, force: true });
    console.log(`Removed browser profile ${label}.`);
  } catch (e) {
    throw new Error(`Could not remove ${dir} (${e.code ?? e.message}). Close that browser window and try again.`);
  }
}

export function logout(profile, { all = false, wipeBrowser = false } = {}) {
  if (all) {
    const r = spawnSync('aws', ['sso', 'logout'], { stdio: 'inherit' });
    if (r.error) throw new Error(`Could not run the AWS CLI: ${r.error.message}`);
    if (r.status !== 0) throw new Error(`aws sso logout exited with code ${r.status}.`);
    console.log('Logged out of all Identity Center sessions.');
    if (wipeBrowser) removeBrowserDir(join(homedir(), '.aws', 'browser-profiles'), 'folder (all users)');
    return;
  }
  const cfg = loadConfig();
  const target = resolveProfile(cfg, profile);
  const file = tokenPath(target.cacheKey);
  if (existsSync(file)) {
    unlinkSync(file);
    const sharing = ssoProfiles(cfg).filter((n) => n !== profile && cfg.profiles[n].sso_session && cfg.profiles[n].sso_session === target.session);
    console.log(`Logged out ${profile} (sso-session ${target.session ?? target.startUrl}).` + (sharing.length ? ` Also logged out, same session: ${sharing.join(', ')}.` : ''));
    console.log('Role credentials the CLI already cached (~/.aws/cli/cache) stay valid until they expire (about 1 hour). Use --all to clear them too.');
  } else {
    console.log(`${profile} was not logged in.`);
  }
  if (wipeBrowser) removeBrowserDir(browserProfileDir(target.browserKey), `"${target.browserKey}" (the portal will ask for this user's password again)`);
}

// ---------- cli ----------

const USAGE = `Usage:
  aws-sso status
  aws-sso login <profile> [--force]
  aws-sso logout <profile> [--wipe-browser]
  aws-sso logout --all [--wipe-browser]`;

export async function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const [command, profile, ...rest] = argv.filter((a) => !a.startsWith('--'));
  const allowed = { status: [], login: ['--force'], logout: ['--all', '--wipe-browser'] }[command ?? 'status'];
  try {
    if (!allowed) throw new Error(`Unknown command "${command}".\n${USAGE}`);
    const unknown = [...flags].filter((f) => !allowed.includes(f));
    if (unknown.length || rest.length) throw new Error(`Unexpected argument ${[...unknown, ...rest].join(' ')}.\n${USAGE}`);
    if (!command || command === 'status') return status();
    if (command === 'login') {
      if (!profile) {
        status();
        console.log('\nPass a profile to log in, e.g. login <profile>.');
        return;
      }
      return await login(profile, { force: flags.has('--force') });
    }
    if (!profile && !flags.has('--all')) {
      status();
      console.log('\nPass a profile to log out, e.g. logout <profile>, or --all.');
      return;
    }
    if (profile && flags.has('--all')) throw new Error(`Pass a profile or --all, not both.\n${USAGE}`);
    return logout(profile, { all: flags.has('--all'), wipeBrowser: flags.has('--wipe-browser') });
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
