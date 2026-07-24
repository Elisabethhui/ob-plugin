# Defuddle Transcript Fallback

一个 Obsidian 插件：当你用 Obsidian Web Clipper 保存 YouTube 笔记后，如果笔记里还没有字幕/translation 区块，插件会自动调用 Defuddle，并把 Defuddle 返回的 `## Transcript` 追加到这篇笔记末尾。

## 功能

- 监听 Obsidian 里新建或修改的 Markdown 笔记。
- 从 frontmatter 或正文里识别 YouTube URL。
- 请求 Defuddle：

  ```text
  https://defuddle.md/https://www.youtube.com/watch?v=...
  ```

- 把 Defuddle 返回的 `## Transcript` 追加到当前笔记。
- Obsidian 启动后会扫描最近的 clipping 笔记，补救插件关闭期间漏掉的 YouTube 笔记。
- 避免重复追加字幕。

注意：这个插件追加的是 Defuddle 返回的 YouTube transcript/字幕内容。它不会调用 LLM，也不会把英文字幕翻译成中文。

## 新 Obsidian 如何安装

假设你的 vault 叫 `Knowledge`，路径类似：

```text
/Users/你的用户名/Documents/Obsidian Vault/Knowledge
```

安装步骤：

1. 进入 vault 的插件目录：

   ```bash
   mkdir -p "/Users/你的用户名/Documents/Obsidian Vault/Knowledge/.obsidian/plugins"
   cd "/Users/你的用户名/Documents/Obsidian Vault/Knowledge/.obsidian/plugins"
   ```

2. 克隆插件：

   ```bash
   git clone git@github.com:Elisabethhui/ob-plugin.git defuddle-transcript-fallback
   ```

3. 重启 Obsidian。
4. 打开 `Settings -> Community plugins`。
5. 如果 Restricted mode 开着，先关闭 Restricted mode。
6. 启用 `Defuddle Transcript Fallback`。

## 如何更新

进入插件目录：

```bash
cd "/Users/你的用户名/Documents/Obsidian Vault/Knowledge/.obsidian/plugins/defuddle-transcript-fallback"
git pull
```

然后重启 Obsidian，或者在 Community plugins 里禁用再启用这个插件。

## 如何使用

1. 在浏览器里打开一个 YouTube 视频。
2. 用 Obsidian Web Clipper 保存到 vault，通常保存到 `Clippings`。
3. 插件会等待几秒，避免 Web Clipper 还没写完文件。
4. 如果这篇笔记包含 YouTube URL，并且还没有可用的字幕/translation 区块，插件会自动追加 Defuddle 的 transcript。

插件会把下面这些标题视为“已经有字幕或翻译”，避免重复追加：

- `## Transcript`
- `## Translation`
- `## Translate`
- `## 翻译`
- `## 字幕`

## 设置项

在 Obsidian 里打开 `Settings -> Defuddle Transcript Fallback`：

- `Auto append transcripts`：是否自动追加。
- `Transcript heading`：用于识别 transcript 的主标题，默认 `## Transcript`。
- `Minimum transcript length`：已有字幕少于这个长度时，会认为不可用。
- `Scan recent notes on load`：Obsidian 启动后是否扫描最近笔记。
- `Scan folder`：启动时扫描哪个文件夹，默认 `Clippings`。
- `Recent note scan limit`：启动时最多检查多少篇最近笔记。
- `Append delay`：Web Clipper 写入笔记后等待多久再处理。

## 网络与翻墙说明

这个插件是在 Obsidian 内部请求 Defuddle，不是在浏览器里请求。

所以你需要注意：

- 如果你所在网络打不开 `https://defuddle.md`，插件就不能追加字幕。
- 如果访问 YouTube 或 Defuddle 需要翻墙/代理，那么 Obsidian 也需要能走同样的网络。
- 浏览器能打开 Defuddle，不一定代表 Obsidian 插件能请求成功，因为 Obsidian 是 Electron 应用，代理行为可能和浏览器不同。
- 在 YouTube 受限的网络环境里，建议开启系统级代理/VPN，并确认 Obsidian 能访问 Defuddle。

至少要保证 Obsidian 能访问：

```text
https://defuddle.md
```

## 排查问题

插件会把最近的处理记录写到：

```text
<你的 vault>/.obsidian/plugins/defuddle-transcript-fallback/data.json
```

查看里面的 `recentAttempts`，可以看到每篇笔记是：

- `appended`：已经追加成功。
- `skipped`：跳过，例如没有 YouTube URL，或已经有字幕。
- `failed`：Defuddle 返回了内容，但里面没有可用 transcript。
- `error`：请求或处理过程报错。

常见原因：

- Obsidian 不能访问 Defuddle。
- Defuddle 返回了很短的页面，而不是完整 transcript。
- 笔记里没有 YouTube URL。
- 笔记已经有 `## Transcript` / `## Translation` / `## 翻译` 等区块。
- 插件关闭时创建了笔记，之后需要靠启动补扫修复。

## 文件说明

- `manifest.json`：Obsidian 插件元信息。
- `main.js`：插件主逻辑。
- `styles.css`：样式占位文件。
