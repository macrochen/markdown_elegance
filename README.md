# 吉光片语 (Markdown Elegance)

[English](#english) | [中文](#中文)

## 中文

### 简介
吉光片语是一款简单而强大的 Markdown 格式转换工具，让你能够轻松地将 Markdown 内容转换为纯文本或精美图片。

### 截图展示
![工具栏图标](./images/1.png)
*工具栏中的插件图标*

![转换界面](./images/2.png)
*Markdown 内容转换界面*

### 主要功能
- 粘贴 Markdown 时自动检查语法并修复格式（可开关，静默处理，不弹提示；随时可点「撤销修复」回退）
- 手动「格式检查」：只出报告、不改内容（Ctrl/⌘ + Shift + L）
- 点击扩展图标即可把当前网页转成 Markdown 并直接填入输入框（基于 defuddle.md）；也支持书签脚本作为备用
- 一键把输入框内容发送到 ZenMark（https://zenmark-bxx.pages.dev），在新标签页沉浸式阅读或自动朗读
- 一键将 Markdown 格式转换为干净的纯文本
- 将 Markdown 内容转换为精美的图片，支持三种图片版式（顶部「图片版式」下拉切换，默认「移动端长图」）：
  - **移动端长图**（默认）：390px 逻辑宽 × 2 输出 780px 宽 PNG，17px 正文、20px 边距，去掉窗口顶栏，手机全屏查看无需放大；超过安全高度时自动按自然切点分页
  - **移动端分页图**：口径同上，每张最高约 1100px（约 2.5 个手机屏），按段落/代码块/表格等自然边界分页，保存为 `文件名-01.png`、`-02.png`…
  - **宽屏宽图**：保持原有 1200px 桌面版式（2400px 宽输出）
  - 移动端版式下代码长行自动折行、表格自动换行、超宽公式自动等比缩小；选择「移动端」时样式预览区同步收窄为 390px，所见即所得
- 导出渲染后的排版文档为 PDF（可下载文件，或复制为富文本粘贴到其他文档）
- 支持多种主题样式（晚霞、海洋、森林、薰衣草、蜜桃）
- 实时预览功能
- 简洁直观的操作界面

### 安装方法
1. 下载此仓库的 ZIP 文件
2. 解压下载的文件
3. 打开 Chrome 浏览器，访问 `chrome://extensions/`
4. 开启右上角的"开发者模式"
5. 点击"加载已解压的扩展程序"
6. 选择解压后的文件夹

### 使用方法
1. 在网页上点击浏览器工具栏中的插件图标，会把当前网页转成 Markdown 并填入输入框；在新建标签页等非网页页面点击图标，或在网页上右键点击图标选择「打开空白编辑器」，则会打开空白编辑器
2. 粘贴你的 Markdown 内容（默认会自动修复格式，不弹提示；想回退就点「撤销修复」，可连续点击依次撤销多次，也可按 Ctrl/⌘ + Z 撤回最近一步）
3. 需要只看问题时，点「格式检查」或按 Ctrl/⌘ + Shift + L
4. 选择转换方式：
   - 点击"复制为纯文本"将移除所有 Markdown 标记
   - 点击"复制为图片"将内容转换为精美图片
   - 点击"保存为图片"将图片保存到本地
   - 图片版式由顶部「图片版式」下拉决定（移动端长图 / 移动端分页图 / 宽屏宽图）；剪贴板一次只能放一张图，分页模式下「复制为图片」只复制第 1 张，需要整套请用「保存为图片」
   - 点击"导出 PDF"，选择"下载 PDF 文件"（A4 自动分页）或"复制到剪贴板"（粘贴到 Word / 飞书文档 / 邮件时保留排版）

### 一键抓取网页 Markdown（扩展图标 / 书签备用）

在任意文章页点击工具栏上的「吉光片语」扩展图标，即可通过 [defuddle.md](https://defuddle.md/) 把当前网页转成 Markdown，并自动打开吉光片语的标签页、直接填进输入框（不再需要先复制再粘贴）。

**交互方式**
- **左键点击扩展图标**（当前是 `http/https` 网页）：抓取当前网页并填入输入框
- **右键点击扩展图标 →「打开空白编辑器」**：不抓取，打开空白编辑器
- **在新建标签页、`chrome://` 等非网页页面左键点击图标**：打开空白编辑器；如果当前已经在本插件编辑页，再次点击不会重复打开
- 每次在新标签页打开结果，不覆盖已有编辑内容；通过图标或书签抓取时会跳过“自动读取剪贴板”，避免剪贴板内容抢占或混入
- 抓取失败时插件页面保持打开并显示失败原因，同时提供打开 `defuddle.md/当前网址` 的链接

**准备**
1. 打开 `chrome://extensions/`，重新加载本扩展（版本 1.8 起支持，仅申请 `https://defuddle.md/*` 站点权限和右键菜单权限）

**备用书签脚本（可选）**

如果需要在未加载扩展的浏览器里使用，或想保留原来的书签入口，可以新建一个书签，名称随意，把下面的内容整体粘贴到「网址」里：

```javascript
javascript:(()%3D%3E%7Bconst%20t%3D%22chrome-extension%3A%2F%2Fnagponbaheikhhlkckiendmejpipemgm%2Findex.html%3Ffetch%3D%22%2BencodeURIComponent(location.href)%3Bconst%20w%3Dwindow.open(t)%3Bif(!w)location.href%3Dt%7D)()
```

可读源码（便于以后修改）：

```javascript
javascript:(() => {
  // 当前解压目录对应的扩展 ID；如果移动了文件夹导致 ID 变化，请到 chrome://extensions/ 查看并替换
  const id = "nagponbaheikhhlkckiendmejpipemgm";
  const target = "chrome-extension://" + id + "/index.html?fetch=" + encodeURIComponent(location.href);
  const w = window.open(target);
  if (!w) location.href = target;
})()
```

**说明**
- 无论点击扩展图标还是书签，都会打开扩展页面（`index.html?fetch=当前网址`），由扩展页面自己去请求 `defuddle.md` 并填入输入框；扩展开启了 `https://defuddle.md/*` 站点权限，因此不受 X 等网站 CSP `connect-src` 对页面内 fetch 的拦截
- 不使用剪贴板中间步骤；抓取期间插件页面会显示“正在抓取网页 Markdown…”
- 自动去掉 `defuddle.md` 附带的 YAML frontmatter（作者、来源、发布时间、字数等元信息），只把 `title` 保留为二级标题（如 `## 如何用第一性原理解决难题`）
- 填入内容沿用“粘贴自动修复”开关的既有行为，可用「撤销修复」还原（撤销不会恢复已去掉的 frontmatter）
- 不需要向所有网页注入脚本，也不用刷新旧页面；书签里的扩展 ID 由解压目录路径生成，移动文件夹后需更新（扩展图标入口不受影响）

### 发送到 ZenMark 阅读 / 朗读

直接连接已部署在 Cloudflare Pages 的 ZenMark（https://zenmark-bxx.pages.dev），把输入框里的 Markdown 一键发过去，在新标签页里以沉浸式排版阅读，或者直接开始语音朗读，不需要在本地运行任何服务。

**准备**
- 打开 `chrome://extensions/`，重新加载本扩展（版本 1.7 起支持，新增 `https://zenmark-bxx.pages.dev/*` 站点权限）

**使用**
- 输入框里有内容时，点击工具栏的「发送到 ZenMark ▾」：
  - 「在 ZenMark 阅读」：把当前 Markdown 发送到 `POST https://zenmark-bxx.pages.dev/api/read`，并在新标签页打开阅读
  - 「在 ZenMark 打开并自动朗读」：同上，并自动开始语音朗读（`autoRead: true`）
- 发送的就是输入框里的内容（含已经应用的格式修复）；打开本地文件时会把文件名作为标题传给 ZenMark，其他来源由 ZenMark 自动从正文提取标题
- 内容会暂存在 ZenMark 云端 KV 中，1 小时后自动过期
- 网络异常或接口不可用时会弹窗提示，不会影响当前编辑内容
- 接口地址写在 `js/app.js` 顶部的 `ZENMARK_API_URL`；如果更换了部署域名，改这里的同时记得同步 `manifest.json` 的 `host_permissions`

### 注意事项
- 使用"复制为图片"功能时会打开新标签页
- 图片保存格式为 PNG
- 支持自定义主题样式

---

## English

### Introduction
Markdown Converter is a simple yet powerful tool that helps you convert Markdown content into plain text or beautiful images with ease.

### Features
- Auto syntax check and format repair when pasting Markdown (toggleable, silent, no popup; undo anytime with "Undo Repair")
- Manual "Check Format": report only, no changes (Ctrl/⌘ + Shift + L)
- One-click page to Markdown: click the toolbar icon on a web page to convert it via defuddle.md and fill it straight into the editor (bookmarklet remains available as a fallback)
- Send editor content to ZenMark (https://zenmark-bxx.pages.dev) in one click to read or auto-read aloud in a new tab
- Convert Markdown to clean plain text with one click
- Transform Markdown content into beautiful images with three layout modes (via the "图片版式" dropdown, default "移动端长图"):
  - **Mobile long image** (default): 390px logical width × 2 = 780px PNG, 17px body text, 20px padding, no window title bar — readable on a phone without zooming; auto-splits at natural boundaries when too tall
  - **Mobile paged images**: same width, each page up to ~1100px tall, split at natural block boundaries, saved as `name-01.png`, `-02.png`…
  - **Wide image**: the original 1200px desktop layout (2400px wide output)
  - In mobile modes, long code lines wrap, table cells wrap, oversized math formulas scale down; the style preview narrows to 390px so it matches the export
- Export the rendered document as PDF (download a file, or copy rich text into other apps)
- Multiple theme styles (Sunset, Ocean, Forest, Lavender, Peach)
- Real-time preview
- Clean and intuitive interface

### Installation
1. Download the ZIP file of this repository
2. Extract the downloaded file
3. Open Chrome browser and navigate to `chrome://extensions/`
4. Enable "Developer mode" in the top right corner
5. Click "Load unpacked"
6. Select the extracted folder

### How to Use
1. Click the extension icon in the browser toolbar
2. Paste your Markdown content (the format is repaired silently; click "Undo Repair" to roll back, repeat to undo earlier repairs, or press Ctrl/⌘ + Z for the last step)
3. To only inspect problems, click "Check Format" or press Ctrl/⌘ + Shift + L
4. Choose conversion method:
   - Click "Copy as Text" to remove all Markdown formatting
   - Click "Copy as Image" to convert content to a beautiful image
   - Click "Save as Image" to save the image locally

### Notes
- "Copy as Image" function will open a new tab
- Images are saved in PNG format
- Send to ZenMark: connects directly to the Cloudflare Pages deployment (https://zenmark-bxx.pages.dev) — no local service needed. Reload the extension, then use "发送到 ZenMark ▾" → "在 ZenMark 阅读" (open to read) or "在 ZenMark 打开并自动朗读" (open with auto TTS, `autoRead: true`). Content is cached in ZenMark's cloud KV for 1 hour. The API URL is `ZENMARK_API_URL` at the top of `js/app.js`
- Web page conversion: left-click the toolbar icon on an http/https page to fetch its Markdown via defuddle.md and fill the editor; right-click the icon and choose "打开空白编辑器" (or click the icon on a non-web page) to open a blank editor
- Bookmarklet integration (Chinese section above): the bookmarklet remains as an optional fallback and uses the same fetch flow
- PDF export renders the styled preview (not the raw Markdown); a real .pdf file cannot be written to the clipboard by the browser, so the clipboard option gives formatted rich text instead
- Customizable theme styles available