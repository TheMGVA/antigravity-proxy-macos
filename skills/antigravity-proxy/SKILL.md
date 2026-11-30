---
name: antigravity-proxy
description: 管理 macOS 版 Antigravity 免 TUN 智能代理设置、测试出口 IP 与 Gemini 连通性、守护 Usage Monitor 受管启动器，以及打开 Antigravity Proxy 面板。当用户询问代理状态、更换代理端口、排查网络或打开代理面板时使用。
---

# Antigravity Proxy (macOS)

当用户希望查看或修改 Antigravity 代理配置、排查连不上 Google / Gemini / CloudCode、检查出口 IP，或修复 `Antigravity (Monitor).app` 受管启动器时：

1. 直接调用 `antigravity-proxy_panel` MCP 服务的 `open_proxy_panel` 工具，在右侧辅助分栏打开可视化控制面板。
2. 如用户在对话中给出了明确的新代理端口或模式，也可协助更新 `~/.config/antigravity-proxy/config.json` 与 `~/.config/antigravity-proxy/config.env`，并提醒用户在面板点击「立即带代理重启」使运行中主进程生效。
