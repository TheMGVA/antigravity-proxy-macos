import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const app = new App({ name: 'Antigravity Proxy', version: '1.1.0' }, {});

const state = {
  snapshot: null,
  diag: null,
  diagLoading: false,
  saving: false,
  relaunching: false,
  updateStatus: null,
  updateChecking: false,
  updateInstalling: false,
  toast: '',
  toastType: 'info',
  draft: null,
  logsExpanded: false,
};

let toastTimer = null;
function showToast(msg, type = 'info') {
  state.toast = msg;
  state.toastType = type;
  render();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toast = '';
    render();
  }, 3600);
}

function syncDraftFromConfig(cfg) {
  if (!cfg) return;
  state.draft = {
    mode: cfg.mode || 'auto',
    host: cfg.host || '127.0.0.1',
    port: cfg.port ?? 7890,
    type: cfg.type || 'auto',
    username: cfg.username || '',
    password: cfg.password || '',
    fallbackDirect: cfg.fallbackDirect !== false,
    patchGuard: cfg.patchGuard !== false,
  };
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sourceLabel(src) {
  if (!src) return '未知';
  if (src === 'macos-system-https') return 'macOS 系统 HTTPS 代理';
  if (src === 'macos-system-http') return 'macOS 系统 HTTP 代理';
  if (src === 'macos-system-socks') return 'macOS 系统 SOCKS 代理';
  if (src.startsWith('auto-port-')) return `本机端口自动扫描 (${src.slice('auto-port-'.length)})`;
  if (src === 'manual') return '手动指定代理';
  if (src === 'manual-fallback-direct') return '手动端口未开 · 已自动回退直连';
  if (src === 'direct-mode') return '手动直连模式';
  return src;
}

async function callBackend(name, args = {}) {
  const res = await app.callServerTool({ name, arguments: args });
  if (res?.isError) {
    const errText = res?.content?.[0]?.text || '操作失败';
    throw new Error(errText);
  }
  return res?.structuredContent || null;
}

async function refreshStatus({ silent = false } = {}) {
  try {
    const snap = await callBackend('app_get_status', {});
    if (snap) {
      state.snapshot = snap;
      if (snap.updateStatus) state.updateStatus = snap.updateStatus;
      if (!state.draft) syncDraftFromConfig(snap.config);
      render();
    }
    if (!silent) showToast('状态已刷新', 'success');
  } catch (err) {
    showToast(`刷新失败: ${err.message}`, 'danger');
  }
}

async function runDiagnostics(useDraft = false) {
  if (state.diagLoading) return;
  state.diagLoading = true;
  render();
  try {
    const args = useDraft && state.draft ? { overrideConfig: state.draft } : {};
    const diag = await callBackend('app_test_connectivity', args);
    state.diag = diag;
  } catch (err) {
    showToast(`连通检测失败: ${err.message}`, 'danger');
  } finally {
    state.diagLoading = false;
    render();
  }
}

async function saveDraftConfig(overridePatch = null) {
  if (state.saving) return;
  if (overridePatch) {
    state.draft = { ...(state.draft || {}), ...overridePatch };
  }
  if (!state.draft) return;
  state.saving = true;
  render();
  try {
    const payload = {
      ...state.draft,
      port: Number(state.draft.port) || 0,
    };
    const snap = await callBackend('app_save_config', payload);
    if (snap) {
      state.snapshot = snap;
      syncDraftFromConfig(snap.config);
    }
    showToast('代理配置已保存并同步至受管启动器', 'success');
    void runDiagnostics(false);
  } catch (err) {
    showToast(`保存失败: ${err.message}`, 'danger');
  } finally {
    state.saving = false;
    render();
  }
}

async function repairLauncher() {
  try {
    const snap = await callBackend('app_repair_launcher', {});
    if (snap) state.snapshot = snap;
    showToast('已修复并同步 Antigravity (Monitor).app 受管启动器', 'success');
    render();
  } catch (err) {
    showToast(`修复失败: ${err.message}`, 'danger');
  }
}

async function relaunchHost() {
  if (state.relaunching) return;
  state.relaunching = true;
  render();
  try {
    const res = await callBackend('app_relaunch_host', {});
    if (res?.ok) {
      showToast('正在优雅退出并经受管启动器带代理重开 Antigravity…', 'info');
    } else {
      state.relaunching = false;
      showToast(res?.error || '重启触发失败', 'danger');
      render();
    }
  } catch (err) {
    state.relaunching = false;
    showToast(`重启失败: ${err.message}`, 'danger');
    render();
  }
}

async function clearLauncherLogs() {
  try {
    const snap = await callBackend('app_clear_logs', {});
    if (snap) state.snapshot = snap;
    showToast('已清空启动器日志', 'info');
    render();
  } catch (err) {
    showToast(`清空失败: ${err.message}`, 'danger');
  }
}

async function openExternalUrl(url) {
  if (!url) return;
  try {
    if (typeof app.openLink === 'function') {
      await app.openLink({ url });
      return;
    }
  } catch {
    // Fallback below
  }
  try {
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch {
    showToast(`请访问: ${url}`, 'info');
  }
}

async function checkUpdate({ force = true, silent = false } = {}) {
  if (state.updateChecking || state.updateInstalling) return;
  state.updateChecking = true;
  render();
  try {
    const upd = await callBackend('app_check_update', { force });
    if (upd) {
      state.updateStatus = upd;
      if (!silent) {
        if (upd.error) {
          showToast(`检查更新失败: ${upd.error}`, 'danger');
        } else if (upd.hasUpdate) {
          showToast(`发现新版本 v${upd.latestVersion}（当前 v${upd.currentVersion}）`, 'success');
        } else {
          showToast(`当前已是最新版本 (v${upd.currentVersion})`, 'success');
        }
      }
    }
  } catch (err) {
    if (!silent) showToast(`检查更新失败: ${err.message}`, 'danger');
  } finally {
    state.updateChecking = false;
    render();
  }
}

async function performUpdate() {
  if (state.updateInstalling) return;
  state.updateInstalling = true;
  render();
  try {
    const res = await callBackend('app_perform_update', {});
    if (res?.updateStatus) {
      state.updateStatus = res.updateStatus;
    }
    if (res?.ok) {
      showToast(res.message || `已升级至 v${res.currentVersion}`, 'success');
      await refreshStatus({ silent: true });
    } else {
      showToast(`更新失败: ${res?.error || '未知错误'}`, 'danger');
    }
  } catch (err) {
    showToast(`更新失败: ${err.message}`, 'danger');
  } finally {
    state.updateInstalling = false;
    render();
  }
}

function renderLayerRow(title, subtitle, item) {
  if (!item) {
    return `
      <div class="diag-row">
        <div class="diag-meta">
          <div class="diag-title">${esc(title)}</div>
          <div class="diag-sub">${esc(subtitle)}</div>
        </div>
        <span class="badge neutral">待检测</span>
      </div>`;
  }
  const ok = Boolean(item.ok);
  const latency = item.latencyMs != null ? `${item.latencyMs} ms` : '';
  return `
    <div class="diag-row">
      <div class="diag-meta">
        <div class="diag-title">${esc(title)}</div>
        <div class="diag-sub">${esc(item.detail || subtitle)}</div>
      </div>
      <div class="diag-right">
        ${latency ? `<span class="latency">${esc(latency)}</span>` : ''}
        <span class="badge ${ok ? 'ok' : 'err'}">${ok ? '正常' : '异常'}</span>
      </div>
    </div>`;
}

function render() {
  const root = document.getElementById('app');
  if (!root) return;

  if (!state.snapshot) {
    root.innerHTML = `
      <div class="shell">
        <div class="card loading-card">
          <div class="spinner"></div>
          <div>正在读取 macOS 代理与受管启动器状态…</div>
        </div>
      </div>`;
    return;
  }

  const { config, launcherStatus, discovery, hostStatus, recentLogs, shellHelperPath } = state.snapshot;
  const eff = discovery?.effective || {};
  const draft = state.draft || config;
  const desktopLauncher = launcherStatus?.desktop || {};
  const scannedPorts = discovery?.scannedPorts || [];
  const sysProxy = discovery?.systemProxy || {};
  const diag = state.diag;
  const upd = state.updateStatus || state.snapshot?.updateStatus || { currentVersion: '1.1.0', hasUpdate: false };

  const statusTone = hostStatus?.needsRelaunch
    ? 'warn'
    : eff.active
      ? 'ok'
      : 'neutral';
  const heroTitle = eff.active
    ? `代理就绪 · ${eff.protocol.toUpperCase()} ${eff.host}:${eff.port}`
    : '当前为直连模式（未启用代理）';

  root.innerHTML = `
    <div class="shell">
      ${
        state.toast
          ? `<div class="toast toast-${esc(state.toastType)}">${esc(state.toast)}</div>`
          : ''
      }

      <!-- Top Hero -->
      <div class="card hero-card tone-${statusTone}">
        <div class="hero-top">
          <div>
            <div class="eyebrow-row">
              <span class="eyebrow">Antigravity Proxy · macOS 免 TUN</span>
              <span class="ver-pill">v${esc(upd.currentVersion || '1.1.0')}</span>
            </div>
            <div class="hero-title">${esc(heroTitle)}</div>
            <div class="hero-sub">来源：${esc(sourceLabel(eff.source))}</div>
          </div>
          <div class="btn-row">
            <button class="btn ghost sm" id="btn-check-update" title="经代理通道检查 GitHub 最新 Release" ${state.updateChecking || state.updateInstalling ? 'disabled' : ''}>
              ${state.updateChecking ? '检查中…' : upd.hasUpdate ? `⬆️ 有更新 v${esc(upd.latestVersion)}` : '检查更新'}
            </button>
            <button class="btn ghost sm" id="btn-refresh" title="刷新实时状态">刷新</button>
          </div>
        </div>

        ${
          upd.hasUpdate
            ? `
          <div class="update-banner">
            <div class="update-meta">
              <div class="update-title">发现新版本 <code>v${esc(upd.latestVersion)}</code>（当前 <code>v${esc(upd.currentVersion)}</code>）</div>
              ${
                upd.releaseNotes
                  ? `<div class="update-notes">${esc(upd.releaseNotes.split(/\r?\n/).slice(0, 3).join(' · '))}</div>`
                  : `<div class="update-notes">支持一键自动备份覆盖与插件热重载，不影响本机代理配置。</div>`
              }
            </div>
            <div class="btn-row">
              <button class="btn ghost sm" id="btn-open-release">更新说明</button>
              <button class="btn primary sm" id="btn-perform-update" ${state.updateInstalling ? 'disabled' : ''}>
                ${state.updateInstalling ? '正在升级…' : '立即一键更新'}
              </button>
            </div>
          </div>`
            : ''
        }

        <div class="pills-grid">
          <div class="status-pill">
            <span class="dot ${desktopLauncher.patched ? 'ok' : 'warn'}"></span>
            <span>受管启动器：${desktopLauncher.patched ? '已协同守护' : desktopLauncher.exists ? '未打补丁' : '未创建'}</span>
            ${
              !desktopLauncher.patched
                ? `<button class="link-btn" id="btn-repair-inline">一键修复</button>`
                : ''
            }
          </div>
          <div class="status-pill">
            <span class="dot ${hostStatus?.hasDebugPort ? 'ok' : 'warn'}"></span>
            <span>Usage Monitor 调试口：${hostStatus?.hasDebugPort ? '已开启' : '未开启'}</span>
          </div>
          <div class="status-pill">
            <span class="dot ${hostStatus?.needsRelaunch ? 'warn' : 'ok'}"></span>
            <span>进程状态：${hostStatus?.needsRelaunch ? '需重启生效' : '已同步生效'}</span>
          </div>
        </div>

        ${
          hostStatus?.needsRelaunch
            ? `
          <div class="relaunch-banner">
            <div class="relaunch-text">
              <strong>提示：</strong>${esc(hostStatus.statusSummary)}。点击右侧按钮将通过 <code>Antigravity (Monitor).app</code> 重启，同时激活代理与 Usage Monitor 监控胶囊。
            </div>
            <button class="btn primary" id="btn-relaunch" ${state.relaunching ? 'disabled' : ''}>
              ${state.relaunching ? '正在重启…' : '立即带代理重启'}
            </button>
          </div>`
            : `
          <div class="relaunch-subtle">
            <span>主进程参数：<code>${esc(hostStatus?.electronProxyArg || 'DIRECT')}</code> · 后端继承：<code>${esc(hostStatus?.lsEnvProxy || 'DIRECT')}</code></span>
            <button class="btn ghost sm" id="btn-relaunch" ${state.relaunching ? 'disabled' : ''}>
              ${state.relaunching ? '重启中…' : '重拉客户端'}
            </button>
          </div>`
        }
      </div>

      <!-- Mode & Configuration -->
      <div class="card">
        <div class="section-head">
          <div class="section-title">代理模式与配置</div>
          <label class="switch-label" title="若受管启动器被覆盖，下次启动时自动补回智能代理脚本">
            <input type="checkbox" id="chk-patch-guard" ${draft.patchGuard ? 'checked' : ''} />
            <span>启动器自动守护</span>
          </label>
        </div>

        <div class="seg-tabs">
          <button class="seg-btn ${draft.mode === 'auto' ? 'active' : ''}" data-mode="auto">智能自动探测</button>
          <button class="seg-btn ${draft.mode === 'manual' ? 'active' : ''}" data-mode="manual">手动指定端口</button>
          <button class="seg-btn ${draft.mode === 'direct' ? 'active' : ''}" data-mode="direct">直连禁用</button>
        </div>

        ${
          draft.mode === 'auto'
            ? `
          <div class="mode-box">
            <div class="mode-desc">
              每次双击 <code>Antigravity (Monitor).app</code> 启动时，毫秒级优先读取 macOS 系统代理，若未开系统代理则自动扫描本机活跃端口（Clash / Surge / Mihomo / V2Ray）；代理软件关闭时自动回退直连，绝不断网。
            </div>
            <div class="detected-list">
              <div class="detected-item">
                <span>macOS 系统代理 (<code>scutil --proxy</code>)</span>
                <span class="mono">${
                  sysProxy.enabled
                    ? `${esc(sysProxy.protocol)}://${esc(sysProxy.host)}:${esc(sysProxy.port)}`
                    : '未开启（不影响端口自动扫描）'
                }</span>
              </div>
              ${
                scannedPorts.length > 0
                  ? scannedPorts
                      .map(
                        (p) => `
                  <div class="detected-item">
                    <span>本机活跃端口 <code>127.0.0.1:${esc(p.port)}</code> <span class="sub-tag">${esc(p.label)}</span></span>
                    <button class="btn ghost xs btn-pin-port" data-port="${esc(p.port)}" data-proto="${esc(p.protocol)}">固定此端口</button>
                  </div>`
                      )
                      .join('')
                  : `<div class="detected-item muted">暂未扫描到常见本地代理端口（7890 / 7897 / 6152 / 10808 等）</div>`
              }
            </div>
            ${
              config.mode !== 'auto'
                ? `<div class="form-actions"><button class="btn primary" id="btn-save" ${state.saving ? 'disabled' : ''}>保存并启用自动探测</button></div>`
                : ''
            }
          </div>`
            : draft.mode === 'manual'
              ? `
          <div class="mode-box">
            <div class="form-grid">
              <div class="field">
                <label>协议类型</label>
                <select id="inp-type">
                  <option value="auto" ${draft.type === 'auto' ? 'selected' : ''}>自动识别 (推荐)</option>
                  <option value="http" ${draft.type === 'http' ? 'selected' : ''}>HTTP / Mixed</option>
                  <option value="socks5" ${draft.type === 'socks5' ? 'selected' : ''}>SOCKS5</option>
                </select>
              </div>
              <div class="field">
                <label>代理主机</label>
                <input type="text" id="inp-host" value="${esc(draft.host)}" placeholder="127.0.0.1" />
              </div>
              <div class="field">
                <label>代理端口</label>
                <input type="number" id="inp-port" value="${esc(draft.port)}" min="1" max="65535" placeholder="7890" />
              </div>
            </div>

            ${
              scannedPorts.length > 0
                ? `<div class="quick-ports">
                    <span>检测到本机可用端口：</span>
                    ${scannedPorts
                      .map(
                        (p) =>
                          `<button class="chip-btn btn-fill-port" data-port="${esc(p.port)}" data-proto="${esc(p.protocol)}">127.0.0.1:${esc(p.port)} (${esc(p.capabilities.toUpperCase())})</button>`
                      )
                      .join('')}
                  </div>`
                : ''
            }

            <div class="form-grid two-col">
              <div class="field">
                <label>用户名（可选，仅环境代理）</label>
                <input type="text" id="inp-user" value="${esc(draft.username)}" placeholder="留空表示无认证" />
              </div>
              <div class="field">
                <label>密码（可选）</label>
                <input type="password" id="inp-pass" value="${esc(draft.password)}" placeholder="留空表示无认证" />
              </div>
            </div>

            <label class="check-row">
              <input type="checkbox" id="chk-fallback" ${draft.fallbackDirect ? 'checked' : ''} />
              <span>当该代理端口未启动时，自动回退直连启动（防止关闭代理软件后无法联网）</span>
            </label>

            <div class="form-actions">
              <button class="btn ghost" id="btn-test-draft" ${state.diagLoading ? 'disabled' : ''}>测试此配置</button>
              <button class="btn primary" id="btn-save" ${state.saving ? 'disabled' : ''}>${state.saving ? '保存中…' : '保存配置'}</button>
            </div>
          </div>`
              : `
          <div class="mode-box">
            <div class="mode-desc">
              直连模式下不会注入任何代理参数，但依然保留 <code>--remote-debugging-port=0</code> 供 Usage Monitor 正常工作（适合已开启全局 TUN 模式时使用）。
            </div>
            ${
              config.mode !== 'direct'
                ? `<div class="form-actions"><button class="btn primary" id="btn-save" ${state.saving ? 'disabled' : ''}>保存并切为直连</button></div>`
                : ''
            }
          </div>`
        }
      </div>

      <!-- 3-Layer Connectivity & Exit IP -->
      <div class="card">
        <div class="section-head">
          <div>
            <div class="section-title">出口 IP 与 Gemini 三层连通检测</div>
            <div class="section-sub">经由当前选定代理通道实测 Google 登录、Gemini 区域限制与 CloudCode 对话上游</div>
          </div>
          <button class="btn ghost sm" id="btn-run-diag" ${state.diagLoading ? 'disabled' : ''}>
            ${state.diagLoading ? '检测中…' : '重新检测'}
          </button>
        </div>

        <div class="ip-banner">
          <div class="ip-label">当前代理出口 IP</div>
          <div class="ip-value">
            ${
              state.diagLoading && !diag
                ? '<span class="muted">正在探测出口 IP…</span>'
                : diag?.exitIp?.ok
                  ? `<code>${esc(diag.exitIp.ip)}</code> <span class="ip-geo">${esc([diag.exitIp.country, diag.exitIp.region, diag.exitIp.isp].filter(Boolean).join(' · '))}</span>`
                  : diag?.exitIp?.error
                    ? `<span class="err-text">${esc(diag.exitIp.error)}</span>`
                    : '<span class="muted">点击右上角「重新检测」获取</span>'
            }
          </div>
        </div>

        <div class="diag-list">
          ${renderLayerRow(
            '1. Google 账号认证 (oauth2.googleapis.com)',
            '决定账号登录与 OAuth 令牌刷新是否顺畅',
            diag?.layers?.oauth
          )}
          ${renderLayerRow(
            '2. Gemini API 与节点区域校验',
            '检测出口 IP 是否触发 User location is not supported',
            diag?.layers?.gemini
          )}
          ${renderLayerRow(
            '3. Antigravity CloudCode 对话上游',
            '检测 Agent 核心推理流与配额查询连通性',
            diag?.layers?.cloudcode
          )}
        </div>
      </div>

      <!-- CLI & Logs -->
      <div class="card">
        <div class="section-head">
          <div class="section-title">受管启动器与终端工具</div>
          <div class="btn-row">
            <button class="btn ghost xs" id="btn-repair">重新同步启动器</button>
            <button class="btn ghost xs" id="btn-toggle-logs">${state.logsExpanded ? '收起日志' : '查看启动日志'}</button>
          </div>
        </div>
        <div class="cli-tip">
          应用内终端及子代理会自动继承代理；若你在外部 iTerm2 / 系统终端单独运行 <code>agy</code> CLI，可按需执行：
          <div class="code-line"><code>source ${esc(shellHelperPath || '~/.config/antigravity-proxy/shell-env.sh')}</code></div>
        </div>

        ${
          state.logsExpanded
            ? `
          <div class="log-box">
            <div class="log-toolbar">
              <span>~/.config/antigravity-proxy/launcher.log（最近 ${recentLogs?.length || 0} 条）</span>
              <button class="link-btn" id="btn-clear-logs">清空日志</button>
            </div>
            <pre class="log-pre">${
              recentLogs && recentLogs.length > 0
                ? esc(recentLogs.slice().reverse().join('\n'))
                : '暂无启动记录'
            }</pre>
          </div>`
            : ''
        }
      </div>
    </div>
  `;

  bindEvents();
}

function bindEvents() {
  document.getElementById('btn-refresh')?.addEventListener('click', () => refreshStatus({ silent: false }));
  document.getElementById('btn-check-update')?.addEventListener('click', () => checkUpdate({ force: true, silent: false }));
  document.getElementById('btn-perform-update')?.addEventListener('click', () => performUpdate());
  document.getElementById('btn-open-release')?.addEventListener('click', () => {
    const url = state.updateStatus?.releaseUrl || 'https://github.com/TheMGVA/antigravity-proxy-macos/releases/latest';
    void openExternalUrl(url);
  });
  document.getElementById('btn-relaunch')?.addEventListener('click', () => relaunchHost());
  document.getElementById('btn-repair')?.addEventListener('click', () => repairLauncher());
  document.getElementById('btn-repair-inline')?.addEventListener('click', () => repairLauncher());
  document.getElementById('btn-run-diag')?.addEventListener('click', () => runDiagnostics(false));
  document.getElementById('btn-test-draft')?.addEventListener('click', () => {
    captureFormIntoDraft();
    void runDiagnostics(true);
  });
  document.getElementById('btn-save')?.addEventListener('click', () => {
    captureFormIntoDraft();
    void saveDraftConfig();
  });
  document.getElementById('chk-patch-guard')?.addEventListener('change', (e) => {
    captureFormIntoDraft();
    void saveDraftConfig({ patchGuard: Boolean(e.target.checked) });
  });
  document.getElementById('btn-toggle-logs')?.addEventListener('click', () => {
    state.logsExpanded = !state.logsExpanded;
    render();
  });
  document.getElementById('btn-clear-logs')?.addEventListener('click', () => clearLauncherLogs());

  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      captureFormIntoDraft();
      const nextMode = btn.getAttribute('data-mode') || 'auto';
      state.draft = { ...(state.draft || {}), mode: nextMode };
      if (nextMode === 'auto' || nextMode === 'direct') {
        void saveDraftConfig({ mode: nextMode });
      } else {
        render();
      }
    });
  });

  document.querySelectorAll('.btn-pin-port').forEach((btn) => {
    btn.addEventListener('click', () => {
      const port = Number(btn.getAttribute('data-port')) || 7890;
      const proto = btn.getAttribute('data-proto') || 'auto';
      void saveDraftConfig({
        mode: 'manual',
        host: '127.0.0.1',
        port,
        type: proto === 'socks5' ? 'socks5' : 'http',
      });
    });
  });

  document.querySelectorAll('.btn-fill-port').forEach((btn) => {
    btn.addEventListener('click', () => {
      captureFormIntoDraft();
      const port = Number(btn.getAttribute('data-port')) || 7890;
      const proto = btn.getAttribute('data-proto') || 'auto';
      state.draft = {
        ...state.draft,
        host: '127.0.0.1',
        port,
        type: proto === 'socks5' ? 'socks5' : 'http',
      };
      render();
    });
  });
}

