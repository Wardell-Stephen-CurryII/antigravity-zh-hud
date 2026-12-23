# Antigravity 中文增强（antigravity-zh-hud）

给 [Google Antigravity](https://antigravity.google) 桌面版（macOS）做的插件，直接安装在官方「插件」体系内（无需第二个软件启动图标），提供三项功能：

1. **完整界面汉化**：直接启用 Antigravity 内置的官方简体中文语言包（7,500+ 条），并用补充词典修补未翻译词条与服务端动态文案，覆盖菜单、设置页、侧边栏、弹窗和提示文字（不干扰智能体本身的回复语言）。
2. **用量悬浮面板**：窗口右下角（可自由拖拽）有一个精致的毛玻璃小胶囊，默认显示「上下文 % · 5h % · 周 % · 重置时间」，鼠标移上去会展开完整卡片。
3. **任务提醒**：任务结束、Agent 停下来等你确认时播放提示音（电脑静音时不出声）；悬浮胶囊弹跳并出现红点，侧边栏对应对话旁出现小红点（类似 Codex），同时在 macOS 底部程序坞（Dock）图标上显示未读红点数字角标。

> English: Full Chinese UI (powered by Antigravity's built-in official `zh-CN` catalog + supplemental overrides), a sleek draggable usage HUD (context window, 5-hour & weekly model quotas, reset time, plan credits), and sound + red-dot + macOS Dock badge alerts when a task finishes or the agent waits for you. Managed directly from Antigravity's official **Plugins** menu. macOS only.

---

## 功能一览

| 功能 | 默认（自动增强模式） | 关闭自动增强时 |
|---|:---:|:---:|
| 官方左栏「插件 → 已安装」一键启用 / 停用 / 卸载 | ✅ | ✅ |
| 任务结束 &「等你确认」提示音（静音自动跳过） | ✅ | ✅ |
| 侧边「用量面板」（对话标题栏 `+` 菜单里打开） | ✅ | ✅ |
| 完整软件界面汉化 | ✅ | — |
| 窗口内悬浮用量胶囊（鼠标悬停展开、任意位置拖拽） | ✅ | — |
| 侧边栏对话小红点 + macOS 程序坞（Dock）红点数字角标 | ✅ | — |

### 面板显示的信息

- 当前对话上下文：已用 / 上限、百分比、剩余可容纳 token 数、多色进度条
- 上下文构成：对话、工具、系统提示、技能、插件、子智能体各占多少
- 当前模型和思考等级（实时同步输入框模型选择器）、**5 小时额度**与**每周 · 7天额度**（各自剩余百分比、重置倒计时与重置时间，并标出「以此为准」的受限窗口），数据直接来自软件「设置 → 模型」同一接口（`RetrieveUserQuotaSummary`）
- 全部模型额度一览：按模型组（如 Gemini、Claude · GPT）分框对照显示 5 小时与每周额度
- 上一轮的输入、输出、缓存命中 token 及缓存命中率
- 套餐和积分，例如 Google AI Ultra、Prompt / Flow credits
- 任务状态：运行计时，或上次完成时间
- 上下文超过 85% 时提醒（胶囊变黄），超过 95% 时胶囊变红并闪烁，提示你用 `/compact`
- 新消息：已结束或在等你确认、但你还没看的对话，点一下就能跳过去并自动消掉未读红点

## 安装

需要 macOS 和 Antigravity 桌面版 2.x。

```bash
git clone https://github.com/Wardell-Stephen-CurryII/antigravity-zh-hud.git
cd antigravity-zh-hud
./scripts/install.sh
```

安装脚本会把插件直接注册到 Antigravity 官方插件目录 `~/.gemini/config/plugins/antigravity-zh-hud`（如果想复制独立副本而不是软链接，用 `./scripts/install.sh --copy`），不会创建第二个应用图标。

卸载：在软件左栏「**插件 → 已安装 → Antigravity 中文增强**」里直接点删除/卸载，或运行 `./scripts/install.sh --uninstall`。

## 使用（单一官方入口，重启不失效）

1. **只用官方原版 `Antigravity` 图标**：平时从程序坞（Dock）、启动台或聚焦搜索正常打开 `Antigravity` 即可。
2. **启动与重启自动生效**：只要插件在左栏「**插件 → 已安装**」里处于启用状态，每次正常打开、重启或软件自动更新重启时，插件后台服务都会自动检测并以增强模式无缝热重启加载（约 1~2 秒，窗口位置与对话记录完整保留），**不会因为重启软件而失效**。
3. **官方插件开关实时控制**：
   - 在「**插件 → 已安装 → Antigravity 中文增强**」里**停用**插件：当前窗口的悬浮胶囊、小红点与翻译钩子会立即卸载，下次打开软件即为 100% 原版状态。
   - 中途重新**启用**插件：若当前会话尚未开启调试端口，会自动弹窗询问是否一键重启生效（有任务正在运行时绝不强行打断），也可以随时在对话右上角 `+ → 用量面板` 点击 **「立即重启进入增强模式」**。

> [!WARNING]
> 增强模式使用 Antigravity（Electron）**自带**的 `--remote-debugging-port=0` 启动参数，**绝不修改 `/Applications/Antigravity.app` 安装包**，不影响苹果代码签名与官方自动更新。运行期间本机会开启一个仅监听 `127.0.0.1` 的随机调试端口（权限由软件自身收紧为当前用户 `0600`）。如果你希望某次普通启动不自动进入增强模式，可在「用量面板」关闭「启动时自动进入增强模式」开关。

## 设置

设置可以在对话右上角 `+ → 用量面板` 里实时修改，也可以编辑 `~/.gemini/antigravity/plugin_data/antigravity-zh-hud/config.json`。未填写的项使用 [config.default.json](config.default.json) 的默认值。

```json
{
  "enabled": true,
  "autoEnhance": true,
  "sound": {
    "done": "assets/sounds/task-done.wav",
    "ask": "assets/sounds/need-input.wav",
    "volume": 1
  },
  "dockBadge": true,
  "hud": { "enabled": true, "contextWarn": 0.85, "contextDanger": 0.95 },
  "translate": { "enabled": true }
}
```

- `autoEnhance`：普通方式打开或重启官方 `Antigravity` 时，是否自动无缝切入增强模式（默认 `true`）。
- `sound.done` / `sound.ask`：任意 `.aiff`、`.wav`、`.mp3` 文件路径。macOS 自带的音效在 `/System/Library/Sounds/`。
- `dockBadge`：后台有未读完成或待确认对话时，是否在 macOS 底部程序坞（Dock）图标上显示未读数字角标。

> [!TIP]
> Antigravity 自己的「设置 → 通知」里也有「启用 Agent 提示音」和「启用 Agent 通知」。如果两边都开提示音，可能会听到两次声音，建议只留一边。

## 工作原理

| 部分 | 文件 | 说明 |
|---|---|---|
| 提示音 | [hooks.json](hooks.json)、[scripts/notify.sh](scripts/notify.sh)、[scripts/alert.sh](scripts/alert.sh) | `Stop` 钩子在任务结束时触发，`PreToolUse(ask_question)` 在 Agent 提问时触发。用户自己取消、后台还有任务、子代理结束这几种情况不提醒。用 `afplay` 播放提示音，系统静音或音量为 0 时跳过。 |
| 数据、侧边面板与自举 | [sidecars/hud](sidecars/hud)、[scripts/launch-enhanced.sh](scripts/launch-enhanced.sh) | 插件的 sidecar 进程随 Antigravity 自动启动，只读查询本机语言服务接口（`RetrieveUserQuotaSummary`、`GetUserStatus`、对话轨迹和上下文元数据）；检测到普通启动且无运行中任务时自动带 `--remote-debugging-port=0` 热重启一次，并在插件停用退出时自动清理注入脚本。 |
| 增强模式渲染 | [sidecars/hud/lib/cdp.mjs](sidecars/hud/lib/cdp.mjs)、[web/hud.js](sidecars/hud/web/hud.js)、[web/i18n.js](sidecars/hud/web/i18n.js) | 通过 Antigravity 自己的本机 DevTools 端口注入悬浮胶囊和翻译脚本。窗口加载时把 `/i18n/en.json` 切到内置的官方 `/i18n/zh-CN.json`，对已打开页面同时接管 `chrome.i18n.getMessage` 与 DOM 文本替换；小红点画在独立覆盖层上，不改动软件自己的 DOM。 |
| 补充词典 | [i18n/zh-CN.json](i18n/zh-CN.json) | 修补官方语言包漏翻词条并补充服务端动态英文文案。聊天内容、代码块、输入框和用户自定义标题都不处理。 |

> [!NOTE]
> 额度和上下文数据来自 Antigravity 本地的非公开接口，软件更新后可能需要跟着调整。软件界面改版后，部分翻译可能失效，失效的文字会显示回英文，不会影响使用。

## 帮忙补充翻译

增强模式运行时，界面上还没翻译的英文会被收集到：

```
~/.gemini/antigravity/plugin_data/antigravity-zh-hud/missing-i18n.json
```

把需要的条目按 `"English": "中文"` 的格式加进 [i18n/zh-CN.json](i18n/zh-CN.json) 的 `exact`，然后提交 PR 就行。增强模式下改了词典会自动热更新，不用重启。

## 开发

```bash
./scripts/dev-restart-sidecar.sh   # 改了 sidecar 后端代码后重启 sidecar
./scripts/package.sh               # 生成不含 git 记录的干净分发压缩包（dist/）

# 增强模式下的调试工具
node dev/cdp-eval.mjs 'document.title'   # 在 Antigravity 窗口里执行 JS
node dev/cdp-shot.mjs shot.png           # 截取 Antigravity 窗口
node dev/i18n-todo.mjs                   # 列出收集到但还没翻译的界面文字

# 用示例数据离线预览悬浮面板和翻译效果
python3 -m http.server 8799 --bind 127.0.0.1
open http://127.0.0.1:8799/dev/preview.html
```

调试日志：

- 钩子：`~/.gemini/antigravity/plugin_data/antigravity-zh-hud/hook.log`（在该目录下创建一个名为 `debug` 的空文件，会额外记录完整的钩子输入）
- sidecar：`~/.gemini/antigravity/sidecar_data/antigravity-zh-hud/hud/logs/sidecar.log`

## License

[MIT](LICENSE)
