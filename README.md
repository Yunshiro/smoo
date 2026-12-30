<p align="center">
  <img src="./build/icon.png" alt="Smoo" width="120" />
</p>

<h1 align="center">Smoo</h1>

<p align="center">
  安静、快速的本地优先 Markdown 编辑器 —— 基于 Electron、React 与 Milkdown。
</p>

---

## 下载 Beta 版

安装包发布在 [GitHub Releases](https://github.com/Yunshiro/smoo/releases)：

- **macOS**：`.dmg`（Intel 与 Apple Silicon 各一份）
- **Windows**：`.exe` 安装包
- **Linux**：`.AppImage`

Beta 版本使用 ad-hoc 签名、未做 Apple 公证：macOS 首次打开如提示「无法验证开发者」，请右键点击应用选择「打开」，或在「系统设置 → 隐私与安全性」中点击「仍要打开」，也可以执行 `xattr -dr com.apple.quarantine /Applications/Smoo.app`；Windows 如出现 SmartScreen 提示，请选择「更多信息 → 仍要运行」。

---

## 功能

- **多工作区**：把本地文件夹作为工作区，支持打开、创建、重命名与移除；每个工作区单独记住最近页面和上次打开位置
- **文件树**：模糊筛选与命中高亮，支持右键 / 更多菜单新建、重命名、删除；新建后直接进入命名；支持拖拽文件或文件夹到目标文件夹，也可拖到文件树空白处移回工作区根目录，同名时自动生成不冲突名称；可拖拽调整侧栏宽度
- **所见即所得编辑**：标题与正文分离，Milkdown 实时渲染 Markdown；格式工具栏与选中文本右键菜单支持标题层级、加粗、斜体、删除线、行内代码、列表、引用，并实时显示光标位置（`Ln 行, Col 列`）；按 `Mod+/`（Ctrl+/）可切换到 Markdown 源码模式精确编辑原始 Markdown；支持 YAML frontmatter 原样保留；粘贴或拖入图片自动保存到工作区 `.smoo/images`
- **查找替换与大纲**：`Mod+F` 在当前页面查找（所见即所得与源码模式都可用），支持区分大小写、全词匹配、正则表达式、单条 / 全部替换与上下跳转；页面标题和正文标题组成可固定或收起的浮动大纲，点击跳转并随滚动高亮当前章节，也可从命令面板打开
- **Markdown 富能力**：任务列表复选框可直接勾选；表格光标进入单元格时显示行列增删、对齐工具条；代码块有语言标签、复制按钮和按主题中性化的语法高亮；支持 `$...$` / `$$...$$` 数学公式（KaTeX，离线字体）、`mermaid` 图形代码块（可切换源码编辑）、脚注及引用 / 定义互跳
- **图片编辑与资源管理**：点击图片显示工具条，可编辑替代文本、放大预览（缩放、平移、前后切换），或进入紧凑的「编辑图片」弹窗：底部悬浮工具条提供实色画笔 / 矩形 / 橡皮擦（擦除已添加内容、露出原图，可调粗细）、颜色、撤销重做，点击图片添加可拖动文字；顶栏按钮或 `Ctrl/⌘ + 滚轮` 可放大缩小画布；放大后可用「移动」工具、按住空格、鼠标中键或拖动画布外空白区域来移动图片；保存时把编辑结果压平成一张新的 PNG 写入 `.smoo/images/` 并替换页面引用，原图保留供撤销。命令面板的「管理图片资源…」列出托管图片与引用页面，可将未被引用的图片移入系统回收站（删除前重新扫描，不自动清理）
- **可靠的保存**：450ms 防抖自动保存；切换页面、切换工作区、关闭窗口前强制落盘；重命名当前页面或修改页面标题时同步标题与文件名；外部修改自动同步，未保存时保留当前内容并提示；移动页面或文件夹时自动重写相对图片路径
- **写作热力图**：按工作区记录每天保存时的正向净新增字数；侧栏底部快速预览，设置 → 统计查看年度热力图、累计字数、活跃天数与连续写作天数（数据保存在 `.smoo/stats.json`）
- **命令面板与 Slash 命令**：最近打开、页面模糊跳转、正文全文搜索、常用命令；内置 Agent 提示词与页面模板，也可用工作区 `.smoo/commands.json` 自定义命令
- **Agent 协作**：读取工作区资料并改写当前页面，支持流式回复、Markdown 渲染、停止生成与「清空对话」；在正文中选中文字可「引用到对话」或「批注」，在 Agent 回复中选中文字可「引用到对话」，多组引用与问题可在草稿中交错排列、展开核对或单独移除，一次发送；在 Agent 输入框输入 `@` 可按标题或路径选择多篇笔记加入消息，回答中的来源可点击定位到对应段落，原文变动时提示并可直接打开原页面；选中 Agent 回复中的文字可「顺便问」，在独立小面板里连续追问，问答不写入主对话或笔记，关闭后保留原阅读位置与草稿；在正文选区点「考考我」可按选中知识点逐题自测，支持作答、提示、解析与对应原文查看，随时结束且不写入正文；每个工作区在 `.smoo/agent/session.jsonl` 保存独立的持续会话记录和上下文，重启应用或切换工作区后可继续对话；头部圆环显示上下文占用，自动按模型识别上下文长度（未知模型默认 32k，可在接口配置中手动填写），接近上限时自动摘要压缩较早对话；接口配置仅保存在当前工作区 `.smoo/config.json`
- **MCP 集成**：在「设置 → 集成」连接外部 MCP 服务器（stdio / Streamable HTTP）作为 Agent 工具，并可开启内置 MCP 服务让 Claude Code、Codex、Cursor 等外部工具读写当前工作区（带 revision 冲突检测、选区读取和工具权限确认）
- **Git 与链接协议**：一键初始化仓库、查看变更、提交与可选外部修改自动提交；在「设置 → 集成」手动配置远程仓库地址、远端名称与分支后可拉取、推送和一键同步，也可让 Agent 通过 Git 工具一键配置并同步（写操作前会请求授权）。**不需要用户预先安装 Git**：检测到本机 Git 时使用 Git 命令行，未安装时自动切换到内置纯 JS Git 实现（支持 HTTPS 远程仓库；私有仓库可在地址中填写用户名与令牌）；支持 `smoo://open?path=...` 链接打开工作区或页面
- **四套主题**：精密黑白、黑曜微光、敦煌矿物、暖纸陶土（Anthropic 风格）；可选择「纯净写作」或「Agent 协作」模式
- **终端命令**：在「设置 → 终端」一键安装 `smoo` 命令到用户环境变量；支持 Windows、macOS、Linux，可在终端用 `smoo .` 或 `smoo <目录>` 打开工作区（已运行时会切换窗口工作区）
- **应用内更新**：顶栏更新按钮或「设置 → 更新」会检查 GitHub Releases 的最新版本（GitHub API 受限时自动改用发布页 Atom 源，无需 Git 环境，也不受 API 限流影响），展示版本对比与更新说明；支持显示下载进度、取消下载；点击「下载并安装」后会自动完成安装并重启应用（Windows 静默运行 NSIS 安装包，macOS 自动挂载磁盘映像并替换应用包，Linux 替换 AppImage；若当前运行位置不可写或处于开发模式，则保留手动打开安装包的入口），更新只替换应用本体，不影响工作区数据
- **桌面体验**：窗口位置与大小记忆、原生右键菜单、平台化快捷键、Toast 反馈、加载骨架屏与错误重试

## MCP 与外部集成

所有集成配置都在 **设置 → 集成** 中管理，并保存在当前工作区的 `.smoo/` 文件夹内，可点击页面顶部「打开」按钮用系统默认编辑器打开对应 JSON 文件：

- **`.smoo/config.json`**：Agent 接口地址、模型与 API Key，可选手动上下文长度覆盖
- **`.smoo/agent/session.jsonl`**：当前工作区的 Agent 持续会话记录与压缩后的上下文（不参与 Git 同步）
- **`.smoo/mcp.json`**：外部 MCP 服务器（stdio / Streamable HTTP）与工具权限（总是允许 / 每次询问 / 禁止）
- **`.smoo/mcp-server.json`**：内置 MCP 服务开关、端口与访问令牌
- **`.smoo/commands.json`**：Slash 命令与页面模板（`prompt` / `template`）
- **`.smoo/git.json`**：外部文件变更后是否自动提交，以及远程同步的远端名称、地址与目标分支

内置 MCP 服务开启后提供本地 HTTP 服务，暴露 `list_pages`、`read_page`、`search_pages`、`create_page`、`update_page`、`append_page`、`replace_section`、`open_page`、`get_active_page`、`get_selection` 等工具与 `smoo://page/...` 资源，并自动生成 HTTP / `smoo mcp` 客户端配置。Git 初始化与提交时会把 `.smoo/` 加入 `.gitignore`；「Git 版本与同步」支持手动配置远程仓库、查看领先/落后提交数、拉取/推送/一键同步（同步会先提交本地更改，再合并远程分支并推送，冲突时自动取消合并），Agent 也可使用 `git_status`、`git_configure_remote`、`git_sync`、`git_pull`、`git_push` 工具并在授权后完成配置；链接协议支持 `smoo://open?path=...`；工作区 `.smoo/commands.json` 中的命令会出现在命令面板中。

## 终端命令

打开 Smoo 的 **设置 → 终端**，点击「安装 smoo 命令」，然后新开一个终端窗口：

```bash
smoo .            # 打开当前目录
smoo ~/Notes      # 打开指定文件夹
smoo mcp          # 以 stdio 方式桥接 Smoo 内置 MCP 服务
smoo --help       # 查看帮助
smoo --version    # 查看版本
```

- Windows：在用户目录创建 `smoo.cmd` 并写入用户级 `PATH`，无需管理员权限
- macOS / Linux：写入可执行脚本（优先 `/usr/local/bin` 或 `/opt/homebrew/bin`，否则 `~/.local/bin`），必要时自动在 shell 配置中补充 `PATH`
- 应用已在运行时，再次执行命令会激活已有窗口并切换到对应工作区

## 快捷键

`Mod` 在 macOS 上为 `⌘`，其他平台为 `Ctrl`。

| 操作 | 快捷键 |
| --- | --- |
| 快速打开与命令 | `Mod+K` / `Mod+P` |
| 新建页面 | `Mod+N` |
| 新建文件夹 | `Mod+Shift+N` |
| 立即保存当前页面 | `Mod+S` |
| 当前页查找与替换 | `Mod+F`，`Enter` / `Shift+Enter` 上下跳转，`Esc` 关闭 |
| 下一个 / 上一个匹配 | `F3` / `Shift+F3` 或 `Mod+G` |
| 切换 Markdown 源码模式 | `Mod+/` |
| 筛选页面 | `/` |
| 折叠 / 展开侧栏 | `Mod+\` |
| 切换 Agent 面板 | `Mod+Shift+A` |
| 打开设置 | `Mod+,` |
| 发送 Agent 消息 / 换行 | `Enter` / `Shift+Enter` |

## 技术栈

- **桌面运行时**：Electron 45
- **界面**：React 19 + TypeScript 7 + Vite 8
- **编辑器**：Milkdown 7（ProseMirror）、remark-math、KaTeX、Mermaid、lowlight
- **Agent**：`@earendil-works/pi-agent-core`
- **测试**：Vitest（查找替换、标题大纲与页面标题纯函数）
- **打包**：electron-builder 26（Windows / macOS / Linux）

## 开发

需要 Node.js `>= 22.12.0`。

```bash
npm install
npm run dev
```

常用检查：

```bash
npm run typecheck   # TypeScript 类型检查
npm test            # Vitest 纯函数测试
npx vite build      # 只构建 dist/ 与 dist-electron/，不打包安装包
```

## 构建

```bash
npm run build
```

等价于 `tsc && vite build && electron-builder`，安装包输出到 `release/` 目录。

## 发布

推送 `v` 开头的 tag 会自动触发 `.github/workflows/release.yml`，在 macOS / Windows / Linux 上打包并把安装包上传到 GitHub Release；tag 中带 `-`（如 `v0.1.0-beta.1`）会自动标记为 Prerelease。tag 必须与 `package.json` 的 `version` 一致：

```bash
npm version 0.1.0-beta.2 --no-git-tag-version
git add package.json package-lock.json
git commit -m "Bump version to 0.1.0-beta.2"
git tag v0.1.0-beta.2
git push origin main --tags
```

如果在国内网络环境下首次安装时 Electron 二进制或打包工具下载失败，可以设置镜像：

```bash
# PowerShell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"
npm run build
```

## 目录结构

```text
electron/            主进程、preload、工作区存储、Agent 与 CLI 实现
src/
  components/        Sidebar、Editor、TopBar、Agent、Settings、CommandPalette 等
  hooks/             主题、工作模式、工作区与可拖拽宽度
  lib/               页面标题、文件树、平台快捷键等纯函数
  styles/            DESIGN 令牌与全局样式
  themes/            主题目录与预览色板
  types/             渲染层类型
build/               electron-builder 图标资源
public/               favicon 与应用图标
```
