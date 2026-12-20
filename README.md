# Antigravity 中文增强（antigravity-zh-hud）

给 [Google Antigravity](https://antigravity.google) 桌面版（macOS）做的插件，提供三项功能：

1. **完整界面汉化**：直接启用 Antigravity 内置的官方简体中文语言包（7,300+ 条），并用补充词典覆盖服务端返回的额度文案，覆盖菜单、设置页、侧边栏、弹窗和提示文字。
2. **用量悬浮面板**：窗口右下角有一个精致的毛玻璃小胶囊，默认显示「上下文 % · 5h % · 周 % · 重置时间」，鼠标移上去会展开完整卡片。
3. **任务提醒**：任务结束、Agent 停下来等你确认时播放提示音；电脑静音时不出声。悬浮胶囊会弹跳一下并出现红点，侧边栏对应的对话旁边也会出现小红点（和 Codex 类似）。

> English: Full Chinese UI (powered by Antigravity's built-in official `zh-CN` catalog + supplemental dictionary), a sleek in-window usage HUD (context window, 5-hour & weekly model quotas, reset time, plan credits), and sound + red-dot alerts when a task finishes or the agent waits for you. macOS only.

---

## 功能一览

| 功能 | 普通启动 | 增强模式 |
|---|:---:|:---:|
| 任务结束提示音（成功或失败都用同一种） | ✅ | ✅ |
| 「Agent 等你确认」提示音（提问、命令或权限待批准） | ✅ | ✅ |
| Antigravity 不在前台时弹系统通知横幅 | ✅ | ✅（官方图标 + 点击跳回对应对话） |
| macOS 底部程序坞（Dock）未读红点数字角标（`⌘Tab` 同步） | — | ✅ |
| 侧边「用量面板」（对话标题栏 `+` 菜单里打开） | ✅ | ✅ |
| 界面汉化 | — | ✅ |
| 窗口内悬浮胶囊（鼠标悬停展开） | — | ✅ |
| 侧边栏对话小红点、胶囊弹跳 | — | ✅ |

### 面板显示的信息

- 当前对话上下文：已用 / 上限、百分比、剩余可容纳 token 数、多色进度条
- 上下文构成：对话、工具、系统提示、技能、插件、子智能体各占多少
- 当前模型和思考等级、**5 小时额度**与**每周额度**（各自剩余百分比、重置倒计时与重置时间，并标出「以此为准」的受限窗口），数据直接来自软件「设置 → 模型」同一接口（`RetrieveUserQuotaSummary`）
- 全部模型额度一览：按模型组（如 Gemini、Claude · GPT）对照显示 5 小时与每周额度
- 上一轮的输入、输出、缓存命中 token 及缓存命中率
- 套餐和积分，例如 Google AI Ultra、Prompt / Flow credits
- 任务状态：运行计时，或上次完成时间
- 上下文超过 85% 时提醒（胶囊变黄），超过 95% 时胶囊变红并闪烁，提示你用 `/compact`
- 新消息：已结束或在等你确认、但你还没看的对话，点一下就能跳过去

## 安装

需要 macOS 和 Antigravity 桌面版 2.x。

```bash
git clone https://github.com/Wardell-Stephen-CurryII/antigravity-zh-hud.git
cd antigravity-zh-hud
./scripts/install.sh
```

安装脚本会做两件事：

- 把插件链接到 `~/.gemini/config/plugins/antigravity-zh-hud`。Antigravity 会自动发现它，在「插件 → 已安装」里可以开关。如果想复制而不是链接，用 `./scripts/install.sh --copy`。
- 在 `~/Applications` 创建 **Antigravity 中文增强.app**，用来以增强模式启动 Antigravity。

卸载：`./scripts/install.sh --uninstall`

## 使用

### 普通启动

插件启用后，提示音和侧边用量面板直接可用。打开面板：在对话标题栏点 `+`，选「用量面板」。面板里还能试听提示音、设置通知横幅何时出现。

### 增强模式（界面汉化 + 悬浮胶囊 + 小红点）

打开「应用程序」里的 **Antigravity 中文增强**。它会提示你重启 Antigravity（正在运行的任务会被中断，对话记录不会丢），然后用增强模式重新打开。

也可以直接在终端运行：

```bash
./scripts/launch-enhanced.sh        # 会先询问
./scripts/launch-enhanced.sh --yes  # 不询问直接重启
```

想退出增强模式，正常退出 Antigravity，再用平常的方式打开即可。

> [!WARNING]
> 增强模式使用 Antigravity（Electron）**自带**的 `--remote-debugging-port` 启动参数，不会修改安装包。但在这段时间里，本机会有一个只监听 `127.0.0.1` 的调试端口，本机其他程序理论上也能连上去控制 Antigravity 窗口。介意的话就用普通方式启动，只用提示音和侧边面板。

## 设置

设置可以在侧边面板里改，也可以直接编辑 `~/.gemini/antigravity/plugin_data/antigravity-zh-hud/config.json`。没写的项使用 [config.default.json](config.default.json) 里的默认值。

```json
{
  "enabled": true,
  "sound": {
    "done": "assets/sounds/task-done.wav",
    "ask": "assets/sounds/need-input.wav",
    "volume": 1
  },
  "banner": "background",
  "dockBadge": true,
  "hud": { "enabled": true, "contextWarn": 0.85, "contextDanger": 0.95 },
  "translate": { "enabled": true }
}
```

- `sound.done` / `sound.ask`：任意 `.aiff`、`.wav`、`.mp3` 文件路径。macOS 自带的音效在 `/System/Library/Sounds/`。
- `banner`：`background` 表示只在 Antigravity 不在前台时弹横幅，`always` 总是弹，`never` 从不弹。

> [!TIP]
> Antigravity 自己的「设置 → 通知」里也有「启用 Agent 提示音」和「启用 Agent 通知」。如果两边都开，可能会听到两次声音，建议只留一边。

## 工作原理

| 部分 | 文件 | 说明 |
|---|---|---|
| 提示音 | [hooks.json](hooks.json)、[scripts/notify.sh](scripts/notify.sh)、[scripts/alert.sh](scripts/alert.sh) | `Stop` 钩子在任务结束时触发，`PreToolUse(ask_question)` 在 Agent 提问时触发。用户自己取消、后台还有任务、子代理结束这几种情况不提醒。用 `afplay` 播放提示音，系统静音或音量为 0 时跳过。 |
| 数据和侧边面板 | [sidecars/hud](sidecars/hud) | 插件的 sidecar 进程只读查询本机 Antigravity 语言服务接口（`RetrieveUserQuotaSummary`、`GetUserStatus`、对话轨迹和上下文元数据），并检测「等待你批准」的状态。 |
| 增强模式 | [sidecars/hud/lib/cdp.mjs](sidecars/hud/lib/cdp.mjs)、[web/hud.js](sidecars/hud/web/hud.js)、[web/i18n.js](sidecars/hud/web/i18n.js) | 通过 Antigravity 自己的 DevTools 端口注入悬浮胶囊和翻译脚本。窗口加载时把 `/i18n/en.json` 切到内置的官方 `/i18n/zh-CN.json`，对已打开页面同时接管 `chrome.i18n.getMessage` 与 DOM 文本替换；小红点画在独立覆盖层上，不改动软件自己的 DOM。 |
| 补充词典 | [i18n/zh-CN.json](i18n/zh-CN.json) | 补充官方语言包里没有的字符串（例如服务端返回的额度文案）。聊天内容、代码块、输入框和用户自定义标题都不处理。 |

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
