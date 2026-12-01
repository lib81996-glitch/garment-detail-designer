'use strict';

const DESIGNER_URLS = ['http://127.0.0.1:8765/*', 'http://localhost:8765/*'];
const CHATGPT_URL = 'https://chatgpt.com/';
const CHATGPT_MATCHES = ['https://chatgpt.com/*'];

const elements = {};
let workflow = null;
let resultItems = [];
let designerTabId = null;
let chatGPTTabId = null;

function cacheElements() {
  [
    'connectionBadge', 'taskSummary', 'fetchWorkflowBtn', 'analysisPreview', 'previewEmpty',
    'copyImageBtn', 'copyPromptBtn', 'openChatGPTBtn', 'fillChatGPTBtn',
    'readPageBtn', 'readClipboardBtn', 'resultStatus', 'resultList',
    'syncDesignerBtn', 'manualJsonInput', 'parseManualJsonBtn', 'statusBar'
  ].forEach((id) => { elements[id] = document.getElementById(id); });
}

function setStatus(message, isError) {
  elements.statusBar.textContent = message;
  elements.statusBar.classList.toggle('error', Boolean(isError));
}

function setBadge(message, state) {
  elements.connectionBadge.textContent = message;
  elements.connectionBadge.classList.remove('ready', 'error');
  if (state) elements.connectionBadge.classList.add(state);
}

function setSummary(element, message, state) {
  element.textContent = message;
  element.classList.remove('ready', 'error');
  if (state) element.classList.add(state);
}

async function queryFirst(urls) {
  const tabs = await chrome.tabs.query({ url: urls });
  return tabs.find((tab) => tab.id) || null;
}

