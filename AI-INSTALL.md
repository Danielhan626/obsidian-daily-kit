# 给安装助手的说明 · v1.1.0

已有 v1.0.0 的库先按 [首次升级](UPGRADE.md) 操作，跳过本页首次安装步骤。

只操作使用者指定的现有笔记库。先核对库名和完整路径，不新建或注册第二个库，不写测试日记。目标不明确时先询问。

## 1. 核对来源

- 仓库为 [Danielhan626/obsidian-daily-kit](https://github.com/Danielhan626/obsidian-daily-kit)。用 [v1.1.0 ZIP](https://github.com/Danielhan626/obsidian-daily-kit/archive/refs/tags/v1.1.0.zip) 或使用者给的同版压缩包。下载公开版本无需 GitHub 登录。
- 先检查压缩包目录，拒绝绝对路径、上跳路径和符号链接。找到包含本说明、`plugins`、`snippets`、`templates` 的同一层目录。
- 检查 `SHA256SUMS` 中列出的全部文件的 SHA-256。macOS 在该目录运行 `shasum -a 256 -c SHA256SUMS`，Linux 可用 `sha256sum -c SHA256SUMS`。Windows 用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 逐项比较。校验失败就停止复制。
- 先检查插件代码和写入行为。新装无需运行升级脚本、npm、终端代理或另装第三方插件。没有本机访问能力时，直接按 [手动步骤](README.md) 逐步引导，并说明尚未实机安装。

## 2. 只操作指定的库

先检查库的当前配置文件夹、日记目录、日期格式、模板和相似插件。如果三个插件中已有任意一款，先核实版本和文件差异。已装 v1.1.0 就检查工作台，遇到其他版本或同名文件先暂停，不覆盖已有内容。

向使用者说明启用后的行为。顺延插件可能给当天符合格式的日记补入待办，链接插件会处理误缩进的链接列表。工作台记录配色，打开时可检查 GitHub 正式版。核对授权后，等同步完成，在所有设备上关闭该库。在库外本地备份现有配置、日记和模板，避免用会自动上传的文件夹。

默认配置目录为 `.obsidian`。如有自定义目录，使用实际目录。只复制缺少且已授权的项目。已有日记模板时跳过最后一行。

| 包内相对路径 | 库内目标路径 |
| --- | --- |
| `plugins/daily-note-links/` | `.obsidian/plugins/daily-note-links/` |
| `plugins/daily-task-rollover/` | `.obsidian/plugins/daily-task-rollover/` |
| `plugins/daniel-daily-hub/` | `.obsidian/plugins/daniel-daily-hub/` |
| `snippets/daniel-daily-vivid.css` | `.obsidian/snippets/daniel-daily-vivid.css` |
| `snippets/daniel-workspace-polish.css` | `.obsidian/snippets/daniel-workspace-polish.css` |
| `templates/Daniel-Daily.md` | `templates/Daniel-Daily.md` |

每个插件目录应直接包含 `manifest.json`、`main.js`、`styles.css`，文件夹名和清单里的 id 相同。只复制表中列出的内容。复制后再比一次文件校验值。

1. 在原库里沿用已有的日记目录、模板、日期格式和快捷键。若栏目不兼容，说明需要的「今日推进」「今天想到或学到什么」「明天新增」三个栏目，等使用者决定如何接入。旧版栏目也能识别，勿批量修改旧日记。
2. 仅在使用者首次配置日记并同意时，建立 `Daily` 文件夹，复制空白模板，启用核心「日记」和「命令面板」。日记设置可用目录 `Daily`、格式 `YYYY-MM/YYYY-MM-DD` 和模板 `templates/Daniel-Daily.md`。
3. 由使用者核对来源、确认信任后启用「日记待办接着做」「日记链接直达」「Daniel 日记工作台」。不要绕过受限模式。按需在「外观」开启样式。保留其他插件、主题和快捷键。

## 3. 在原库核对结果

- 比对复制的文件与安装包的 SHA-256。检查三款插件及版本，确认旧模板和其他配置完好。
- 通过命令面板执行「打开日记工作台」，展开底部的「工具箱 · v1.1.0」，验证「检查更新」按钮。全新安装没有上个版本的备份，此时没有回退按钮是正常的。
- 不为验收新建日记、录入示例或勾选真实任务。下次本人新建日记时可核对最近一篇未完成任务的归属与缩进，勾完的任务和心得留在原日记。
- 说明实际使用的库、插件版本、已开启样式、备份位置和验证范围。无法打开应用时只报告文件核对结果。

## 4. 撤销初次安装

只停用这次新增的插件和样式。核对变化后按需恢复原设置，不回写整个配置目录。只移除本次新增且确认不用的文件，不删除日记，不覆盖期间的新内容。跨版本回退详见 [升级与回退](UPGRADE.md)。
