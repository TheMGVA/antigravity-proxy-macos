import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildFullPanelSnapshot,
  clearLogs,
  inspectAndGuardLaunchers,
  loadConfig,
  runConnectivityDiagnostics,
  saveConfig,
  triggerHostRelaunchWithProxy,
} from './proxy-core.mjs';
import {
  checkPluginUpdate,
  getInstalledPluginVersion,
  getUpdateSnapshot,
  performPluginUpdate,
} from './updater.mjs';

const BIN_DIR = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = dirname(BIN_DIR);
const PANEL_HTML_PATH = join(PLUGIN_ROOT, 'ui', 'panel.html');
const APP_RESOURCE_URI = 'ui://antigravity-proxy/panel.html';

const SUPPORTED_VERSIONS = new Set([
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]);
const DEFAULT_VERSION = '2025-03-26';

const TOOLS_LIST = [
  {
    name: 'open_proxy_panel',
    title: 'Antigravity Proxy',
    description:
      'Open the Antigravity Proxy (macOS) control panel to inspect smart proxy detection, exit IP, Gemini/CloudCode connectivity, and Usage Monitor launcher Patch Guard.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: {
        resourceUri: APP_RESOURCE_URI,
        visibility: ['model', 'app'],
      },
      'com.google.antigravity/ui': {
        entrypoints: [{ type: 'aux_pane', title: 'Antigravity Proxy' }],
      },
    },
  },
  {
    name: 'app_get_status',
    title: 'Get Proxy Status',
    description: 'Fetch live proxy configuration, port scan, launcher status, and running host status.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'app_save_config',
    title: 'Save Proxy Configuration',
    description: 'Save proxy mode, host, port, protocol, fallback, and Patch Guard settings.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['auto', 'manual', 'direct'] },
        host: { type: 'string' },
        port: { type: 'number' },
        type: { type: 'string', enum: ['auto', 'http', 'socks5'] },
        username: { type: 'string' },
        password: { type: 'string' },
        fallbackDirect: { type: 'boolean' },
        patchGuard: { type: 'boolean' },
      },
      additionalProperties: true,
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'app_test_connectivity',
    title: 'Test Proxy & Gemini Connectivity',
    description: 'Run 3-layer connectivity check (Exit IP, Google OAuth, Gemini API region, CloudCode).',
    inputSchema: {
      type: 'object',
      properties: {
        overrideConfig: { type: 'object' },
      },
      additionalProperties: true,
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'app_repair_launcher',
    title: 'Repair Managed Launcher',
    description: 'Create or repair ~/Applications/Antigravity (Monitor).app with smart proxy + debug port.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'app_relaunch_host',
    title: 'Relaunch Antigravity With Proxy',
    description: 'Gracefully restart Antigravity via the managed launcher to apply proxy and debug port.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'app_clear_logs',
    title: 'Clear Proxy Logs',
    description: 'Clear launcher log entries.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'app_check_update',
    title: 'Check Plugin Update',
    description: 'Check GitHub releases for a newer version of Antigravity Proxy for macOS.',
    inputSchema: {
      type: 'object',
      properties: {
        force: { type: 'boolean' },
      },
      additionalProperties: true,
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'app_perform_update',
    title: 'Perform Plugin Update',
    description: 'Download, verify, and install the latest version of Antigravity Proxy for macOS.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
];

function summarizeSnapshot(snap) {
  const eff = snap?.discovery?.effective;
  const proxyLabel = eff?.active
    ? `${eff.protocol}://${eff.host}:${eff.port} (source: ${eff.source})`
    : `direct (mode: ${snap?.config?.mode || 'auto'})`;
  const launcherOk = snap?.launcherStatus?.desktop?.patched ? 'patched' : 'unpatched';
  const hostNote = snap?.hostStatus?.needsRelaunch
    ? `relaunch needed (${snap.hostStatus.statusSummary})`
    : snap?.hostStatus?.statusSummary || 'ok';
  return `Antigravity Proxy Status — Effective: ${proxyLabel}; Launcher: ${launcherOk}; Host: ${hostNote}.`;
}

async function handleToolCall(name, args = {}) {
  switch (name) {
    case 'open_proxy_panel':
    case 'app_get_status': {
      const snap = await buildFullPanelSnapshot({ autoGuard: true });
      snap.updateStatus = getUpdateSnapshot();
      return {
        content: [{ type: 'text', text: summarizeSnapshot(snap) }],
        structuredContent: snap,
      };
    }
    case 'app_save_config': {
      saveConfig(args || {});
      const snap = await buildFullPanelSnapshot({ autoGuard: true });
      snap.updateStatus = getUpdateSnapshot();
      return {
        content: [{ type: 'text', text: `Saved proxy config. ${summarizeSnapshot(snap)}` }],
        structuredContent: snap,
      };
    }
    case 'app_test_connectivity': {
      const diag = await runConnectivityDiagnostics(args?.overrideConfig || null);
      return {
        content: [
          {
            type: 'text',
            text: diag.exitIp?.ok
              ? `Exit IP: ${diag.exitIp.ip} (${diag.exitIp.country}); Gemini: ${diag.layers.gemini.detail}`
              : `Connectivity check finished: ${diag.exitIp?.error || 'failed'}`,
          },
        ],
        structuredContent: diag,
      };
    }
    case 'app_repair_launcher': {
      inspectAndGuardLaunchers({
        autoRepair: true,
        forceRepair: true,
        createDesktopIfMissing: true,
      });
      const snap = await buildFullPanelSnapshot({ autoGuard: false });
      snap.updateStatus = getUpdateSnapshot();
      return {
        content: [{ type: 'text', text: `Repaired managed launcher. ${summarizeSnapshot(snap)}` }],
        structuredContent: snap,
      };
    }
    case 'app_relaunch_host': {
      const res = triggerHostRelaunchWithProxy();
      return {
        content: [{ type: 'text', text: res.ok ? 'Relaunching Antigravity...' : `Relaunch failed: ${res.error}` }],
        structuredContent: res,
      };
    }
    case 'app_clear_logs': {
      clearLogs();
      const snap = await buildFullPanelSnapshot({ autoGuard: false });
      snap.updateStatus = getUpdateSnapshot();
      return {
        content: [{ type: 'text', text: 'Cleared logs.' }],
        structuredContent: snap,
      };
    }
    case 'app_check_update': {
      const upd = await checkPluginUpdate({ force: Boolean(args?.force) });
      return {
        content: [
          {
            type: 'text',
            text: upd.hasUpdate
              ? `Update available: v${upd.currentVersion} -> v${upd.latestVersion}`
              : `Up to date: v${upd.currentVersion}`,
          },
        ],
        structuredContent: upd,
      };
    }
    case 'app_perform_update': {
      const res = await performPluginUpdate();
      return {
        content: [{ type: 'text', text: res.ok ? res.message : `Update failed: ${res.error}` }],
        structuredContent: {
          ...res,
          updateStatus: getUpdateSnapshot(),
        },
      };
    }
    default:
      throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
  }
}

async function handleRpcMessage(msg) {
  if (!msg || typeof msg !== 'object') return null;
  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
  if (!hasId) return null;

  const { id, method, params } = msg;

  try {
    if (method === 'initialize') {
      const reqVer = String(params?.protocolVersion || '').trim();
      const protocolVersion = SUPPORTED_VERSIONS.has(reqVer) ? reqVer : DEFAULT_VERSION;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: {
            name: 'antigravity-proxy-panel',
            version: getInstalledPluginVersion(),
          },
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: TOOLS_LIST } };
    }

    if (method === 'tools/call') {
      const toolName = String(params?.name || '');
      const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      const result = await handleToolCall(toolName, toolArgs);
      return { jsonrpc: '2.0', id, result };
    }

    if (method === 'resources/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resources: [
            {
              uri: APP_RESOURCE_URI,
              name: 'Antigravity Proxy Panel',
              description: 'macOS zero-TUN smart proxy control panel for Antigravity',
              mimeType: 'text/html;profile=mcp-app',
              _meta: {
                ui: { prefersBorder: false },
              },
            },
          ],
        },
      };
    }

    if (method === 'resources/templates/list') {
      return { jsonrpc: '2.0', id, result: { resourceTemplates: [] } };
    }

    if (method === 'resources/read') {
      const uri = String(params?.uri || '');
      if (uri !== APP_RESOURCE_URI) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Resource not found: ${uri}` },
        };
      }
      const html = existsSync(PANEL_HTML_PATH)
        ? readFileSync(PANEL_HTML_PATH, 'utf8')
        : '<!doctype html><html><body>Panel UI missing</body></html>';
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri: APP_RESOURCE_URI,
              mimeType: 'text/html;profile=mcp-app',
              text: html,
              _meta: {
                ui: { prefersBorder: false },
              },
            },
          ],
        },
      };
    }

    if (method === 'prompts/list') {
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: typeof err?.code === 'number' ? err.code : -32603,
        message: err?.message || 'Internal MCP server error',
      },
    };
  }
}

// Run startup Patch Guard automatically so the managed launcher stays healed
setImmediate(() => {
  try {
    const cfg = loadConfig();
    if (cfg.patchGuard) {
      inspectAndGuardLaunchers({ autoRepair: true });
    }
  } catch {
    // Ignore startup guard errors
  }
});

let rawBuffer = Buffer.alloc(0);

function writeFrame(payload, mode) {
  const serialized = JSON.stringify(payload);
  if (mode === 'lsp') {
    const byteLen = Buffer.byteLength(serialized, 'utf8');
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${serialized}`);
  } else {
    process.stdout.write(`${serialized}\n`);
  }
}

