
// 等待所有依赖加载完成后再初始化应用
// 加载并执行脚本
// 声明全局变量
let editor, preview;
let pendingPreviewRender = false; // 依赖库未就绪时收到过渲染请求
let currentDirectoryHandle = null;
let activeFilePath = '';
let activeFileHandle = null;
let savedFileContent = '';
let hasUnsavedChanges = false;

const SKIPPED_DIRECTORY_NAMES = new Set(['.git', 'node_modules']);
const SIDEBAR_STORAGE_KEY = 'markdownElegance.sidebarCollapsed';
const AUTO_FIX_STORAGE_KEY = 'markdownElegance.autoFixOnPaste';
const LINT_PANEL_HIDE_DELAY = 15000;
const PENDING_MARKDOWN_KEY = 'markdownElegance.pendingIncoming';
const PENDING_MARKDOWN_MAX_AGE = 10 * 60 * 1000;
const ZENMARK_API_URL = 'https://zenmark-bxx.pages.dev/api/read';
const ZENMARK_REQUEST_TIMEOUT = 8000;
let remoteFetchInProgress = false;

// 自动修复历史：每条记录修复前后的完整文本与选区，用于「撤销修复」
const REPAIR_HISTORY_LIMIT = 30;
let repairHistory = [];
let lintPanelTimer = null;

function setSidebarCollapsed(collapsed, { persist = true } = {}) {
    const shell = document.querySelector('.app-shell');
    if (!shell) return;
    shell.classList.toggle('sidebar-collapsed', collapsed);

    if (persist) {
        try {
            localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? '1' : '0');
        } catch (error) {
            console.warn('保存侧边栏状态失败:', error);
        }
    }
}

function initSidebarToggle() {
    const shell = document.querySelector('.app-shell');
    if (!shell) return;

    let collapsed = false;
    try {
        collapsed = localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
    } catch (error) {
        collapsed = false;
    }
    setSidebarCollapsed(collapsed, { persist: false });

    const collapseBtn = document.getElementById('collapseSidebarBtn');
    const expandBtn = document.getElementById('expandSidebarBtn');

    if (collapseBtn) {
        collapseBtn.addEventListener('click', () => setSidebarCollapsed(true));
    }
    if (expandBtn) {
        expandBtn.addEventListener('click', () => setSidebarCollapsed(false));
    }

    document.addEventListener('keydown', (event) => {
        if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'b') {
            event.preventDefault();
            setSidebarCollapsed(!shell.classList.contains('sidebar-collapsed'));
        }
    });
}

function isMarkdownFile(name) {
    return /\.(md|markdown)$/i.test(name);
}

function setFolderStatus(message, type = '') {
    const status = document.getElementById('folderStatus');
    if (!status) return;
    status.textContent = message;
    status.className = `folder-status${type ? ` ${type}` : ''}`;
}

function setCurrentFileInfo(message) {
    const info = document.getElementById('currentFileInfo');
    if (info) {
        info.textContent = message;
    }
}

function updateLocalFileState({ dirty = hasUnsavedChanges } = {}) {
    hasUnsavedChanges = dirty;

    const saveFileBtn = document.getElementById('saveFileBtn');
    if (saveFileBtn) {
        saveFileBtn.disabled = !activeFileHandle || !hasUnsavedChanges;
    }

    if (activeFilePath) {
        setCurrentFileInfo(`当前文件：${activeFilePath}${hasUnsavedChanges ? '（未保存）' : ''}`);
    } else {
        setCurrentFileInfo('当前未打开本地文件');
    }
}

function clearActiveLocalFile() {
    activeFilePath = '';
    activeFileHandle = null;
    savedFileContent = '';
    updateLocalFileState({ dirty: false });
}

function confirmDiscardUnsavedChanges() {
    if (!hasUnsavedChanges) return true;
    return confirm('当前本地文件有未保存修改，继续操作会丢失这些修改。确定继续吗？');
}

function createTreeRow({ name, icon, title, active = false }) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `tree-row${active ? ' active' : ''}`;
    row.title = title || name;

    const iconEl = document.createElement('span');
    iconEl.className = 'tree-icon';
    iconEl.textContent = icon;

    const nameEl = document.createElement('span');
    nameEl.className = 'tree-name';
    nameEl.textContent = name;

    row.append(iconEl, nameEl);
    return row;
}

async function getSortedDirectoryEntries(directoryHandle) {
    const entries = [];
    for await (const [name, handle] of directoryHandle.entries()) {
        if (handle.kind === 'directory' && SKIPPED_DIRECTORY_NAMES.has(name)) {
            continue;
        }
        if (handle.kind === 'file' && !isMarkdownFile(name)) {
            continue;
        }
        entries.push({ name, handle });
    }

    entries.sort((a, b) => {
        if (a.handle.kind !== b.handle.kind) {
            return a.handle.kind === 'directory' ? -1 : 1;
        }
        return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true });
    });

    return entries;
}

async function buildDirectoryTree(directoryHandle, parentPath = '', depth = 0) {
    const list = document.createElement('ul');
    list.className = 'tree-list';

    const entries = await getSortedDirectoryEntries(directoryHandle);
    for (const entry of entries) {
        const item = document.createElement('li');
        item.className = 'tree-item';
        const entryPath = parentPath ? `${parentPath}/${entry.name}` : entry.name;

        if (entry.handle.kind === 'directory') {
            const row = createTreeRow({
                name: entry.name,
                icon: depth === 0 || activeFilePath.startsWith(`${entryPath}/`) ? '▾' : '▸',
                title: entryPath
            });
            const childList = await buildDirectoryTree(entry.handle, entryPath, depth + 1);
            childList.hidden = depth !== 0 && !activeFilePath.startsWith(`${entryPath}/`);

            row.addEventListener('click', () => {
                childList.hidden = !childList.hidden;
                row.querySelector('.tree-icon').textContent = childList.hidden ? '▸' : '▾';
            });

            item.append(row, childList);
        } else {
            const row = createTreeRow({
                name: entry.name,
                icon: '◇',
                title: entryPath,
                active: activeFilePath === entryPath
            });
            row.addEventListener('click', () => loadMarkdownFile(entry.handle, entryPath));
            item.append(row);
        }

        list.appendChild(item);
    }

    return list;
}

async function renderFileTree() {
    const tree = document.getElementById('fileTree');
    if (!tree || !currentDirectoryHandle) return;

    tree.innerHTML = '<div class="file-tree-empty">正在读取文件夹...</div>';

    try {
        const list = await buildDirectoryTree(currentDirectoryHandle);
        tree.innerHTML = '';
        if (list.children.length === 0) {
            tree.innerHTML = '<div class="file-tree-empty">这个文件夹里没有找到 Markdown 文件。</div>';
            return;
        }
        tree.appendChild(list);
    } catch (error) {
        console.error('读取文件夹失败:', error);
        tree.innerHTML = '<div class="file-tree-error">读取文件夹失败，请重新选择。</div>';
    }
}

async function loadMarkdownFile(fileHandle, path) {
    if (!confirmDiscardUnsavedChanges()) return;

    try {
        const file = await fileHandle.getFile();
        const text = await file.text();
        editor.value = text;
        resetRepairHistory();
        activeFilePath = path;
        activeFileHandle = fileHandle;
        savedFileContent = text;
        updateLocalFileState({ dirty: false });
        updatePreview();
        await renderFileTree();
    } catch (error) {
        console.error('打开 Markdown 文件失败:', error);
        alert('打开 Markdown 文件失败，请确认文件仍可访问。');
    }
}

async function openLocalFolder() {
    if (!('showDirectoryPicker' in window)) {
        setFolderStatus('当前浏览器不支持文件夹目录读取，请使用新版 Chrome 打开。', 'file-tree-error');
        return;
    }

    try {
        if (!confirmDiscardUnsavedChanges()) return;

        currentDirectoryHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        clearActiveLocalFile();
        setFolderStatus(`已打开：${currentDirectoryHandle.name}`);
        await renderFileTree();
    } catch (error) {
        if (error.name !== 'AbortError') {
            console.error('选择文件夹失败:', error);
            setFolderStatus('选择文件夹失败，请重试。', 'file-tree-error');
        }
    }
}

async function ensureWritePermission(fileHandle) {
    const options = { mode: 'readwrite' };
    if ((await fileHandle.queryPermission(options)) === 'granted') {
        return true;
    }
    return (await fileHandle.requestPermission(options)) === 'granted';
}

async function saveActiveMarkdownFile() {
    if (!activeFileHandle) {
        alert('当前没有打开本地文件。');
        return;
    }

    try {
        const hasPermission = await ensureWritePermission(activeFileHandle);
        if (!hasPermission) {
            alert('没有写入权限，请重新选择文件夹并允许读写访问。');
            return;
        }

        const writable = await activeFileHandle.createWritable();
        await writable.write(editor.value);
        await writable.close();

        savedFileContent = editor.value;
        updateLocalFileState({ dirty: false });
        setFolderStatus(`已保存：${activeFilePath}`, 'file-tree-success');
    } catch (error) {
        console.error('保存 Markdown 文件失败:', error);
        alert('保存 Markdown 文件失败，请确认文件仍可访问且有写入权限。');
    }
}

// 预览渲染的合并调度：一次粘贴 / 连续输入只解析一次，避免大文档反复重排
let previewRenderTimer = null;

function schedulePreviewRender(delay = 30) {
    if (previewRenderTimer !== null) return;
    previewRenderTimer = window.setTimeout(() => {
        previewRenderTimer = null;
        updatePreview();
    }, delay);
}

function handleEditorInput() {
    // 先排队渲染：此时要读的是“渲染那一刻”的输入框内容，
    // 所以粘贴后即使内容还没落进 textarea，也不会渲染出旧内容。
    schedulePreviewRender();
    if (activeFileHandle) {
        updateLocalFileState({ dirty: editor.value !== savedFileContent });
    }
}

/* ===================== Markdown 语法检查与自动修复 ===================== */

function isAutoFixEnabled() {
    try {
        return localStorage.getItem(AUTO_FIX_STORAGE_KEY) !== '0';
    } catch (error) {
        return true;
    }
}

function setAutoFixEnabled(enabled) {
    try {
        localStorage.setItem(AUTO_FIX_STORAGE_KEY, enabled ? '1' : '0');
    } catch (error) {
        console.warn('保存自动修复开关失败:', error);
    }
}

function repairMarkdownText(text) {
    if (!window.MarkdownLint || typeof window.MarkdownLint.repair !== 'function') {
        return { text: text, issues: [], fixedCount: 0, warnCount: 0, changed: false };
    }
    // 结构类问题交给 MarkdownLint，加粗边界复用原有 formatMarkdown 规则
    return window.MarkdownLint.repair(text, { boldFixer: formatMarkdown });
}