function isMissingReceiver(error) {
  const message = String(error && error.message ? error.message : error || '');
  return /Receiving end does not exist|Could not establish connection|message port closed/i.test(message);
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForTabReady(tabId, timeoutMs) {
  const timeout = Number(timeoutMs) || 20000;
  const initial = await chrome.tabs.get(tabId);
  if (initial.status === 'complete') return initial;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('目标页面加载超时，请刷新页面后重试'));
    }, timeout);
    function listener(updatedId, changeInfo, tab) {
      if (updatedId !== tabId || changeInfo.status !== 'complete') return;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve(tab);
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function injectBridge(tabId, target) {
  const files = target === 'chatgpt'
    ? ['workflow_utils.js', 'content-chatgpt.js']
    : ['content-designer.js'];
  await chrome.scripting.executeScript({ target: { tabId }, files });
  await wait(100);
}

async function sendTabMessage(tabId, message, target) {
  if (!tabId) throw new Error('目标页面尚未打开');
  try {
    const response = await chrome.tabs.sendMessage(tabId, message);
    if (!response || !response.ok) throw new Error(response && response.error ? response.error : '页面没有响应');
    return response.payload;
  } catch (error) {
    if (!isMissingReceiver(error)) throw new Error(error.message || '目标页面没有响应');
    try {
      await waitForTabReady(tabId, 20000);
      await injectBridge(tabId, target);
      const response = await chrome.tabs.sendMessage(tabId, message);
      if (!response || !response.ok) throw new Error(response && response.error ? response.error : '页面没有响应');
      return response.payload;
    } catch (retryError) {
      const label = target === 'chatgpt' ? 'ChatGPT页面' : '设计器页面';
      throw new Error(label + '桥接失败：' + (retryError.message || retryError));
    }
  }
}

function updateWorkflow(payload) {
  workflow = payload || null;
  resultItems = [];
  renderResults();
  if (!workflow) {
    elements.analysisPreview.hidden = true;
    elements.previewEmpty.hidden = false;
    setSummary(elements.taskSummary, '请先启动设计器并打开任务。');
  } else {
    elements.analysisPreview.src = workflow.imageDataUrl;
    elements.analysisPreview.hidden = false;
    elements.previewEmpty.hidden = true;
    setSummary(
      elements.taskSummary,
      workflow.taskName + ' · ' + workflow.templateMode + '图固定布局 · ' + workflow.detailCount + '张细节图',
      'ready'
    );
  }
  refreshButtons();
}

function refreshButtons() {
  const hasWorkflow = Boolean(workflow && workflow.imageDataUrl && workflow.prompt);
  const hasResult = resultItems.length > 0;
  elements.copyImageBtn.disabled = !hasWorkflow;
  elements.copyPromptBtn.disabled = !hasWorkflow;
  elements.fillChatGPTBtn.disabled = !hasWorkflow;
  elements.readPageBtn.disabled = !hasWorkflow;
  elements.readClipboardBtn.disabled = !hasWorkflow;
  elements.syncDesignerBtn.disabled = !hasResult;
}

async function connectDesigner() {
  const tab = await queryFirst(DESIGNER_URLS);
  if (!tab) throw new Error('未找到服装细节设计器页面，请先双击 start_chrome.bat');
  designerTabId = tab.id;
  await sendTabMessage(designerTabId, { type: 'DESIGNER_PING' }, 'designer');
  setBadge('设计器已连接', 'ready');
}

async function fetchWorkflow() {
  try {
    setStatus('正在从设计器生成分析数据…');
    await connectDesigner();
    const payload = await sendTabMessage(designerTabId, { type: 'DESIGNER_GET_WORKFLOW' }, 'designer');
    updateWorkflow(payload);
    setStatus('分析图、原图和GPT提示词已读取');
  } catch (error) {
    setBadge('连接失败', 'error');
    setSummary(elements.taskSummary, error.message, 'error');
    setStatus(error.message, true);
  }
}

async function copyAnalysisImage() {
  try {
    const blob = GddWorkflowUtils.dataUrlToBlob(workflow.imageDataUrl);
    await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
    setStatus('分析图已复制，可在ChatGPT输入框中按Ctrl+V');
  } catch (error) {
    setStatus('复制分析图失败：' + error.message, true);
  }
}

async function copyPrompt() {
  try {
    await navigator.clipboard.writeText(workflow.prompt);
    setStatus('GPT提示词已复制');
  } catch (error) {
    setStatus('复制提示词失败：' + error.message, true);
  }
}

async function openChatGPT() {
  try {
    let tab = await queryFirst(CHATGPT_MATCHES);
    if (tab) {
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true });
    } else {
      tab = await chrome.tabs.create({ url: CHATGPT_URL, active: true });
    }
    chatGPTTabId = tab.id;
    await waitForTabReady(chatGPTTabId, 30000);
    try { await injectBridge(chatGPTTabId, 'chatgpt'); } catch (_) { /* sendTabMessage retries */ }
    setStatus('ChatGPT已打开，可继续自动填入');
  } catch (error) {
    setStatus('打开ChatGPT失败：' + error.message, true);
  }
}

async function resolveChatGPTTab() {
  if (chatGPTTabId) {
    try {
      const tab = await chrome.tabs.get(chatGPTTabId);
      if (tab && tab.url && tab.url.startsWith(CHATGPT_URL)) return tab;
    } catch (_) {
      chatGPTTabId = null;
    }
  }
  let tab = await queryFirst(CHATGPT_MATCHES);
  if (!tab) tab = await chrome.tabs.create({ url: CHATGPT_URL, active: true });
  chatGPTTabId = tab.id;
  await waitForTabReady(chatGPTTabId, 30000);
  return chrome.tabs.get(chatGPTTabId);
}

async function fillChatGPT() {
  try {
    if (!workflow) throw new Error('请先读取设计器任务');
    const tab = await resolveChatGPTTab();
    const result = await sendTabMessage(tab.id, { type: 'CHATGPT_FILL', payload: workflow }, 'chatgpt');
    const warnings = result.warnings && result.warnings.length ? '；' + result.warnings.join('；') : '';
    let imageMessage = '';
    if (result.imageAttached) {
      imageMessage = '，已附加' + (result.attachedCount || 1) + '张图片';
      if (result.originalCount) imageMessage += '（原图' + result.originalCount + '张';
      if (result.fallbackCount) imageMessage += (result.originalCount ? '，' : '（') + '兼容图' + result.fallbackCount + '张';
      if (result.originalCount || result.fallbackCount) imageMessage += '）';
    }
    setStatus('提示词已填入' + imageMessage + warnings, Boolean(warnings));
  } catch (error) {
    setStatus('自动填入失败：' + error.message, true);
  }
}