async function dispatchPayload(parsed, mode) {
  if (Array.isArray(parsed)) {
    const results = (await Promise.all(parsed.map((item) => handleRpcMessage(item)))).filter(Boolean);
    if (results.length > 0) writeFrame(results, mode);
    return;
  }
  const res = await handleRpcMessage(parsed);
  if (res) writeFrame(res, mode);
}

function drainBuffer() {
  while (rawBuffer.length > 0) {
    const preview = rawBuffer.subarray(0, Math.min(rawBuffer.length, 64)).toString('utf8');
    if (/^Content-Length:/i.test(preview.trimStart())) {
      const crlfIdx = rawBuffer.indexOf('\r\n\r\n');
      const lfIdx = crlfIdx < 0 ? rawBuffer.indexOf('\n\n') : -1;
      const headerEnd = crlfIdx >= 0 ? crlfIdx : lfIdx;
      const sepLen = crlfIdx >= 0 ? 4 : 2;
      if (headerEnd < 0) return;

      const headerStr = rawBuffer.subarray(0, headerEnd).toString('utf8');
      const m = headerStr.match(/Content-Length:\s*(\d+)/i);
      if (!m) {
        rawBuffer = rawBuffer.subarray(headerEnd + sepLen);
        continue;
      }
      const len = Number(m[1]);
      const end = headerEnd + sepLen + len;
      if (rawBuffer.length < end) return;

      const body = rawBuffer.subarray(headerEnd + sepLen, end).toString('utf8');
      rawBuffer = rawBuffer.subarray(end);
      try {
        void dispatchPayload(JSON.parse(body), 'lsp');
      } catch {
        // Ignore malformed frame
      }
      continue;
    }

    const nlIdx = rawBuffer.indexOf(0x0a);
    if (nlIdx < 0) return;
    const line = rawBuffer.subarray(0, nlIdx).toString('utf8').trim();
    rawBuffer = rawBuffer.subarray(nlIdx + 1);
    if (!line) continue;
    try {
      void dispatchPayload(JSON.parse(line), 'line');
    } catch {
      // Ignore malformed line
    }
  }
}

process.stdin.on('data', (chunk) => {
  rawBuffer = rawBuffer.length === 0 ? chunk : Buffer.concat([rawBuffer, chunk]);
  drainBuffer();
});

process.stdin.on('end', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