function looksLikeMarkdown(text) {
    return !!(window.MarkdownLint && typeof window.MarkdownLint.looksLikeMarkdown === 'function'
        && window.MarkdownLint.looksLikeMarkdown(text));
}

function updateUndoRepairButton() {
    const btn = document.getElementById('undoRepairBtn');
    if (!btn) return;
    btn.disabled = repairHistory.length === 0;
}

// 记录一次自动修复，供「撤销修复」回退
function recordRepair(before, after, start, end) {
    if (before === after) return;
    repairHistory.push({
        before: before,
        after: after,
        start: typeof start === 'number' ? start : 0,
        end: typeof end === 'number' ? end : 0
    });
    if (repairHistory.length > REPAIR_HISTORY_LIMIT) repairHistory.shift();
    updateUndoRepairButton();
}

function resetRepairHistory() {
    repairHistory = [];
    updateUndoRepairButton();
}

// 撤销最近一次自动修复；连续点击可依次撤销本次会话里的所有修复
function undoLastRepair() {
    if (!editor || !repairHistory.length) return false;
    const entry = repairHistory[repairHistory.length - 1];
    const current = editor.value;
    let nextText = null;
    let selStart = entry.start;
    let selEnd = entry.end;

    if (current === entry.after) {
        // 修复后没再改动过，整段精确还原
        nextText = entry.before;
    } else {
        // 修复后用户又编辑过：只在能唯一定位到那段修复结果时做局部还原
        const index = current.indexOf(entry.after);
        if (index !== -1 && current.indexOf(entry.after, index + 1) === -1) {
            nextText = current.slice(0, index) + entry.before + current.slice(index + entry.after.length);
            selStart = index;
            selEnd = index + entry.before.length;
        }
    }

    repairHistory.pop();
    updateUndoRepairButton();

    if (nextText === null) {
        showLintReport({ issues: [], fixedCount: 0, warnCount: 0 }, 'notice', '内容已经改过，这段修复无法自动撤销');
        return false;
    }

    editor.value = nextText;
    editor.selectionStart = Math.min(selStart, nextText.length);
    editor.selectionEnd = Math.min(selEnd, nextText.length);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    if (activeFileHandle) {
        updateLocalFileState({ dirty: editor.value !== savedFileContent });
    }
    updatePreview();
    return true;
}

// 用 execCommand 写入，尽量保留输入框原生的撤销栈；失败则退回 setRangeText
function insertTextAtCursor(text) {
    if (!editor) return;
    const before = editor.value;
    editor.focus();
    try {
        document.execCommand('insertText', false, text);
    } catch (error) {
        // 继续走兜底方案
    }
    // 只要内容确实变了就说明插入成功，避免重复写入
    if (editor.value !== before) return;
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    editor.setRangeText(text, start, end, 'end');
    editor.dispatchEvent(new Event('input', { bubbles: true }));
}

function handleEditorPaste(event) {
    const clipboard = event.clipboardData;
    // 粘贴文件（图片等）时保持浏览器默认行为
    if (!clipboard || (clipboard.files && clipboard.files.length)) {
        schedulePreviewRender(0);
        return;
    }
    const raw = clipboard.getData('text/plain');
    if (!raw || !isAutoFixEnabled() || !looksLikeMarkdown(raw)) {
        schedulePreviewRender(0);
        return;
    }

    const result = repairMarkdownText(raw);
    if (!result.changed && !result.warnCount) {
        schedulePreviewRender(0);
        return;
    }

    if (result.changed) {
        event.preventDefault();
        const before = editor.value;
        const insertStart = editor.selectionStart;
        insertTextAtCursor(result.text);
        recordRepair(before, editor.value, insertStart, insertStart);
    }
    // 粘贴修复保持静默，不弹任何提示；也可以用工具栏的「撤销修复」回退
    schedulePreviewRender(0);
}

function hideLintPanel() {
    const panel = document.getElementById('lintPanel');
    if (panel) panel.hidden = true;
    if (lintPanelTimer) {
        clearTimeout(lintPanelTimer);
        lintPanelTimer = null;
    }
}

function showLintReport(result, mode, explicitTitle) {
    const panel = document.getElementById('lintPanel');
    const list = document.getElementById('lintPanelList');
    const titleEl = document.getElementById('lintPanelTitle');
    const undoBtn = document.getElementById('lintPanelUndo');
    if (!panel || !list || !titleEl) return;

    const fixedCount = result.fixedCount || 0;
    const warnCount = result.warnCount || 0;
    const issues = result.issues || [];

    const isCopy = mode === 'copy';
    const compact = isCopy || mode === 'notice';
    let title;
    if (explicitTitle) {
        title = explicitTitle;
    } else if (isCopy) {
        title = '已复制到剪贴板';
    } else if (!fixedCount && !warnCount) {
        title = '没有发现格式问题';
    } else {
        title = `发现 ${fixedCount + warnCount} 处可优化格式`;
    }
    titleEl.textContent = title;

    list.innerHTML = '';
    list.hidden = compact;
    if (compact) {
        // 复制 / 提示场景只给结果反馈，不罗列修复清单
    } else if (!issues.length) {
        const okItem = document.createElement('li');
        okItem.className = 'lint-issue is-ok';
        okItem.textContent = '语法与排版都正常，可以直接使用。';
        list.appendChild(okItem);
    } else {
        issues.slice(0, 8).forEach((issue) => {
            const item = document.createElement('li');
            item.className = 'lint-issue ' + (issue.status === 'warn' ? 'is-warn' : 'is-fixed');
            const lineEl = document.createElement('span');
            lineEl.className = 'lint-issue-line';
            lineEl.textContent = '第 ' + issue.line + ' 行';
            const msgEl = document.createElement('span');
            msgEl.className = 'lint-issue-msg';
            msgEl.textContent = issue.message;
            item.appendChild(lineEl);
            item.appendChild(msgEl);
            list.appendChild(item);
        });
        if (issues.length > 8) {
            const more = document.createElement('li');
            more.className = 'lint-issue is-more';
            more.textContent = `还有 ${issues.length - 8} 处未列出…`;
            list.appendChild(more);
        }
    }

    if (undoBtn) {
        undoBtn.hidden = !isCopy || !repairHistory.length;
    }
    panel.hidden = false;
    if (lintPanelTimer) clearTimeout(lintPanelTimer);
    lintPanelTimer = setTimeout(hideLintPanel, LINT_PANEL_HIDE_DELAY);
}

function undoLintRepair() {
    undoLastRepair();
    hideLintPanel();
}

function handleAutoFixToggle(event) {
    setAutoFixEnabled(!!event.target.checked);
}

function handleLintShortcut(event) {
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        window.checkMarkdownFormat();
    }
}

function initLintControls() {
    const autoToggle = document.getElementById('autoFixPaste');
    if (autoToggle) {
        autoToggle.checked = isAutoFixEnabled();
        autoToggle.removeEventListener('change', handleAutoFixToggle);
        autoToggle.addEventListener('change', handleAutoFixToggle);
    }
    const checkBtn = document.getElementById('checkFormatBtn');
    if (checkBtn) {
        checkBtn.removeEventListener('click', window.checkMarkdownFormat);
        checkBtn.addEventListener('click', window.checkMarkdownFormat);
    }
    const closeBtn = document.getElementById('lintPanelClose');
    if (closeBtn) {
        closeBtn.removeEventListener('click', hideLintPanel);
        closeBtn.addEventListener('click', hideLintPanel);
    }
    const undoBtn = document.getElementById('lintPanelUndo');
    if (undoBtn) {
        undoBtn.removeEventListener('click', undoLintRepair);
        undoBtn.addEventListener('click', undoLintRepair);
    }
    const undoRepairBtn = document.getElementById('undoRepairBtn');
    if (undoRepairBtn) {
        undoRepairBtn.removeEventListener('click', undoLastRepair);
        undoRepairBtn.addEventListener('click', undoLastRepair);
    }
    updateUndoRepairButton();
    document.removeEventListener('keydown', handleLintShortcut);
    document.addEventListener('keydown', handleLintShortcut);
}

// 手动检查：只出报告，不改内容
window.checkMarkdownFormat = function () {
    if (!editor) return;
    if (!editor.value.trim()) {
        showLintReport({ issues: [], fixedCount: 0, warnCount: 0 }, 'check');
        return;
    }
    showLintReport(repairMarkdownText(editor.value), 'check');
};

function handleSaveShortcut(event) {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') {
        return;
    }
    if (!activeFileHandle) {
        return;
    }

    event.preventDefault();
    saveActiveMarkdownFile();
}

function handleBeforeUnload(event) {
    if (!hasUnsavedChanges) return;
    event.preventDefault();
    event.returnValue = '';
}

// 加载脚本函数修改
function loadScript(url) {
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        
        // 根据运行环境确定正确的路径
        if (typeof chrome !== 'undefined' && chrome.runtime) {
            // 插件环境
            if (url.startsWith('http://') || url.startsWith('https://')) {
                // 外部 CDN URL，直接使用
                script.src = url;
            } else {
                // 本地文件，使用 chrome.runtime.getURL
                script.src = chrome.runtime.getURL(url);
            }
        } else {
            // 普通浏览器环境
            if (url.startsWith('http://') || url.startsWith('https://')) {
                script.src = url;
            } else {
                const scripts = document.getElementsByTagName('script');
                const currentScript = scripts[scripts.length - 1];
                const scriptPath = currentScript.src;
                const basePath = scriptPath.substring(0, scriptPath.lastIndexOf('/js/'));
                script.src = `${basePath}/${url}`;
            }
        }

        script.onload = () => {
            console.log('脚本加载成功:', script.src);
            resolve();
        };
        script.onerror = (e) => {
            console.error('加载脚本失败:', script.src, e);
            reject(e);
        };
        document.head.appendChild(script);
    });
}

// 显示复制成功提示
function showTooltip(x, y, message = 'Copied!') {
    const tooltip = document.createElement('div');
    tooltip.textContent = message;
    tooltip.style.cssText = `
        position: fixed;
        left: ${x}px;
        top: ${y - 30}px;
        background: #333;
        color: white;
        padding: 4px 8px;
        border-radius: 4px;
        font-size: 12px;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.2s;
        z-index: 10000;
    `;
    document.body.appendChild(tooltip);
    
    // 强制重绘以触发 transition
    requestAnimationFrame(() => {
        tooltip.style.opacity = '1';
        tooltip.style.transform = 'translateY(-5px)';
    });

    setTimeout(() => {
        tooltip.style.opacity = '0';
        setTimeout(() => tooltip.remove(), 200);
    }, 1000);
}

