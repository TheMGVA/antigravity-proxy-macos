# Antigravity Proxy for macOS (`antigravity-proxy`)

专为 **macOS 版 Google Antigravity** 打造的**免 TUN、免系统代理、零重签名**智能代理控制面板插件，并与 [Usage & Speed Monitor (`usage-monitor`)](https://github.com/yuhuan-dev/antigravity-usage-monitor) 的 `~/Applications/Antigravity (Monitor).app` 受管启动器深度协同守护。

> [!TIP]
> **为什么 macOS 版 Antigravity 默认不开 TUN 连不上？**
> Google Antigravity 的核心后端 `language_server`（Go 编译二进制）默认不会读取 macOS 系统代理设置（`scutil --proxy`），仅识别进程环境变量 `HTTPS_PROXY`。
> 本插件在不触碰 `/Applications/Antigravity.app` 官方代码签名的前提下，通过升级（或自动创建）受管启动器 `~/Applications/Antigravity (Monitor).app`，在启动瞬间自动探测本机代理端口并同时向 Electron 主进程与 `language_server` 后端注入代理——**即使 Clash Verge / Surge / Mihomo 同时关闭「系统代理」与「TUN 模式」，只要代理软件在后台运行并选好节点即可稳定直连！**

---

## 核心特性

1. **免 TUN + 免系统代理（双关直连本机代理端口）**
   - `智能自动探测 (auto)` 模式启动时毫秒级优先检测 macOS 系统代理（`scutil --proxy`）；若未开启系统代理，自动扫描本机活跃代理端口（`7890 / 7897 / 7891 / 6152 / 6153 / 10808 / 10809 / 1080 / 1087 / 8888`），并自动握手识别 `HTTP / Mixed` 与 `SOCKS5` 协议。
   - 当代理软件未运行时**自动无感回退直连启动**，绝不会导致断网打不开应用；亦支持手动固定指定主机/端口或一键切换直连模式。
2. **零重签名、零复制应用包**
   - 完全不修改 `/Applications/Antigravity.app` 原版安装包，不注入 `dylib`，不影响 macOS 钥匙串（Keychain）免密授权、TCC 隐私权限与 Antigravity 官方自动更新。
3. **与 `Usage & Speed Monitor` 100% 协同共生**
   - 完整保留 `com.yuhuan.usageMonitor.managedWrapper` 标识与 `--remote-debugging-port=0` 调试口，并通过 `<-loopback>` 与本地回环豁免列表确保 `127.0.0.1` 本地监控与 CloudCode 反代绝不误走外部代理。
   - 内置 **Patch Guard（启动器自动守护）**：若受管启动器被重置，插件启动或保存配置时会自动无感补回智能代理逻辑；即使未安装 `usage-monitor` 也可独立自动生成受管启动器。
4. **出口 IP 归属地 + Gemini 三层连通诊断**
   - 内置原生 MCP App 可视化控制面板（自动适配浅色/深色主题），一键经由当前代理通道实测：
     1. **当前代理出口 IP 与地区/ISP**
     2. **Google OAuth 账号认证 (`oauth2.googleapis.com`)**
     3. **Gemini API 连通与节点区域限制校验**（精准识别香港等不支持地区并返回切换建议）
     4. **Antigravity CloudCode 核心对话上游延迟**
5. **近零上下文开销**
   - 仅向模型注册 1 个惰性加载（Lazy）入口工具 `open_proxy_panel`，面板内部所有交互动作均标记 `visibility: ["app"]` 对模型隐藏，日常对话几乎零 Token 占用。

---

## 安装步骤（macOS 开箱即用）

Antigravity 自带 Node.js 运行时，**无需额外安装任何 npm 依赖**（仓库已内置预构建的单文件 `ui/panel.html`）。

### 方式 A：命令行一键克隆安装（推荐，后续可直接 `git pull` 更新）

```bash
git clone https://github.com/TheMGVA/antigravity-proxy-macos.git ~/.gemini/config/plugins/antigravity-proxy
```

### 方式 B：下载 Release ZIP 解压安装

前往 [Releases](https://github.com/TheMGVA/antigravity-proxy-macos/releases/latest) 下载 `antigravity-proxy.zip`，解压后将 `antigravity-proxy` 文件夹放入：

```text
~/.gemini/config/plugins/antigravity-proxy
```
*(请确保 `plugin.json` 直接位于 `~/.gemini/config/plugins/antigravity-proxy/plugin.json`。)*

---

## 使用方法

1. 安装后打开 Antigravity，在任意对话中输入 **「打开代理面板」**（或点击提示词卡片），即可在右侧分栏呼出 **Antigravity Proxy** 控制面板。
2. 首次使用时点击面板顶部的 **「立即带代理重启」**（后续日常直接从 Launchpad / Spotlight / Dock 打开 `Antigravity (Monitor)` 即可）。
3. **搭配 Clash Verge / Mihomo / Surge 的推荐姿势**：
   - 保持代理客户端在后台运行，分流模式选 **「规则 (Rule)」** 或 **「全局 (Global)」** 并选定支持 Gemini 的节点（如美/日/新等）；
   - **「系统代理 (System Proxy)」** 和 **「TUN 模式」** 均可按需关闭，切换节点实时生效，无需重启 Antigravity。
4. **可选外部终端辅助**：应用内终端与子代理已自动继承代理；若在外部 iTerm2 / 系统终端单独运行 `agy` CLI，可按需加载自动生成的辅助脚本：
   ```bash
   source ~/.config/antigravity-proxy/shell-env.sh
   ```

---

## 从源码重新构建面板 UI（可选）

仅在修改了 `src/panel-client.mjs` 或 `scripts/build-panel.mjs` 时需要运行：

```bash
npm install
npm run build:ui
```

---

## 数据与隐私说明

- **纯本地运行**：所有端口扫描与配置读写均在本机完成；连通性检测仅直连公开 IP 查询接口（`ipwho.is` / `ip.sb` / `cloudflare.com`）及 Google 官方端点，不收集或上传任何遥测与账号数据。
- **配置与代码分离**：用户运行期配置与启动日志仅保存在本机 `~/.config/antigravity-proxy/` 目录，插件目录保持纯净无个人数据。

---

## 开源协议与致谢

基于 [MIT License](LICENSE) 开源。

- 致谢 [yuaotian/antigravity-proxy](https://github.com/yuaotian/antigravity-proxy)（Windows 版透明代理注入思路启发）
- 致谢 [yuhuan-dev/antigravity-usage-monitor](https://github.com/yuhuan-dev/antigravity-usage-monitor)（macOS 受管启动器 `Antigravity (Monitor).app` 协同规范）
