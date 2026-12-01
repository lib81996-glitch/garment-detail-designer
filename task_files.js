(function (root) {
  'use strict';

  var INDEX_FILE = '_garment_tasks.json';
  var PROJECT_FILE = 'task.json';
  var DETAIL_DIR = '细节图';
  var PERSON_DIR = '人物图';
  var EXPORT_DIR = '成品图';
  var RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

  function sanitizeFolderName(value) {
    var name = String(value || '').trim();
    name = name.replace(/[\\/:*?"<>|]+/g, '-');
    name = name.replace(/[. ]+$/g, '');
    name = name.replace(/\s+/g, ' ');
    if (!name) throw new Error('任务名称不能为空');
    if (RESERVED_NAMES.test(name)) name = '_' + name;
    return name.slice(0, 60);
  }

  function sanitizeFilePart(value) {
    var name = String(value || '').trim();
    name = name.replace(/[\\/:*?"<>|]+/g, '-');
    name = name.replace(/\s+/g, '_');
    name = name.replace(/_+/g, '_');
    name = name.replace(/^_+|_+$/g, '');
    if (!name) name = 'detail';
    return name.slice(0, 48);
  }

  function extensionFromType(type, fallbackName) {
    if (type === 'image/png') return 'png';
    if (type === 'image/webp') return 'webp';
    if (type === 'image/jpeg') return 'jpg';
    var match = String(fallbackName || '').match(/\.([a-zA-Z0-9]+)$/);
    return match ? match[1].toLowerCase() : 'png';
  }

  function detailFileName(detail, index) {
    var title = detail && (detail.title || detail.name);
    var ext = extensionFromType(detail && detail.type, detail && detail.name);
    return String(index + 1).padStart(2, '0') + '_' + sanitizeFilePart(title) + '.' + ext;
  }

  function emptyIndex() {
    return { version: 1, currentTaskId: null, tasks: [] };
  }

  function validateIndex(index) {
    if (!index || index.version !== 1 || !Array.isArray(index.tasks)) throw new Error('任务索引格式无效');
    index.tasks.forEach(function (task) {
      if (!task || typeof task.id !== 'string' || typeof task.name !== 'string' || typeof task.folderName !== 'string') {
        throw new Error('任务索引包含无效任务');
      }
    });
    return index;
  }

  function supportsFileSystemAccess() {
    return typeof root.showDirectoryPicker === 'function';
  }

  async function chooseRootDirectory() {
    if (!supportsFileSystemAccess()) throw new Error('当前浏览器不支持任务文件夹功能，请使用最新版 Chrome 或 Edge');
    return root.showDirectoryPicker({ id: 'garment-detail-task-root', mode: 'readwrite', startIn: 'documents' });
  }

  async function ensureReadWritePermission(handle) {
    if (!handle) throw new Error('尚未选择任务根目录');
    var options = { mode: 'readwrite' };
    if (typeof handle.queryPermission === 'function' && await handle.queryPermission(options) === 'granted') return true;
    if (typeof handle.requestPermission === 'function' && await handle.requestPermission(options) === 'granted') return true;
    throw new Error('未获得任务根目录的读写权限');
  }

  async function readJson(directory, filename, fallback) {
    try {
      var fileHandle = await directory.getFileHandle(filename);
      var file = await fileHandle.getFile();
      return JSON.parse(await file.text());
    } catch (error) {
      if (error && error.name === 'NotFoundError') return fallback;
      throw error;
    }
  }

  async function writeBlob(directory, filename, blob) {
    var fileHandle = await directory.getFileHandle(filename, { create: true });
    var writable = await fileHandle.createWritable();
    try {
      await writable.write(blob);
    } finally {
      await writable.close();
    }
  }

  async function writeJson(directory, filename, value) {
    var text = JSON.stringify(value, null, 2);
    await writeBlob(directory, filename, new Blob([text], { type: 'application/json;charset=utf-8' }));
  }

  async function loadIndex(rootDirectory) {
    return validateIndex(await readJson(rootDirectory, INDEX_FILE, emptyIndex()));
  }

  async function saveIndex(rootDirectory, index) {
    validateIndex(index);
    await writeJson(rootDirectory, INDEX_FILE, index);
  }

  async function directoryExists(rootDirectory, name) {
    try {
      await rootDirectory.getDirectoryHandle(name);
      return true;
    } catch (error) {
      if (error && error.name === 'NotFoundError') return false;
      throw error;
    }
  }

  async function uniqueFolderName(rootDirectory, requestedName) {
    var base = sanitizeFolderName(requestedName);
    var candidate = base;
    var suffix = 2;
    while (await directoryExists(rootDirectory, candidate)) {
      candidate = base.slice(0, 54) + '_' + suffix;
      suffix += 1;
    }
    return candidate;
  }

  function makeTaskId() {
    return 'task-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  async function createTask(rootDirectory, name, projectState) {
    await ensureReadWritePermission(rootDirectory);
    var cleanName = sanitizeFolderName(name);
    var folderName = await uniqueFolderName(rootDirectory, cleanName);
    var folder = await rootDirectory.getDirectoryHandle(folderName, { create: true });
    await folder.getDirectoryHandle(DETAIL_DIR, { create: true });
    await folder.getDirectoryHandle(PERSON_DIR, { create: true });
    await folder.getDirectoryHandle(EXPORT_DIR, { create: true });
    await writeJson(folder, PROJECT_FILE, projectState);
    var now = new Date().toISOString();
    return { id: makeTaskId(), name: cleanName, folderName: folderName, createdAt: now, updatedAt: now };
  }

  async function getTaskDirectory(rootDirectory, task) {
    if (!task || !task.folderName) throw new Error('任务目录信息无效');
    return rootDirectory.getDirectoryHandle(task.folderName);
  }

  async function saveTaskProject(rootDirectory, task, projectState) {
    await ensureReadWritePermission(rootDirectory);
    var folder = await getTaskDirectory(rootDirectory, task);
    await writeJson(folder, PROJECT_FILE, projectState);
  }

  async function loadTaskProject(rootDirectory, task) {
    await ensureReadWritePermission(rootDirectory);
    var folder = await getTaskDirectory(rootDirectory, task);
    var project = await readJson(folder, PROJECT_FILE, null);
    if (!project) throw new Error('任务文件夹缺少 task.json');
    return project;
  }

  function dataUrlToBlob(dataUrl, expectedType) {
    var parts = String(dataUrl || '').split(',');
    if (parts.length !== 2) throw new Error('细节图片数据无效');
    var match = parts[0].match(/^data:([^;]+);base64$/);
    if (!match) throw new Error('细节图片格式无效');
    var type = match[1];
    if (expectedType && type !== expectedType) throw new Error('细节图片类型不一致');
    var binary = atob(parts[1]);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: type });
  }

  async function exportDetailImages(rootDirectory, task, details) {
    await ensureReadWritePermission(rootDirectory);
    if (!Array.isArray(details) || details.length === 0) throw new Error('当前没有可导出的细节图');
    var folder = await getTaskDirectory(rootDirectory, task);
    var detailFolder = await folder.getDirectoryHandle(DETAIL_DIR, { create: true });
    var names = [];
    for (var i = 0; i < details.length; i += 1) {
      var detail = details[i];
      var filename = detailFileName(detail, i);
      var blob = dataUrlToBlob(detail.dataUrl, detail.type);
      await writeBlob(detailFolder, filename, blob);
      names.push(filename);
    }
    return names;
  }

  function selfTest() {
    if (sanitizeFolderName('  秋季/上新  ') !== '秋季-上新') throw new Error('sanitizeFolderName failed');
    if (sanitizeFolderName('CON') !== '_CON') throw new Error('reserved folder name failed');
    if (detailFileName({ title: '领口/按扣', type: 'image/jpeg' }, 0) !== '01_领口-按扣.jpg') {
      throw new Error('detailFileName failed');
    }
    if (validateIndex(emptyIndex()).tasks.length !== 0) throw new Error('emptyIndex failed');
    return true;
  }

  var api = {
    INDEX_FILE: INDEX_FILE,
    PROJECT_FILE: PROJECT_FILE,
    DETAIL_DIR: DETAIL_DIR,
    supportsFileSystemAccess: supportsFileSystemAccess,
    chooseRootDirectory: chooseRootDirectory,
    ensureReadWritePermission: ensureReadWritePermission,
    emptyIndex: emptyIndex,
    validateIndex: validateIndex,
    loadIndex: loadIndex,
    saveIndex: saveIndex,
    createTask: createTask,
    saveTaskProject: saveTaskProject,
    loadTaskProject: loadTaskProject,
    exportDetailImages: exportDetailImages,
    sanitizeFolderName: sanitizeFolderName,
    sanitizeFilePart: sanitizeFilePart,
    detailFileName: detailFileName,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.GarmentTaskFiles = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