// defuddle.md 会在顶部附带 YAML frontmatter；去掉作者、来源等元信息，只把标题保留为二级标题
function stripFrontmatter(markdown) {
    if (typeof markdown !== 'string') return markdown;
    const text = markdown.replace(/^\uFEFF/, '');
    const match = text.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/);
    if (!match) return markdown;
    // 只处理确实是 YAML 键值结构的头部，避免误伤以 --- 开头的普通 Markdown
    if (!/^[A-Za-z][A-Za-z0-9_-]*[ \t]*:/m.test(match[1])) return markdown;

    let title = '';
    const titleMatch = match[1].match(/^title[ \t]*:[ \t]*(.*)$/m);
    if (titleMatch) {
        const raw = titleMatch[1].trim();
        if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
            try {
                title = JSON.parse(raw);
            } catch (error) {
                title = raw.slice(1, -1);
            }
        } else if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
            title = raw.slice(1, -1).replace(/''/g, "'");
        } else {
            title = raw;
        }
        title = String(title).replace(/\s+/g, ' ').trim();
    }

    const body = text.slice(match[0].length).replace(/^(?:[ \t]*\r?\n)+/, '');
    const heading = title ? '## ' + title : '';
    if (heading && body) return heading + '\n\n' + body;
    return heading || body;
}

// 把外部传入的 Markdown（书签脚本抓取 / 其他入口）填入输入框并刷新预览
function applyIncomingMarkdown(markdown) {
    if (!editor || typeof markdown !== 'string' || !markdown.trim()) return false;

    clearActiveLocalFile();
    resetRepairHistory();

    const cleaned = stripFrontmatter(markdown);
    let loadedText = cleaned;
    if (isAutoFixEnabled() && looksLikeMarkdown(cleaned)) {
        loadedText = repairMarkdownText(cleaned).text;
    }

    editor.value = loadedText;
    updatePreview();
    if (loadedText !== cleaned) recordRepair(cleaned, loadedText, 0, 0);
    return true;
}

// 读取 background 暂存的 Markdown（地址带 incoming token 时才会消费）
async function loadPendingMarkdown() {
    if (typeof chrome === 'undefined' || !chrome.storage) return false;
    const token = new URLSearchParams(window.location.search).get('incoming');
    if (!token) return false;

    const store = chrome.storage.session || chrome.storage.local;
    if (!store) return false;

    try {
        const stored = await store.get(PENDING_MARKDOWN_KEY);
        const payload = stored && stored[PENDING_MARKDOWN_KEY];
        if (!payload || typeof payload.markdown !== 'string') return false;
        if (payload.token && payload.token !== token) return false;
        if (payload.createdAt && Date.now() - payload.createdAt > PENDING_MARKDOWN_MAX_AGE) return false;

        await store.remove(PENDING_MARKDOWN_KEY);
        // 消费后去掉地址栏里的 incoming 参数，刷新页面不会再触发
        try {
            window.history.replaceState(null, '', window.location.pathname);
        } catch (error) {
            // 忽略地址替换失败
        }

        return applyIncomingMarkdown(payload.markdown);
    } catch (error) {
        console.warn('读取待填入的 Markdown 失败:', error);
        return false;
    }
}

// 书签脚本直接打开 index.html?fetch=当前网址 时，由扩展页面自己抓取 defuddle.md。
// 扩展页面拥有 https://defuddle.md/* 站点权限，不受原网页 CSP（connect-src）限制。
async function loadFetchedMarkdown() {
    if (typeof chrome === 'undefined' || !chrome.runtime) return false;
    const rawUrl = new URLSearchParams(window.location.search).get('fetch');
    if (!rawUrl) return false;

    remoteFetchInProgress = true;
    try {
        window.history.replaceState(null, '', window.location.pathname);
    } catch (error) {
        // 忽略地址替换失败
    }

    if (preview) {
        preview.innerHTML = '<p style="color:#9aa0a6;text-align:center;padding:40px 0;">正在抓取网页 Markdown…</p>';
    }

    try {
        if (!/^https?:\/\//i.test(rawUrl)) {
            throw new Error('仅支持 http/https 网页');
        }
        const endpoint = 'https://defuddle.md/' + rawUrl.replace(/^https?:\/\//i, '');
        const fetchOptions = typeof AbortSignal !== 'undefined' && AbortSignal.timeout
            ? { signal: AbortSignal.timeout(30000) }
            : {};
        let response;
        try {
            response = await fetch(endpoint, fetchOptions);
        } catch (error) {
            if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
                throw new Error('抓取超时，请稍后重试');
            }
            throw new Error('无法连接 defuddle.md');
        }
        if (!response.ok) {
            throw new Error('defuddle.md 返回 HTTP ' + response.status);
        }
        const markdown = await response.text();
        if (!markdown.trim()) {
            throw new Error('defuddle.md 返回了空内容');
        }

        remoteFetchInProgress = false;
        applyIncomingMarkdown(markdown);
        return true;
    } catch (error) {
        remoteFetchInProgress = false;
        console.error('抓取网页 Markdown 失败:', error);
        if (preview) {
            const message = error && error.message ? error.message : String(error);
            const fallbackUrl = /^https?:\/\//i.test(rawUrl)
                ? 'https://defuddle.md/' + rawUrl.replace(/^https?:\/\//i, '')
                : '';
            preview.innerHTML = '';
            const p = document.createElement('p');
            p.style.cssText = 'color:#d93025;text-align:center;padding:30px 0 10px;';
            p.textContent = '抓取失败：' + message;
            preview.appendChild(p);
            if (fallbackUrl) {
                const linkP = document.createElement('p');
                linkP.style.cssText = 'text-align:center;';
                const a = document.createElement('a');
                a.href = fallbackUrl;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                a.textContent = '打开 defuddle.md 对应页面';
                linkP.appendChild(a);
                preview.appendChild(linkP);
            }
        }
        return false;
    }
}

// 取出当前打开文件的文件名作为标题；没有打开本地文件时留空，交给 ZenMark 从正文里提取标题
function getZenMarkTitle() {
    if (!activeFilePath) return '';
    const base = activeFilePath.split('/').pop() || '';
    return base.replace(/\.(md|markdown)$/i, '').trim();
}

// 把输入框里的 Markdown 通过 ZenMark 的 /api/read 接口发过去，并在新标签页打开阅读 / 朗读
async function sendEditorToZenMark(autoRead = false) {
    if (!editor) return;
    const text = editor.value;
    if (!text || !text.trim()) {
        alert('输入框中还没有内容，请先粘贴或抓取 Markdown。');
        return;
    }

    const btn = document.getElementById('zenmarkBtn');
    const originalLabel = btn ? btn.textContent : '';
    if (btn) {
        btn.disabled = true;
        btn.textContent = '正在发送…';
    }

    try {
        const fetchOptions = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify({
                text,
                title: getZenMarkTitle(),
                autoRead: !!autoRead
            })
        };
        if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
            fetchOptions.signal = AbortSignal.timeout(ZENMARK_REQUEST_TIMEOUT);
        }

        let response;
        try {
            response = await fetch(ZENMARK_API_URL, fetchOptions);
        } catch (error) {
            if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
                throw new Error('请求超时');
            }
            throw new Error('无法连接 ZenMark 服务');
        }

        const data = await response.json().catch(() => null);
        if (!response.ok || !data || !data.success || !data.url) {
            throw new Error((data && data.error) || ('接口返回 HTTP ' + response.status));
        }

        if (typeof chrome !== 'undefined' && chrome.tabs && typeof chrome.tabs.create === 'function') {
            chrome.tabs.create({ url: data.url });
        } else {
            window.open(data.url, '_blank', 'noopener');
        }
    } catch (error) {
        const message = error && error.message ? error.message : String(error);
        alert('发送到 ZenMark 失败：' + message + '\n\n请检查网络连接，或确认 ZenMark 线上服务可访问：https://zenmark-bxx.pages.dev');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = originalLabel;
        }
    }
}