function acceptResult(items) {
  resultItems = GddWorkflowUtils.normalizeItems(items, workflow.detailCount);
  renderResults();
  setSummary(elements.resultStatus, '已读取' + resultItems.length + '条文案，编号完整。', 'ready');
  setStatus('文案已读取，可同步回设计器');
  refreshButtons();
}

function renderResults() {
  elements.resultList.innerHTML = '';
  resultItems.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'result-item';
    const title = document.createElement('strong');
    title.textContent = item.id + ' · ' + item.title;
    const description = document.createElement('p');
    description.textContent = item.description;
    row.append(title, description);
    elements.resultList.appendChild(row);
  });
  if (!resultItems.length) setSummary(elements.resultStatus, '等待ChatGPT返回。');
}

async function readPageResult() {
  try {
    if (!workflow) throw new Error('请先读取设计器任务');
    const tab = await resolveChatGPTTab();
    const payload = await sendTabMessage(tab.id, {
      type: 'CHATGPT_READ_RESULT',
      payload: { expectedCount: workflow.detailCount }
    }, 'chatgpt');
    acceptResult(payload.items);
  } catch (error) {
    setSummary(elements.resultStatus, error.message, 'error');
    setStatus('读取页面结果失败，可复制ChatGPT返回后粘贴到文本框', true);
  }
}

async function readClipboardResult() {
  try {
    if (!workflow) throw new Error('请先读取设计器任务');
    const text = await navigator.clipboard.readText();
    const items = GddWorkflowUtils.findLastItemsJson(text, workflow.detailCount);
    acceptResult(items);
  } catch (error) {
    setSummary(elements.resultStatus, error.message, 'error');
    setStatus('读取剪贴板失败，请在文本框中按Ctrl+V', true);
    elements.manualJsonInput.focus();
  }
}

function parseManualJson() {
  try {
    if (!workflow) throw new Error('请先读取设计器任务');
    const items = GddWorkflowUtils.findLastItemsJson(elements.manualJsonInput.value, workflow.detailCount);
    acceptResult(items);
  } catch (error) {
    setSummary(elements.resultStatus, error.message, 'error');
    setStatus('解析粘贴内容失败：' + error.message, true);
  }
}

async function syncDesigner() {
  try {
    await connectDesigner();
    const result = await sendTabMessage(designerTabId, {
      type: 'DESIGNER_IMPORT_ITEMS',
      payload: { items: resultItems }
    }, 'designer');
    setStatus('已同步' + (result.imported || resultItems.length) + '条文案到设计器');
  } catch (error) {
    setStatus('同步设计器失败：' + error.message, true);
  }
}

function bindEvents() {
  elements.fetchWorkflowBtn.addEventListener('click', fetchWorkflow);
  elements.copyImageBtn.addEventListener('click', copyAnalysisImage);
  elements.copyPromptBtn.addEventListener('click', copyPrompt);
  elements.openChatGPTBtn.addEventListener('click', openChatGPT);
  elements.fillChatGPTBtn.addEventListener('click', fillChatGPT);
  elements.readPageBtn.addEventListener('click', readPageResult);
  elements.readClipboardBtn.addEventListener('click', readClipboardResult);
  elements.parseManualJsonBtn.addEventListener('click', parseManualJson);
  elements.syncDesignerBtn.addEventListener('click', syncDesigner);
  elements.manualJsonInput.addEventListener('paste', () => setTimeout(parseManualJson, 0));

  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === 'WORKFLOW_READY') updateWorkflow(message.payload);
  });
}

async function bootstrap() {
  cacheElements();
  bindEvents();
  refreshButtons();
  try {
    const cached = await chrome.runtime.sendMessage({ type: 'GET_CACHED_WORKFLOW' });
    if (cached && cached.ok && cached.payload) updateWorkflow(cached.payload);
  } catch (_) {
    /* No cached workflow yet. */
  }
  try {
    await connectDesigner();
  } catch (_) {
    setBadge('等待设计器');
  }
}

document.addEventListener('DOMContentLoaded', bootstrap);