function captureFormIntoDraft() {
  if (!state.draft) return;
  const typeEl = document.getElementById('inp-type');
  const hostEl = document.getElementById('inp-host');
  const portEl = document.getElementById('inp-port');
  const userEl = document.getElementById('inp-user');
  const passEl = document.getElementById('inp-pass');
  const fbEl = document.getElementById('chk-fallback');
  if (typeEl) state.draft.type = typeEl.value;
  if (hostEl) state.draft.host = hostEl.value.trim() || '127.0.0.1';
  if (portEl) state.draft.port = Number(portEl.value) || 0;
  if (userEl) state.draft.username = userEl.value.trim();
  if (passEl) state.draft.password = passEl.value;
  if (fbEl) state.draft.fallbackDirect = Boolean(fbEl.checked);
}

function applyThemeContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
}

app.ontoolinput = () => {
  render();
};

app.ontoolresult = (result) => {
  if (result?.structuredContent && result.structuredContent.config) {
    state.snapshot = result.structuredContent;
    if (state.snapshot.updateStatus) state.updateStatus = state.snapshot.updateStatus;
    syncDraftFromConfig(state.snapshot.config);
    render();
    if (!state.diag && !state.diagLoading) {
      void runDiagnostics(false);
    }
    void checkUpdate({ force: false, silent: true });
  }
};

app.onhostcontextchanged = (ctx) => {
  applyThemeContext(ctx);
};

async function boot() {
  render();
  try {
    await app.connect();
    applyThemeContext(app.getHostContext());
    if (!state.snapshot) {
      await refreshStatus({ silent: true });
    }
    if (!state.diag && !state.diagLoading) {
      void runDiagnostics(false);
    }
    void checkUpdate({ force: false, silent: true });
  } catch (err) {
    const root = document.getElementById('app');
    if (root) {
      root.innerHTML = `<div class="shell"><div class="card">面板初始化失败: ${esc(err?.message || String(err))}</div></div>`;
    }
  }
}

void boot();