// 初始化应用
async function initApp() {
    try {
        // 通过扩展图标/书签带入内容时，不要再用剪贴板内容自动填充（避免抓取期间被剪贴板内容抢占）
        const startupParams = new URLSearchParams(window.location.search);
        const shouldSkipClipboardAutoLoad = startupParams.has('fetch') || startupParams.has('incoming');

        // 先获取 DOM 元素
        editor = document.getElementById('editor');
        preview = document.getElementById('preview');

        // 关键修复：编辑器监听必须在加载第三方库之前挂上。
        // 原来的监听是在所有库按顺序加载完（约 3~5 秒）之后才注册，
        // 这段空窗期里粘贴的内容不会触发渲染，预览就一直空白。
        editor.removeEventListener('input', handleEditorInput);
        editor.addEventListener('input', handleEditorInput);
        editor.addEventListener('change', handleEditorInput);
        editor.addEventListener('compositionend', handleEditorInput);
        editor.removeEventListener('paste', handleEditorPaste);
        editor.addEventListener('paste', handleEditorPaste);

        // 书签脚本抓取的内容会先暂存在扩展存储里，带 incoming 参数打开时直接填入
        await loadPendingMarkdown();
        // 书签脚本直接带 fetch=网址 打开时，由扩展页面自己抓取并填入
        loadFetchedMarkdown();

        // 加载期间给个占位提示，避免用户以为预览坏了
        if (!editor.value && preview && !preview.innerHTML.trim()) {
            preview.innerHTML = '<p style="color:#9aa0a6;text-align:center;padding:40px 0;">预览引擎加载中，可以直接粘贴内容…</p>';
        }

        // 左侧文件夹面板的收起/展开
        initSidebarToggle();

        // Markdown 语法检查与自动修复
        initLintControls();

        // 添加选中即复制功能
        if (preview) {
            preview.addEventListener('mouseup', async (e) => {
                const selection = window.getSelection();
                const text = selection.toString().trim();
                
                if (text.length > 0) {
                    try {
                        await navigator.clipboard.writeText(text);
                        showTooltip(e.clientX, e.clientY);
                    } catch (err) {
                        console.error('自动复制失败:', err);
                    }
                }
            });
        }

        // 检查是否在 Chrome 扩展环境中
        if (typeof chrome !== 'undefined' && chrome.runtime) {
            // 监听来自 content script 的消息
            chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
                if (request.action === 'setMarkdown' && request.markdown) {
                    if (!confirmDiscardUnsavedChanges()) return;
                    applyIncomingMarkdown(request.markdown);
                }
            });
        }

        console.log('开始加载依赖库...');
        // 并行加载：原来是一个个串行 await（每个还额外等 200ms），启动要 4 秒多
        const libraryUrls = [
            'lib/marked.min.js',
            'lib/html2canvas.min.js',
            'lib/jspdf.umd.min.js',
            'lib/highlight/highlight.min.js',
            'lib/highlight/languages/go.min.js',
            'lib/highlight/languages/python.min.js',
            'lib/highlight/languages/javascript.min.js',
            'lib/highlight/languages/typescript.min.js',
            'lib/highlight/languages/bash.min.js',
            'lib/highlight/languages/shell.min.js',
            'lib/highlight/languages/xml.min.js',
            'lib/highlight/languages/css.min.js',
            'lib/highlight/languages/json.min.js',
            'lib/highlight/languages/yaml.min.js',
            'lib/katex/katex.min.js'
        ];
        await Promise.all(libraryUrls.map(loadScript));
        console.log('依赖库加载完成');
        
        // 验证库是否加载成功
        if (typeof window.marked === 'undefined') {
            throw new Error('marked 库加载失败');
        }
        if (typeof window.html2canvas === 'undefined') {
            throw new Error('html2canvas 库加载失败');
        }
        if (typeof window.hljs === 'undefined') {
            throw new Error('highlight.js 库加载失败');
        }
        if (typeof window.katex === 'undefined') {
            console.error('KaTeX 加载失败，公式将无法渲染');
        }
        if (!window.jspdf || !window.jspdf.jsPDF) {
            console.error('jsPDF 加载失败，PDF 导出将不可用');
        }

        // 初始化 highlight.js
        hljs.highlightAll();

        // 配置 marked 扩展以支持 KaTeX
        if (typeof window.katex !== 'undefined' && marked.use) {
            marked.use({
                extensions: [
                    {
                        name: 'blockMath',
                        level: 'block',
                        start(src) { return src.indexOf('$$'); },
                        tokenizer(src) {
                            const rule = /^\$\$([\s\S]*?)\$\$/;
                            const match = rule.exec(src);
                            if (match) {
                                return {
                                    type: 'blockMath',
                                    raw: match[0],
                                    text: match[1].trim()
                                };
                            }
                        },
                        renderer(token) {
                            try {
                                return katex.renderToString(token.text, {
                                    displayMode: true,
                                    throwOnError: false
                                });
                            } catch (err) {
                                return token.raw;
                            }
                        }
                    },
                    {
                        name: 'inlineMath',
                        level: 'inline',
                        start(src) { return src.indexOf('$'); },
                        tokenizer(src) {
                            const rule = /^\$([^$\n]+?)\$/;
                            const match = rule.exec(src);
                            if (match) {
                                return {
                                    type: 'inlineMath',
                                    raw: match[0],
                                    text: match[1].trim()
                                };
                            }
                        },
                        renderer(token) {
                            try {
                                return katex.renderToString(token.text, {
                                    displayMode: false,
                                    throwOnError: false
                                });
                            } catch (err) {
                                return token.raw;
                            }
                        }
                    }
                ]
            });
        }

        // 配置 marked 选项
        marked.setOptions({
            breaks: true,  // 保留换行符
            gfm: true,
            mangle: false,
            headerIds: false,
            headerPrefix: false,
            highlight: function(code, lang) {
                if (lang && hljs.getLanguage(lang)) {
                    try {
                        return hljs.highlight(code, { language: lang }).value;
                    } catch (err) {
                        console.error('代码高亮失败:', err);
                    }
                }
                return code;
            }
        });

        // 库就绪后补一次渲染：把加载期间粘贴进来、当时没能渲染的内容补上
        if (pendingPreviewRender || editor.value) {
            updatePreview();
        } else if (!remoteFetchInProgress) {
            // 没有内容时清掉占位提示（正在远程抓取时保留“正在抓取…”提示）
            preview.innerHTML = '';
        }

        // return code; // 使用默认转义

        // 添加事件监听器，使用 removeEventListener 先移除可能存在的旧监听器
        const copyTextBtn = document.getElementById('copyTextBtn');
        const copyImageBtn = document.getElementById('copyImageBtn');
        const saveImageBtn = document.getElementById('saveImageBtn');
        const removeEmptyLinesBtn = document.getElementById('removeEmptyLinesBtn');
        const fixFormatBtn = document.getElementById('fixFormatBtn');
        const saveDraftBtn = document.getElementById('saveDraftBtn');
        const manageDraftsBtn = document.getElementById('manageDraftsBtn');
        const openFolderBtn = document.getElementById('openFolderBtn');
        const saveFileBtn = document.getElementById('saveFileBtn');
        const exportMenu = document.getElementById('exportMenu');
        const exportPdfBtn = document.getElementById('exportPdfBtn');
        const exportPdfMenu = document.getElementById('exportPdfMenu');
        const closeModalBtn = document.querySelector('.close-modal');
        const draftsModal = document.getElementById('draftsModal');
        
        copyTextBtn.removeEventListener('click', window.copyAsText);
        copyImageBtn.removeEventListener('click', window.copyAsImage);
        saveImageBtn.removeEventListener('click', window.saveAsImage);
        if (fixFormatBtn) {
            fixFormatBtn.removeEventListener('click', window.fixAndCopyMarkdown);
            fixFormatBtn.addEventListener('click', window.fixAndCopyMarkdown);
        }
        if (removeEmptyLinesBtn) {
            removeEmptyLinesBtn.removeEventListener('click', window.removeEmptyLines);
            removeEmptyLinesBtn.addEventListener('click', window.removeEmptyLines);
        }
        
        copyTextBtn.addEventListener('click', window.copyAsText);
        copyImageBtn.addEventListener('click', window.copyAsImage);
        saveImageBtn.addEventListener('click', window.saveAsImage);

        // Drafts listeners
        if (saveDraftBtn) {
            saveDraftBtn.removeEventListener('click', window.saveDraft);
            saveDraftBtn.addEventListener('click', window.saveDraft);
        }
        if (manageDraftsBtn) {
            manageDraftsBtn.removeEventListener('click', window.manageDrafts);
            manageDraftsBtn.addEventListener('click', window.manageDrafts);
        }
        if (openFolderBtn) {
            openFolderBtn.removeEventListener('click', openLocalFolder);
            openFolderBtn.addEventListener('click', openLocalFolder);
        }
        if (saveFileBtn) {
            saveFileBtn.removeEventListener('click', saveActiveMarkdownFile);
            saveFileBtn.addEventListener('click', saveActiveMarkdownFile);
            saveFileBtn.disabled = true;
        }

        // PDF 导出菜单
        if (exportPdfBtn && exportPdfMenu) {
            exportPdfBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                const willShow = exportPdfMenu.hidden;
                exportPdfMenu.hidden = !willShow;
                exportPdfBtn.setAttribute('aria-expanded', String(willShow));
            });

            exportPdfMenu.addEventListener('click', (event) => {
                const target = event.target.closest('button[data-export]');
                if (!target) return;
                exportPdfMenu.hidden = true;
                exportPdfBtn.setAttribute('aria-expanded', 'false');

                if (target.dataset.export === 'file') {
                    window.exportAsPdfFile();
                } else if (target.dataset.export === 'clipboard') {
                    window.copyDocumentToClipboard();
                }
            });

            document.addEventListener('click', (event) => {
                if (!exportMenu.contains(event.target)) {
                    exportPdfMenu.hidden = true;
                    exportPdfBtn.setAttribute('aria-expanded', 'false');
                }
            });
        }

        // 发送到 ZenMark 菜单
        const zenmarkMenu = document.getElementById('zenmarkMenu');
        const zenmarkBtn = document.getElementById('zenmarkBtn');
        const zenmarkMenuList = document.getElementById('zenmarkMenuList');
        if (zenmarkMenu && zenmarkBtn && zenmarkMenuList) {
            zenmarkBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                const willShow = zenmarkMenuList.hidden;
                zenmarkMenuList.hidden = !willShow;
                zenmarkBtn.setAttribute('aria-expanded', String(willShow));
            });

            zenmarkMenuList.addEventListener('click', (event) => {
                const target = event.target.closest('button[data-zenmark]');
                if (!target) return;
                zenmarkMenuList.hidden = true;
                zenmarkBtn.setAttribute('aria-expanded', 'false');
                sendEditorToZenMark(target.dataset.zenmark === 'read-aloud');
            });

            document.addEventListener('click', (event) => {
                if (!zenmarkMenu.contains(event.target)) {
                    zenmarkMenuList.hidden = true;
                    zenmarkBtn.setAttribute('aria-expanded', 'false');
                }
            });
        }
        if (closeModalBtn) {
            closeModalBtn.addEventListener('click', window.closeDraftsModal);
        }
        if (draftsModal) {
            window.addEventListener('click', (event) => {
                if (event.target == draftsModal) {
                    window.closeDraftsModal();
                }
            });

            // Add delegated event listener for draft list buttons
            const draftsList = document.getElementById('draftsList');
            if (draftsList) {
                draftsList.addEventListener('click', (e) => {
                    if (e.target.classList.contains('load')) {
                        const id = e.target.getAttribute('data-id');
                        if (id) window.loadDraft(id);
                    } else if (e.target.classList.contains('delete')) {
                        const id = e.target.getAttribute('data-id');
                        if (id) window.deleteDraft(id);
                    }
                });
            }
        }

        // 编辑器监听已在初始化最前面注册，这里不再重复绑定
        document.removeEventListener('keydown', handleSaveShortcut);
        document.addEventListener('keydown', handleSaveShortcut);
        window.removeEventListener('beforeunload', handleBeforeUnload);
        window.addEventListener('beforeunload', handleBeforeUnload);
        
        const themeSelect = document.getElementById('themeSelect');
        themeSelect.removeEventListener('change', updateTheme);
        themeSelect.addEventListener('change', updateTheme);

        // 初始化主题
        updateTheme();

        // 初始化图片版式（默认移动端长图）
        initImageMode();

        // 尝试自动读取剪贴板内容（由扩展图标/书签带入内容时跳过）
        setTimeout(() => {
            if (shouldSkipClipboardAutoLoad) {
                return;
            }
            if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
                return;
            }
            navigator.clipboard.readText().then((text) => {
                if (text && !editor.value) {
                    clearActiveLocalFile();
                    resetRepairHistory();
                    let loadedText = text;
                    if (isAutoFixEnabled() && looksLikeMarkdown(text)) {
                        loadedText = repairMarkdownText(text).text;
                    }
                    editor.value = loadedText;
                    updatePreview();
                    if (loadedText !== text) recordRepair(text, loadedText, 0, 0);
                    console.log('已自动从剪贴板加载内容');
                }
            }).catch((err) => {
                // 未获得剪贴板授权是正常情况，用户手动粘贴即可
                console.log('自动读取剪贴板失败(需要用户交互或授权):', err && err.name);
            });
        }, 300);

        // 添加标签页切换功能
        const tabButtons = document.querySelectorAll('.tab-button');
        tabButtons.forEach(button => {
            button.addEventListener('click', () => {
                // 移除所有活动状态
                tabButtons.forEach(btn => btn.classList.remove('active'));
                document.querySelectorAll('.tab-pane').forEach(pane => pane.classList.remove('active'));
                
                // 设置当前标签页为活动状态
                button.classList.add('active');
                const tabId = button.getAttribute('data-tab');
                document.getElementById(`${tabId}-preview`).classList.add('active');
                // 两个 Tab 的内容高度不同，切换后按编辑器位置重新对齐滚动（并排布局下生效）
                syncPreviewScrollFromEditor();
            });
        });

    } catch (error) {
        console.error('初始化失败:', error);
        const previewEl = preview || document.getElementById('preview');
        if (previewEl && (!previewEl.textContent.trim() || previewEl.innerHTML.includes('预览引擎加载中'))) {
            previewEl.innerHTML = '<p style="color:#d93025;text-align:center;padding:40px 0;">预览引擎加载失败，请刷新页面重试。</p>';
        }
    }
}

