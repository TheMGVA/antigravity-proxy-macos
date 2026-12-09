import { execFile } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import * as http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendLogLine,
  discoverProxyState,
  httpsRequestThroughProxy,
  inspectAndGuardLaunchers,
  loadConfig,
} from './proxy-core.mjs';

const BIN_DIR = dirname(fileURLToPath(import.meta.url));
export const PLUGIN_ROOT = dirname(BIN_DIR);
const DEFAULT_GITHUB_REPO = 'TheMGVA/antigravity-proxy-macos';

const AUTO_CHECK_TTL_MS = 15 * 60 * 1000;
const MANUAL_COOLDOWN_MS = 6_000;
const CHECK_TIMEOUT_MS = 7_500;
const DOWNLOAD_TIMEOUT_MS = 45_000;
const MAX_ZIP_BYTES = 16 * 1024 * 1024;

const PRESERVED_TOP_NAMES = new Set(['.git', '.github', 'node_modules', '.DS_Store']);

let updateMemo = {
  checkedAtMs: 0,
  lastForceMs: 0,
  latestVersion: '',
  releaseUrl: '',
  releaseNotes: '',
  downloadUrl: '',
  source: '',
  error: null,
};

let activeUpdatePromise = null;
let lastUpdateResult = null;

function getTargetRepo() {
  const envRepo = String(process.env.ANTIGRAVITY_PROXY_REPO || '').trim();
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(envRepo)) return envRepo;
  return DEFAULT_GITHUB_REPO;
}

