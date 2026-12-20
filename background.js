const PENDING_MARKDOWN_KEY = 'markdownElegance.pendingIncoming';
const OPEN_BLANK_EDITOR_MENU_ID = 'open-blank-editor';

function isWebPageUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}

function isOwnEditorPage(url) {
  return typeof url === 'string' && url.startsWith(chrome.runtime.getURL('index.html'));
}

function openBlankEditor() {
  chrome.tabs.create({ url: 'index.html' });
}

function openWebPageAsMarkdown(url) {
  chrome.tabs.create({
    url: chrome.runtime.getURL('index.html?fetch=' + encodeURIComponent(url))
  });
}

let lastActionClickAt = 0;

// 左键点击扩展图标：网页页面直接转换并填入；其他页面（新标签页、chrome:// 等）打开空白编辑器
chrome.action.onClicked.addListener((tab) => {
  const now = Date.now();
  // 防止双击或抓取等待期间重复点击，多开一个空白插件页
  if (now - lastActionClickAt < 800) return;
  lastActionClickAt = now;

  if (tab && isWebPageUrl(tab.url)) {
    openWebPageAsMarkdown(tab.url);
  } else if (tab && isOwnEditorPage(tab.url)) {
    // 已经在本插件的编辑页上，保持当前页面，不再新开标签页
    if (typeof tab.id === 'number' && chrome.tabs.update) {
      chrome.tabs.update(tab.id, { active: true });
    }
  } else {
    openBlankEditor();
  }
});

function setupContextMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: OPEN_BLANK_EDITOR_MENU_ID,
      title: '打开空白编辑器',
      contexts: ['action']
    }, () => {
      if (chrome.runtime.lastError) {
        console.warn('创建右键菜单失败:', chrome.runtime.lastError.message);
      }
    });
  });
}

// 右键扩展图标：打开空白编辑器
chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === OPEN_BLANK_EDITOR_MENU_ID) {
    openBlankEditor();
  }
});

function getIncomingStore() {
  return chrome.storage.session || chrome.storage.local;
}

function createIncomingToken() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

// 把 Markdown 暂存到扩展存储，再打开主页；主页凭 URL 里的 token 取出并填入输入框
async function openIndexWithMarkdown(request) {
  const markdown = typeof request.markdown === 'string' ? request.markdown : '';
  if (!markdown.trim()) {
    throw new Error('没有可显示的 Markdown 内容');
  }

  const token = createIncomingToken();
  await getIncomingStore().set({
    [PENDING_MARKDOWN_KEY]: {
      markdown,
      url: typeof request.url === 'string' ? request.url : '',
      title: typeof request.title === 'string' ? request.title : '',
      token,
      createdAt: Date.now()
    }
  });

  await chrome.tabs.create({
    url: chrome.runtime.getURL('index.html?incoming=' + encodeURIComponent(token))
  });
  return token;
}

// 处理来自 popup / content script 的消息
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  switch (request.action) {
    case 'copyText':
      console.log('收到复制请求，文本内容:', request.text);

      // 在当前标签页中执行剪贴板操作
      chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
        if (!tab) {
          sendResponse({ success: false });
          return;
        }
        chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: text => {
            // 创建临时文本区域
            const textarea = document.createElement('textarea');
            textarea.value = text;
            textarea.style.position = 'fixed';
            textarea.style.opacity = '0';
            document.body.appendChild(textarea);

            try {
              textarea.select();
              const success = document.execCommand('copy');
              document.body.removeChild(textarea);
              return success;
            } catch (err) {
              console.error('复制失败:', err);
              document.body.removeChild(textarea);
              return false;
            }
          },
          args: [request.text]
        }).then(results => {
          const success = results[0].result;
          chrome.notifications.create({
            type: 'basic',
            iconUrl: 'icons/icon128.png',
            title: 'Markdown 转换工具',
            message: success ? '文本已复制到剪贴板' : '复制失败'
          });
          sendResponse({ success });
        }).catch(err => {
          console.error('执行复制脚本失败:', err);
          sendResponse({ success: false });
        });
      });
      return true;

    case 'download': {
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      chrome.downloads.download({
        url: request.url,
        filename: `markdown-${timestamp}.png`
      });
      break;
    }

    case 'openIndexHtml':
    case 'openMarkdown':
      openIndexWithMarkdown(request)
        .then(() => sendResponse({ ok: true }))
        .catch((error) => {
          console.error('打开吉光片语失败:', error);
          sendResponse({ ok: false, error: String(error && error.message ? error.message : error) });
        });
      return true;
  }
});

// 处理扩展安装 / 更新
chrome.runtime.onInstalled.addListener(() => {
  console.log('Markdown 格式转换工具已安装');
  setupContextMenu();
});

chrome.runtime.onStartup.addListener(() => {
  setupContextMenu();
});