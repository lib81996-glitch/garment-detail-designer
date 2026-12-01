(function () {
  'use strict';
  if (globalThis.__GDD_CHATGPT_BRIDGE_LOADED__) return;
  globalThis.__GDD_CHATGPT_BRIDGE_LOADED__ = true;

  const MAX_ORIGINAL_IMAGE_BYTES = 20 * 1024 * 1024;

  function wait(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  function isVisible(element) {
    if (!element) return false;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 16 && rect.height > 12;
  }

  function visibleCandidates(selector) {
    return Array.from(document.querySelectorAll(selector)).filter(isVisible);
  }

  function composerCandidates() {
    const selectors = [
      '#prompt-textarea',
      'textarea[data-testid="prompt-textarea"]',
      '[data-testid="prompt-textarea"][contenteditable="true"]',
      '[contenteditable="true"][id="prompt-textarea"]',
      '[contenteditable="true"].ProseMirror',
      '[contenteditable="true"][role="textbox"]',
      'textarea[placeholder*="Message" i]',
      'textarea[placeholder*="消息"]',
      '[role="textbox"]'
    ];
    const found = [];
    selectors.forEach((selector) => {
      visibleCandidates(selector).forEach((element) => {
        if (!found.includes(element) && !element.closest('[aria-hidden="true"]')) found.push(element);
      });
    });
    return found;
  }

  function findComposer() {
    const candidates = composerCandidates();
    if (!candidates.length) return null;
    return candidates.sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return (br.bottom * 10 + br.width) - (ar.bottom * 10 + ar.width);
    })[0];
  }

  async function waitForComposer(timeoutMs) {
    const deadline = Date.now() + (Number(timeoutMs) || 25000);
    let composer = findComposer();
    while (!composer && Date.now() < deadline) {
      await wait(350);
      composer = findComposer();
    }
    if (!composer) {
      const bodyText = (document.body.innerText || '').slice(0, 4000);
      if (/log in|sign up|登录|注册/i.test(bodyText)) {
        throw new Error('ChatGPT尚未登录，请先完成登录并打开一个新对话');
      }
      throw new Error('未找到ChatGPT输入框，请确认当前地址是 chatgpt.com 并打开一个对话');
    }
    return composer;
  }

  function setNativeValue(input, value) {
    const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
    if (descriptor && descriptor.set) descriptor.set.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function fillComposer(prompt) {
    const composer = await waitForComposer(25000);
    composer.focus();
    if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
      setNativeValue(composer, prompt);
      return true;
    }

    composer.textContent = '';
    let inserted = false;
    try {
      inserted = document.execCommand('insertText', false, prompt);
    } catch (_) {
      inserted = false;
    }
    if (!inserted) composer.textContent = prompt;
    composer.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      inputType: 'insertText',
      data: prompt
    }));
    composer.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function imageFileInputCandidates() {
    return Array.from(document.querySelectorAll('input[type="file"]')).filter((input) => {
      const accept = String(input.accept || '').toLowerCase();
      return !accept || accept.includes('image') || accept.includes('png') || accept.includes('jpeg') || input.multiple;
    });
  }

  async function revealFileInput() {
    let inputs = imageFileInputCandidates();
    if (inputs.length) return inputs[0];

    const selectors = [
      '[data-testid="composer-plus-btn"]',
      'button[aria-label*="Attach" i]',
      'button[aria-label*="Add" i]',
      'button[aria-label*="Upload" i]',
      'button[aria-label*="file" i]',
      'button[title*="Attach" i]',
      'button[title*="Upload" i]'
    ];
    let button = null;
    for (const selector of selectors) {
      button = visibleCandidates(selector)[0] || null;
      if (button) break;
    }
    if (!button) {
      button = visibleCandidates('button, [role="button"], label').find((element) => /attach|upload|add photos|add files|附件|上传|添加图片|添加文件/i.test([
        element.textContent || '',
        element.getAttribute('aria-label') || '',
        element.getAttribute('title') || ''
      ].join(' '))) || null;
    }
    if (button) button.click();

    const deadline = Date.now() + 7000;
    while (Date.now() < deadline) {
      await wait(250);
      inputs = imageFileInputCandidates();
      if (inputs.length) return inputs[0];
    }
    return null;
  }

  function safeTaskName(value) {
    return String(value || 'garment-details').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 48);
  }

  function extensionForType(type) {
    if (type === 'image/jpeg') return 'jpg';
    if (type === 'image/png') return 'png';
    if (type === 'image/gif') return 'gif';
    return 'jpg';
  }

  function selectUploadSources(payload) {
    const originals = Array.isArray(payload && payload.originalImageDataUrls)
      ? payload.originalImageDataUrls
      : [];
    const derived = Array.isArray(payload && payload.imageDataUrls)
      ? payload.imageDataUrls
      : [];
    const boardFallback = payload && payload.imageDataUrl ? [payload.imageDataUrl] : [];
    const count = Math.max(originals.length, derived.length, boardFallback.length);
    const sources = [];
    const warnings = [];

    for (let index = 0; index < count; index += 1) {
      const originalUrl = originals[index] || '';
      const fallbackUrl = derived[index] || boardFallback[index] || boardFallback[0] || '';
      if (originalUrl) {
        const originalBlob = GddWorkflowUtils.dataUrlToBlob(originalUrl);
        const supportedType = ['image/jpeg', 'image/png', 'image/gif'].includes(originalBlob.type);
        const withinLimit = originalBlob.size <= MAX_ORIGINAL_IMAGE_BYTES;
        if (supportedType && withinLimit) {
          sources.push({ dataUrl: originalUrl, mode: 'original' });
          continue;
        }
        if (!supportedType) warnings.push('第' + (index + 1) + '张原图格式为' + (originalBlob.type || '未知') + '，已改用兼容图');
        if (!withinLimit) warnings.push('第' + (index + 1) + '张原图超过20MB，已改用兼容图');
      }
      if (!fallbackUrl) throw new Error('第' + (index + 1) + '张图片缺少可上传内容');
      sources.push({ dataUrl: fallbackUrl, mode: 'fallback' });
    }
    return { sources, warnings };
  }

  async function attachImages(payload) {
    const input = await revealFileInput();
    if (!input) throw new Error('未找到ChatGPT图片上传控件，可改用侧边栏“复制分析图”后手动粘贴');

    const selected = selectUploadSources(payload);
    if (!selected.sources.length) throw new Error('缺少可上传的分析图片');
    const transfer = new DataTransfer();
    const taskName = safeTaskName(payload && payload.taskName);
    let originalCount = 0;
    let fallbackCount = 0;

    selected.sources.forEach((source, index) => {
      const blob = GddWorkflowUtils.dataUrlToBlob(source.dataUrl);
      const id = String(index + 1).padStart(2, '0');
      const modeSuffix = source.mode === 'original' ? '_original' : '_compatible';
      if (source.mode === 'original') originalCount += 1;
      else fallbackCount += 1;
      const file = new File(
        [blob],
        id + '_' + taskName + modeSuffix + '.' + extensionForType(blob.type),
        { type: blob.type || 'image/jpeg' }
      );
      transfer.items.add(file);
    });

    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      count: selected.sources.length,
      originalCount,
      fallbackCount,
      warnings: selected.warnings
    };
  }

  async function fillChatGPT(payload) {
    if (!payload || !payload.prompt || !payload.imageDataUrl) throw new Error('缺少分析图或提示词');
    const result = {
      promptFilled: false,
      imageAttached: false,
      attachedCount: 0,
      originalCount: 0,
      fallbackCount: 0,
      warnings: []
    };
    try {
      const attachResult = await attachImages(payload);
      result.attachedCount = attachResult.count;
      result.originalCount = attachResult.originalCount;
      result.fallbackCount = attachResult.fallbackCount;
      result.imageAttached = result.attachedCount > 0;
      result.warnings = result.warnings.concat(attachResult.warnings || []);
    } catch (error) {
      result.warnings.push(error.message);
    }
    result.promptFilled = await fillComposer(payload.prompt);
    return result;
  }

  function collectResponseText() {
    const selectors = [
      '[data-message-author-role="assistant"]',
      'article[data-testid^="conversation-turn-"]',
      '[data-testid^="conversation-turn-"]',
      '.markdown',
      'pre',
      'code'
    ];
    const pieces = [];
    selectors.forEach((selector) => {
      document.querySelectorAll(selector).forEach((element) => {
        const text = (element.innerText || element.textContent || '').trim();
        if (text && text.length < 80000) pieces.push(text);
      });
    });
    pieces.push((document.body.innerText || '').slice(-160000));
    return pieces.join('\n\n');
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== 'object') return false;
    if (message.type === 'CHATGPT_PING') {
      sendResponse({ ok: true, payload: { ready: true } });
      return false;
    }
    if (message.type === 'CHATGPT_FILL') {
      fillChatGPT(message.payload)
        .then((payload) => sendResponse({ ok: true, payload }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;
    }
    if (message.type === 'CHATGPT_READ_RESULT') {
      try {
        const count = message.payload && message.payload.expectedCount;
        const items = GddWorkflowUtils.findLastItemsJson(collectResponseText(), count);
        sendResponse({ ok: true, payload: { items } });
      } catch (error) {
        sendResponse({ ok: false, error: error.message });
      }
      return false;
    }
    return false;
  });
})();
