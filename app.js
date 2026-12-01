(function () {
  'use strict';

  var G = window.GarmentGeometry;
  var C = window.GarmentCopyImport;
  var T = window.GarmentTaskFiles;
  var A = window.GarmentDetailAlignment;
  var MAX_DETAILS = 6;
  var MAX_IMAGE_BYTES = 25 * 1024 * 1024;
  var MAX_PROJECT_BYTES = 90 * 1024 * 1024;
  var HISTORY_LIMIT = 30;
  var PREVIEW_SCALES = { portrait: 0.30, square: 0.36 };
  var DETAIL_PREVIEW_MAX_EDGE = 800;
  var rangeStepperCache = new WeakMap();
  var LAYOUTS = {
    portrait: { width: 1800, height: 2400, label: '3:4 · 1800 × 2400 px' },
    square: { width: 2000, height: 2000, label: '1:1 · 2000 × 2000 px' }
  };
  var ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

  var el = {};
  var imageCache = { persons: { portrait: null, square: null }, details: new Map() };
  var previewCache = { details: new Map() };
  var history = [];
  var future = [];
  var drag = null;
  var toastTimer = null;
  var renderQueued = false;
  var sceneCacheCanvas = document.createElement('canvas');
  var sceneCacheCtx = sceneCacheCanvas.getContext('2d', { alpha: true });
  var sceneCacheDirty = true;
  var replaceTargetId = null;
  var copyDraft = [];
  var taskRootHandle = null;
  var taskIndex = T.emptyIndex();
  var currentTaskId = null;
  var taskBusy = false;

  var state = createEmptyState();

  function createEmptyState() {
    return {
      version: 10,
      templateMode: 4,
      activeLayout: 'portrait',
      zoom: 0.32,
      selected: { type: 'none', id: null },
      editMode: 'layout',
      canvas: {
        englishTitle: 'DESIGN DETAILS',
        chineseTitle: '设计细节',
        showTitle: true,
        backgroundColor: '#ffffff'
      },
      globalStyle: createGlobalStyle(),
      assets: {
        persons: { portrait: null, square: null },
        details: []
      },
      layouts: {
        portrait: createLayoutState(),
        square: createLayoutState()
      }
    };
  }

  function createGlobalStyle() {
    return {
      textBoxWidth: 470,
      textMarginTop: 38,
      titleDescriptionGap: 54,
      titleOffsetX: 0,
      titleOffsetY: 0,
      descriptionOffsetX: 0,
      descriptionOffsetY: 0,
      titleFontSizePortrait: 31,
      titleFontSizeSquare: 31,
      titleLineHeightPortrait: 42,
      titleLineHeightSquare: 42,
      descriptionFontSizePortrait: 24,
      descriptionFontSizeSquare: 24,
      descriptionLineHeightPortrait: 36,
      descriptionLineHeightSquare: 36,
      titleColor: '#11151d',
      descriptionColor: '#2f3542',
      textStrokeColor: '#ffffff',
      textStrokeWidth: 0,
      lineColor: '#22252b',
      lineWidth: 3,
      anchorColor: '#2674ff',
      anchorSize: 12,
      frameStrokeColor: '#d7dbe3',
      frameStrokeWidth: 3
    };
  }

  function createLayoutState() {
    return {
      person: { x: 0, y: 0, scale: 1, locked: true },
      details: {}
    };
  }

  function personAsset(layoutKey) {
    var key = layoutKey || state.activeLayout;
    return state.assets.persons[key] || null;
  }

  function personImage(layoutKey) {
    var key = layoutKey || state.activeLayout;
    return imageCache.persons[key] || null;
  }

  function hasAnyPerson() {
    return Boolean(state.assets.persons.portrait || state.assets.persons.square);
  }

  function currentTask() {
    return taskIndex.tasks.find(function (task) { return task.id === currentTaskId; }) || null;
  }

  function setTaskBusy(value) {
    taskBusy = Boolean(value);
    renderTaskList();
    updateToolbar();
  }

  async function applyProjectState(loaded) {
    state = loaded;
    copyDraft = [];
    el.batchCopyInput.value = '';
    renderBatchCopyList();
    imageCache = { persons: { portrait: null, square: null }, details: new Map() };
    previewCache = { details: new Map() };
    if (state.assets.persons.portrait) imageCache.persons.portrait = await loadImage(state.assets.persons.portrait.dataUrl);
    if (state.assets.persons.square) imageCache.persons.square = await loadImage(state.assets.persons.square.dataUrl);
    for (var i = 0; i < state.assets.details.length; i += 1) {
      var detail = state.assets.details[i];
      var detailImage = await loadImage(detail.dataUrl);
      imageCache.details.set(detail.id, detailImage);
      previewCache.details.set(detail.id, createPreviewSource(detailImage, DETAIL_PREVIEW_MAX_EDGE));
    }
    reflowFixedSlots();
    applyCanvasSize();
    clearHistory();
    refreshAll();
    fitCanvasToViewport();
  }

  async function selectTaskRootDirectory() {
    if (taskBusy) return;
    try {
      setTaskBusy(true);
      if (taskRootHandle && currentTaskId) await saveCurrentTaskToFolder();
      taskRootHandle = await T.chooseRootDirectory();
      await T.ensureReadWritePermission(taskRootHandle);
      taskIndex = await T.loadIndex(taskRootHandle);
      currentTaskId = null;
      renderTaskList();
      var targetId = taskIndex.currentTaskId;
      if (targetId && taskIndex.tasks.some(function (task) { return task.id === targetId; })) {
        await switchTask(targetId, true);
      } else {
        state = createEmptyState();
        imageCache = { persons: { portrait: null, square: null }, details: new Map() };
        previewCache = { details: new Map() };
        clearHistory();
        applyCanvasSize();
        refreshAll();
        toast('任务根目录已选择');
      }
    } catch (error) {
      if (error && error.name === 'AbortError') toast('已取消选择任务根目录');
      else reportError(error);
    } finally {
      setTaskBusy(false);
    }
  }

  async function createTaskFromInput() {
    if (taskBusy) return;
    try {
      var name = el.newTaskNameInput.value.trim();
      if (!name) throw new Error('请输入任务名称');
      if (!taskRootHandle) {
        taskRootHandle = await T.chooseRootDirectory();
        await T.ensureReadWritePermission(taskRootHandle);
        taskIndex = await T.loadIndex(taskRootHandle);
      }
      setTaskBusy(true);
      if (currentTaskId) await saveCurrentTaskToFolder();
      var emptyState = createEmptyState();
      emptyState.templateMode = Number(el.newTaskTemplateSelect.value) === 6 ? 6 : 4;
      var task = await T.createTask(taskRootHandle, name, emptyState);
      taskIndex.tasks.push(task);
      taskIndex.currentTaskId = task.id;
      currentTaskId = task.id;
      await T.saveIndex(taskRootHandle, taskIndex);
      await applyProjectState(emptyState);
      el.newTaskNameInput.value = '';
      renderTaskList();
      toast('任务已建立：' + task.name);
    } catch (error) {
      if (error && error.name === 'AbortError') toast('已取消选择任务根目录');
      else reportError(error);
    } finally {
      setTaskBusy(false);
    }
  }

  async function saveCurrentTaskToFolder() {
    var task = currentTask();
    if (!taskRootHandle || !task) return false;
    await T.ensureReadWritePermission(taskRootHandle);
    task.updatedAt = new Date().toISOString();
    await T.saveTaskProject(taskRootHandle, task, state);
    taskIndex.currentTaskId = task.id;
    await T.saveIndex(taskRootHandle, taskIndex);
    renderTaskList();
    return true;
  }

  async function switchTask(taskId, skipSave) {
    if (taskBusy && !skipSave) return;
    if (!taskRootHandle) {
      reportError(new Error('请先选择任务根目录'));
      return;
    }
    if (taskId === currentTaskId) return;
    var task = taskIndex.tasks.find(function (item) { return item.id === taskId; });
    if (!task) {
      reportError(new Error('任务不存在'));
      return;
    }
    try {
      setTaskBusy(true);
      if (!skipSave && currentTaskId) await saveCurrentTaskToFolder();
      var loaded = migrateProject(await T.loadTaskProject(taskRootHandle, task));
      validateProject(loaded);
      currentTaskId = task.id;
      taskIndex.currentTaskId = task.id;
      await T.saveIndex(taskRootHandle, taskIndex);
      await applyProjectState(loaded);
      renderTaskList();
      toast('已切换任务：' + task.name);
    } catch (error) {
      reportError(error);
    } finally {
      setTaskBusy(false);
    }
  }

  async function deleteTaskFromList(taskId) {
    if (taskBusy) return;
    var task = taskIndex.tasks.find(function (item) { return item.id === taskId; });
    if (!task) return;
    if (!window.confirm('确定从任务列表删除“' + task.name + '”吗？磁盘中的任务文件夹会保留。')) return;
    try {
      setTaskBusy(true);
      if (taskId === currentTaskId) {
        await saveCurrentTaskToFolder();
        currentTaskId = null;
        taskIndex.currentTaskId = null;
        state = createEmptyState();
        imageCache = { persons: { portrait: null, square: null }, details: new Map() };
        previewCache = { details: new Map() };
        clearHistory();
        applyCanvasSize();
        refreshAll();
      }
      taskIndex.tasks = taskIndex.tasks.filter(function (item) { return item.id !== taskId; });
      await T.saveIndex(taskRootHandle, taskIndex);
      renderTaskList();
      toast('任务已从列表删除，文件夹已保留');
    } catch (error) {
      reportError(error);
    } finally {
      setTaskBusy(false);
    }
  }

  function renderTaskList() {
    if (!el.taskList) return;
    var supported = T.supportsFileSystemAccess();
    el.taskRootMeta.textContent = !supported
      ? '当前浏览器不支持任务文件夹，请使用最新版 Chrome 或 Edge'
      : (taskRootHandle ? '根目录：' + taskRootHandle.name : '请先选择任务根目录');
    el.taskRootMeta.classList.toggle('ready', Boolean(taskRootHandle));
    el.taskRootMeta.classList.toggle('error', !supported);
    el.currentTaskMeta.textContent = currentTask() ? '当前：' + currentTask().name + ' · ' + state.templateMode + '图' : '未选择任务';
    el.createTaskBtn.disabled = taskBusy || !supported;
    el.selectTaskRootBtn.disabled = taskBusy || !supported;
    el.newTaskNameInput.disabled = taskBusy || !supported;
    el.taskList.innerHTML = '';
    if (!taskRootHandle) {
      var rootEmpty = document.createElement('div');
      rootEmpty.className = 'task-empty';
      rootEmpty.textContent = '选择根目录后显示任务';
      el.taskList.appendChild(rootEmpty);
      return;
    }
    if (!taskIndex.tasks.length) {
      var empty = document.createElement('div');
      empty.className = 'task-empty';
      empty.textContent = '暂无任务，请输入名称新建';
      el.taskList.appendChild(empty);
      return;
    }
    taskIndex.tasks.forEach(function (task) {
      var row = document.createElement('div');
      row.className = 'task-item' + (task.id === currentTaskId ? ' active' : '');
      var select = document.createElement('button');
      select.type = 'button';
      select.className = 'task-select-btn';
      select.disabled = taskBusy;
      var name = document.createElement('strong');
      name.textContent = task.name;
      var folder = document.createElement('span');
      folder.textContent = task.folderName;
      select.appendChild(name);
      select.appendChild(folder);
      select.addEventListener('click', function () { switchTask(task.id, false); });
      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'task-delete-btn';
      remove.title = '从列表删除，保留文件夹';
      remove.setAttribute('aria-label', '删除任务 ' + task.name);
      remove.textContent = '×';
      remove.disabled = taskBusy;
      remove.addEventListener('click', function () { deleteTaskFromList(task.id); });
      row.appendChild(select);
      row.appendChild(remove);
      el.taskList.appendChild(row);
    });
  }

  function cacheElements() {
    var ids = [
      'newProjectBtn', 'openProjectBtn', 'saveProjectBtn', 'undoBtn', 'redoBtn',
      'zoomOutBtn', 'zoomInBtn', 'zoomLabel', 'fitBtn', 'exportJpgBtn', 'exportPngBtn', 'exportDetailFilesBtn',
      'selectTaskRootBtn', 'taskRootMeta', 'currentTaskMeta', 'newTaskNameInput', 'newTaskTemplateSelect', 'createTaskBtn', 'taskList',
      'uploadPortraitPersonBtn', 'portraitPersonInput', 'portraitPersonMeta', 'uploadSquarePersonBtn', 'squarePersonInput', 'squarePersonMeta', 'personMeta', 'uploadDetailBtn', 'detailInput',
      'detailCount', 'detailList', 'templateModeLabel', 'deepSeekPromptOutput', 'copyDeepSeekPromptBtn', 'batchCopyInput',
      'extensionBridgeStatus', 'prepareExtensionWorkflowBtn',
      'parseBatchCopyBtn', 'clearBatchCopyBtn', 'batchCopyStatus', 'batchCopyList', 'applyBatchCopyBtn',
      'canvasInfo', 'selectionInfo', 'canvasViewport',
      'canvasStage', 'personCanvas', 'designCanvas', 'statusText', 'projectInput', 'replaceDetailInput', 'toast',
      'englishTitleInput', 'chineseTitleInput', 'showTitleInput', 'backgroundColorInput',
      'personEmpty', 'personControls', 'personScaleInput', 'personScaleValue',
      'centerPersonBtn', 'fitPersonBtn', 'lockPersonInput', 'detailEmpty', 'detailControls',
      'layoutModeBtn', 'cropModeBtn', 'textModeBtn', 'detailTitleInput', 'detailDescriptionInput',
      'textBoxWidthInput', 'textBoxWidthValue', 'textMarginTopInput', 'textMarginTopValue',
      'titleDescriptionGapInput', 'titleDescriptionGapValue', 'titleFontSizeInput', 'titleFontSizeValue',
      'titleLineHeightInput', 'titleLineHeightValue', 'descriptionFontSizeInput', 'descriptionFontSizeValue',
      'descriptionLineHeightInput', 'descriptionLineHeightValue', 'titleOffsetXInput', 'titleOffsetXValue', 'titleOffsetYInput', 'titleOffsetYValue',
      'descriptionOffsetXInput', 'descriptionOffsetXValue', 'descriptionOffsetYInput', 'descriptionOffsetYValue',
      'titleColorInput', 'descriptionColorInput', 'textStrokeColorInput', 'textStrokeWidthInput', 'textStrokeWidthValue',
      'detailShapeInput', 'circleSizeControls', 'roundedRectSizeControls',
      'circleDiameterInput', 'circleDiameterValue', 'rectWidthInput', 'rectWidthValue',
      'rectHeightInput', 'rectHeightValue', 'cornerRadiusInput', 'cornerRadiusValue',
      'circleStrokeColorInput', 'circleStrokeWidthInput', 'circleStrokeWidthValue',
      'cropScaleInput', 'cropScaleValue', 'resetCropBtn', 'focusCircleBtn', 'lineColorInput',
      'lineWidthInput', 'lineWidthValue', 'anchorColorInput', 'anchorSizeInput',
      'anchorSizeValue', 'duplicateDetailBtn', 'replaceDetailBtn', 'deleteDetailBtn'
    ];
    ids.forEach(function (id) { el[id] = document.getElementById(id); });
    el.backgroundCtx = el.personCanvas.getContext('2d', { alpha: false });
    el.ctx = el.designCanvas.getContext('2d', { alpha: true });
  }

  function bindEvents() {
    el.newProjectBtn.addEventListener('click', resetProject);
    el.openProjectBtn.addEventListener('click', function () { el.projectInput.click(); });
    el.saveProjectBtn.addEventListener('click', saveProject);
    el.projectInput.addEventListener('change', openProject);

    el.undoBtn.addEventListener('click', undo);
    el.redoBtn.addEventListener('click', redo);

    document.querySelectorAll('.size-btn').forEach(function (button) {
      button.addEventListener('click', function () { switchLayout(button.dataset.layout); });
    });

    el.zoomOutBtn.addEventListener('click', function () { setZoom(state.zoom - 0.05); });
    el.zoomInBtn.addEventListener('click', function () { setZoom(state.zoom + 0.05); });
    el.fitBtn.addEventListener('click', fitCanvasToViewport);

    el.exportPngBtn.addEventListener('click', function () { exportImage('png'); });
    el.exportJpgBtn.addEventListener('click', function () { exportImage('jpg'); });
    el.exportDetailFilesBtn.addEventListener('click', exportDetailImagesToTask);

    el.selectTaskRootBtn.addEventListener('click', selectTaskRootDirectory);
    el.createTaskBtn.addEventListener('click', createTaskFromInput);
    el.newTaskNameInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); createTaskFromInput(); }
    });

    el.uploadPortraitPersonBtn.addEventListener('click', function () { el.portraitPersonInput.click(); });
    el.portraitPersonInput.addEventListener('change', function (event) { importPersonForLayout('portrait', event); });
    el.uploadSquarePersonBtn.addEventListener('click', function () { el.squarePersonInput.click(); });
    el.squarePersonInput.addEventListener('change', function (event) { importPersonForLayout('square', event); });
    el.uploadDetailBtn.addEventListener('click', function () { el.detailInput.click(); });
    el.detailInput.addEventListener('change', importDetails);
    el.copyDeepSeekPromptBtn.addEventListener('click', copyDeepSeekPrompt);
    el.parseBatchCopyBtn.addEventListener('click', parseBatchCopy);
    el.clearBatchCopyBtn.addEventListener('click', clearBatchCopy);
    el.applyBatchCopyBtn.addEventListener('click', applyBatchCopy);
    el.prepareExtensionWorkflowBtn.addEventListener('click', prepareExtensionWorkflow);

    document.querySelectorAll('.inspector-tab').forEach(function (button) {
      button.addEventListener('click', function () { showInspector(button.dataset.panel); });
    });

    el.englishTitleInput.addEventListener('change', function () {
      state.canvas.englishTitle = this.value.trim() || 'DESIGN DETAILS';
      commitHistory(); requestRender('text');
    });
    el.chineseTitleInput.addEventListener('change', function () {
      state.canvas.chineseTitle = this.value.trim() || '设计细节';
      commitHistory(); requestRender('text');
    });
    el.showTitleInput.addEventListener('change', function () {
      state.canvas.showTitle = this.checked; commitHistory(); requestRender('text');
    });
    el.backgroundColorInput.addEventListener('input', function () {
      state.canvas.backgroundColor = this.value; renderBackground(); requestRender();
    });
    el.backgroundColorInput.addEventListener('change', commitHistory);

    el.personScaleInput.addEventListener('input', onPersonScaleInput);
    el.personScaleInput.addEventListener('change', commitHistory);
    el.centerPersonBtn.addEventListener('click', centerPerson);
    el.fitPersonBtn.addEventListener('click', fitPersonHeight);
    el.lockPersonInput.addEventListener('change', function () {
      currentLayout().person.locked = this.checked; commitHistory(); updateInspector(); requestRender();
    });

    el.layoutModeBtn.addEventListener('click', function () { setEditMode('layout'); });
    el.cropModeBtn.addEventListener('click', function () { setEditMode('crop'); });
    el.textModeBtn.addEventListener('click', function () { setEditMode('text'); showInspector('canvasPanel'); });
    el.detailTitleInput.addEventListener('input', function () {
      var detail = selectedDetailAsset();
      if (detail) { detail.title = this.value; requestRender('text'); updateDetailListText(detail); }
    });
    el.detailTitleInput.addEventListener('change', commitHistory);
    el.detailDescriptionInput.addEventListener('input', function () {
      var detail = selectedDetailAsset();
      if (detail) { detail.description = this.value; requestRender('text'); }
    });
    el.detailDescriptionInput.addEventListener('change', commitHistory);

    bindGlobalRange(el.textBoxWidthInput, el.textBoxWidthValue, ' px', function (value) {
      globalStyle().textBoxWidth = value;
    }, 'text');
    bindGlobalRange(el.textMarginTopInput, el.textMarginTopValue, ' px', function (value) {
      globalStyle().textMarginTop = value;
    }, 'text');
    bindGlobalRange(el.titleDescriptionGapInput, el.titleDescriptionGapValue, ' px', function (value) {
      globalStyle().titleDescriptionGap = value;
    }, 'text');
    bindGlobalRange(el.titleFontSizeInput, el.titleFontSizeValue, ' px', function (value) {
      setLayoutScopedGlobalValue('titleFontSize', value);
    }, 'text');
    bindGlobalRange(el.titleLineHeightInput, el.titleLineHeightValue, ' px', function (value) {
      setLayoutScopedGlobalValue('titleLineHeight', value);
    }, 'text');
    bindGlobalRange(el.descriptionFontSizeInput, el.descriptionFontSizeValue, ' px', function (value) {
      setLayoutScopedGlobalValue('descriptionFontSize', value);
    }, 'text');
    bindGlobalRange(el.descriptionLineHeightInput, el.descriptionLineHeightValue, ' px', function (value) {
      setLayoutScopedGlobalValue('descriptionLineHeight', value);
    }, 'text');
    bindGlobalRange(el.titleOffsetXInput, el.titleOffsetXValue, ' px', function (value) {
      globalStyle().titleOffsetX = value;
    }, 'text');
    bindGlobalRange(el.titleOffsetYInput, el.titleOffsetYValue, ' px', function (value) {
      globalStyle().titleOffsetY = value;
    }, 'text');
    bindGlobalRange(el.descriptionOffsetXInput, el.descriptionOffsetXValue, ' px', function (value) {
      globalStyle().descriptionOffsetX = value;
    }, 'text');
    bindGlobalRange(el.descriptionOffsetYInput, el.descriptionOffsetYValue, ' px', function (value) {
      globalStyle().descriptionOffsetY = value;
    }, 'text');
    bindGlobalColor(el.titleColorInput, 'titleColor', 'text');
    bindGlobalColor(el.descriptionColorInput, 'descriptionColor', 'text');
    bindGlobalColor(el.textStrokeColorInput, 'textStrokeColor', 'text');
    bindGlobalRange(el.textStrokeWidthInput, el.textStrokeWidthValue, ' px', function (value) {
      globalStyle().textStrokeWidth = value;
    }, 'text');

    el.detailShapeInput.addEventListener('change', function () {
      var item = selectedDetailState();
      if (!item) return;
      item.shape = this.value === 'roundedRect' ? 'roundedRect' : 'circle';
      syncSelectedDetailVisualStyle();
      updateInspector();
      requestRender();
      commitHistory();
    });
    bindRange(el.circleDiameterInput, el.circleDiameterValue, ' px', function (value) {
      var item = selectedDetailState();
      item.diameter = value;
      item.width = value;
      item.height = value;
    });
    bindRange(el.rectWidthInput, el.rectWidthValue, ' px', function (value) {
      var item = selectedDetailState();
      item.width = value;
      item.cornerRadius = Math.min(item.cornerRadius, item.width / 2, item.height / 2);
      el.cornerRadiusInput.max = Math.floor(Math.min(item.width, item.height) / 2);
      el.cornerRadiusInput.value = item.cornerRadius;
      syncStepperControl(el.cornerRadiusInput, el.cornerRadiusValue, ' px');
    });
    bindRange(el.rectHeightInput, el.rectHeightValue, ' px', function (value) {
      var item = selectedDetailState();
      item.height = value;
      item.cornerRadius = Math.min(item.cornerRadius, item.width / 2, item.height / 2);
      el.cornerRadiusInput.max = Math.floor(Math.min(item.width, item.height) / 2);
      el.cornerRadiusInput.value = item.cornerRadius;
      syncStepperControl(el.cornerRadiusInput, el.cornerRadiusValue, ' px');
    });
    bindRange(el.cornerRadiusInput, el.cornerRadiusValue, ' px', function (value) {
      selectedDetailState().cornerRadius = value;
    });
    bindGlobalColor(el.circleStrokeColorInput, 'frameStrokeColor');
    bindGlobalRange(el.circleStrokeWidthInput, el.circleStrokeWidthValue, ' px', function (value) {
      globalStyle().frameStrokeWidth = value;
    });
    bindRange(el.cropScaleInput, el.cropScaleValue, '%', function (value) {
      selectedDetailState().cropScale = value / 100;
    });
    el.resetCropBtn.addEventListener('click', resetSelectedCrop);
    el.focusCircleBtn.addEventListener('click', focusSelectedCircle);
    bindGlobalColor(el.lineColorInput, 'lineColor', 'line');
    bindGlobalRange(el.lineWidthInput, el.lineWidthValue, ' px', function (value) {
      globalStyle().lineWidth = value;
    }, 'line');
    bindGlobalColor(el.anchorColorInput, 'anchorColor', 'line');
    bindGlobalRange(el.anchorSizeInput, el.anchorSizeValue, ' px', function (value) {
      globalStyle().anchorSize = value;
    }, 'line');
    el.duplicateDetailBtn.addEventListener('click', duplicateSelectedDetail);
    el.replaceDetailBtn.addEventListener('click', beginReplaceSelectedDetail);
    el.replaceDetailInput.addEventListener('change', replaceSelectedDetailImage);
    el.deleteDetailBtn.addEventListener('click', deleteSelectedDetail);

    el.designCanvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    el.designCanvas.addEventListener('wheel', onCanvasWheel, { passive: false });
    el.designCanvas.addEventListener('dblclick', onCanvasDoubleClick);

    window.addEventListener('message', onExtensionBridgeMessage);

    window.addEventListener('error', function (event) {
      reportError(event.error || new Error(event.message));
    });
    window.addEventListener('unhandledrejection', function (event) {
      reportError(event.reason instanceof Error ? event.reason : new Error(String(event.reason)));
    });
  }

  function clampRangeValue(input, value) {
    var min = input.min === '' ? -Infinity : Number(input.min);
    var max = input.max === '' ? Infinity : Number(input.max);
    var step = input.step === '' || input.step === 'any' ? 1 : Number(input.step) || 1;
    if (!Number.isFinite(value)) value = Number(input.value) || 0;
    if (Number.isFinite(min)) value = Math.max(min, value);
    if (Number.isFinite(max)) value = Math.min(max, value);
    var origin = Number.isFinite(min) ? min : 0;
    value = origin + Math.round((value - origin) / step) * step;
    if (Number.isFinite(min)) value = Math.max(min, value);
    if (Number.isFinite(max)) value = Math.min(max, value);
    var precision = (String(step).split('.')[1] || '').length;
    return Number(value.toFixed(precision));
  }

  function syncStepperControl(input, output, suffix) {
    if (!input) return;
    var meta = rangeStepperCache.get(input);
    if (meta) {
      meta.number.min = input.min;
      meta.number.max = input.max;
      meta.number.step = input.step || '1';
      meta.number.value = input.value;
      meta.suffix.textContent = suffix.replace(/^\s+/, '');
    }
    if (output) output.textContent = input.value + suffix;
  }

  function ensureStepperControl(input, output, suffix) {
    if (!input || rangeStepperCache.has(input)) {
      syncStepperControl(input, output, suffix);
      return;
    }
    input.classList.add('range-input-hidden');
    var wrap = document.createElement('div');
    wrap.className = 'stepper-control';
    var minus = document.createElement('button');
    minus.type = 'button';
    minus.className = 'stepper-btn';
    minus.textContent = '−';
    var number = document.createElement('input');
    number.type = 'number';
    number.className = 'stepper-number';
    number.min = input.min;
    number.max = input.max;
    number.step = input.step || '1';
    number.value = input.value;
    var plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'stepper-btn';
    plus.textContent = '+';
    var suffixNode = document.createElement('span');
    suffixNode.className = 'stepper-suffix';
    suffixNode.textContent = suffix.replace(/^\s+/, '');
    wrap.appendChild(minus);
    wrap.appendChild(number);
    wrap.appendChild(plus);
    wrap.appendChild(suffixNode);
    input.insertAdjacentElement('afterend', wrap);
    rangeStepperCache.set(input, { wrap: wrap, number: number, suffix: suffixNode });

    function applyValue(nextValue, isCommit) {
      var value = clampRangeValue(input, Number(nextValue));
      input.value = String(value);
      number.value = String(value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      if (isCommit) input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    minus.addEventListener('click', function () { applyValue(Number(input.value) - (Number(input.step) || 1), true); });
    plus.addEventListener('click', function () { applyValue(Number(input.value) + (Number(input.step) || 1), true); });
    number.addEventListener('input', function () {
      var value = clampRangeValue(input, Number(number.value));
      input.value = String(value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      number.value = String(value);
    });
    number.addEventListener('change', function () { applyValue(number.value, true); });
    syncStepperControl(input, output, suffix);
  }

  function bindRange(input, output, suffix, mutator) {
    ensureStepperControl(input, output, suffix);
    input.addEventListener('input', function () {
      var target = selectedDetailState();
      if (!target) return;
      var value = Number(this.value);
      mutator(value);
      syncSelectedDetailVisualStyle();
      syncStepperControl(input, output, suffix);
      requestRender();
    });
    input.addEventListener('change', commitHistory);
  }

  function bindGlobalRange(input, output, suffix, mutator, renderMode) {
    ensureStepperControl(input, output, suffix);
    input.addEventListener('input', function () {
      var value = Number(this.value);
      mutator(value);
      syncStepperControl(input, output, suffix);
      requestRender(renderMode || 'full');
    });
    input.addEventListener('change', commitHistory);
  }

  function bindGlobalColor(input, field, renderMode) {
    input.addEventListener('input', function () {
      globalStyle()[field] = this.value;
      requestRender(renderMode || 'full');
    });
    input.addEventListener('change', commitHistory);
  }

  function previewScale(layoutKey) {
    return PREVIEW_SCALES[layoutKey || state.activeLayout] || 0.4;
  }

  function previewDimensions(layoutKey) {
    var key = layoutKey || state.activeLayout;
    var size = LAYOUTS[key];
    var scale = previewScale(key);
    return {
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
      scale: scale
    };
  }

  function imagePixelWidth(image) {
    return Number(image && (image.naturalWidth || image.width)) || 1;
  }

  function imagePixelHeight(image) {
    return Number(image && (image.naturalHeight || image.height)) || 1;
  }

  function createPreviewSource(image, maxEdge) {
    var width = imagePixelWidth(image);
    var height = imagePixelHeight(image);
    var limit = Math.max(200, Number(maxEdge) || 1200);
    var scale = Math.min(1, limit / Math.max(width, height));
    if (scale >= 0.999) return image;
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    var ctx = canvas.getContext('2d', { alpha: false });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function currentLayout() {
    return state.layouts[state.activeLayout];
  }

  function currentSize() {
    return LAYOUTS[state.activeLayout];
  }

  function selectedDetailAsset() {
    if (state.selected.type !== 'detail') return null;
    return state.assets.details.find(function (item) { return item.id === state.selected.id; }) || null;
  }

  function selectedDetailState() {
    var asset = selectedDetailAsset();
    if (!asset) return null;
    return currentLayout().details[asset.id] || null;
  }

  function globalStyle() {
    if (!state.globalStyle) state.globalStyle = createGlobalStyle();
    return state.globalStyle;
  }

  function setLayoutScopedGlobalValue(field, value) {
    globalStyle()[field + 'Portrait'] = value;
    globalStyle()[field + 'Square'] = value;
  }

  function getLayoutScopedGlobalValue(field) {
    return globalStyle()[field + 'Portrait'];
  }

  var SYNCED_DETAIL_VISUAL_FIELDS = [
    'shape', 'diameter', 'width', 'height', 'cornerRadius',
    'cropScale', 'cropOffsetX', 'cropOffsetY'
  ];

  function syncDetailVisualStyle(assetId, sourceLayoutKey) {
    var sourceKey = sourceLayoutKey || state.activeLayout;
    var source = state.layouts[sourceKey] && state.layouts[sourceKey].details[assetId];
    if (!source) return;
    Object.keys(LAYOUTS).forEach(function (layoutKey) {
      if (layoutKey === sourceKey) return;
      var target = state.layouts[layoutKey] && state.layouts[layoutKey].details[assetId];
      if (!target) return;
      SYNCED_DETAIL_VISUAL_FIELDS.forEach(function (field) {
        target[field] = source[field];
      });
    });
  }

  function syncSelectedDetailVisualStyle() {
    var asset = selectedDetailAsset();
    if (asset) syncDetailVisualStyle(asset.id, state.activeLayout);
  }

  function normalizeSynchronizedStyles(project) {
    if (!project || !project.globalStyle || !project.layouts || !project.assets) return project;
    ['titleFontSize', 'titleLineHeight', 'descriptionFontSize', 'descriptionLineHeight'].forEach(function (field) {
      var value = project.globalStyle[field + 'Portrait'];
      if (!Number.isFinite(value)) value = project.globalStyle[field + 'Square'];
      project.globalStyle[field + 'Portrait'] = value;
      project.globalStyle[field + 'Square'] = value;
    });
    var details = Array.isArray(project.assets.details) ? project.assets.details : [];
    details.forEach(function (asset) {
      var source = project.layouts.portrait && project.layouts.portrait.details[asset.id];
      var target = project.layouts.square && project.layouts.square.details[asset.id];
      if (!source || !target) return;
      SYNCED_DETAIL_VISUAL_FIELDS.forEach(function (field) {
        target[field] = source[field];
      });
    });
    return project;
  }

  function imageRect(layoutKey) {
    var key = layoutKey || state.activeLayout;
    var asset = personAsset(key);
    var image = personImage(key);
    if (!asset || !image) return null;
    return { x: 0, y: 0, width: LAYOUTS[key].width, height: LAYOUTS[key].height };
  }

  function getAnchorPoint(detailState, layoutKey) {
    var rect = imageRect(layoutKey);
    if (rect) {
      return G.relativeToPoint(detailState.anchorRelX, detailState.anchorRelY, rect);
    }
    return { x: detailState.anchorAbsX, y: detailState.anchorAbsY };
  }

  function setAnchorPoint(detailState, x, y) {
    var rect = imageRect();
    if (rect) {
      var relative = G.pointToRelative(x, y, rect);
      detailState.anchorRelX = relative.x;
      detailState.anchorRelY = relative.y;
    } else {
      detailState.anchorAbsX = x;
      detailState.anchorAbsY = y;
    }
  }

  function defaultSlot(index, layoutKey) {
    var size = LAYOUTS[layoutKey];
    var count = state.templateMode === 6 ? 6 : 4;
    var slots = A.buildSlots(layoutKey, count, size.width, size.height);
    var anchorRels = [
      [0.38, 0.25], [0.62, 0.25], [0.40, 0.47], [0.60, 0.47], [0.40, 0.69], [0.60, 0.69]
    ];
    var slot = slots[index] || { x: size.width / 2, y: size.height / 2 };
    var rel = anchorRels[index] || [0.5, 0.5];
    return { circleX: slot.x, circleY: slot.y, anchorRelX: rel[0], anchorRelY: rel[1] };
  }

  function reflowFixedSlots() {
    Object.keys(LAYOUTS).forEach(function (layoutKey) {
      state.assets.details.forEach(function (asset, index) {
        var item = state.layouts[layoutKey].details[asset.id];
        if (!item) return;
        var slot = defaultSlot(index, layoutKey);
        item.circleX = slot.circleX;
        item.circleY = slot.circleY;
        var anchor = getAnchorPoint(item, layoutKey);
        item.bendX = (item.circleX + anchor.x) / 2;
        item.bendY = (item.circleY + anchor.y) / 2;
      });
    });
  }

  function createDetailLayout(index, layoutKey) {
    var size = LAYOUTS[layoutKey];
    var slot = defaultSlot(index, layoutKey);
    var personRect = imageRect(layoutKey);
    var anchor = personRect
      ? G.relativeToPoint(slot.anchorRelX, slot.anchorRelY, personRect)
      : { x: size.width / 2, y: size.height / 2 };
    var item = {
      circleX: slot.circleX,
      circleY: slot.circleY,
      shape: 'circle',
      diameter: 320,
      width: 420,
      height: 300,
      cornerRadius: 36,
      cropScale: 1,
      cropOffsetX: 0,
      cropOffsetY: 0,
      anchorRelX: slot.anchorRelX,
      anchorRelY: slot.anchorRelY,
      anchorAbsX: anchor.x,
      anchorAbsY: anchor.y,
      bendX: (slot.circleX + anchor.x) / 2,
      bendY: (slot.circleY + anchor.y) / 2
    };
    return item;
  }

  function shapeWidth(item) {
    return item.shape === 'roundedRect' ? item.width : item.diameter;
  }

  function shapeHeight(item) {
    return item.shape === 'roundedRect' ? item.height : item.diameter;
  }

  function shapeLeft(item) {
    return item.circleX - shapeWidth(item) / 2;
  }

  function shapeTop(item) {
    return item.circleY - shapeHeight(item) / 2;
  }

  function addDetailShapePath(ctx, item, padding) {
    var extra = padding || 0;
    ctx.beginPath();
    if (item.shape === 'roundedRect') {
      var width = shapeWidth(item) + extra * 2;
      var height = shapeHeight(item) + extra * 2;
      var radius = Math.max(0, Math.min(item.cornerRadius + extra, width / 2, height / 2));
      ctx.roundRect(item.circleX - width / 2, item.circleY - height / 2, width, height, radius);
    } else {
      ctx.arc(item.circleX, item.circleY, item.diameter / 2 + extra, 0, Math.PI * 2);
    }
  }

  function pointInDetailShape(x, y, item) {
    if (item.shape === 'roundedRect') {
      return G.pointInRoundedRect(x, y, item.circleX, item.circleY, item.width, item.height, item.cornerRadius);
    }
    return G.pointInCircle(x, y, item.circleX, item.circleY, item.diameter / 2);
  }

  function detailBoundaryPoint(item, targetX, targetY) {
    if (item.shape === 'roundedRect') {
      return G.roundedRectBoundaryPoint(item.circleX, item.circleY, item.width, item.height, item.cornerRadius, targetX, targetY);
    }
    return G.circleBoundaryPoint(item.circleX, item.circleY, item.diameter / 2, targetX, targetY);
  }

  async function importPersonForLayout(layoutKey, event) {
    try {
      var file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      validateImageFile(file);
      var dataUrl = await readFileAsDataUrl(file);
      var image = await loadImage(dataUrl);
      var expected = LAYOUTS[layoutKey];
      if (image.naturalWidth !== expected.width || image.naturalHeight !== expected.height) {
        throw new Error('人物图尺寸必须为 ' + expected.width + '×' + expected.height + '，当前为 ' + image.naturalWidth + '×' + image.naturalHeight);
      }

      state.assets.persons[layoutKey] = {
        name: file.name,
        type: file.type,
        dataUrl: dataUrl,
        width: image.naturalWidth,
        height: image.naturalHeight
      };
      imageCache.persons[layoutKey] = image;
      initializePersonLayout(layoutKey);
      state.activeLayout = layoutKey;
      state.selected = { type: 'none', id: null };
      showInspector('personPanel');
      applyCanvasSize();
      renderBackground();
      clearHistory();
      refreshAll();
      toast('人物图已按原像素填充：' + expected.label);
    } catch (error) {
      reportError(error);
    }
  }

  function initializePersonLayout(layoutKey) {
    state.layouts[layoutKey].person = { x: 0, y: 0, scale: 1, locked: true };
  }

  async function importDetails(event) {
    try {
      var files = Array.from(event.target.files || []);
      event.target.value = '';
      if (!files.length) return;
      var limit = state.templateMode === 6 ? 6 : 4;
      var remaining = limit - state.assets.details.length;
      if (remaining <= 0) throw new Error('当前任务为' + limit + '图固定布局，槽位已满');
      files = files.slice(0, remaining);
      files.forEach(validateImageFile);

      for (var i = 0; i < files.length; i += 1) {
        var file = files[i];
        var dataUrl = await readFileAsDataUrl(file);
        var image = await loadImage(dataUrl);
        var id = 'detail-' + Date.now().toString(36) + '-' + i + '-' + Math.random().toString(36).slice(2, 7);
        var index = state.assets.details.length;
        state.assets.details.push({
          id: id,
          name: file.name,
          type: file.type,
          dataUrl: dataUrl,
          width: image.naturalWidth,
          height: image.naturalHeight,
          title: '细节卖点 ' + (index + 1),
          description: '请在右侧输入对应的卖点描述。',
          visible: true
        });
        imageCache.details.set(id, image);
        previewCache.details.set(id, createPreviewSource(image, DETAIL_PREVIEW_MAX_EDGE));
        Object.keys(LAYOUTS).forEach(function (layoutKey) {
          state.layouts[layoutKey].details[id] = createDetailLayout(index, layoutKey);
        });
        state.selected = { type: 'detail', id: id };
      }

      state.editMode = 'layout';
      showInspector('detailPanel');
      clearHistory();
      refreshAll();
      toast('已生成 ' + files.length + ' 个细节模块');
    } catch (error) {
      reportError(error);
    }
  }

  function validateImageFile(file) {
    if (!ALLOWED_TYPES.includes(file.type)) throw new Error('仅支持 PNG、JPG、JPEG、WebP 图片');
    if (file.size <= 0) throw new Error('图片文件为空：' + file.name);
    if (file.size > MAX_IMAGE_BYTES) throw new Error('单张图片不能超过 25MB：' + file.name);
  }

  function readFileAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(new Error('读取文件失败：' + file.name)); };
      reader.readAsDataURL(file);
    });
  }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var image = new Image();
      image.onload = function () { resolve(image); };
      image.onerror = function () { reject(new Error('图片解码失败')); };
      image.src = src;
    });
  }

  function refreshCopyImportStatus() {
    var detailCount = state.assets.details.length;
    el.deepSeekPromptOutput.value = C.buildPrompt(detailCount);
    var draftCount = copyDraft.length;
    var ready = draftCount > 0 && draftCount === detailCount;
    el.applyBatchCopyBtn.disabled = !ready;

    el.batchCopyStatus.classList.remove('ready', 'error');
    if (!draftCount) {
      el.batchCopyStatus.textContent = detailCount
        ? '当前有 ' + detailCount + ' 张细节图，等待解析 GPT 文案。'
        : '请先上传细节图，再复制对应数量的提示词。';
      return;
    }
    if (draftCount !== detailCount) {
      el.batchCopyStatus.textContent = '文案 ' + draftCount + ' 条，细节图 ' + detailCount + ' 张，数量不一致，不能应用。';
      el.batchCopyStatus.classList.add('error');
      return;
    }
    el.batchCopyStatus.textContent = '已解析 ' + draftCount + ' 条文案，编号01–' + String(draftCount).padStart(2, '0') + '已绑定对应细节图。';
    el.batchCopyStatus.classList.add('ready');
  }

  async function copyDeepSeekPrompt() {
    var prompt = el.deepSeekPromptOutput.value;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(prompt);
      } else {
        el.deepSeekPromptOutput.focus();
        el.deepSeekPromptOutput.select();
        if (!document.execCommand('copy')) throw new Error('浏览器未允许复制');
      }
      toast('GPT 提示词已复制');
    } catch (error) {
      reportError(new Error('复制提示词失败，请手动选择复制：' + error.message));
    }
  }

  function parseBatchCopy() {
    try {
      copyDraft = C.orderById(C.parsePayload(el.batchCopyInput.value), state.assets.details.length);
      renderBatchCopyList();
      refreshCopyImportStatus();
      toast('已解析 ' + copyDraft.length + ' 条文案');
    } catch (error) {
      copyDraft = [];
      renderBatchCopyList();
      refreshCopyImportStatus();
      el.batchCopyStatus.textContent = error.message;
      el.batchCopyStatus.classList.add('error');
      toast('文案解析失败：' + error.message, true);
    }
  }

  function clearBatchCopy() {
    copyDraft = [];
    el.batchCopyInput.value = '';
    renderBatchCopyList();
    refreshCopyImportStatus();
    toast('批量文案已清空');
  }

  function moveBatchCopy(fromIndex, delta) {
    var toIndex = fromIndex + delta;
    try {
      copyDraft = C.reorder(copyDraft, fromIndex, toIndex);
      renderBatchCopyList();
      refreshCopyImportStatus();
    } catch (error) {
      reportError(error);
    }
  }

  function renderBatchCopyList() {
    el.batchCopyList.innerHTML = '';
    copyDraft.forEach(function (item, index) {
      var target = state.assets.details[index] || null;
      var row = document.createElement('div');
      row.className = 'batch-copy-item';

      var head = document.createElement('div');
      head.className = 'batch-copy-head';
      var targetCopy = document.createElement('div');
      targetCopy.className = 'batch-copy-target';
      var targetTitle = document.createElement('strong');
      targetTitle.textContent = '编号 ' + (item.id || String(index + 1).padStart(2, '0')) + ' → 细节图 ' + String(index + 1).padStart(2, '0');
      var targetName = document.createElement('span');
      targetName.textContent = target ? target.name : '当前没有对应细节图';
      targetCopy.appendChild(targetTitle);
      targetCopy.appendChild(targetName);

      var idBadge = document.createElement('span');
      idBadge.className = 'copy-id-badge';
      idBadge.textContent = item.id || String(index + 1).padStart(2, '0');
      head.appendChild(targetCopy);
      head.appendChild(idBadge);

      var titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.maxLength = 40;
      titleInput.value = item.title;
      titleInput.setAttribute('aria-label', '第 ' + (index + 1) + ' 条卖点标题');
      titleInput.addEventListener('input', function () { copyDraft[index].title = this.value; });

      var descriptionInput = document.createElement('textarea');
      descriptionInput.maxLength = 120;
      descriptionInput.value = item.description;
      descriptionInput.setAttribute('aria-label', '第 ' + (index + 1) + ' 条卖点描述');
      descriptionInput.addEventListener('input', function () { copyDraft[index].description = this.value; });

      row.appendChild(head);
      row.appendChild(titleInput);
      row.appendChild(descriptionInput);
      el.batchCopyList.appendChild(row);
    });
  }

  function applyBatchCopy() {
    try {
      if (!copyDraft.length) throw new Error('请先解析 GPT 文案');
      if (copyDraft.length !== state.assets.details.length) {
        throw new Error('文案数量必须与细节图数量一致');
      }
      copyDraft.forEach(function (copy, index) {
        var title = String(copy.title || '').trim();
        var description = String(copy.description || '').trim();
        if (!title || !description) throw new Error('第 ' + (index + 1) + ' 条文案不能为空');
        if (title.length > 40) throw new Error('第 ' + (index + 1) + ' 条标题超过40字');
        if (description.length > 120) throw new Error('第 ' + (index + 1) + ' 条描述超过120字');
        state.assets.details[index].title = title;
        state.assets.details[index].description = description;
      });
      commitHistory();
      refreshDetailList();
      requestRender('text');
      toast('已按编号应用全部文案');
    } catch (error) {
      reportError(error);
    }
  }

  function setExtensionStatus(message, stateName) {
    if (!el.extensionBridgeStatus) return;
    el.extensionBridgeStatus.textContent = message;
    el.extensionBridgeStatus.classList.remove('ready', 'error');
    if (stateName) el.extensionBridgeStatus.classList.add(stateName);
  }

  function analysisTaskName() {
    var task = currentTask();
    return task ? task.name : (state.canvas.chineseTitle || '服装细节任务');
  }

  function drawAnalysisTile(ctx, asset, item, image, x, y, width, height, index) {
    var factor = Math.max(1, width / 560);
    var labelHeight = Math.round(72 * factor);
    var padding = Math.round(24 * factor);
    var radius = Math.round(18 * factor);
    var badgeWidth = Math.round(78 * factor);
    var badgeHeight = Math.round(46 * factor);
    ctx.save();
    ctx.fillStyle = '#f6f8fb';
    ctx.strokeStyle = '#dfe4ec';
    ctx.lineWidth = Math.max(2, Math.round(2 * factor));
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#2674ff';
    ctx.beginPath();
    ctx.roundRect(x + padding, y + Math.round(14 * factor), badgeWidth, badgeHeight, Math.round(10 * factor));
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 ' + Math.round(27 * factor) + 'px "Microsoft YaHei", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(index + 1).padStart(2, '0'), x + padding + badgeWidth / 2, y + Math.round(14 * factor) + badgeHeight / 2);

    var innerX = x + padding;
    var innerY = y + labelHeight;
    var innerW = width - padding * 2;
    var innerH = height - labelHeight - padding;
    ctx.beginPath();
    ctx.roundRect(innerX, innerY, innerW, innerH, Math.round(14 * factor));
    ctx.clip();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(innerX, innerY, innerW, innerH);

    var frameW = shapeWidth(item);
    var frameH = shapeHeight(item);
    var fit = Math.min((innerW * 0.96) / frameW, (innerH * 0.96) / frameH);
    ctx.translate(innerX + innerW / 2, innerY + innerH / 2);
    ctx.scale(fit, fit);
    ctx.translate(-item.circleX, -item.circleY);
    drawDetailShape(ctx, image, item);
    ctx.restore();
  }

  function buildAnalysisBoardDataUrl() {
    var count = state.templateMode === 6 ? 6 : 4;
    if (state.assets.details.length !== count) {
      throw new Error('当前为' + count + '图固定布局，请先补齐' + count + '张细节图');
    }
    var board = document.createElement('canvas');
    var boardWidth = 2400;
    var margin = 64;
    var gap = 48;
    var headerHeight = 180;
    var rows = count / 2;
    var tileWidth = (boardWidth - margin * 2 - gap) / 2;
    var tileHeight = count === 4 ? 900 : 720;
    board.width = boardWidth;
    board.height = headerHeight + margin + rows * tileHeight + (rows - 1) * gap + margin;
    var ctx = board.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, board.width, board.height);
    ctx.fillStyle = '#11151d';
    ctx.font = '700 62px "Microsoft YaHei", Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(analysisTaskName() + ' · ' + count + '图高清文案分析', margin, 38);
    ctx.fillStyle = '#6e7688';
    ctx.font = '400 34px "Microsoft YaHei", Arial, sans-serif';
    ctx.fillText('编号与返回JSON中的 id 一一对应；自动填入时会上传每个编号的独立高清图。', margin, 116);

    var layout = currentLayout();
    state.assets.details.forEach(function (asset, index) {
      var item = layout.details[asset.id];
      var image = imageCache.details.get(asset.id);
      if (!item || !image) throw new Error('第' + (index + 1) + '张细节图尚未完成解码');
      var col = index % 2;
      var row = Math.floor(index / 2);
      var x = margin + col * (tileWidth + gap);
      var y = headerHeight + margin + row * (tileHeight + gap);
      drawAnalysisTile(ctx, asset, item, image, x, y, tileWidth, tileHeight, index);
    });
    return board.toDataURL('image/png');
  }

  function approximateDataUrlBytes(dataUrl) {
    var comma = String(dataUrl || '').indexOf(',');
    if (comma < 0) return Infinity;
    var base64 = dataUrl.slice(comma + 1);
    var padding = base64.endsWith('==') ? 2 : (base64.endsWith('=') ? 1 : 0);
    return Math.floor(base64.length * 3 / 4) - padding;
  }

  function buildAnalysisDetailDataUrls() {
    var layout = currentLayout();
    var maxOriginalBytes = 20 * 1024 * 1024;
    return state.assets.details.map(function (asset, index) {
      var originalSupported = (asset.type === 'image/jpeg' || asset.type === 'image/png')
        && approximateDataUrlBytes(asset.dataUrl) <= maxOriginalBytes;
      if (originalSupported) return null;
      var item = layout.details[asset.id];
      var image = imageCache.details.get(asset.id);
      if (!item || !image) throw new Error('第' + (index + 1) + '张细节图尚未完成解码');
      var canvas = document.createElement('canvas');
      canvas.width = 1600;
      canvas.height = 1600;
      var ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      drawAnalysisTile(ctx, asset, item, image, 0, 0, canvas.width, canvas.height, index);
      return canvas.toDataURL('image/jpeg', 0.94);
    });
  }

  function buildOriginalDetailDataUrls() {
    return state.assets.details.map(function (asset) {
      return asset.dataUrl;
    });
  }

  function buildExtensionWorkflowPayload() {
    var count = state.templateMode === 6 ? 6 : 4;
    return {
      version: 2,
      taskName: analysisTaskName(),
      templateMode: count,
      detailCount: state.assets.details.length,
      prompt: C.buildPrompt(count),
      imageDataUrl: buildAnalysisBoardDataUrl(),
      imageDataUrls: buildAnalysisDetailDataUrls(),
      originalImageDataUrls: buildOriginalDetailDataUrls(),
      gptUploadMode: 'original',
      items: state.assets.details.map(function (asset, index) {
        return { id: String(index + 1).padStart(2, '0'), name: asset.name, title: asset.title || '' };
      })
    };
  }

  function prepareExtensionWorkflow() {
    try {
      var payload = buildExtensionWorkflowPayload();
      window.postMessage({ source: 'GDD_APP', type: 'WORKFLOW_READY', payload: payload }, window.location.origin);
      setExtensionStatus('分析数据已准备', 'ready');
      toast('编号分析图与提示词已发送给扩展侧边栏');
    } catch (error) {
      setExtensionStatus(error.message, 'error');
      reportError(error);
    }
  }

  function importCopyItemsFromExtension(items) {
    copyDraft = C.orderById(C.parsePayload(JSON.stringify({ items: items })), state.assets.details.length);
    el.batchCopyInput.value = JSON.stringify({ items: copyDraft }, null, 2);
    renderBatchCopyList();
    refreshCopyImportStatus();
    showInspector('deepSeekPanel');
    setExtensionStatus('已接收' + copyDraft.length + '条文案', 'ready');
    toast('扩展已同步ChatGPT文案，请确认后应用');
    return { imported: copyDraft.length };
  }

  function sendBridgeResponse(requestId, ok, payload, errorMessage) {
    window.postMessage({
      source: 'GDD_APP',
      type: 'BRIDGE_RESPONSE',
      requestId: requestId,
      ok: ok,
      payload: payload || null,
      error: errorMessage || ''
    }, window.location.origin);
  }

  function onExtensionBridgeMessage(event) {
    if (event.source !== window || !event.data || event.data.source !== 'GDD_EXTENSION') return;
    var message = event.data;
    if (message.type === 'EXTENSION_PRESENT') {
      setExtensionStatus('扩展已连接', 'ready');
      return;
    }
    if (!message.requestId) return;
    try {
      if (message.type === 'PING') {
        sendBridgeResponse(message.requestId, true, {
          ready: true,
          taskName: analysisTaskName(),
          templateMode: state.templateMode,
          detailCount: state.assets.details.length
        });
      } else if (message.type === 'GET_WORKFLOW_PAYLOAD') {
        sendBridgeResponse(message.requestId, true, buildExtensionWorkflowPayload());
      } else if (message.type === 'IMPORT_COPY_ITEMS') {
        sendBridgeResponse(message.requestId, true, importCopyItemsFromExtension(message.payload && message.payload.items));
      } else {
        sendBridgeResponse(message.requestId, false, null, '不支持的扩展请求');
      }
    } catch (error) {
      sendBridgeResponse(message.requestId, false, null, error.message);
      setExtensionStatus(error.message, 'error');
    }
  }

  function resetProject() {
    if ((hasAnyPerson() || state.assets.details.length) && !window.confirm('确定清空当前设计吗？未保存内容会丢失。')) return;
    state = createEmptyState();
    copyDraft = [];
    el.batchCopyInput.value = '';
    renderBatchCopyList();
    imageCache = { persons: { portrait: null, square: null }, details: new Map() };
    previewCache = { details: new Map() };
    clearHistory();
    applyCanvasSize();
    refreshAll();
    toast('已新建空白设计');
  }

  function switchLayout(layoutKey) {
    if (!LAYOUTS[layoutKey] || layoutKey === state.activeLayout) return;
    state.activeLayout = layoutKey;
    applyCanvasSize();
    refreshAll();
    fitCanvasToViewport();
    commitHistory();
  }

  function applyCanvasSize() {
    var size = currentSize();
    var preview = previewDimensions();
    el.personCanvas.width = preview.width;
    el.personCanvas.height = preview.height;
    el.designCanvas.width = preview.width;
    el.designCanvas.height = preview.height;
    sceneCacheCanvas.width = preview.width;
    sceneCacheCanvas.height = preview.height;
    sceneCacheCtx = sceneCacheCanvas.getContext('2d', { alpha: true });
    sceneCacheDirty = true;
    el.canvasInfo.textContent = size.label;
    document.querySelectorAll('.size-btn').forEach(function (button) {
      button.classList.toggle('active', button.dataset.layout === state.activeLayout);
    });
    applyZoom();
    renderBackground();
  }

  function setZoom(value) {
    state.zoom = G.clamp(Number(value), 0.12, 1);
    applyZoom();
  }

  function fitCanvasToViewport() {
    var size = currentSize();
    var viewportWidth = Math.max(300, el.canvasViewport.clientWidth - 72);
    var viewportHeight = Math.max(300, el.canvasViewport.clientHeight - 72);
    state.zoom = G.clamp(Math.min(viewportWidth / size.width, viewportHeight / size.height), 0.12, 1);
    applyZoom();
  }

  function applyZoom() {
    var size = currentSize();
    el.canvasStage.style.width = Math.round(size.width * state.zoom) + 'px';
    el.canvasStage.style.height = Math.round(size.height * state.zoom) + 'px';
    el.personCanvas.style.width = Math.round(size.width * state.zoom) + 'px';
    el.personCanvas.style.height = Math.round(size.height * state.zoom) + 'px';
    el.designCanvas.style.width = Math.round(size.width * state.zoom) + 'px';
    el.designCanvas.style.height = Math.round(size.height * state.zoom) + 'px';
    el.zoomLabel.textContent = Math.round(state.zoom * 100) + '%';
  }

  function showInspector(panelId) {
    document.querySelectorAll('.inspector-panel').forEach(function (panel) {
      panel.classList.toggle('active', panel.id === panelId);
    });
    document.querySelectorAll('.inspector-tab').forEach(function (button) {
      button.classList.toggle('active', button.dataset.panel === panelId);
    });
  }

  function modeLabel(mode) {
    if (mode === 'crop') return '框内裁切';
    if (mode === 'text') return '文字编辑';
    return '整体布局';
  }

  function setEditMode(mode) {
    state.editMode = mode === 'crop' || mode === 'text' ? mode : 'layout';
    el.layoutModeBtn.classList.toggle('active', state.editMode === 'layout');
    el.cropModeBtn.classList.toggle('active', state.editMode === 'crop');
    el.textModeBtn.classList.toggle('active', state.editMode === 'text');
    el.selectionInfo.textContent = modeLabel(state.editMode) + '模式';
    requestRender('selection');
  }

  function onPersonScaleInput() { /* 人物图固定为原像素背景 */ }

  function centerPerson() { /* 人物图固定为原像素背景 */ }

  function fitPersonHeight() { /* 人物图固定为原像素背景 */ }

  function resetSelectedCrop() {
    var detailState = selectedDetailState();
    if (!detailState) return;
    detailState.cropScale = 1;
    detailState.cropOffsetX = 0;
    detailState.cropOffsetY = 0;
    syncSelectedDetailVisualStyle();
    commitHistory(); updateInspector(); requestRender();
  }

  function focusSelectedCircle() {
    var detailState = selectedDetailState();
    if (!detailState) return;
    var viewport = el.canvasViewport;
    var x = detailState.circleX * state.zoom - viewport.clientWidth / 2;
    var y = detailState.circleY * state.zoom - viewport.clientHeight / 2;
    viewport.scrollTo({ left: Math.max(0, x), top: Math.max(0, y), behavior: 'smooth' });
  }

  function duplicateSelectedDetail() {
    var source = selectedDetailAsset();
    if (!source) return;
    var templateLimit = state.templateMode === 6 ? 6 : 4;
    if (state.assets.details.length >= templateLimit) {
      reportError(new Error('当前' + templateLimit + '图固定布局的槽位已满'));
      return;
    }

    var id = 'detail-' + Date.now().toString(36) + '-copy-' + Math.random().toString(36).slice(2, 7);
    var copy = {
      id: id,
      name: '副本_' + source.name,
      type: source.type,
      dataUrl: source.dataUrl,
      width: source.width,
      height: source.height,
      title: (source.title || '细节卖点') + ' 副本',
      description: source.description,
      visible: true
    };
    state.assets.details.push(copy);
    imageCache.details.set(id, imageCache.details.get(source.id));
    previewCache.details.set(id, previewCache.details.get(source.id) || imageCache.details.get(source.id));

    Object.keys(LAYOUTS).forEach(function (layoutKey) {
      var sourceLayout = state.layouts[layoutKey].details[source.id];
      var clonedLayout = JSON.parse(JSON.stringify(sourceLayout));
      var slot = defaultSlot(state.assets.details.length - 1, layoutKey);
      clonedLayout.circleX = slot.circleX;
      clonedLayout.circleY = slot.circleY;
      var anchor = getAnchorPoint(clonedLayout, layoutKey);
      clonedLayout.bendX = (clonedLayout.circleX + anchor.x) / 2;
      clonedLayout.bendY = (clonedLayout.circleY + anchor.y) / 2;
      state.layouts[layoutKey].details[id] = clonedLayout;
    });

    state.selected = { type: 'detail', id: id };
    state.editMode = 'layout';
    clearHistory();
    refreshAll();
    toast('已复制当前卖点');
  }

  function beginReplaceSelectedDetail() {
    var asset = selectedDetailAsset();
    if (!asset) return;
    replaceTargetId = asset.id;
    el.replaceDetailInput.value = '';
    el.replaceDetailInput.click();
  }

  async function replaceSelectedDetailImage(event) {
    try {
      var file = event.target.files[0];
      event.target.value = '';
      if (!file || !replaceTargetId) return;
      validateImageFile(file);
      var asset = state.assets.details.find(function (item) { return item.id === replaceTargetId; });
      if (!asset) throw new Error('待替换的细节模块不存在');
      var dataUrl = await readFileAsDataUrl(file);
      var image = await loadImage(dataUrl);
      asset.name = file.name;
      asset.type = file.type;
      asset.dataUrl = dataUrl;
      asset.width = image.naturalWidth;
      asset.height = image.naturalHeight;
      imageCache.details.set(asset.id, image);
      previewCache.details.set(asset.id, createPreviewSource(image, DETAIL_PREVIEW_MAX_EDGE));
      Object.keys(LAYOUTS).forEach(function (layoutKey) {
        var item = state.layouts[layoutKey].details[asset.id];
        item.cropScale = 1;
        item.cropOffsetX = 0;
        item.cropOffsetY = 0;
      });
      state.selected = { type: 'detail', id: asset.id };
      replaceTargetId = null;
      clearHistory();
      refreshAll();
      toast('细节图片已替换，裁切已重置');
    } catch (error) {
      replaceTargetId = null;
      reportError(error);
    }
  }

  function deleteSelectedDetail() {
    var asset = selectedDetailAsset();
    if (!asset) return;
    if (!window.confirm('确定删除“' + asset.title + '”及其圆形、线条和定位点吗？')) return;
    state.assets.details = state.assets.details.filter(function (item) { return item.id !== asset.id; });
    imageCache.details.delete(asset.id);
    previewCache.details.delete(asset.id);
    Object.keys(LAYOUTS).forEach(function (layoutKey) { delete state.layouts[layoutKey].details[asset.id]; });
    reflowFixedSlots();
    state.selected = { type: 'none', id: null };
    clearHistory(); refreshAll();
    toast('细节模块已删除');
  }

  function refreshAll() {
    renderTaskList();
    refreshDetailList();
    refreshCopyImportStatus();
    updateInspector();
    updateToolbar();
    requestRender();
  }

  function refreshDetailList() {
    var templateLimit = state.templateMode === 6 ? 6 : 4;
    el.detailCount.textContent = state.assets.details.length + ' / ' + templateLimit;
    el.templateModeLabel.textContent = templateLimit + '图固定布局';
    el.uploadDetailBtn.disabled = state.assets.details.length >= templateLimit;
    el.detailList.innerHTML = '';
    state.assets.details.forEach(function (detail, index) {
      var row = document.createElement('div');
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      row.dataset.detailId = detail.id;
      row.className = 'detail-item' + (state.selected.type === 'detail' && state.selected.id === detail.id ? ' active' : '');
      row.innerHTML = '';

      var image = document.createElement('img');
      image.className = 'detail-thumb';
      image.src = detail.dataUrl;
      image.alt = '';

      var copy = document.createElement('div');
      copy.className = 'detail-copy';
      var title = document.createElement('strong');
      var badge = document.createElement('span');
      badge.className = 'detail-index';
      badge.textContent = String(index + 1).padStart(2, '0');
      title.appendChild(badge);
      title.appendChild(document.createTextNode(detail.title || ('细节 ' + (index + 1))));
      var filename = document.createElement('span');
      filename.textContent = detail.name;
      copy.appendChild(title);
      copy.appendChild(filename);

      var visible = document.createElement('button');
      visible.type = 'button';
      visible.className = 'visibility-btn';
      visible.textContent = detail.visible ? '◉' : '○';
      visible.title = detail.visible ? '隐藏' : '显示';
      visible.addEventListener('click', function (event) {
        event.stopPropagation();
        detail.visible = !detail.visible;
        commitHistory(); refreshAll();
      });

      row.appendChild(image);
      row.appendChild(copy);
      row.appendChild(visible);
      var selectRow = function () {
        state.selected = { type: 'detail', id: detail.id };
        state.editMode = 'layout';
        showInspector('detailPanel');
        updateDetailListSelection();
        updateInspector();
        requestRender('selection');
      };
      row.addEventListener('click', selectRow);
      row.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          selectRow();
        }
      });
      el.detailList.appendChild(row);
    });
  }

  function updateDetailListText(detail) {
    if (!detail) return;
    var row = el.detailList.querySelector('[data-detail-id="' + CSS.escape(detail.id) + '"]');
    if (!row) return;
    var strong = row.querySelector('.detail-copy strong');
    if (!strong || !strong.lastChild || strong.lastChild.nodeType !== Node.TEXT_NODE) return;
    strong.lastChild.nodeValue = detail.title || '细节';
  }

  function updateDetailListSelection() {
    el.detailList.querySelectorAll('.detail-item').forEach(function (row) {
      row.classList.toggle('active', state.selected.type === 'detail' && row.dataset.detailId === state.selected.id);
    });
  }

  function updateToolbar() {
    el.undoBtn.disabled = history.length <= 1;
    el.redoBtn.disabled = future.length === 0;
    el.exportDetailFilesBtn.disabled = state.assets.details.length === 0 || !taskRootHandle || !currentTaskId || taskBusy;
  }

  function updateInspector() {
    var activePerson = personAsset();
    el.personMeta.textContent = activePerson
      ? LAYOUTS[state.activeLayout].label + ' · ' + activePerson.name + ' · ' + activePerson.width + '×' + activePerson.height
      : LAYOUTS[state.activeLayout].label + ' · 未导入';
    el.portraitPersonMeta.textContent = state.assets.persons.portrait
      ? state.assets.persons.portrait.name + ' · ' + state.assets.persons.portrait.width + '×' + state.assets.persons.portrait.height
      : '未导入';
    el.squarePersonMeta.textContent = state.assets.persons.square
      ? state.assets.persons.square.name + ' · ' + state.assets.persons.square.width + '×' + state.assets.persons.square.height
      : '未导入';

    var hasPerson = Boolean(activePerson);
    el.personEmpty.hidden = hasPerson;
    el.personControls.hidden = true;

    var style = globalStyle();
    el.textBoxWidthInput.value = style.textBoxWidth;
    el.textBoxWidthValue.textContent = Math.round(style.textBoxWidth) + ' px';
    el.textMarginTopInput.value = style.textMarginTop;
    el.textMarginTopValue.textContent = Math.round(style.textMarginTop) + ' px';
    el.titleDescriptionGapInput.value = style.titleDescriptionGap;
    el.titleDescriptionGapValue.textContent = Math.round(style.titleDescriptionGap) + ' px';
    el.titleFontSizeInput.value = getLayoutScopedGlobalValue('titleFontSize');
    el.titleFontSizeValue.textContent = Math.round(getLayoutScopedGlobalValue('titleFontSize')) + ' px';
    el.titleLineHeightInput.value = getLayoutScopedGlobalValue('titleLineHeight');
    el.titleLineHeightValue.textContent = Math.round(getLayoutScopedGlobalValue('titleLineHeight')) + ' px';
    el.descriptionFontSizeInput.value = getLayoutScopedGlobalValue('descriptionFontSize');
    el.descriptionFontSizeValue.textContent = Math.round(getLayoutScopedGlobalValue('descriptionFontSize')) + ' px';
    el.descriptionLineHeightInput.value = getLayoutScopedGlobalValue('descriptionLineHeight');
    el.descriptionLineHeightValue.textContent = Math.round(getLayoutScopedGlobalValue('descriptionLineHeight')) + ' px';
    el.titleOffsetXInput.value = style.titleOffsetX;
    el.titleOffsetXValue.textContent = Math.round(style.titleOffsetX) + ' px';
    el.titleOffsetYInput.value = style.titleOffsetY;
    el.titleOffsetYValue.textContent = Math.round(style.titleOffsetY) + ' px';
    el.descriptionOffsetXInput.value = style.descriptionOffsetX;
    el.descriptionOffsetXValue.textContent = Math.round(style.descriptionOffsetX) + ' px';
    el.descriptionOffsetYInput.value = style.descriptionOffsetY;
    el.descriptionOffsetYValue.textContent = Math.round(style.descriptionOffsetY) + ' px';
    el.titleColorInput.value = style.titleColor;
    el.descriptionColorInput.value = style.descriptionColor;
    el.textStrokeColorInput.value = style.textStrokeColor;
    el.textStrokeWidthInput.value = style.textStrokeWidth;
    el.textStrokeWidthValue.textContent = style.textStrokeWidth + ' px';
    el.lineColorInput.value = style.lineColor;
    el.lineWidthInput.value = style.lineWidth;
    el.lineWidthValue.textContent = style.lineWidth + ' px';
    el.anchorColorInput.value = style.anchorColor;
    el.anchorSizeInput.value = style.anchorSize;
    el.anchorSizeValue.textContent = style.anchorSize + ' px';
    el.circleStrokeColorInput.value = style.frameStrokeColor;
    el.circleStrokeWidthInput.value = style.frameStrokeWidth;
    el.circleStrokeWidthValue.textContent = style.frameStrokeWidth + ' px';

    var detail = selectedDetailAsset();
    var detailState = selectedDetailState();
    el.detailEmpty.hidden = Boolean(detail && detailState);
    el.detailControls.hidden = !detail || !detailState;
    if (detail && detailState) {
      el.detailTitleInput.value = detail.title;
      el.detailDescriptionInput.value = detail.description;
      el.detailShapeInput.value = detailState.shape;
      el.circleSizeControls.hidden = detailState.shape !== 'circle';
      el.roundedRectSizeControls.hidden = detailState.shape !== 'roundedRect';
      el.circleDiameterInput.value = detailState.diameter;
      el.circleDiameterValue.textContent = Math.round(detailState.diameter) + ' px';
      el.rectWidthInput.value = detailState.width;
      el.rectWidthValue.textContent = Math.round(detailState.width) + ' px';
      el.rectHeightInput.value = detailState.height;
      el.rectHeightValue.textContent = Math.round(detailState.height) + ' px';
      el.cornerRadiusInput.max = Math.floor(Math.min(detailState.width, detailState.height) / 2);
      el.cornerRadiusInput.value = Math.min(detailState.cornerRadius, Number(el.cornerRadiusInput.max));
      el.cornerRadiusValue.textContent = Math.round(detailState.cornerRadius) + ' px';
      el.cropScaleInput.value = Math.round(detailState.cropScale * 100);
      el.cropScaleValue.textContent = Math.round(detailState.cropScale * 100) + '%';
      el.layoutModeBtn.classList.toggle('active', state.editMode === 'layout');
      el.cropModeBtn.classList.toggle('active', state.editMode === 'crop');
      el.textModeBtn.classList.toggle('active', state.editMode === 'text');
      el.duplicateDetailBtn.disabled = state.assets.details.length >= (state.templateMode === 6 ? 6 : 4);
    }

    el.englishTitleInput.value = state.canvas.englishTitle;
    el.chineseTitleInput.value = state.canvas.chineseTitle;
    el.showTitleInput.checked = state.canvas.showTitle;
    el.backgroundColorInput.value = state.canvas.backgroundColor;

    [
      [el.textBoxWidthInput, el.textBoxWidthValue, ' px'], [el.textMarginTopInput, el.textMarginTopValue, ' px'],
      [el.titleDescriptionGapInput, el.titleDescriptionGapValue, ' px'], [el.titleFontSizeInput, el.titleFontSizeValue, ' px'],
      [el.titleLineHeightInput, el.titleLineHeightValue, ' px'], [el.descriptionFontSizeInput, el.descriptionFontSizeValue, ' px'],
      [el.descriptionLineHeightInput, el.descriptionLineHeightValue, ' px'], [el.titleOffsetXInput, el.titleOffsetXValue, ' px'],
      [el.titleOffsetYInput, el.titleOffsetYValue, ' px'], [el.descriptionOffsetXInput, el.descriptionOffsetXValue, ' px'],
      [el.descriptionOffsetYInput, el.descriptionOffsetYValue, ' px'], [el.textStrokeWidthInput, el.textStrokeWidthValue, ' px'],
      [el.lineWidthInput, el.lineWidthValue, ' px'], [el.anchorSizeInput, el.anchorSizeValue, ' px'],
      [el.circleStrokeWidthInput, el.circleStrokeWidthValue, ' px'], [el.circleDiameterInput, el.circleDiameterValue, ' px'],
      [el.rectWidthInput, el.rectWidthValue, ' px'], [el.rectHeightInput, el.rectHeightValue, ' px'],
      [el.cornerRadiusInput, el.cornerRadiusValue, ' px'], [el.cropScaleInput, el.cropScaleValue, '%']
    ].forEach(function (entry) { syncStepperControl(entry[0], entry[1], entry[2]); });

    if (detail) {
      el.selectionInfo.textContent = '已选择：' + detail.title + ' · ' + modeLabel(state.editMode);
    } else {
      el.selectionInfo.textContent = '未选择元素';
    }
  }

  function requestRender(mode) {
    if (mode !== 'text' && mode !== 'selection' && mode !== 'line') sceneCacheDirty = true;
    if (renderQueued) return;
    renderQueued = true;
    window.requestAnimationFrame(function () {
      renderQueued = false;
      drawCanvas(true);
    });
  }

  function renderBackground() {
    if (!el.backgroundCtx) return;
    var ctx = el.backgroundCtx;
    var size = currentSize();
    var scale = previewScale();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, el.personCanvas.width, el.personCanvas.height);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = state.canvas.backgroundColor;
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.imageSmoothingEnabled = false;
    var image = personImage();
    if (image) ctx.drawImage(image, 0, 0);
    ctx.restore();
  }

  function drawOverlayToContext(ctx, showHandles, scale, clearFirst, usePreviewImages) {
    var size = currentSize();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (clearFirst) ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = drag && usePreviewImages ? 'low' : 'high';
    if (state.canvas.showTitle) drawTitles(ctx, size);
    if (showHandles) drawEmptySlots(ctx);
    drawLines(ctx);
    drawDetails(ctx, usePreviewImages);
    if (showHandles) drawSelection(ctx);
    ctx.restore();
  }

  function renderSceneCache() {
    var scale = previewScale();
    if (sceneCacheCanvas.width !== el.designCanvas.width || sceneCacheCanvas.height !== el.designCanvas.height) {
      sceneCacheCanvas.width = el.designCanvas.width;
      sceneCacheCanvas.height = el.designCanvas.height;
      sceneCacheCtx = sceneCacheCanvas.getContext('2d', { alpha: true });
    }
    sceneCacheCtx.save();
    sceneCacheCtx.setTransform(1, 0, 0, 1, 0, 0);
    sceneCacheCtx.clearRect(0, 0, sceneCacheCanvas.width, sceneCacheCanvas.height);
    sceneCacheCtx.setTransform(scale, 0, 0, scale, 0, 0);
    sceneCacheCtx.imageSmoothingEnabled = true;
    sceneCacheCtx.imageSmoothingQuality = drag ? 'low' : 'medium';
    drawEmptySlots(sceneCacheCtx);
    drawDetailImages(sceneCacheCtx, true);
    sceneCacheCtx.restore();
    sceneCacheDirty = false;
  }

  function drawCanvas(showHandles) {
    if (sceneCacheDirty) renderSceneCache();
    var ctx = el.ctx;
    var scale = previewScale();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, el.designCanvas.width, el.designCanvas.height);
    ctx.drawImage(sceneCacheCanvas, 0, 0);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawLines(ctx);
    if (state.canvas.showTitle) drawTitles(ctx, currentSize());
    drawDetailTexts(ctx);
    if (showHandles) drawSelection(ctx);
    ctx.restore();
  }

  function drawEmptySlots(ctx) {
    var count = state.templateMode === 6 ? 6 : 4;
    if (state.assets.details.length >= count) return;
    var size = currentSize();
    var slots = A.buildSlots(state.activeLayout, count, size.width, size.height);
    ctx.save();
    ctx.strokeStyle = 'rgba(38,116,255,0.30)';
    ctx.fillStyle = 'rgba(38,116,255,0.06)';
    ctx.lineWidth = 3;
    ctx.setLineDash([14, 12]);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 34px "Microsoft YaHei", Arial, sans-serif';
    for (var index = state.assets.details.length; index < count; index += 1) {
      var slot = slots[index];
      ctx.beginPath();
      ctx.arc(slot.x, slot.y, state.activeLayout === 'portrait' ? 160 : 150, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(38,116,255,0.62)';
      ctx.fillText(String(index + 1).padStart(2, '0'), slot.x, slot.y);
      ctx.fillStyle = 'rgba(38,116,255,0.06)';
    }
    ctx.restore();
  }

  function drawTitles(ctx, size) {
    var baseY = state.activeLayout === 'portrait' ? 115 : 92;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0d0f14';
    ctx.font = '800 ' + (state.activeLayout === 'portrait' ? 62 : 60) + 'px Arial, "Microsoft YaHei", sans-serif';
    ctx.fillText(state.canvas.englishTitle, size.width / 2, baseY);
    ctx.font = '700 ' + (state.activeLayout === 'portrait' ? 38 : 36) + 'px "Microsoft YaHei", Arial, sans-serif';
    ctx.fillText(state.canvas.chineseTitle, size.width / 2, baseY + 78);
  }

  function drawLines(ctx) {
    var layout = currentLayout();
    var style = globalStyle();
    state.assets.details.forEach(function (asset) {
      if (!asset.visible) return;
      var item = layout.details[asset.id];
      if (!item) return;
      var anchor = getAnchorPoint(item);
      var start = detailBoundaryPoint(item, item.bendX, item.bendY);
      ctx.save();
      ctx.strokeStyle = style.lineColor;
      ctx.lineWidth = style.lineWidth;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(item.bendX, item.bendY);
      ctx.lineTo(anchor.x, anchor.y);
      ctx.stroke();
      ctx.fillStyle = style.anchorColor;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, style.lineWidth);
      ctx.beginPath();
      ctx.arc(anchor.x, anchor.y, style.anchorSize, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    });
  }

  function drawPerson(ctx) {
    var image = personImage();
    if (!image) return;
    ctx.drawImage(image, 0, 0);
  }

  function drawDetailImages(ctx, usePreviewImages) {
    var layout = currentLayout();
    state.assets.details.forEach(function (asset) {
      if (!asset.visible) return;
      var item = layout.details[asset.id];
      var image = usePreviewImages
        ? (previewCache.details.get(asset.id) || imageCache.details.get(asset.id))
        : imageCache.details.get(asset.id);
      if (!item || !image) return;
      drawDetailShape(ctx, image, item);
    });
  }

  function drawDetailTexts(ctx) {
    var layout = currentLayout();
    state.assets.details.forEach(function (asset, index) {
      if (!asset.visible) return;
      var item = layout.details[asset.id];
      if (!item) return;
      drawDetailText(ctx, asset, item, index);
    });
  }

  function drawDetails(ctx, usePreviewImages) {
    drawDetailImages(ctx, usePreviewImages);
    drawDetailTexts(ctx);
  }

  function drawDetailShape(ctx, image, item) {
    var frameWidth = shapeWidth(item);
    var frameHeight = shapeHeight(item);
    var sourceWidth = imagePixelWidth(image);
    var sourceHeight = imagePixelHeight(image);
    var cover = Math.max(frameWidth / sourceWidth, frameHeight / sourceHeight);
    var scale = cover * item.cropScale;
    var width = sourceWidth * scale;
    var height = sourceHeight * scale;
    var x = item.circleX - width / 2 + item.cropOffsetX;
    var y = item.circleY - height / 2 + item.cropOffsetY;

    ctx.save();
    addDetailShapePath(ctx, item, 0);
    ctx.clip();
    ctx.drawImage(image, x, y, width, height);
    ctx.restore();

    var style = globalStyle();
    if (style.frameStrokeWidth > 0) {
      ctx.save();
      addDetailShapePath(ctx, item, 0);
      ctx.strokeStyle = style.frameStrokeColor;
      ctx.lineWidth = style.frameStrokeWidth;
      ctx.stroke();
      ctx.restore();
    }
  }

  function detailTextMetrics(item) {
    var style = globalStyle();
    return {
      width: style.textBoxWidth,
      baseLeft: item.circleX < currentSize().width / 2
        ? Math.max(55, shapeLeft(item))
        : Math.min(currentSize().width - style.textBoxWidth - 55, shapeLeft(item)),
      baseTop: shapeTop(item) + shapeHeight(item) + style.textMarginTop,
      titleFontSize: getLayoutScopedGlobalValue('titleFontSize'),
      titleLineHeight: getLayoutScopedGlobalValue('titleLineHeight'),
      descriptionFontSize: getLayoutScopedGlobalValue('descriptionFontSize'),
      descriptionLineHeight: getLayoutScopedGlobalValue('descriptionLineHeight')
    };
  }

  function drawDetailText(ctx, asset, item, index) {
    var metrics = detailTextMetrics(item);
    var style = globalStyle();
    var titleX = metrics.baseLeft + style.titleOffsetX;
    var titleY = metrics.baseTop + style.titleOffsetY;
    var descriptionX = metrics.baseLeft + style.descriptionOffsetX;
    var descriptionY = metrics.baseTop + style.titleDescriptionGap + style.descriptionOffsetY;

    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = style.textStrokeColor;
    ctx.lineWidth = style.textStrokeWidth;
    ctx.fillStyle = style.titleColor;
    ctx.font = '700 ' + metrics.titleFontSize + 'px "Microsoft YaHei", Arial, sans-serif';
    var title = (index + 1) + '. ' + (asset.title || ('细节 ' + (index + 1)));
    wrapText(ctx, title, titleX, titleY, metrics.width, metrics.titleLineHeight, 2, style.textStrokeWidth);
    ctx.fillStyle = style.descriptionColor;
    ctx.font = '400 ' + metrics.descriptionFontSize + 'px "Microsoft YaHei", Arial, sans-serif';
    wrapText(ctx, asset.description || '', descriptionX, descriptionY, metrics.width, metrics.descriptionLineHeight, 3, style.textStrokeWidth);
    ctx.restore();
  }

  function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines, strokeWidth) {
    var chars = Array.from(String(text || ''));
    var line = '';
    var lines = [];
    chars.forEach(function (char) {
      var test = line + char;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = char;
      } else {
        line = test;
      }
    });
    if (line) lines.push(line);
    lines.slice(0, maxLines).forEach(function (value, index) {
      var finalText = value;
      if (index === maxLines - 1 && lines.length > maxLines) finalText = value.slice(0, Math.max(0, value.length - 1)) + '…';
      if (strokeWidth > 0) ctx.strokeText(finalText, x, y + index * lineHeight);
      ctx.fillText(finalText, x, y + index * lineHeight);
    });
  }

  function drawSelection(ctx) {
    if (state.selected.type === 'person') return;

    var item = selectedDetailState();
    if (!item) return;
    var anchor = getAnchorPoint(item);
    ctx.save();
    ctx.strokeStyle = '#2674ff';
    ctx.lineWidth = 4;
    ctx.setLineDash([12, 8]);
    addDetailShapePath(ctx, item, 9);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#2674ff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(item.bendX, item.bendY, 12, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();

    ctx.fillStyle = globalStyle().anchorColor;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(anchor.x, anchor.y, globalStyle().anchorSize, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();

    if (state.editMode === 'crop') {
      ctx.fillStyle = 'rgba(38,116,255,0.13)';
      addDetailShapePath(ctx, item, 0);
      ctx.fill();
      ctx.fillStyle = '#2674ff';
      ctx.font = '700 22px "Microsoft YaHei", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('拖动图片 · 滚轮缩放', item.circleX, item.circleY + 7);
    }
    if (state.editMode === 'text') {
      var metrics = detailTextMetrics(item);
      var style = globalStyle();
      var titleX = metrics.baseLeft + style.titleOffsetX;
      var titleY = metrics.baseTop + style.titleOffsetY;
      var descriptionX = metrics.baseLeft + style.descriptionOffsetX;
      var descriptionY = metrics.baseTop + style.titleDescriptionGap + style.descriptionOffsetY;
      ctx.strokeStyle = 'rgba(38,116,255,0.8)';
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 8]);
      ctx.strokeRect(titleX - 10, titleY - 8, metrics.width + 20, metrics.titleLineHeight * 2 + 16);
      ctx.strokeRect(descriptionX - 10, descriptionY - 8, metrics.width + 20, metrics.descriptionLineHeight * 3 + 16);
      ctx.setLineDash([]);
      ctx.fillStyle = '#2674ff';
      ctx.font = '700 22px "Microsoft YaHei", Arial, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('文字编辑：用右侧面板调整字号、边距、描边', Math.max(50, metrics.baseLeft), Math.max(50, titleY - 42));
    }
    ctx.restore();
  }

  function canvasPoint(event) {
    var rect = el.designCanvas.getBoundingClientRect();
    var size = currentSize();
    return {
      x: (event.clientX - rect.left) * (size.width / rect.width),
      y: (event.clientY - rect.top) * (size.height / rect.height)
    };
  }

  function onPointerDown(event) {
    if (event.button !== 0) return;
    var point = canvasPoint(event);
    var hit = hitTest(point.x, point.y);
    if (!hit) {
      state.selected = { type: 'none', id: null };
      updateDetailListSelection();
      updateInspector();
      requestRender('selection');
      return;
    }

    state.selected = { type: 'detail', id: hit.id };
    showInspector('detailPanel');
    if (hit.part === 'crop') {
      drag = { type: 'crop', id: hit.id, lastX: point.x, lastY: point.y, moved: false };
    } else if (hit.part === 'anchor') {
      drag = { type: 'anchor', id: hit.id, lastX: point.x, lastY: point.y, moved: false };
    } else if (hit.part === 'bend') {
      drag = { type: 'bend', id: hit.id, lastX: point.x, lastY: point.y, moved: false };
    } else {
      drag = null;
    }

    if (drag) el.designCanvas.setPointerCapture(event.pointerId);
    updateDetailListSelection();
    updateInspector();
    requestRender('selection');
  }

  function hitTest(x, y) {
    var layout = currentLayout();
    var selected = selectedDetailState();
    if (selected) {
      var anchor = getAnchorPoint(selected);
      if (G.pointInCircle(x, y, anchor.x, anchor.y, Math.max(24, globalStyle().anchorSize + 10))) {
        return { type: 'detail', id: state.selected.id, part: 'anchor' };
      }
      if (G.pointInCircle(x, y, selected.bendX, selected.bendY, 24)) {
        return { type: 'detail', id: state.selected.id, part: 'bend' };
      }
      if (pointInDetailShape(x, y, selected)) {
        return { type: 'detail', id: state.selected.id, part: state.editMode === 'crop' ? 'crop' : 'circle' };
      }
    }

    for (var i = state.assets.details.length - 1; i >= 0; i -= 1) {
      var asset = state.assets.details[i];
      if (!asset.visible) continue;
      var item = layout.details[asset.id];
      if (!item) continue;
      var itemAnchor = getAnchorPoint(item);
      if (G.pointInCircle(x, y, itemAnchor.x, itemAnchor.y, Math.max(24, globalStyle().anchorSize + 10))) {
        return { type: 'detail', id: asset.id, part: 'anchor' };
      }
      if (pointInDetailShape(x, y, item)) {
        return { type: 'detail', id: asset.id, part: 'circle' };
      }
    }

    return null;
  }

  function onPointerMove(event) {
    if (!drag) return;
    var point = canvasPoint(event);
    var dx = point.x - drag.lastX;
    var dy = point.y - drag.lastY;
    if (Math.abs(dx) + Math.abs(dy) > 0.5) drag.moved = true;

    var item = currentLayout().details[drag.id];
    if (!item) return;
    if (drag.type === 'anchor') {
      setAnchorPoint(item, point.x, point.y);
    } else if (drag.type === 'bend') {
      item.bendX = point.x;
      item.bendY = point.y;
    } else if (drag.type === 'crop') {
      item.cropOffsetX += dx;
      item.cropOffsetY += dy;
      syncDetailVisualStyle(drag.id, state.activeLayout);
    }

    drag.lastX = point.x;
    drag.lastY = point.y;
    requestRender(drag.type === 'crop' ? 'full' : 'line');
  }

  function onPointerUp(event) {
    if (!drag) return;
    var moved = drag.moved;
    drag = null;
    try { el.designCanvas.releasePointerCapture(event.pointerId); } catch (_) { /* no-op */ }
    if (moved) commitHistory();
    updateInspector();
  }

  function onCanvasWheel(event) {
    var item = selectedDetailState();
    if (!item || state.editMode !== 'crop') return;
    var point = canvasPoint(event);
    if (!pointInDetailShape(point.x, point.y, item)) return;
    event.preventDefault();
    var factor = event.deltaY < 0 ? 1.04 : 0.96;
    item.cropScale = G.clamp(item.cropScale * factor, 0.5, 4);
    syncSelectedDetailVisualStyle();
    el.cropScaleInput.value = Math.round(item.cropScale * 100);
    el.cropScaleValue.textContent = Math.round(item.cropScale * 100) + '%';
    requestRender();
  }

  function onCanvasDoubleClick(event) {
    var point = canvasPoint(event);
    var hit = hitTest(point.x, point.y);
    if (hit && hit.type === 'detail') {
      state.selected = { type: 'detail', id: hit.id };
      setEditMode('crop');
      showInspector('detailPanel');
      updateDetailListSelection();
      updateInspector();
      requestRender('selection');
    }
  }

  function historySnapshot() {
    return JSON.stringify({
      activeLayout: state.activeLayout,
      canvas: state.canvas,
      globalStyle: state.globalStyle,
      layouts: state.layouts,
      details: state.assets.details.map(function (item) {
        return { id: item.id, title: item.title, description: item.description, visible: item.visible };
      }),
      selected: state.selected,
      editMode: state.editMode
    });
  }

  function applyHistorySnapshot(serialized) {
    var snapshot = JSON.parse(serialized);
    state.activeLayout = snapshot.activeLayout;
    state.canvas = snapshot.canvas;
    state.globalStyle = snapshot.globalStyle || createGlobalStyle();
    state.layouts = snapshot.layouts;
    snapshot.details.forEach(function (meta) {
      var asset = state.assets.details.find(function (item) { return item.id === meta.id; });
      if (asset) Object.assign(asset, meta);
    });
    state.selected = snapshot.selected;
    state.editMode = snapshot.editMode;
    applyCanvasSize();
    refreshAll();
  }

  function clearHistory() {
    history = [historySnapshot()];
    future = [];
    updateToolbar();
  }

  function commitHistory() {
    var snapshot = historySnapshot();
    if (history[history.length - 1] === snapshot) return;
    history.push(snapshot);
    if (history.length > HISTORY_LIMIT) history.shift();
    future = [];
    updateToolbar();
  }

  function undo() {
    if (history.length <= 1) return;
    future.push(history.pop());
    applyHistorySnapshot(history[history.length - 1]);
    toast('已撤销');
  }

  function redo() {
    if (!future.length) return;
    var snapshot = future.pop();
    history.push(snapshot);
    applyHistorySnapshot(snapshot);
    toast('已重做');
  }

  function serializeProject() {
    return JSON.stringify(state, null, 2);
  }

  async function saveProject() {
    try {
      if (taskRootHandle && currentTaskId) {
        await saveCurrentTaskToFolder();
        toast('当前任务已保存到任务文件夹');
        return;
      }
      var payload = serializeProject();
      downloadBlob(new Blob([payload], { type: 'application/json;charset=utf-8' }), '服装细节设计_' + fileTimestamp() + '.json');
      toast('工程文件已下载保存');
    } catch (error) {
      reportError(error);
    }
  }

  async function openProject(event) {
    try {
      var file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      if (file.size > MAX_PROJECT_BYTES) throw new Error('工程文件不能超过 90MB');
      var loaded = migrateProject(JSON.parse(await file.text()));
      validateProject(loaded);
      await applyProjectState(loaded);
      toast(currentTaskId ? '工程已载入当前任务，点击保存写入任务文件夹' : '工程文件已打开');
    } catch (error) {
      reportError(error);
    }
  }

  function migrateProject(project) {
    if (!project || ![1, 2, 3, 4, 5, 6, 7, 8, 9, 10].includes(project.version)) {
      throw new Error('不支持的工程文件版本');
    }

    if (project.version === 1) {
      ['portrait', 'square'].forEach(function (layoutKey) {
        var details = project.layouts && project.layouts[layoutKey] ? project.layouts[layoutKey].details : null;
        if (!details) return;
        Object.values(details).forEach(function (item) {
          item.shape = 'circle';
          item.width = item.diameter;
          item.height = item.diameter;
          item.cornerRadius = 36;
          item.titleOffsetX = 0;
          item.titleOffsetY = 0;
          item.descriptionOffsetX = 0;
          item.descriptionOffsetY = 0;
          item.textStrokeColor = '#ffffff';
          item.textStrokeWidth = 0;
        });
      });
      project.version = 2;
    }

    if (project.version === 2) {
      project.textDefaults = {
        textBoxWidth: 470,
        textMarginTop: 38,
        titleDescriptionGap: 54,
        titleFontSizePortrait: 31,
        titleFontSizeSquare: 31,
        titleLineHeightPortrait: 42,
        titleLineHeightSquare: 42,
        descriptionFontSizePortrait: 24,
        descriptionFontSizeSquare: 24,
        descriptionLineHeightPortrait: 36,
        descriptionLineHeightSquare: 36,
        textStrokeColor: '#ffffff',
        textStrokeWidth: 0
      };
      project.version = 3;
    }

    if (project.version === 3) {
      var style = createGlobalStyle();
      var oldText = project.textDefaults || {};
      [
        'textBoxWidth', 'textMarginTop', 'titleDescriptionGap',
        'titleFontSizePortrait', 'titleFontSizeSquare',
        'titleLineHeightPortrait', 'titleLineHeightSquare',
        'descriptionFontSizePortrait', 'descriptionFontSizeSquare',
        'descriptionLineHeightPortrait', 'descriptionLineHeightSquare',
        'textStrokeColor', 'textStrokeWidth'
      ].forEach(function (field) {
        if (oldText[field] !== undefined) style[field] = oldText[field];
      });

      var firstItem = null;
      ['portrait', 'square'].some(function (layoutKey) {
        var details = project.layouts && project.layouts[layoutKey] ? project.layouts[layoutKey].details : null;
        if (!details) return false;
        firstItem = Object.values(details)[0] || null;
        return Boolean(firstItem);
      });
      if (firstItem) {
        if (firstItem.titleOffsetX !== undefined) style.titleOffsetX = firstItem.titleOffsetX;
        if (firstItem.titleOffsetY !== undefined) style.titleOffsetY = firstItem.titleOffsetY;
        if (firstItem.descriptionOffsetX !== undefined) style.descriptionOffsetX = firstItem.descriptionOffsetX;
        if (firstItem.descriptionOffsetY !== undefined) style.descriptionOffsetY = firstItem.descriptionOffsetY;
        if (firstItem.textStrokeColor) style.textStrokeColor = firstItem.textStrokeColor;
        if (Number.isFinite(firstItem.textStrokeWidth)) style.textStrokeWidth = firstItem.textStrokeWidth;
        if (firstItem.lineColor) style.lineColor = firstItem.lineColor;
        if (Number.isFinite(firstItem.lineWidth)) style.lineWidth = firstItem.lineWidth;
        if (firstItem.anchorColor) style.anchorColor = firstItem.anchorColor;
        if (Number.isFinite(firstItem.anchorSize)) style.anchorSize = firstItem.anchorSize;
        if (firstItem.circleStrokeColor) style.frameStrokeColor = firstItem.circleStrokeColor;
        if (Number.isFinite(firstItem.circleStrokeWidth)) style.frameStrokeWidth = firstItem.circleStrokeWidth;
      }
      project.globalStyle = style;
      delete project.textDefaults;
      project.version = 4;
    }

    if (project.version === 4) {
      project.assets = project.assets || {};
      project.assets.persons = {
        portrait: project.assets.person ? JSON.parse(JSON.stringify(project.assets.person)) : null,
        square: project.assets.person ? JSON.parse(JSON.stringify(project.assets.person)) : null
      };
      delete project.assets.person;
      project.version = 5;
    }
    if (project.version === 5) project.version = 6;
    if (project.version === 6) project.version = 7;
    if (project.version === 7) project.version = 8;
    if (project.version === 8) {
      project.templateMode = project.assets && project.assets.details && project.assets.details.length > 4 ? 6 : 4;
      ['portrait', 'square'].forEach(function (layoutKey) {
        if (project.layouts && project.layouts[layoutKey]) project.layouts[layoutKey].person = { x: 0, y: 0, scale: 1, locked: true };
      });
      project.version = 9;
    }
    if (project.version === 9) {
      normalizeSynchronizedStyles(project);
      project.version = 10;
    }

    if (!project.templateMode) project.templateMode = project.assets && project.assets.details && project.assets.details.length > 4 ? 6 : 4;
    if (!project.globalStyle) project.globalStyle = createGlobalStyle();
    normalizeSynchronizedStyles(project);
    if (!project.assets.persons) {
      project.assets.persons = { portrait: null, square: null };
    }
    return project;
  }

  function validateProject(project) {
    if (!project || project.version !== 10) throw new Error('不支持的工程文件版本');
    if (!project.assets || !project.assets.persons || !project.layouts || !project.canvas || !project.globalStyle) {
      throw new Error('工程文件缺少必要字段');
    }
    if (project.templateMode !== 4 && project.templateMode !== 6) throw new Error('工程文件中的固定布局模式无效');
    if (!Array.isArray(project.assets.details) || project.assets.details.length > project.templateMode) {
      throw new Error('工程文件中的细节数量无效');
    }

    var validateAsset = function (asset, label) {
      if (!asset) return;
      if (!ALLOWED_TYPES.includes(asset.type)) throw new Error(label + ' 图片类型不受支持');
      if (typeof asset.dataUrl !== 'string' || !asset.dataUrl.startsWith('data:' + asset.type + ';base64,')) {
        throw new Error(label + ' 图片数据无效');
      }
      if (!Number.isFinite(asset.width) || !Number.isFinite(asset.height) || asset.width <= 0 || asset.height <= 0) {
        throw new Error(label + ' 图片尺寸无效');
      }
    };
    validateAsset(project.assets.persons.portrait, '人物 3:4');
    validateAsset(project.assets.persons.square, '人物 1:1');
    if (project.assets.persons.portrait && (project.assets.persons.portrait.width !== 1800 || project.assets.persons.portrait.height !== 2400)) throw new Error('人物3:4必须为1800×2400');
    if (project.assets.persons.square && (project.assets.persons.square.width !== 2000 || project.assets.persons.square.height !== 2000)) throw new Error('人物1:1必须为2000×2000');
    project.assets.details.forEach(function (asset, index) { validateAsset(asset, '细节 ' + (index + 1)); });

    var style = project.globalStyle;
    var numericStyleFields = [
      'textBoxWidth', 'textMarginTop', 'titleDescriptionGap',
      'titleOffsetX', 'titleOffsetY', 'descriptionOffsetX', 'descriptionOffsetY',
      'titleFontSizePortrait', 'titleFontSizeSquare',
      'titleLineHeightPortrait', 'titleLineHeightSquare',
      'descriptionFontSizePortrait', 'descriptionFontSizeSquare',
      'descriptionLineHeightPortrait', 'descriptionLineHeightSquare',
      'textStrokeWidth', 'lineWidth', 'anchorSize', 'frameStrokeWidth'
    ];
    numericStyleFields.forEach(function (field) {
      if (!Number.isFinite(style[field])) throw new Error('统一样式字段无效：' + field);
    });
    if (style.textBoxWidth < 100 || style.textBoxWidth > 2000 ||
        style.textMarginTop < 0 || style.textMarginTop > 500 ||
        style.titleDescriptionGap < 10 || style.titleDescriptionGap > 500 ||
        style.textStrokeWidth < 0 || style.textStrokeWidth > 100 ||
        style.lineWidth < 1 || style.lineWidth > 100 ||
        style.anchorSize < 1 || style.anchorSize > 200 ||
        style.frameStrokeWidth < 0 || style.frameStrokeWidth > 100) {
      throw new Error('统一样式尺寸无效');
    }
    ['titleColor', 'descriptionColor', 'textStrokeColor', 'lineColor', 'anchorColor', 'frameStrokeColor'].forEach(function (field) {
      if (!/^#[0-9a-f]{6}$/i.test(style[field] || '')) throw new Error('统一样式颜色无效：' + field);
    });

    ['portrait', 'square'].forEach(function (key) {
      if (!project.layouts[key] || !project.layouts[key].person || !project.layouts[key].details) {
        throw new Error('工程文件缺少 ' + key + ' 布局');
      }
      project.assets.details.forEach(function (asset) {
        var item = project.layouts[key].details[asset.id];
        if (!item) throw new Error(key + ' 布局缺少细节数据');
        if (item.shape !== 'circle' && item.shape !== 'roundedRect') throw new Error('细节形状无效');
        [
          'circleX', 'circleY', 'diameter', 'width', 'height', 'cornerRadius',
          'cropScale', 'cropOffsetX', 'cropOffsetY', 'anchorRelX', 'anchorRelY',
          'anchorAbsX', 'anchorAbsY', 'bendX', 'bendY'
        ].forEach(function (field) {
          if (!Number.isFinite(item[field])) throw new Error('细节字段无效：' + field);
        });
        if (item.diameter < 50 || item.diameter > 5000 || item.width < 50 || item.width > 5000 ||
            item.height < 50 || item.height > 5000 || item.cropScale < 0.1 || item.cropScale > 20 ||
            item.cornerRadius < 0 || item.cornerRadius > Math.min(item.width, item.height) / 2) {
          throw new Error('细节尺寸无效');
        }
      });
    });
  }

  async function exportDetailImagesToTask() {
    if (taskBusy) return;
    try {
      var task = currentTask();
      if (!taskRootHandle || !task) throw new Error('请先选择或新建任务');
      if (!state.assets.details.length) throw new Error('当前没有可导出的细节图');
      setTaskBusy(true);
      await saveCurrentTaskToFolder();
      var files = await T.exportDetailImages(taskRootHandle, task, state.assets.details);
      toast('已直接输出 ' + files.length + ' 张图片到：' + task.folderName + '/细节图');
    } catch (error) {
      reportError(error);
    } finally {
      setTaskBusy(false);
    }
  }

  function exportImage(format) {
    try {
      var size = currentSize();
      var output = document.createElement('canvas');
      output.width = size.width;
      output.height = size.height;
      var outputCtx = output.getContext('2d', { alpha: false });
      outputCtx.fillStyle = state.canvas.backgroundColor;
      outputCtx.fillRect(0, 0, size.width, size.height);
      var person = personImage();
      if (person) outputCtx.drawImage(person, 0, 0);
      drawOverlayToContext(outputCtx, false, 1, false, false);
      var mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
      var quality = format === 'jpg' ? 0.96 : undefined;
      output.toBlob(function (blob) {
        if (!blob) {
          reportError(new Error('导出失败：浏览器未生成图片文件'));
          return;
        }
        var suffix = format === 'jpg' ? 'jpg' : 'png';
        downloadBlob(blob, '服装细节设计_' + size.width + 'x' + size.height + '_' + fileTimestamp() + '.' + suffix);
        toast('已导出 ' + size.width + '×' + size.height + ' ' + suffix.toUpperCase());
      }, mime, quality);
    } catch (error) {
      reportError(error);
    }
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function fileTimestamp() {
    var now = new Date();
    var pad = function (value) { return String(value).padStart(2, '0'); };
    return now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '_' + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds());
  }

  function toast(message, isError) {
    window.clearTimeout(toastTimer);
    el.toast.textContent = message;
    el.toast.classList.toggle('error', Boolean(isError));
    el.toast.classList.add('show');
    el.statusText.textContent = message;
    toastTimer = window.setTimeout(function () { el.toast.classList.remove('show'); }, 2400);
  }

  function reportError(error) {
    var message = error && error.message ? error.message : String(error);
    console.error(error);
    toast('错误：' + message, true);
    fetch('/client-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: message, stack: error && error.stack ? error.stack : '', time: new Date().toISOString() })
    }).catch(function () { /* local file mode has no server endpoint */ });
  }

  function init() {
    cacheElements();
    try {
      G.selfTest();
      C.selfTest();
      T.selfTest();
      A.selfTest();
    } catch (error) {
      reportError(error);
      return;
    }
    bindEvents();
    applyCanvasSize();
    clearHistory();
    refreshAll();
    window.setTimeout(fitCanvasToViewport, 80);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
