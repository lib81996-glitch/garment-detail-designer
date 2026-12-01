'use strict';

let latestWorkflow = null;

async function enableActionSidePanel() {
  if (!chrome.sidePanel || !chrome.sidePanel.setPanelBehavior) return;
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (error) {
    console.warn('无法设置扩展图标自动打开侧边栏', error);
  }
}

chrome.runtime.onInstalled.addListener(enableActionSidePanel);
chrome.runtime.onStartup.addListener(enableActionSidePanel);
enableActionSidePanel();

chrome.action.onClicked.addListener(async (tab) => {
  if (!chrome.sidePanel || !chrome.sidePanel.open || !tab || !tab.windowId) return;
  try {
    await chrome.sidePanel.open({ windowId: tab.windowId });
  } catch (error) {
    console.warn('打开GPT侧边栏失败', error);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'DESIGNER_WORKFLOW_READY') {
    latestWorkflow = message.payload || null;
    chrome.runtime.sendMessage({ type: 'WORKFLOW_READY', payload: latestWorkflow }).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'GET_CACHED_WORKFLOW') {
    sendResponse({ ok: true, payload: latestWorkflow });
    return false;
  }

  if (message.type === 'OPEN_GPT_SIDE_PANEL') {
    const windowId = sender && sender.tab ? sender.tab.windowId : null;
    if (!windowId || !chrome.sidePanel || !chrome.sidePanel.open) {
      sendResponse({ ok: false, error: '请点击Chrome工具栏中的扩展图标打开GPT侧边栏' });
      return false;
    }
    chrome.sidePanel.open({ windowId })
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  return false;
});
