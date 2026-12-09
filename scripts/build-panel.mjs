import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const entryPath = fileURLToPath(new URL('../src/panel-client.mjs', import.meta.url));
const outPath = fileURLToPath(new URL('../ui/panel.html', import.meta.url));

const bundled = await esbuild.build({
  entryPoints: [entryPath],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
  write: false,
});

const jsCode = bundled.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Antigravity Proxy (macOS)</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg-page: var(--color-background-primary, #0f1117);
      --bg-card: var(--color-background-secondary, rgba(127, 138, 160, 0.08));
      --bg-subtle: var(--color-background-tertiary, rgba(127, 138, 160, 0.13));
      --fg-main: var(--color-text-primary, #e6eaf2);
      --fg-sub: var(--color-text-secondary, rgba(160, 170, 190, 0.85));
      --border: var(--color-border-primary, rgba(128, 140, 165, 0.22));
      --accent: #2563eb;
      --accent-hover: #1d4ed8;
      --ok: #10b981;
      --warn: #f59e0b;
      --err: #ef4444;
    }
    [data-theme="light"] {
      --bg-page: var(--color-background-primary, #ffffff);
      --bg-card: var(--color-background-secondary, #f7f9fc);
      --bg-subtle: var(--color-background-tertiary, #eef2f7);
      --fg-main: var(--color-text-primary, #141821);
      --fg-sub: var(--color-text-secondary, #5a6578);
      --border: var(--color-border-primary, #dfe5ef);
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg-page);
      color: var(--fg-main);
      font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif);
      font-size: 13px;
      line-height: 1.5;
    }
    code, pre, .mono {
      font-family: ui-monospace, "SF Mono", Menlo, Monaco, monospace;
      font-size: 12px;
    }
    code {
      background: var(--bg-subtle);
      padding: 1px 5px;
      border-radius: 5px;
    }
    .shell {
      max-width: 720px;
      margin: 0 auto;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px;
    }
    .loading-card {
      display: flex;
      align-items: center;
      gap: 10px;
      justify-content: center;
      padding: 28px;
      color: var(--fg-sub);
    }
    .spinner {
      width: 16px;
      height: 16px;
      border: 2px solid var(--border);
      border-top-color: var(--accent);
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }

    .hero-card.tone-ok { border-color: rgba(16, 185, 129, 0.38); }
    .hero-card.tone-warn { border-color: rgba(245, 158, 11, 0.45); }
    .hero-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 10px;
    }
    .eyebrow-row {
      display: flex;
      align-items: center;
      gap: 7px;
      margin-bottom: 2px;
    }
    .eyebrow {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--accent);
    }
    .ver-pill {
      font-size: 10.5px;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 999px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      color: var(--fg-sub);
      font-family: ui-monospace, "SF Mono", Menlo, monospace;
    }
    .update-banner {
      margin-top: 12px;
      padding: 10px 12px;
      border-radius: 9px;
      background: rgba(37, 99, 235, 0.11);
      border: 1px solid rgba(37, 99, 235, 0.35);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .update-meta {
      flex: 1 1 240px;
    }
    .update-title {
      font-size: 12.5px;
      font-weight: 600;
    }
    .update-notes {
      font-size: 11.5px;
      color: var(--fg-sub);
      margin-top: 2px;
    }
    .hero-title {
      font-size: 16px;
      font-weight: 700;
    }
    .hero-sub {
      font-size: 12px;
      color: var(--fg-sub);
      margin-top: 2px;
    }
    .pills-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 12px;
    }
    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 4px 10px;
      font-size: 12px;
    }
    .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--fg-sub);
    }
    .dot.ok { background: var(--ok); }
    .dot.warn { background: var(--warn); }

    .relaunch-banner {
      margin-top: 12px;
      padding: 10px 12px;
      border-radius: 9px;
      background: rgba(245, 158, 11, 0.12);
      border: 1px solid rgba(245, 158, 11, 0.35);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .relaunch-text {
      flex: 1 1 240px;
      font-size: 12px;
    }
    .relaunch-subtle {
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px dashed var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      font-size: 12px;
      color: var(--fg-sub);
    }

    .section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 10px;
      flex-wrap: wrap;
    }
    .section-title {
      font-size: 14px;
      font-weight: 600;
    }
    .section-sub {
      font-size: 11.5px;
      color: var(--fg-sub);
      margin-top: 2px;
    }

    .seg-tabs {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 4px;
      background: var(--bg-subtle);
      padding: 4px;
      border-radius: 9px;
    }
    .seg-btn {
      border: none;
      background: transparent;
      color: var(--fg-sub);
      padding: 6px 8px;
      border-radius: 6px;
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .seg-btn.active {
      background: var(--accent);
      color: #fff;
      font-weight: 600;
    }

    .mode-box {
      margin-top: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .mode-desc {
      font-size: 12px;
      color: var(--fg-sub);
    }
    .detected-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .detected-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 10px;
      background: var(--bg-subtle);
      border-radius: 8px;
      font-size: 12px;
      flex-wrap: wrap;
    }
    .sub-tag {
      font-size: 11px;
      color: var(--ok);
      margin-left: 4px;
    }
    .muted { color: var(--fg-sub); }
    .err-text { color: var(--err); font-size: 12px; }

    .form-grid {
      display: grid;
      grid-template-columns: 1.1fr 1.3fr 0.9fr;
      gap: 8px;
    }
    .form-grid.two-col {
      grid-template-columns: 1fr 1fr;
    }
    @media (max-width: 480px) {
      .form-grid, .form-grid.two-col { grid-template-columns: 1fr; }
    }
    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .field label {
      font-size: 11.5px;
      color: var(--fg-sub);
    }
    .field input, .field select {
      background: var(--bg-page);
      color: var(--fg-main);
      border: 1px solid var(--border);
      border-radius: 7px;
      padding: 6px 9px;
      font-size: 12.5px;
      outline: none;
    }
    .field input:focus, .field select:focus {
      border-color: var(--accent);
    }
    .quick-ports {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 11.5px;
      color: var(--fg-sub);
    }
    .chip-btn {
      background: var(--bg-subtle);
      color: var(--fg-main);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 2px 9px;
      font-size: 11.5px;
      cursor: pointer;
    }
    .chip-btn:hover { border-color: var(--accent); }
    .check-row, .switch-label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: var(--fg-sub);
      cursor: pointer;
    }
    .form-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 4px;
    }

    .btn {
      border: 1px solid transparent;
      border-radius: 7px;
      padding: 6px 13px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn.primary {
      background: var(--accent);
      color: #fff;
    }
    .btn.primary:hover:not(:disabled) { background: var(--accent-hover); }
    .btn.ghost {
      background: var(--bg-subtle);
      color: var(--fg-main);
      border-color: var(--border);
    }
    .btn.ghost:hover:not(:disabled) { border-color: var(--accent); }
    .btn.sm { padding: 4px 10px; font-size: 12px; }
    .btn.xs { padding: 3px 8px; font-size: 11.5px; }
    .btn-row { display: flex; gap: 6px; flex-wrap: wrap; }
    .link-btn {
      border: none;
      background: none;
      color: var(--accent);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      padding: 0 2px;
    }

    .ip-banner {
      background: var(--bg-subtle);
      border-radius: 9px;
      padding: 9px 12px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 10px;
    }
    .ip-label { font-size: 12px; color: var(--fg-sub); }
    .ip-geo { font-size: 12px; color: var(--fg-sub); margin-left: 4px; }

    .diag-list {
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .diag-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 10px;
      border: 1px solid var(--border);
      border-radius: 8px;
    }
    .diag-title { font-size: 12.5px; font-weight: 600; }
    .diag-sub { font-size: 11.5px; color: var(--fg-sub); margin-top: 1px; }
    .diag-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .latency { font-size: 11.5px; color: var(--fg-sub); font-variant-numeric: tabular-nums; }
    .badge {
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
    }
    .badge.ok { background: rgba(16, 185, 129, 0.16); color: var(--ok); }
    .badge.err { background: rgba(239, 68, 68, 0.16); color: var(--err); }
    .badge.neutral { background: var(--bg-subtle); color: var(--fg-sub); }

    .cli-tip { font-size: 12px; color: var(--fg-sub); }
    .code-line { margin-top: 6px; }
    .log-box {
      margin-top: 10px;
      border-top: 1px solid var(--border);
      padding-top: 10px;
    }
    .log-toolbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11.5px;
      color: var(--fg-sub);
      margin-bottom: 6px;
    }
    .log-pre {
      margin: 0;
      padding: 8px 10px;
      background: var(--bg-page);
      border: 1px solid var(--border);
      border-radius: 7px;
      max-height: 180px;
      overflow: auto;
      white-space: pre-wrap;
      word-break: break-all;
      color: var(--fg-sub);
    }

    .toast {
      position: sticky;
      top: 6px;
      z-index: 20;
      padding: 8px 12px;
      border-radius: 8px;
      font-size: 12px;
      font-weight: 500;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      box-shadow: 0 4px 14px rgba(0,0,0,0.18);
    }
    .toast-success { border-color: rgba(16, 185, 129, 0.5); }
    .toast-danger { border-color: rgba(239, 68, 68, 0.5); color: var(--err); }
  </style>
</head>
<body>
  <div id="app"></div>
  <script type="module">${jsCode}</script>
</body>
</html>
`;

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, html, 'utf8');
console.log('Built panel.html:', html.length, 'bytes');
