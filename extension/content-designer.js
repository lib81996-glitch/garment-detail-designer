(function () {
  'use strict';
  if (globalThis.__GDD_DESIGNER_BRIDGE_LOADED__) return;
  globalThis.__GDD_DESIGNER_BRIDGE_LOADED__ = true;

  const pending = new Map();
  const LAUNCHER_ID = 'gdd-gpt-sidepanel-launcher';
  const STYLE_ID = 'gdd-gpt-sidepanel-style';

  function requestApp(type, payload) {
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error('设计器响应超时'));
      }, 15000);
      pending.set(requestId, { resolve, reject, timer });
      window.postMessage({ source: 'GDD_EXTENSION', type, requestId, payload: payload || null }, window.location.origin);
    });
  }

  function ensureLauncher() {
    if (document.getElementById(LAUNCHER_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${LAUNCHER_ID} {
        position: fixed;
        right: 16px;
        bottom: 18px;
        z-index: 2147483647;
        min-width: 92px;
        height: 40px;
        padding: 0 14px;
        border: 0;
        border-radius: 20px;
        background: #2674ff;
        color: #fff;
        font: 700 12px/40px "Segoe UI", "Microsoft YaHei", sans-serif;
        box-shadow: 0 10px 28px rgba(38, 116, 255, 0.28);
        cursor: pointer;
      }
    `;
    document.documentElement.appendChild(style);
    const launcher = document.createElement('button');
    launcher.id = LAUNCHER_ID;
    launcher.type = 'button';
    launcher.textContent = 'GPT文案';
    launcher.title = '打开GPT协同侧边栏';
    launcher.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'OPEN_GPT_SIDE_PANEL' }).catch(() => {});
    });
    document.documentElement.appendChild(launcher);
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== 'GDD_APP') return;
    const message = event.data;
    if (message.type === 'BRIDGE_RESPONSE' && pending.has(message.requestId)) {
      const entry = pending.get(message.requestId);
      pending.delete(message.requestId);
      clearTimeout(entry.timer);
      if (message.ok) entry.resolve(message.payload);
      else entry.reject(new Error(message.error || '设计器请求失败'));
      return;
    }
    if (message.type === 'WORKFLOW_READY') {
      chrome.runtime.sendMessage({ type: 'DESIGNER_WORKFLOW_READY', payload: message.payload }).catch(() => {});
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== 'object') return false;
    const map = {
      DESIGNER_PING: 'PING',
      DESIGNER_GET_WORKFLOW: 'GET_WORKFLOW_PAYLOAD',
      DESIGNER_IMPORT_ITEMS: 'IMPORT_COPY_ITEMS'
    };
    const appType = map[message.type];
    if (!appType) return false;
    requestApp(appType, message.payload)
      .then((payload) => sendResponse({ ok: true, payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  });

  ensureLauncher();
  window.postMessage({ source: 'GDD_EXTENSION', type: 'EXTENSION_PRESENT' }, window.location.origin);
})();