// 格式化 Markdown 函数
function formatMarkdown(text) {
    // 1. 将所有半角波浪号替换为全角，防止误触发 Markdown 删除线格式，且更符合中文排版
    let processedText = text.replace(/~/g, '～');

    // 辅助函数：判断字符类型
    const isCJK = (char) => /[\u4e00-\u9fa5]/.test(char);
    
    // 基础触发字符：英文、数字、以及半角标点
    const isBasicTrigger = (char) => /[a-zA-Z0-9!@#$%^&*()_+\-=\[\]{};':",./<>?]/.test(char);
    
    // 特殊符号：括号（全/半）、单引号（全/半）、双引号（全）
    const specialSymbolsRegex = /[()（）'‘’“”]/;

    // 句末标点：闭合 ** 左侧若是标点、右侧又紧跟普通字符，CommonMark 不认这是加粗
    const sentencePunctChars = '。，、；：！？,.;:!?…—';
    const trailingPunctRegex = /[。，、；：！？,.;:!?…—]+$/;

    // 使用正则表达式匹配 **内容**
    // (?!\*) 确保不会误匹配 *** 这种水平分割线
    return processedText.replace(/\*\*(?!\*)(.+?)\*\*/g, (match, content, offset, fullText) => {
        // 1. 处理内部：去除首尾空格，确保紧凑
        const trimmedContent = content.trim();
        if (!trimmedContent) return '****';

        const hasSpecial = specialSymbolsRegex.test(trimmedContent);
        const firstChar = trimmedContent[0];
        const lastChar = trimmedContent[trimmedContent.length - 1];

        let prefix = '';
        let suffix = '';

        // 2. 处理外部（前）：检查是否需要在 ** 前面加空格
        if (offset > 0) {
            const charBefore = fullText[offset - 1];
            // 触发条件：[中文 + (基础触发字符 或 含有特殊符号的块)]
            if (isCJK(charBefore)) {
                if (isBasicTrigger(firstChar) || hasSpecial) {
                    prefix = ' ';
                }
            } else if (isBasicTrigger(charBefore)) {
                if (isCJK(firstChar)) {
                    prefix = ' ';
                }
            }
        }
        
        // 3. 处理外部（后）：检查是否需要在 ** 后面加空格
        const nextOffset = offset + match.length;
        if (nextOffset < fullText.length) {
            const charAfter = fullText[nextOffset];
            // 触发条件：[(基础触发字符 或 含有特殊符号的块) + 中文]
            if (isCJK(charAfter)) {
                if (isBasicTrigger(lastChar) || hasSpecial) {
                    suffix = ' ';
                }
            } else if (isBasicTrigger(charAfter)) {
                if (isCJK(lastChar)) {
                    suffix = ' ';
                }
            }
        }
        
        // 4. 修正闭合 ** 的位置（语法合法性）
        // CommonMark 的规则：闭合分隔符左侧是标点、右侧紧跟非空白且非标点的字符时，
        // 这一对 ** 不会被识别为加粗，页面上就会原样显示星号。
        // 例如 "**……付款。**2020年" 解析失败，改成 "**……付款**。2020年" 即可正常加粗。
        let boldContent = trimmedContent;
        let tailPunct = '';
        const endOffset = offset + match.length;
        const charAfterBold = endOffset < fullText.length ? fullText[endOffset] : '';
        if (charAfterBold && !/\s/.test(charAfterBold) && sentencePunctChars.indexOf(charAfterBold) === -1) {
            // 4.1 句末标点（。，、；：！？等）可以安全移到 ** 之外，使闭合分隔符左侧变成普通文字
            const tailMatch = boldContent.match(trailingPunctRegex);
            if (tailMatch && tailMatch[0].length < boldContent.length) {
                tailPunct = tailMatch[0];
                boldContent = boldContent.slice(0, boldContent.length - tailPunct.length).replace(/\s+$/, '');
                // 标点被移出后，句子实际以标点收尾；标点后紧跟中文时不再补空格，避免中文之间出现空隙
                if (isCJK(charAfterBold)) suffix = '';
            }
            // 4.2 引号、括号这类标点不能外移（会破坏配对的语义），改用空格断开
            if (!tailPunct && !suffix && /[\p{P}]$/u.test(boldContent)) suffix = ' ';
        }

        return prefix + '**' + boldContent + '**' + tailPunct + suffix;
    });
}

// 更新预览函数
function updatePreview() {
    if (!editor || !preview) return;

    // 解析库还没加载完：先记一笔，等库就绪后统一补渲染。
    // 这是“粘一次不显示、再粘一次才正常”的根因。
    if (typeof window.marked === 'undefined' || typeof marked.parse !== 'function') {
        pendingPreviewRender = true;
        return;
    }
    pendingPreviewRender = false;

    // 1. 获取原始内容
    let content = editor.value;
    const isEmptyEditor = !content.trim();
    // 只有输入框确实为空时才显示空状态提示（避免「仅复制推理过程」等场景导出空白图时带上提示文字）
    preview.classList.toggle('is-empty', isEmptyEditor);

    // 2. 预处理表格中的换行符问题
    // 将 "\n<br>" 或 "<br>\n" 甚至 "\n<br>\n" 替换为单纯的 "<br>"
    // 这样可以将因为手动回车而被断开的 Markdown 表格行重新连起来
    content = content.replace(/(\r\n|\n|\r)?<br\s*\/?>(\r\n|\n|\r)?/gi, '<br>');

    // 3. 处理 think 标签
    content = content.replace(
        /<think>([\s\S]*?)<\/think>/g, 
        (match, p1) => `<div class="thinking-section">${p1}</div>`
    );

    try {
        preview.innerHTML = marked.parse(content);

        // 应用代码高亮
        preview.querySelectorAll('pre code').forEach((block) => {
            hljs.highlightElement(block);
        });
    } catch (err) {
        // 单次解析失败不再让预览整片空白，原文仍保留在输入框里
        console.error('Markdown 渲染失败:', err);
        preview.innerHTML = '<p style="color:#d93025;">这段内容渲染失败，原始文本仍保留在输入框中。</p>';
    }

    // 处理纯文本预览
    try {
        const previewText = document.getElementById('previewText');
        if (!previewText) return;
        previewText.classList.toggle('is-empty', isEmptyEditor);

        const plainText = editor.value
            .replace(/<think>([\s\S]*?)<\/think>/g, (match, p1) => {
                return `<div class="thinking-text">${p1}</div>`;
            })
            .replace(/#{1,6}\s/g, '')
            .replace(/\*\*/g, '')
            .replace(/\*/g, '')
            .replace(/`{1,3}/g, '')
            .replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1')
            .replace(/!\[([^\]]*)\]\([^\)]+\)/g, '$1')
            .replace(/^>\s/gm, '')
            .replace(/^[-+*]\s/gm, '')
            .replace(/^(\d+)\.\s/gm, '$1. ')
            .replace(/~~([^~]+)~~/g, '$1')
            .replace(/\|/g, ' ')
            .replace(/^\s*[-=]{3,}\s*$/gm, '')
            .split('\n').join('<br>'); // 保留换行
        previewText.innerHTML = plainText;
    } catch (err) {
        console.error('纯文本预览渲染失败:', err);
    }

    // 左右并排时，重渲染后按编辑区当前位置重新对齐预览滚动位置（避免每次输入预览都跳回顶部）
    syncPreviewScrollFromEditor();
}

// 将按钮事件处理函数定义为全局函数
window.copyAsText = async function() {
    if (!editor) return;
    try {
        const includeThinking = document.getElementById('includeThinking').checked;
        const onlyThinking = document.getElementById('onlyThinking').checked;
        
        let text = editor.value;
        
        if (onlyThinking) {
            // 仅提取推理部分
            const matches = text.match(/<think>([\s\S]*?)<\/think>/g);
            if (matches) {
                text = matches.map(match => 
                    match.replace(/<think>([\s\S]*?)<\/think>/g, '$1').trim()
                ).join('\n\n');
            } else {
                text = '';
            }
        } else if (!includeThinking) {
            // 移除所有推理部分
            text = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
        }
        
        // 移除 Markdown 格式
        const plainText = text
            .replace(/#{1,6}\s/g, '')
            .replace(/\*\*/g, '')
            .replace(/\*/g, '')
            .replace(/`{1,3}/g, '')
            .replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1')
            .replace(/!\[([^\]]*)\]\([^\)]+\)/g, '$1')
            .replace(/^>\s/gm, '')
            .replace(/^[-+*]\s/gm, '')
            .replace(/^(\d+)\.\s/gm, '$1. ')
            .replace(/~~([^~]+)~~/g, '$1')
            .replace(/\|/g, ' ')
            .replace(/^\s*[-=]{3,}\s*$/gm, '');
    
        await navigator.clipboard.writeText(plainText);
        alert('纯文本已复制到剪贴板！');
    } catch (err) {
        console.error('复制文本失败:', err);
        alert('复制文本失败');
    }
}

// 添加复选框联动逻辑
document.getElementById('onlyThinking').addEventListener('change', function(e) {
    if (e.target.checked) {
        document.getElementById('includeThinking').checked = true;
        document.getElementById('includeThinking').disabled = true;
    } else {
        document.getElementById('includeThinking').disabled = false;
    }
});

// ====== 导出 PDF（基于“样式预览”中渲染后的 HTML 文档） ======
const PDF_PAGE = { width: 210, height: 297, margin: 10 }; // A4 纵向，单位 mm
const PDF_RENDER_WIDTH = 794; // 96dpi 下的 A4 内容宽度
const PDF_RENDER_SCALE = 2;

// 生成导出用的文件名：优先取当前打开的 md 文件名，其次取正文第一行标题
function getExportBaseName() {
    let base = '';
    if (activeFilePath) {
        base = activeFilePath.split('/').pop().replace(/\.(md|markdown)$/i, '');
    }
    if (!base && editor) {
        const firstLine = editor.value.split('\n').map(line => line.trim()).find(Boolean) || '';
        base = firstLine.replace(/^#+\s*/, '').replace(/[*`>]/g, '').trim().slice(0, 30);
    }
    return (base || '吉光片语').replace(/[\\/:*?"<>|：？＊＂＜＞｜＼]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60);
}

// 等待克隆容器里的图片加载完成（设置超时，避免远程图片卡住导出）
function waitForCloneImages(container, timeoutMs = 3000) {
    const images = Array.from(container.querySelectorAll('img'));
    if (!images.length) return Promise.resolve();

    const waits = images.map(img => {
        if (img.complete) return Promise.resolve();
        return new Promise(resolve => {
            const done = () => resolve();
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
            setTimeout(done, timeoutMs);
        });
    });
    return Promise.all(waits);
}

// 克隆一份“样式预览”，按导出宽度重新排版（不影响页面上显示的内容）
async function createExportClone(width, options = {}) {
    const source = document.querySelector('.preview-container');
    if (!source) return null;

    const container = source.cloneNode(true);
    const header = container.querySelector('.window-header');
    // 默认去掉窗口装饰条（PDF 导出、移动端图片导出）；宽屏图片导出保留原有外观
    if (header && !options.keepHeader) header.remove();

    // 移动端版式：覆盖一套适配手机宽度的排版样式（与预览共用，所见即所得）
    container.classList.toggle('mobile-export', !!options.mobile);

    const previewEl = container.querySelector('#preview');
    const includeThinking = document.getElementById('includeThinking').checked;
    const onlyThinking = document.getElementById('onlyThinking').checked;

    if (previewEl) {
        if (onlyThinking) {
            const thinkingSections = previewEl.querySelectorAll('.thinking-section');
            previewEl.innerHTML = '';
            thinkingSections.forEach(section => previewEl.appendChild(section));
        } else if (!includeThinking) {
            previewEl.querySelectorAll('.thinking-section').forEach(el => el.remove());
        }
    }

    Object.assign(container.style, {
        position: 'fixed',
        left: '-10000px',
        top: '0',
        width: `${width}px`,
        maxWidth: 'none',
        height: 'auto',
        margin: '0',
        border: 'none',
        borderRadius: '0',
        boxShadow: 'none',
        overflow: 'visible',
        resize: 'none',
        zIndex: '-1'
    });

    // PDF 用白纸底色，避免打印时大面积铺色，也让分页处不留色带
    if (options.background) {
        container.style.background = options.background;
    }

    document.body.appendChild(container);

    if (document.fonts && document.fonts.ready) {
        try { await document.fonts.ready; } catch (e) { /* 忽略字体等待失败 */ }
    }
    await waitForCloneImages(container);
    await new Promise(resolve => setTimeout(resolve, 80));

    // 移动端宽度下，超宽的行间公式等比缩小，避免被裁掉右侧
    if (options.mobile) shrinkOversizedMath(container);

    return container;
}

// 把宽度超出内容区的 KaTeX 行间公式按比例缩小（通过调整字号，布局高度同步收缩）
function shrinkOversizedMath(container) {
    const previewEl = container.querySelector('#preview');
    if (!previewEl) return;
    const style = getComputedStyle(previewEl);
    const contentWidth = previewEl.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (!(contentWidth > 0)) return;

    previewEl.querySelectorAll('.katex-display').forEach(display => {
        const katexEl = display.querySelector('.katex');
        if (!katexEl) return;

        // display 模式下 .katex 是铺满宽度的块级元素，真实公式宽度要综合 scrollWidth 和内部 .base 的总跨度
        for (let i = 0; i < 3; i++) {
            let width = Math.max(katexEl.scrollWidth, katexEl.getBoundingClientRect().width);
            const bases = katexEl.querySelectorAll('.base');
            if (bases.length) {
                let minLeft = Infinity;
                let maxRight = -Infinity;
                bases.forEach(base => {
                    const rect = base.getBoundingClientRect();
                    if (rect.width === 0 && rect.height === 0) return;
                    minLeft = Math.min(minLeft, rect.left);
                    maxRight = Math.max(maxRight, rect.right);
                });
                if (maxRight > minLeft) width = Math.max(width, maxRight - minLeft);
            }
            if (width <= contentWidth + 1) break;

            const currentFontSize = parseFloat(getComputedStyle(display).fontSize);
            const ratio = contentWidth / width;
            display.style.fontSize = `${Math.max(8, currentFontSize * ratio * 0.98)}px`;
        }
    });
}

// 收集自然分页点（段落、标题、代码块等的底部位置），尽量避免把一行切到两页
// 同时记录图片的纵向范围，防止分页线从图片中间穿过
function collectCutCandidates(container) {
    const containerRect = container.getBoundingClientRect();
    const top = containerRect.top;
    const total = containerRect.height || container.scrollHeight;
    const points = [];
    const images = [];

    container.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,pre,blockquote,table,tr,hr,figure,img,ul,ol,div').forEach(el => {
        const bottom = el.getBoundingClientRect().bottom - top;
        if (bottom > 0 && bottom < total) points.push(bottom);
    });

    container.querySelectorAll('img').forEach(img => {
        const rect = img.getBoundingClientRect();
        if (rect.height > 0) {
            images.push({ top: rect.top - top, bottom: rect.bottom - top });
        }
    });

    points.sort((a, b) => a - b);
    return { points, total, images };
}

// 把渲染结果画成画布，并按 A4 分页
function sliceCanvasToPdf(canvas, pdf, cutInfo) {
    const contentWidth = PDF_PAGE.width - PDF_PAGE.margin * 2;
    const contentHeight = PDF_PAGE.height - PDF_PAGE.margin * 2;
    const pxPerMm = canvas.width / contentWidth;
    const pageSlicePx = Math.floor(contentHeight * pxPerMm);
    const ratio = cutInfo && cutInfo.total ? canvas.height / cutInfo.total : 1;
    const candidates = cutInfo ? cutInfo.points.map(p => Math.round(p * ratio)) : [];
    const imageSpans = cutInfo && cutInfo.images
        ? cutInfo.images.map(img => ({ top: Math.round(img.top * ratio), bottom: Math.round(img.bottom * ratio) }))
        : [];
    const findImageAt = (pos) => imageSpans.find(img => pos > img.top && pos < img.bottom) || null;

    let offsetY = 0;
    let pageIndex = 0;

    while (offsetY < canvas.height) {
        let sliceHeight = Math.min(pageSlicePx, canvas.height - offsetY);

        if (offsetY + sliceHeight < canvas.height) {
            const idealCut = offsetY + sliceHeight;
            const minCut = offsetY + Math.floor(pageSlicePx * 0.7);

            // 理想切点落在图片中，且图片能完整放进一页：把整张图推到下一页
            let limitCut = idealCut;
            const spanningImage = findImageAt(idealCut);
            if (spanningImage && (spanningImage.bottom - spanningImage.top) <= pageSlicePx) {
                const imageTop = spanningImage.top;
                if (imageTop > offsetY + 8) {
                    limitCut = imageTop;
                }
            }

            const candidateMin = limitCut < idealCut ? offsetY : minCut;
            let bestCut = 0;
            for (const point of candidates) {
                if (point > candidateMin && point <= limitCut && point > bestCut && !findImageAt(point)) {
                    bestCut = point;
                }
            }
            if (!bestCut && limitCut < idealCut && limitCut > offsetY) {
                bestCut = limitCut;
            }
            if (bestCut > offsetY) sliceHeight = bestCut - offsetY;
        }

        const slice = document.createElement('canvas');
        slice.width = canvas.width;
        slice.height = sliceHeight;

        const ctx = slice.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, slice.width, slice.height);
        ctx.drawImage(canvas, 0, offsetY, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);

        if (pageIndex > 0) pdf.addPage();
        pdf.addImage(
            slice.toDataURL('image/png'),
            'PNG',
            PDF_PAGE.margin,
            PDF_PAGE.margin,
            contentWidth,
            sliceHeight / pxPerMm
        );

        offsetY += sliceHeight;
        pageIndex += 1;
    }

    return pageIndex;
}

// ====== 导出图片（宽屏宽图 / 移动端长图 / 移动端分页图） ======
const IMAGE_MODE_STORAGE_KEY = 'markdownElegance.imageMode';
const IMAGE_EXPORT_CONFIG = {
    // 宽屏宽图：保持原有 1200px 桌面版式
    wide: { width: 1200, scale: 2, mobile: false, keepHeader: true },
    // 移动端长图：390px 逻辑宽度 × 2 = 780px 输出，整篇一张；超过画布安全高度时自动分页
    'mobile-long': { width: 390, scale: 2, mobile: true, keepHeader: false, maxSingleCssHeight: 7500 },
    // 移动端分页图：每张不超过约 1100 CSS px（780×2200px 左右），按自然切点分页
    'mobile-pages': { width: 390, scale: 2, mobile: true, keepHeader: false, pageMaxCssHeight: 1100 }
};
let imageExportInProgress = false;

function getImageMode() {
    const select = document.getElementById('imageModeSelect');
    const value = select ? select.value : 'mobile-long';
    return IMAGE_EXPORT_CONFIG[value] ? value : 'mobile-long';
}

// 预览区与导出图片保持同一版式：移动端模式收窄为 390px 手机宽度，宽屏恢复自适应
function applyImageModeToPreview() {
    const container = document.querySelector('.preview-container');
    if (!container) return;
    const isMobile = getImageMode() !== 'wide';
    container.classList.toggle('mobile-export', isMobile);
    container.style.width = isMobile ? '390px' : '';
    // Tab 容器跟预览卡片同宽并居中（切到纯文本预览时由 CSS :has 恢复全宽）
    const tabs = document.querySelector('.preview-tabs');
    if (tabs) tabs.classList.toggle('is-narrow', isMobile);
    // 宽屏宽图要保持 1200px 版式的所见即所得，左右两列放不下：自动退回上下排版
    const layout = document.querySelector('.container');
    if (layout) layout.classList.toggle('layout-stacked', !isMobile);
    // 布局切换后按新布局重新对齐一次滚动
    syncPreviewScrollFromEditor();
}

// ====== 编辑器 ↔ 预览的滚动联动（左右并排布局下生效） ======
// 两个方向各自按 scrollTop / (scrollHeight - clientHeight) 的比例驱动对侧。
// 只做比例映射：marked 不提供「源码行号 → 预览元素」的映射，逐行同步成本高、收益小。
let editorScrollEcho = null;  // 由预览反向写入 editor.scrollTop 的目标值（用于忽略自己触发的 scroll 事件）
let previewScrollEcho = null; // 由编辑器正向写入预览 scrollTop 的目标值

function isSideBySideLayout() {
    const layout = document.querySelector('.container');
    if (!layout || layout.classList.contains('layout-stacked')) return false;
    // 是否并排由 CSS 决定（grid = 并排，flex = 上下回退），这里读计算样式而不是重复写断点
    return getComputedStyle(layout).display === 'grid';
}

function getPreviewScroller() {
    return document.querySelector('.preview-tabs .tab-content');
}

function syncPreviewScrollFromEditor() {
    if (!isSideBySideLayout() || !editor) return;
    const scroller = getPreviewScroller();
    if (!scroller) return;
    const editorRange = editor.scrollHeight - editor.clientHeight;
    const previewRange = scroller.scrollHeight - scroller.clientHeight;
    if (editorRange <= 0 || previewRange <= 0) return;
    const next = (editor.scrollTop / editorRange) * previewRange;
    if (Math.abs(scroller.scrollTop - next) < 1) return;
    previewScrollEcho = next;
    scroller.scrollTop = next;
}

function handleEditorScrollSync() {
    if (editorScrollEcho !== null) {
        const isEcho = Math.abs(editor.scrollTop - editorScrollEcho) < 1;
        editorScrollEcho = null;
        if (isEcho) return;
    }
    syncPreviewScrollFromEditor();
}

function handlePreviewScrollSync(event) {
    const scroller = event.currentTarget;
    if (previewScrollEcho !== null) {
        const isEcho = Math.abs(scroller.scrollTop - previewScrollEcho) < 1;
        previewScrollEcho = null;
        if (isEcho) return;
    }
    if (!isSideBySideLayout() || !editor) return;
    const editorRange = editor.scrollHeight - editor.clientHeight;
    const previewRange = scroller.scrollHeight - scroller.clientHeight;
    if (editorRange <= 0 || previewRange <= 0) return;
    const next = (scroller.scrollTop / previewRange) * editorRange;
    if (Math.abs(editor.scrollTop - next) < 1) return;
    editorScrollEcho = next;
    editor.scrollTop = next;
}

(function initScrollSync() {
    const editorEl = document.getElementById('editor');
    const scroller = getPreviewScroller();
    if (!editorEl || !scroller) return;
    editorEl.addEventListener('scroll', handleEditorScrollSync, { passive: true });
    scroller.addEventListener('scroll', handlePreviewScrollSync, { passive: true });
})();

function handleImageModeChange() {
    try {
        localStorage.setItem(IMAGE_MODE_STORAGE_KEY, getImageMode());
    } catch (e) { /* 忽略存储不可用 */ }
    applyImageModeToPreview();
}

function initImageMode() {
    const select = document.getElementById('imageModeSelect');
    if (!select) return;

    let saved = '';
    try { saved = localStorage.getItem(IMAGE_MODE_STORAGE_KEY) || ''; } catch (e) { /* 忽略存储不可用 */ }
    if (IMAGE_EXPORT_CONFIG[saved]) select.value = saved;

    select.removeEventListener('change', handleImageModeChange);
    select.addEventListener('change', handleImageModeChange);
    applyImageModeToPreview();
}

// 收集移动端分页用的自然切点：
// - 切点只取段落/列表项/代码块/表格行等的底部；标题底部不作为切点，避免标题孤悬页底
// - 记录图片、代码块、表格等纵向范围，理想切点落在其中时整块推到下一张
function collectMobileCutInfo(container) {
    const containerRect = container.getBoundingClientRect();
    const top = containerRect.top;
    const total = containerRect.height || container.scrollHeight;
    const points = [];
    const spans = [];

    container.querySelectorAll('p,li,pre,blockquote,ul,ol,table,tr,hr,figure').forEach(el => {
        const bottom = el.getBoundingClientRect().bottom - top;
        if (bottom > 0 && bottom < total) points.push(bottom);
    });

    container.querySelectorAll('img,pre,table,figure').forEach(el => {
        const rect = el.getBoundingClientRect();
        if (rect.height > 0) {
            spans.push({ top: rect.top - top, bottom: rect.bottom - top });
        }
    });

    points.sort((a, b) => a - b);
    return { points, total, spans };
}

// 按自然切点计算每张图片的纵向范围（CSS px）：优先在段落边界切，不切穿图片/代码块/表格，页高允许下探到 65%
function computeImagePageRanges(cutInfo, totalHeight, maxSliceCssHeight) {
    const maxSlice = Math.max(1, Math.floor(maxSliceCssHeight));
    const total = Math.max(1, Math.round(totalHeight));
    const points = cutInfo ? cutInfo.points.map(p => Math.round(p)) : [];
    const spans = cutInfo && cutInfo.spans
        ? cutInfo.spans.map(span => ({ top: Math.round(span.top), bottom: Math.round(span.bottom) }))
        : [];
    const findSpanAt = (pos) => spans.find(span => pos > span.top && pos < span.bottom) || null;

    const ranges = [];
    let offsetY = 0;

    while (offsetY < total) {
        let sliceHeight = Math.min(maxSlice, total - offsetY);

        if (offsetY + sliceHeight < total) {
            const idealCut = offsetY + sliceHeight;
            const minCut = offsetY + Math.floor(maxSlice * 0.65);

            // 理想切点落在图片/代码块/表格中，且整块能放进一张：把切点前移到该块顶部
            let limitCut = idealCut;
            const spanning = findSpanAt(idealCut);
            if (spanning && (spanning.bottom - spanning.top) <= maxSlice) {
                if (spanning.top > offsetY + 8) {
                    limitCut = spanning.top;
                }
            }

            const candidateMin = limitCut < idealCut ? offsetY : minCut;
            let bestCut = 0;
            for (const point of points) {
                if (point > candidateMin + 8 && point <= limitCut && point > bestCut && !findSpanAt(point)) {
                    bestCut = point;
                }
            }
            if (!bestCut && limitCut > offsetY + 8) {
                bestCut = limitCut;
            }
            if (bestCut > offsetY + 8) sliceHeight = bestCut - offsetY;
        }

        ranges.push({ start: offsetY, end: offsetY + sliceHeight });
        offsetY += sliceHeight;
    }

    return ranges;
}

// 统一的图片渲染入口：按当前图片版式生成一张或多张画布
// 移动端按页范围逐张渲染（html2canvas 的 y/height 裁剪），避免整张超长画布超过浏览器 canvas 尺寸上限
async function generateExportImages(mode) {
    const config = IMAGE_EXPORT_CONFIG[mode] || IMAGE_EXPORT_CONFIG['mobile-long'];
    const container = await createExportClone(config.width, {
        mobile: config.mobile,
        keepHeader: config.keepHeader
    });
    if (!container) throw new Error('找不到预览容器');

    const renderWindow = (y, height) => html2canvas(container, {
        backgroundColor: '#ffffff',
        scale: config.scale,
        logging: false,
        useCORS: true,
        allowTaint: true,
        windowWidth: config.width,
        width: config.width,
        x: 0,
        y,
        height
    });

    try {
        if (!config.mobile) {
            // 宽屏宽图：保持整张渲染
            const canvas = await renderWindow(0, container.scrollHeight);
            return { mode, canvases: [canvas] };
        }

        const cutInfo = collectMobileCutInfo(container);
        const totalHeight = Math.ceil(cutInfo.total || container.scrollHeight);

        let ranges;
        if (mode === 'mobile-pages') {
            ranges = computeImagePageRanges(cutInfo, totalHeight, config.pageMaxCssHeight);
        } else if (totalHeight > config.maxSingleCssHeight) {
            // 移动端长图：高度超出安全上限时自动分页
            ranges = computeImagePageRanges(cutInfo, totalHeight, config.maxSingleCssHeight);
        } else {
            ranges = [{ start: 0, end: totalHeight }];
        }

        const canvases = [];
        for (const range of ranges) {
            const canvas = await renderWindow(range.start, range.end - range.start);
            canvases.push(canvas);
        }
        return { mode, canvases };
    } finally {
        container.remove();
    }
}

function canvasToPngBlob(canvas) {
    return new Promise((resolve, reject) => {
        canvas.toBlob(blob => {
            if (blob) resolve(blob);
            else reject(new Error('图片编码失败'));
        }, 'image/png');
    });
}

window.copyAsImage = async function() {
    if (!html2canvas || imageExportInProgress) return;
    if (!editor || !editor.value.trim()) {
        alert('没有可以导出的内容');
        return;
    }
    imageExportInProgress = true;
    try {
        const result = await generateExportImages(getImageMode());
        const blob = await canvasToPngBlob(result.canvases[0]);

        try {
            await navigator.clipboard.write([
                new ClipboardItem({ 'image/png': blob })
            ]);
        } catch (err) {
            console.error('复制到剪贴板失败:', err);
            alert('复制到剪贴板失败，请使用保存为图片功能');
            return;
        }

        if (result.canvases.length > 1) {
            alert(`内容较长，已分为 ${result.canvases.length} 张；剪贴板一次只能放一张，已复制第 1 张。\n要保存完整分页，请使用「保存为图片」。`);
        } else {
            alert('图片已复制到剪贴板！');
        }
    } catch (err) {
        console.error('生成图片失败:', err);
        alert('生成图片失败');
    } finally {
        imageExportInProgress = false;
    }
};

window.saveAsImage = async function() {
    if (!html2canvas || imageExportInProgress) return;
    if (!editor || !editor.value.trim()) {
        alert('没有可以导出的内容');
        return;
    }
    imageExportInProgress = true;
    try {
        const result = await generateExportImages(getImageMode());
        const baseName = getExportBaseName() || '吉光片语';
        const total = result.canvases.length;

        for (let i = 0; i < total; i++) {
            const blob = await canvasToPngBlob(result.canvases[i]);
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = total > 1
                ? `${baseName}-${String(i + 1).padStart(2, '0')}.png`
                : `${baseName}.png`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 5000);
            // 连续下载多张时稍作间隔，避免被浏览器合并/拦截
            if (i < total - 1) await new Promise(resolve => setTimeout(resolve, 200));
        }

        if (total > 1) {
            alert(`已生成并下载 ${total} 张图片。`);
        }
    } catch (err) {
        console.error('保存图片失败:', err);
        alert('保存图片失败');
    } finally {
        imageExportInProgress = false;
    }
};

