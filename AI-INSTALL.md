# 给安装助手的说明 · v1.0.0

目标是让使用者在本机看到工作台，能写入今天的日记，并亲自验证跨日顺延。默认在新建的独立测试库操作。已有库的迁移需要使用者指定目标。请遵循使用者和运行环境的权限限制。

## 1. 核对来源

- 仓库为 [Danielhan626/obsidian-daily-kit](https://github.com/Danielhan626/obsidian-daily-kit)。用 [v1.0.0 ZIP](https://github.com/Danielhan626/obsidian-daily-kit/archive/refs/tags/v1.0.0.zip) 或使用者给的同版压缩包。下载公开版本无需 GitHub 登录。
- 先检查压缩包目录，拒绝绝对路径、上跳路径和符号链接。找到包含本说明、`plugins`、`snippets`、`templates` 的同一层目录。
- 检查 `SHA256SUMS` 中 12 个安装文件的 SHA-256。macOS 在该目录运行 `shasum -a 256 -c SHA256SUMS`，Linux 可用 `sha256sum -c SHA256SUMS`。Windows 用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 逐项比较。校验失败就停止复制。
- 先检查插件代码和写入行为。无需运行安装脚本、npm、终端代理或另装第三方插件。没有本机访问能力时，直接按 [手动步骤](README.md) 逐步引导，并说明尚未实机安装。

## 2. 独立试用

在本机空目录新建 Obsidian 库，建议叫 Daniel Daily Demo。已有同名目录就换一个。不要嵌入现有笔记库。关闭测试库后，按下面的对应关系复制文件。默认配置目录为 `.obsidian`。

| 包内相对路径 | 测试库目标路径 |
| --- | --- |
| `plugins/daily-note-links/` | `.obsidian/plugins/daily-note-links/` |
| `plugins/daily-task-rollover/` | `.obsidian/plugins/daily-task-rollover/` |
| `plugins/daniel-daily-hub/` | `.obsidian/plugins/daniel-daily-hub/` |
| `snippets/daniel-daily-vivid.css` | `.obsidian/snippets/daniel-daily-vivid.css` |
| `snippets/daniel-workspace-polish.css` | `.obsidian/snippets/daniel-workspace-polish.css` |
| `templates/Daniel-Daily.md` | `templates/Daniel-Daily.md` |

每个插件目录应直接包含 `manifest.json`、`main.js`、`styles.css`，文件夹名和清单里的 id 相同。只复制表中列出的内容。复制后再比一次文件校验值。

1. 在库根目录创建 `Daily`。打开测试库，启用核心「日记」和「命令面板」。
2. 在「日记」里填好目录 `Daily`，日期格式 `YYYY-MM/YYYY-MM-DD`，模板 `templates/Daniel-Daily.md`。保留系统快捷键。
3. 向使用者说明这三款本地插件会读取日记、写入待办、处理链接和保存配色。由使用者核对来源、确认信任后启用，遵守平台的确认要求。不要绕过受限模式。启用「日记待办接着做」「日记链接直达」「Daniel 日记工作台」，在「外观」打开两份 CSS 代码片段。清单中另列的第三方插件都不需要安装。

## 3. 用两篇虚构日记验收

仅在空白测试库里做这一步。按本机日历计算两天前的日期，先在 `Daily/YYYY-MM/YYYY-MM-DD.md` 新建那天的日记，再开今天的日记。跨月时请使用各自对应的月份目录。如果今天已经建过日记，请另用空白测试库，避免覆盖或删除现有日记。

```markdown
## 今日推进

### 伙伴甲
#### 海报
##### 大陆
- [ ] 出图
  - [x] 确定尺寸
  - [ ] 导出

## 今天想到或学到什么

- 这句话只留在当天。

## 明天新增

### 伙伴乙
#### 产品介绍
##### 海外
- [ ] 校对
```

- 从命令面板执行「打开今天的日记」。新日记应保留三栏。「今日推进」含出图、缩进的导出、校对，共三个未完成框。人名、项目和地区正确，已完成的尺寸和心得不出现。再次打开任务数不变。
- 执行「打开日记工作台」，点选两位伙伴。日记三级标题、工作台按钮和所选人的进度同色，两位伙伴颜色不同。勾选「校对」后伙伴乙收起，取消勾选后按原色恢复。
- 工作台切到「今日推进」，选「我自己」，录入两行虚构任务。第二行按 Tab 缩进，检查日记里父子级正确。输入框的「内链」可以按标题搜笔记。不要把任何测试内容写进正式库。
- 交付时列明试用库路径、各插件版本、已开启样式、实际通过的检查和仍需手动操作的步骤。不能打开应用时只报告文件核对结果。

## 4. 经使用者指定后迁移或回退

确认实际配置目录、日记目录、日期格式和模板，列出冲突。先在库外本地备份要修改的文件和设置。不要整包替换配置目录，保留已有插件数据、配色记录、主题、快捷键、同步配置和历史日记。没有明确许可时不改已有模板，另存新模板供选择。

顺延插件首次启用后，会处理从启用当天开始、符合日期格式和栏目结构的日记，可能从上一篇取出待办。链接插件在编辑器里可能调整误缩进的链接列表。旧库启用前先确认这两点，并排查同类插件。

回退时先停用这三款插件和两份样式，恢复原日记设置和备份。只移除本次新增且确认不用的文件。不要删除日记或直接覆盖期间的新内容。
