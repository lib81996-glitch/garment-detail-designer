(function (root) {
  'use strict';

  var MAX_ITEMS = 6;
  var MAX_TITLE_LENGTH = 40;
  var MAX_DESCRIPTION_LENGTH = 120;

  function normalizeJsonText(text) {
    if (typeof text !== 'string') throw new TypeError('文案内容必须是文本');
    var value = text.trim();
    if (!value) throw new Error('请先粘贴 ChatGPT 返回的 JSON 文案');

    if (value.startsWith('```')) {
      value = value.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    }

    var objectStart = value.indexOf('{');
    var arrayStart = value.indexOf('[');
    var start = objectStart === -1 ? arrayStart : (arrayStart === -1 ? objectStart : Math.min(objectStart, arrayStart));
    var objectEnd = value.lastIndexOf('}');
    var arrayEnd = value.lastIndexOf(']');
    var end = Math.max(objectEnd, arrayEnd);
    if (start > 0 && end >= start) value = value.slice(start, end + 1);
    return value;
  }

  function normalizeId(value, fallbackIndex) {
    if (value === undefined || value === null || value === '') return String(fallbackIndex + 1).padStart(2, '0');
    var digits = String(value).match(/\d+/);
    if (!digits) throw new Error('文案编号必须为数字');
    var number = Number(digits[0]);
    if (!Number.isInteger(number) || number < 1 || number > MAX_ITEMS) throw new Error('文案编号必须为01–06');
    return String(number).padStart(2, '0');
  }

  function parsePayload(text) {
    var parsed;
    try {
      parsed = JSON.parse(normalizeJsonText(text));
    } catch (error) {
      throw new Error('JSON 格式错误：' + error.message);
    }

    var items = Array.isArray(parsed) ? parsed : parsed && parsed.items;
    if (!Array.isArray(items)) throw new Error('JSON 必须包含 items 数组');
    if (items.length < 1 || items.length > MAX_ITEMS) throw new Error('文案数量必须为 1–6 条');

    var normalized = items.map(function (item, index) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error('第 ' + (index + 1) + ' 条文案必须是对象');
      }
      var id = normalizeId(item.id, index);
      var title = typeof item.title === 'string' ? item.title.trim() : '';
      var description = typeof item.description === 'string'
        ? item.description.trim()
        : (typeof item.desc === 'string' ? item.desc.trim() : '');
      if (!title) throw new Error('编号 ' + id + ' 缺少 title');
      if (!description) throw new Error('编号 ' + id + ' 缺少 description');
      if (title.length > MAX_TITLE_LENGTH) throw new Error('编号 ' + id + ' 标题超过 ' + MAX_TITLE_LENGTH + ' 字');
      if (description.length > MAX_DESCRIPTION_LENGTH) throw new Error('编号 ' + id + ' 描述超过 ' + MAX_DESCRIPTION_LENGTH + ' 字');
      return { id: id, title: title, description: description };
    });

    var seen = new Set();
    normalized.forEach(function (item) {
      if (seen.has(item.id)) throw new Error('文案编号重复：' + item.id);
      seen.add(item.id);
    });
    return normalized;
  }

  function orderById(items, expectedCount) {
    if (!Array.isArray(items)) throw new TypeError('items 必须是数组');
    var count = Number(expectedCount) || items.length;
    if (items.length !== count) throw new Error('文案数量必须与细节图数量一致');
    var map = new Map(items.map(function (item) { return [normalizeId(item.id, 0), item]; }));
    var ordered = [];
    for (var index = 1; index <= count; index += 1) {
      var id = String(index).padStart(2, '0');
      if (!map.has(id)) throw new Error('缺少文案编号：' + id);
      ordered.push({ id: id, title: map.get(id).title, description: map.get(id).description });
    }
    return ordered;
  }

  function reorder(items, fromIndex, toIndex) {
    if (!Array.isArray(items)) throw new TypeError('items 必须是数组');
    if (!Number.isInteger(fromIndex) || !Number.isInteger(toIndex)) throw new TypeError('排序位置必须是整数');
    if (fromIndex < 0 || fromIndex >= items.length || toIndex < 0 || toIndex >= items.length) {
      throw new RangeError('排序位置超出范围');
    }
    var next = items.map(function (item, index) {
      return { id: normalizeId(item.id, index), title: item.title, description: item.description };
    });
    var moved = next.splice(fromIndex, 1)[0];
    next.splice(toIndex, 0, moved);
    return next;
  }

  function buildPrompt(detailCount) {
    var count = Number.isInteger(detailCount) && detailCount > 0 ? detailCount : 6;
    var range = '01至' + String(count).padStart(2, '0');
    return [
      '你是一名服装电商卖点文案编辑。请分析上传图片中编号' + range + '的服装细节。自动工作流会优先上传按01、02、03命名的原始细节图；文件名前缀编号就是返回JSON中的 id。超过20MB或格式不兼容时会使用兼容图。手动流程可能只上传编号拼图。',
      '',
      '请严格执行以下规则：',
      '1. 每个编号只分析对应图片或格子中实际可见的结构、材质或设计细节。',
      '2. 不得把装饰拉链写成口袋，不得虚构防水、保暖、透气、收纳、抗皱等无法从图片确认的功能。',
      '3. 标题控制在8–14个中文字符，描述控制在20–38个中文字符。',
      '4. 编号必须与图片中的01、02、03……完全一致。',
      '5. 输出条数必须与图片编号数量完全一致。',
      '6. 只输出下面结构的JSON，不要输出解释、Markdown代码框或其他文字：',
      '',
      '{',
      '  "items": [',
      '    {',
      '      "id": "01",',
      '      "title": "卖点标题",',
      '      "description": "卖点描述"',
      '    }',
      '  ]',
      '}',
      '',
      '输出前再次检查：编号是否连续、条数是否正确、title与description是否完整。'
    ].join('\n');
  }

  function selfTest() {
    var parsed = parsePayload('{"items":[{"id":"01","title":"领口按扣结构","description":"领口加入按扣细节，强化整体层次与利落造型。"}]}');
    if (parsed.length !== 1 || parsed[0].id !== '01') throw new Error('文案解析测试失败');

    var fenced = parsePayload('```json\n[{"id":2,"title":"前中顺滑拉链","description":"前中拉链开合顺畅，兼顾穿脱效率与日常实用性。"}]\n```');
    if (fenced[0].id !== '02') throw new Error('编号解析测试失败');

    var ordered = orderById([
      { id: '02', title: 'B', description: '描述内容B满足长度' },
      { id: '01', title: 'A', description: '描述内容A满足长度' }
    ], 2);
    if (ordered[0].id !== '01' || ordered[1].id !== '02') throw new Error('编号排序测试失败');

    var threw = false;
    try { parsePayload('{"items":[]}'); } catch (error) { threw = true; }
    if (!threw) throw new Error('空文案必须报错');
    return true;
  }

  var api = {
    normalizeJsonText: normalizeJsonText,
    parsePayload: parsePayload,
    orderById: orderById,
    reorder: reorder,
    buildPrompt: buildPrompt,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.GarmentCopyImport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