// 选项一：直接导出一个 PDF 文件
window.exportAsPdfFile = async function() {
    const jsPDFCtor = window.jspdf && window.jspdf.jsPDF;
    if (!jsPDFCtor) {
        alert('PDF 组件还没加载好，请刷新页面后重试。');
        return;
    }
    if (!editor || !editor.value.trim()) {
        alert('没有可以导出的内容');
        return;
    }

    const originalText = document.getElementById('exportPdfBtn')?.textContent;
    let container = null;

    try {
        const button = document.getElementById('exportPdfBtn');
        if (button) {
            button.disabled = true;
            button.textContent = '正在生成…';
        }

        container = await createExportClone(PDF_RENDER_WIDTH, { background: '#ffffff' });
        if (!container) throw new Error('找不到预览容器');

        // 特别高的图片按单页可用高度等比缩小，避免跨页被切成两半
        const pageSliceCssHeight = (PDF_PAGE.height - PDF_PAGE.margin * 2) * (PDF_RENDER_WIDTH / (PDF_PAGE.width - PDF_PAGE.margin * 2));
        const maxImageHeight = Math.floor(pageSliceCssHeight - 48);
        container.querySelectorAll('#preview img').forEach(img => {
            if (img.getBoundingClientRect().height > maxImageHeight) {
                img.style.maxHeight = `${maxImageHeight}px`;
                img.style.width = 'auto';
                img.style.height = 'auto';
                img.style.display = 'block';
                img.style.marginLeft = 'auto';
                img.style.marginRight = 'auto';
            }
        });

        const cutInfo = collectCutCandidates(container);
        const canvas = await html2canvas(container, {
            backgroundColor: null,
            scale: PDF_RENDER_SCALE,
            logging: false,
            useCORS: true,
            allowTaint: true,
            windowWidth: PDF_RENDER_WIDTH,
            width: PDF_RENDER_WIDTH,
            height: container.scrollHeight
        });

        container.remove();
        container = null;

        const pdf = new jsPDFCtor({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
        const pages = sliceCanvasToPdf(canvas, pdf, cutInfo);
        pdf.save(`${getExportBaseName()}.pdf`);
        console.log(`PDF 已生成，共 ${pages} 页`);
    } catch (err) {
        console.error('导出 PDF 失败:', err);
        alert('导出 PDF 失败：' + (err && err.message ? err.message : '未知错误'));
    } finally {
        if (container) container.remove();
        const button = document.getElementById('exportPdfBtn');
        if (button) {
            button.disabled = false;
            button.textContent = originalText || '导出 PDF ▾';
        }
    }
};

// 选项二：复制一份保留排版的文档到剪贴板（浏览器不允许把 PDF 文件放进剪贴板）
const CLIPBOARD_STYLE_PROPS = [
    'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'font-style',
    'line-height', 'letter-spacing', 'text-align', 'text-indent', 'text-decoration-line',
    'margin-top', 'margin-bottom', 'margin-left', 'margin-right',
    'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
    'border-top', 'border-bottom', 'border-left', 'border-right', 'border-radius',
    'list-style-type', 'vertical-align', 'white-space', 'tab-size', 'border-collapse'
];

function inlineComputedStyles(root) {
    const nodes = [root, ...root.querySelectorAll('*')];
    nodes.forEach(node => {
        const computed = getComputedStyle(node);
        let css = '';
        for (const prop of CLIPBOARD_STYLE_PROPS) {
            const value = computed.getPropertyValue(prop);
            if (!value || value === 'normal' || value === 'auto' || value === 'none') continue;
            css += `${prop}:${value};`;
        }
        node.setAttribute('style', css);
        node.removeAttribute('class');
        if (node.tagName === 'IMG') {
            const src = node.getAttribute('src') || '';
            if (src && !src.startsWith('data:')) node.setAttribute('src', new URL(src, location.href).href);
        }
    });
}

window.copyDocumentToClipboard = async function() {
    if (!editor || !editor.value.trim()) {
        alert('没有可以复制的内容');
        return;
    }

    let container = null;

    try {
        container = await createExportClone(760);
        if (!container) throw new Error('找不到预览容器');

        const previewEl = container.querySelector('#preview');
        if (!previewEl) throw new Error('找不到预览内容');

        inlineComputedStyles(previewEl);
        const bodyHtml = previewEl.outerHTML;
        const plainText = previewEl.innerText;

        container.remove();
        container = null;

        const wrapperStyle = "font-family:'Noto Serif SC',serif;font-size:16px;line-height:1.8;color:#2c3e50;background-color:#ffffff;padding:24px 28px;";
        const html = `<html><head><meta charset="utf-8"></head><body><!--StartFragment--><div style="${wrapperStyle}">${bodyHtml}</div><!--EndFragment--></body></html>`;

        await navigator.clipboard.write([
            new ClipboardItem({
                'text/html': new Blob([html], { type: 'text/html' }),
                'text/plain': new Blob([plainText], { type: 'text/plain' })
            })
        ]);

        alert('已复制排版好的文档到剪贴板，可直接粘贴到 Word、飞书文档、邮件等地方。\n\n提示：浏览器不允许把 PDF 文件本身放进剪贴板，所以这里是带格式的富文本；需要 .pdf 文件请选择“下载 PDF 文件”。');
    } catch (err) {
        console.error('复制排版文档失败:', err);
        container?.remove();
        alert('复制失败，请尝试“下载 PDF 文件”或“复制为图片”。');
    }
};

// 主题相关代码
const themes = {
    sunset: {
        background: 'linear-gradient(120deg, #f6d365 0%, #fda085 100%)',
        textColor: '#2c3e50'
    },
    ocean: {
        background: 'linear-gradient(120deg, #209cff 0%, #68e0cf 100%)',
        // 渐变左端 #209cff 较深：#2c3e50 只有 3.8:1，加深到 #16232e 后为 5.5:1（WCAG AA）
        textColor: '#16232e'
    },
    forest: {
        background: 'linear-gradient(120deg, #d4fc79 0%, #96e6a1 100%)',
        textColor: '#2c3e50'
    },
    lavender: {
        background: 'linear-gradient(120deg, #e6e9f0 0%, #eef1f5 100%)',
        textColor: '#2c3e50'
    },
    peach: {
        background: 'linear-gradient(120deg, #fff1eb 0%, #ace0f9 100%)',
        textColor: '#2c3e50'
    }
};

// 更新主题选择的处理
function updateTheme() {
    const selectedTheme = themes[document.getElementById('themeSelect').value];
    const previewContainer = document.querySelector('.preview-container');
    const preview = document.getElementById('preview');
    
    if (previewContainer && selectedTheme) {
        previewContainer.style.background = selectedTheme.background;
        preview.style.color = selectedTheme.textColor;
    }
}

// 确保在页面加载完成后初始化主题
document.addEventListener('DOMContentLoaded', updateTheme);

// 添加主题选择事件监听
document.getElementById('themeSelect').addEventListener('change', updateTheme);

// 初始化主题
updateTheme();

// 初始化图片版式（默认移动端长图；脚本在 body 末尾加载，此时 DOM 已就绪）
initImageMode();

// 添加修复格式并复制函数
window.fixAndCopyMarkdown = async function() {
    if (!editor) return;
    try {
        const before = editor.value;
        const result = repairMarkdownText(before);
        const newText = result.text;

        // 更新编辑器内容
        editor.value = newText;
        if (activeFileHandle) {
            updateLocalFileState({ dirty: editor.value !== savedFileContent });
        }
        // 触发预览更新
        updatePreview();

        // 复制到剪贴板
        await navigator.clipboard.writeText(newText);
        recordRepair(before, newText, 0, before.length);
        showLintReport(result, 'copy');

    } catch (err) {
        console.error('修复格式失败:', err);
        alert('修复格式失败');
    }
}

// 添加删减多余空行函数
window.removeEmptyLines = function() {
    if (!editor) return;
    try {
        const text = editor.value;
        // 将多个连续换行（允许中间有空白符）替换为单个换行
        const newText = text.replace(/\n[ \t\r]*\n+/g, '\n');
        
        // 更新编辑器内容
        editor.value = newText;
        if (activeFileHandle) {
            updateLocalFileState({ dirty: editor.value !== savedFileContent });
        }
        // 触发预览更新
        updatePreview();
        
    } catch (err) {
        console.error('删减空行失败:', err);
        alert('删减空行失败');
    }
}

// 草稿功能相关函数
window.saveDraft = function() {
    if (!editor) return;
    const text = editor.value.trim();
    if (!text) {
        alert('没有内容可以保存');
        return;
    }

    // 获取第一行作为默认文件名
    const firstLine = text.split('\n')[0].trim();
    let defaultName = firstLine.substring(0, 30); // 截取前30个字符
    if (defaultName.length === 0) defaultName = '未命名草稿';
    
    const name = prompt('请输入草稿名称:', defaultName);
    if (!name) return; // 用户取消

    const draftId = 'md_draft_' + Date.now();
    const draftData = {
        id: draftId,
        name: name,
        content: editor.value, // 保存原始内容，包括空格和换行
        date: new Date().toISOString()
    };

    try {
        localStorage.setItem(draftId, JSON.stringify(draftData));
        alert('草稿已保存！');
    } catch (e) {
        console.error('保存草稿失败:', e);
        alert('保存草稿失败，可能是存储空间不足。');
    }
};

window.manageDrafts = function() {
    const modal = document.getElementById('draftsModal');
    if (modal) {
        window.renderDraftsList();
        modal.style.display = 'block';
    }
};

window.closeDraftsModal = function() {
    const modal = document.getElementById('draftsModal');
    if (modal) {
        modal.style.display = 'none';
    }
};

window.renderDraftsList = function() {
    const listContainer = document.getElementById('draftsList');
    if (!listContainer) return;

    listContainer.innerHTML = '';
    const drafts = [];

    // 遍历 localStorage 查找草稿
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key.startsWith('md_draft_')) {
            try {
                const data = JSON.parse(localStorage.getItem(key));
                drafts.push(data);
            } catch (e) {
                console.warn('无法解析草稿数据:', key);
            }
        }
    }

    // 按时间倒序排序
    drafts.sort((a, b) => new Date(b.date) - new Date(a.date));

    if (drafts.length === 0) {
        listContainer.innerHTML = '<div class="no-drafts">暂无保存的草稿</div>';
        return;
    }

    drafts.forEach(draft => {
        const item = document.createElement('div');
        item.className = 'draft-item';
        
        // 格式化日期
        const dateObj = new Date(draft.date);
        const dateStr = dateObj.toLocaleString('zh-CN', {
            month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
        });

        // 预览文字
        const previewText = draft.content.substring(0, 50).replace(/\n/g, ' ') + '...';

        item.innerHTML = `
            <div class="draft-info">
                <div class="draft-name">${draft.name} <span class="draft-date">${dateStr}</span></div>
                <div class="draft-preview">${previewText.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>
            </div>
            <div class="draft-actions">
                <button class="draft-btn load" data-id="${draft.id}">加载</button>
                <button class="draft-btn delete" data-id="${draft.id}">删除</button>
            </div>
        `;
        listContainer.appendChild(item);
    });
};

window.loadDraft = function(id) {
    try {
        if (!confirmDiscardUnsavedChanges()) return;

        const dataStr = localStorage.getItem(id);
        if (!dataStr) {
            alert('找不到该草稿');
            return;
        }
        const data = JSON.parse(dataStr);
        if (confirm('加载草稿将覆盖当前编辑器内容，确定要继续吗？')) {
            clearActiveLocalFile();
            editor.value = data.content;
            resetRepairHistory();
            updatePreview();
            window.closeDraftsModal();
        }
    } catch (e) {
        console.error('加载草稿失败:', e);
        alert('加载草稿失败');
    }
};

window.deleteDraft = function(id) {
    if (confirm('确定要删除这个草稿吗？此操作无法撤销。')) {
        localStorage.removeItem(id);
        window.renderDraftsList();
    }
};

// 等待 DOM 加载完成后初始化
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}

// ====== TTS 语音朗读功能 ======