export function getInstalledPluginVersion(rootDir = PLUGIN_ROOT) {
  try {
    const mf = join(rootDir, 'plugin.json');
    if (!existsSync(mf)) return '1.0.0';
    const parsed = JSON.parse(readFileSync(mf, 'utf8'));
    return String(parsed?.version || '1.0.0').trim() || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

export function parseSemverTuple(raw) {
  const clean = String(raw || '').trim().replace(/^v/i, '').split(/[-+]/)[0];
  const parts = clean.split('.');
  if (parts.length < 2 || parts.length > 4) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  while (nums.length < 3) nums.push(0);
  return nums;
}

export function compareSemver(a, b) {
  const ta = parseSemverTuple(a);
  const tb = parseSemverTuple(b);
  if (!ta || !tb) return 0;
  for (let i = 0; i < 3; i++) {
    if (ta[i] !== tb[i]) return ta[i] > tb[i] ? 1 : -1;
  }
  return 0;
}

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 30_000, maxBuffer: 2 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) {
        const detail = String(stderr || stdout || err.message || '').trim();
        reject(new Error(detail || err.message));
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

export function getUpdateSnapshot() {
  const repo = getTargetRepo();
  const currentVersion = getInstalledPluginVersion();
  const latestVersion = updateMemo.latestVersion || currentVersion;
  const hasUpdate = Boolean(
    parseSemverTuple(latestVersion) && compareSemver(latestVersion, currentVersion) > 0
  );
  return {
    repo,
    currentVersion,
    latestVersion,
    hasUpdate,
    updating: Boolean(activeUpdatePromise),
    checkedAtMs: updateMemo.checkedAtMs || 0,
    source: updateMemo.source || '',
    releaseUrl: updateMemo.releaseUrl || `https://github.com/${repo}/releases/latest`,
    releaseNotes: updateMemo.releaseNotes || '',
    lastUpdateResult,
    error: updateMemo.error || null,
  };
}

async function resolveActiveProxy() {
  try {
    const discovered = await discoverProxyState(loadConfig());
    return discovered?.effective?.active ? discovered.effective : null;
  } catch {
    return null;
  }
}

async function fetchReleaseTagViaRedirect(repo, proxy) {
  const url = `https://github.com/${repo}/releases/latest`;
  const res = await httpsRequestThroughProxy(url, proxy, {
    method: 'GET',
    timeoutMs: CHECK_TIMEOUT_MS,
    maxBytes: 16384,
    followRedirects: 0,
  });
  const loc = String(res.headers?.location || '').trim();
  const m = loc.match(/\/releases\/tag\/v?([0-9]+\.[0-9]+(?:\.[0-9]+)?)/i);
  if (!m) {
    throw new Error(`未从 releases/latest 重定向解析到版本号 (HTTP ${res.status})`);
  }
  const ver = m[1];
  const tag = loc.split('/releases/tag/')[1]?.split(/[?#]/)[0] || `v${ver}`;
  return {
    version: ver,
    tag,
    releaseUrl: `https://github.com/${repo}/releases/tag/${tag}`,
    downloadUrl: `https://github.com/${repo}/releases/download/${tag}/antigravity-proxy.zip`,
  };
}

export async function checkPluginUpdate({ force = false } = {}) {
  const nowMs = Date.now();
  const currentVersion = getInstalledPluginVersion();
  const repo = getTargetRepo();

  if (
    !force &&
    updateMemo.checkedAtMs > 0 &&
    nowMs - updateMemo.checkedAtMs < AUTO_CHECK_TTL_MS &&
    !updateMemo.error
  ) {
    return getUpdateSnapshot();
  }

  if (
    force &&
    updateMemo.lastForceMs > 0 &&
    nowMs - updateMemo.lastForceMs < MANUAL_COOLDOWN_MS &&
    updateMemo.checkedAtMs > 0 &&
    !updateMemo.error
  ) {
    return getUpdateSnapshot();
  }
  if (force) updateMemo.lastForceMs = nowMs;

  const proxy = await resolveActiveProxy();
  const releaseApiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
  const rawManifestUrl = `https://raw.githubusercontent.com/${repo}/main/plugin.json?t=${nowMs}`;
  const defaultReleaseUrl = `https://github.com/${repo}/releases/latest`;
  const defaultZipUrl = `https://github.com/${repo}/releases/latest/download/antigravity-proxy.zip`;

  let bestVersion = '';
  let releaseUrl = defaultReleaseUrl;
  let releaseNotes = '';
  let downloadUrl = defaultZipUrl;
  let source = '';
  let lastErr = null;

  // 1. Primary: GitHub Release API
  try {
    const apiRes = await httpsRequestThroughProxy(releaseApiUrl, proxy, {
      method: 'GET',
      timeoutMs: CHECK_TIMEOUT_MS,
      maxBytes: 262144,
      followRedirects: 2,
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (apiRes.status >= 200 && apiRes.status < 300) {
      const rel = JSON.parse(apiRes.body);
      const tagVer = String(rel?.tag_name || '').trim().replace(/^v/i, '');
      if (parseSemverTuple(tagVer)) {
        bestVersion = tagVer;
        source = 'github-api';
      }
      if (typeof rel?.html_url === 'string' && rel.html_url.startsWith('https://')) {
        releaseUrl = rel.html_url;
      }
      if (typeof rel?.body === 'string' && rel.body.trim()) {
        releaseNotes = rel.body.trim().slice(0, 420);
      }
      const zipAsset = (Array.isArray(rel?.assets) ? rel.assets : []).find(
        (a) => typeof a?.browser_download_url === 'string' && /\.zip$/i.test(a.name || '')
      );
      if (zipAsset?.browser_download_url) {
        downloadUrl = zipAsset.browser_download_url;
      }
    } else {
      lastErr = `GitHub API HTTP ${apiRes.status}`;
    }
  } catch (err) {
    lastErr = err?.message || 'GitHub API 请求失败';
  }

  // 2. Fallback A: 302 redirect on github.com/.../releases/latest (immune to API 403 rate limits)
  if (!bestVersion) {
    try {
      const redir = await fetchReleaseTagViaRedirect(repo, proxy);
      if (parseSemverTuple(redir.version)) {
        bestVersion = redir.version;
        releaseUrl = redir.releaseUrl;
        downloadUrl = redir.downloadUrl;
        source = 'release-redirect';
      }
    } catch (err) {
      lastErr = lastErr || err?.message;
    }
  }

  // 3. Fallback B / Cross-check: raw main/plugin.json
  try {
    const rawRes = await httpsRequestThroughProxy(rawManifestUrl, proxy, {
      method: 'GET',
      timeoutMs: CHECK_TIMEOUT_MS,
      maxBytes: 65536,
      followRedirects: 2,
    });
    if (rawRes.status >= 200 && rawRes.status < 300) {
      const manifest = JSON.parse(rawRes.body);
      const rawVer = String(manifest?.version || '').trim();
      if (parseSemverTuple(rawVer) && (!bestVersion || compareSemver(rawVer, bestVersion) > 0)) {
        bestVersion = rawVer;
        if (!source) source = 'raw-manifest';
      }
    }
  } catch (err) {
    if (!bestVersion) {
      lastErr = lastErr || err?.message || '无法连接 GitHub 检查更新';
    }
  }

  if (bestVersion) {
    updateMemo = {
      checkedAtMs: nowMs,
      lastForceMs: updateMemo.lastForceMs,
      latestVersion: bestVersion,
      releaseUrl,
      releaseNotes,
      downloadUrl,
      source,
      error: null,
    };
  } else {
    updateMemo = {
      ...updateMemo,
      checkedAtMs: nowMs,
      latestVersion: updateMemo.latestVersion || currentVersion,
      error: lastErr || '检查更新失败，请确认代理或网络畅通',
    };
  }

  return getUpdateSnapshot();
}

function locateExtractedPluginRoot(extractDir) {
  if (existsSync(join(extractDir, 'plugin.json'))) return extractDir;
  const entries = readdirSync(extractDir, { withFileTypes: true }).filter(
    (d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== '__MACOSX'
  );
  for (const sub of entries) {
    const candidate = join(extractDir, sub.name);
    if (existsSync(join(candidate, 'plugin.json'))) return candidate;
  }
  throw new Error('更新包内未找到 plugin.json');
}

async function validateExtractedCandidate(candidateRoot) {
  const manifestPath = join(candidateRoot, 'plugin.json');
  if (!existsSync(manifestPath)) throw new Error('更新包缺少 plugin.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest?.name !== 'antigravity-proxy') {
    throw new Error(`插件标识不匹配 (${manifest?.name || 'unknown'})`);
  }
  const nextVer = String(manifest?.version || '').trim();
  if (!parseSemverTuple(nextVer)) {
    throw new Error(`无效的目标版本号: ${nextVer}`);
  }
  for (const rel of ['mcp_config.json', 'bin/mcp-server.mjs', 'bin/proxy-core.mjs', 'ui/panel.html']) {
    if (!existsSync(join(candidateRoot, rel))) {
      throw new Error(`更新包缺少关键文件: ${rel}`);
    }
  }
  const binDir = join(candidateRoot, 'bin');
  for (const fn of readdirSync(binDir).filter((f) => f.endsWith('.mjs'))) {
    await execFileAsync(process.execPath, ['--check', join(binDir, fn)]);
  }
  return nextVer;
}

function collectRelativeFiles(rootDir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    if (!prefix && PRESERVED_TOP_NAMES.has(entry.name)) continue;
    if (entry.name === '.DS_Store') continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const abs = join(rootDir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectRelativeFiles(abs, rel));
    } else {
      out.push(rel);
    }
  }
  return out;
}

function copyPluginTree(srcRoot, dstRoot) {
  for (const entry of readdirSync(srcRoot, { withFileTypes: true })) {
    if (PRESERVED_TOP_NAMES.has(entry.name)) continue;
    cpSync(join(srcRoot, entry.name), join(dstRoot, entry.name), { recursive: true, force: true });
  }
}

async function tryGitFastForwardUpdate(targetRoot, currentVersion, proxy) {
  if (!existsSync(join(targetRoot, '.git'))) return null;
  try {
    const gitEnv = { ...process.env };
    if (proxy?.active && proxy.proxyUrl) {
      gitEnv.HTTPS_PROXY = proxy.proxyUrl;
      gitEnv.HTTP_PROXY = proxy.proxyUrl;
      gitEnv.ALL_PROXY = proxy.proxyUrl;
    }
    const status = await execFileAsync('git', ['status', '--porcelain'], { cwd: targetRoot, env: gitEnv });
    if (status.stdout.trim()) return null;
    const branch = (
      await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: targetRoot, env: gitEnv })
    ).stdout.trim();
    if (branch !== 'main') return null;

    await execFileAsync('git', ['fetch', '--quiet', '--tags', 'origin', 'main'], {
      cwd: targetRoot,
      env: gitEnv,
    });
    const remoteManifestRaw = (
      await execFileAsync('git', ['show', 'origin/main:plugin.json'], { cwd: targetRoot, env: gitEnv })
    ).stdout;
    const remoteManifest = JSON.parse(remoteManifestRaw);
    const remoteVer = String(remoteManifest?.version || '').trim();
    if (!parseSemverTuple(remoteVer) || compareSemver(remoteVer, currentVersion) <= 0) {
      return { updated: false, version: currentVersion, channel: 'git' };
    }
    await execFileAsync('git', ['pull', '--ff-only', 'origin', 'main'], { cwd: targetRoot, env: gitEnv });
    return { updated: true, version: getInstalledPluginVersion(targetRoot), channel: 'git' };
  } catch {
    return null;
  }
}

async function notifyHostRefreshMcpServers() {
  try {
    const daemonDir = join(homedir(), '.gemini', 'antigravity', 'daemon');
    if (!existsSync(daemonDir)) return false;
    const hubFiles = readdirSync(daemonDir)
      .filter((f) => /^hub_\d+\.json$/.test(f))
      .map((f) => {
        const full = join(daemonDir, f);
        return { full, mtimeMs: statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (hubFiles.length === 0) return false;
    const hub = JSON.parse(readFileSync(hubFiles[0].full, 'utf8'));
    if (!hub?.httpPort || !hub?.csrfToken) return false;

    const payload = Buffer.from('{}');
    await new Promise((resolve) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: Number(hub.httpPort),
          path: '/exa.language_server_pb.LanguageServerService/RefreshMcpServers',
          method: 'POST',
          timeout: 3000,
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-codeium-csrf-token': String(hub.csrfToken),
            'Content-Length': payload.length,
          },
        },
        (res) => {
          res.resume();
          res.on('end', resolve);
        }
      );
      req.on('error', resolve);
      req.on('timeout', () => {
        req.destroy();
        resolve();
      });
      req.end(payload);
    });
    return true;
  } catch {
    return false;
  }
}

function schedulePostUpdateReload() {
  setTimeout(async () => {
    try {
      const cfg = loadConfig();
      if (cfg.patchGuard) {
        inspectAndGuardLaunchers({ autoRepair: true, forceRepair: true });
      }
      await notifyHostRefreshMcpServers();
    } catch {
      // Ignore post-update hook error
    }
  }, 250).unref?.();
}

export async function performPluginUpdate({ targetRoot = PLUGIN_ROOT } = {}) {
  if (activeUpdatePromise) return activeUpdatePromise;

  activeUpdatePromise = (async () => {
    const previousVersion = getInstalledPluginVersion(targetRoot);
    const repo = getTargetRepo();
    const proxy = await resolveActiveProxy();

    try {
      // Ensure latest release metadata is fresh
      if (!updateMemo.checkedAtMs) {
        await checkPluginUpdate({ force: true });
      }

      // 1. Try clean Git fast-forward first if installed via git clone
      if (targetRoot === PLUGIN_ROOT) {
        const gitRes = await tryGitFastForwardUpdate(targetRoot, previousVersion, proxy);
        if (gitRes) {
          if (!gitRes.updated) {
            return {
              ok: true,
              updated: false,
              channel: 'git',
              previousVersion,
              currentVersion: previousVersion,
              message: `当前已是最新版本 v${previousVersion}`,
            };
          }
          updateMemo.latestVersion = gitRes.version;
          updateMemo.error = null;
          lastUpdateResult = {
            ok: true,
            fromVersion: previousVersion,
            toVersion: gitRes.version,
            channel: 'git',
            finishedAtMs: Date.now(),
          };
          appendLogLine(`INFO: Updated Antigravity Proxy plugin v${previousVersion} -> v${gitRes.version} (git)`);
          schedulePostUpdateReload();
          return {
            ok: true,
            updated: true,
            channel: 'git',
            previousVersion,
            currentVersion: gitRes.version,
            message: `已通过 Git 升级至 v${gitRes.version}，已通知宿主热重载插件`,
          };
        }
      }

      // 2. Safe Release ZIP staging + backup + rollback
      const stageDir = join(tmpdir(), `agy-proxy-upd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
      const zipPath = join(stageDir, 'package.zip');
      const extractDir = join(stageDir, 'extracted');
      const backupDir = join(stageDir, 'backup');
      mkdirSync(stageDir, { recursive: true });

      try {
        const primaryUrl =
          updateMemo.downloadUrl || `https://github.com/${repo}/releases/latest/download/antigravity-proxy.zip`;
        const fallbackUrl = `https://codeload.github.com/${repo}/zip/refs/heads/main`;

        let zipRes = null;
        try {
          zipRes = await httpsRequestThroughProxy(primaryUrl, proxy, {
            method: 'GET',
            timeoutMs: DOWNLOAD_TIMEOUT_MS,
            maxBytes: MAX_ZIP_BYTES,
            followRedirects: 6,
          });
          if (zipRes.status < 200 || zipRes.status >= 300) {
            throw new Error(`HTTP ${zipRes.status}`);
          }
        } catch {
          zipRes = await httpsRequestThroughProxy(fallbackUrl, proxy, {
            method: 'GET',
            timeoutMs: DOWNLOAD_TIMEOUT_MS,
            maxBytes: MAX_ZIP_BYTES,
            followRedirects: 6,
          });
          if (zipRes.status < 200 || zipRes.status >= 300) {
            throw new Error(`下载更新包失败 (HTTP ${zipRes.status})`);
          }
        }

        const buf = zipRes.buffer;
        if (!Buffer.isBuffer(buf) || buf.length < 512 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
          throw new Error('下载的更新包不是有效的 ZIP 归档');
        }
        writeFileSync(zipPath, buf);

        mkdirSync(extractDir, { recursive: true });
        try {
          await execFileAsync('/usr/bin/unzip', ['-oq', zipPath, '-d', extractDir]);
        } catch {
          await execFileAsync('python3', ['-m', 'zipfile', '-e', zipPath, extractDir]);
        }

        const candidateRoot = locateExtractedPluginRoot(extractDir);
        const candidateVersion = await validateExtractedCandidate(candidateRoot);

        if (compareSemver(candidateVersion, previousVersion) <= 0) {
          updateMemo.latestVersion = candidateVersion;
          return {
            ok: true,
            updated: false,
            channel: 'zip',
            previousVersion,
            currentVersion: previousVersion,
            message: `当前已是最新版本 v${previousVersion}`,
          };
        }

        mkdirSync(backupDir, { recursive: true });
        if (existsSync(targetRoot)) {
          copyPluginTree(targetRoot, backupDir);
        } else {
          mkdirSync(targetRoot, { recursive: true });
        }

        const oldRelFiles = existsSync(targetRoot) ? collectRelativeFiles(targetRoot) : [];
        const newRelSet = new Set(collectRelativeFiles(candidateRoot));

        try {
          copyPluginTree(candidateRoot, targetRoot);
          for (const oldRel of oldRelFiles) {
            if (!newRelSet.has(oldRel)) {
              rmSync(join(targetRoot, ...oldRel.split('/')), { force: true });
            }
          }
        } catch (applyErr) {
          try {
            copyPluginTree(backupDir, targetRoot);
          } catch {
            // Ignore rollback error
          }
          throw new Error(`写入更新文件失败，已自动回滚: ${applyErr.message}`);
        }

        const installedNow = getInstalledPluginVersion(targetRoot);
        updateMemo.latestVersion = installedNow;
        updateMemo.error = null;
        lastUpdateResult = {
          ok: true,
          fromVersion: previousVersion,
          toVersion: installedNow,
          channel: 'zip',
          finishedAtMs: Date.now(),
        };
        appendLogLine(`INFO: Updated Antigravity Proxy plugin v${previousVersion} -> v${installedNow} (zip)`);

        if (targetRoot === PLUGIN_ROOT) {
          schedulePostUpdateReload();
        }

        return {
          ok: true,
          updated: true,
          channel: 'zip',
          previousVersion,
          currentVersion: installedNow,
          message: `已成功升级至 v${installedNow}，重新打开面板即可加载新界面`,
        };
      } finally {
        try {
          rmSync(stageDir, { recursive: true, force: true });
        } catch {
          // Ignore stage cleanup
        }
      }
    } catch (err) {
      const msg = err?.message || '在线更新失败';
      lastUpdateResult = {
        ok: false,
        fromVersion: previousVersion,
        toVersion: null,
        error: msg,
        finishedAtMs: Date.now(),
      };
      return {
        ok: false,
        updated: false,
        previousVersion,
        currentVersion: getInstalledPluginVersion(targetRoot),
        error: msg,
      };
    } finally {
      activeUpdatePromise = null;
    }
  })();

  return activeUpdatePromise;
}
