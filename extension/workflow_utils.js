(function (root) {
  'use strict';

  function normalizeJsonText(text) {
    if (typeof text !== 'string') throw new TypeError('内容必须是文本');
    var value = text.trim();
    if (!value) throw new Error('没有可解析的JSON内容');
    value = value.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    return value;
  }

  function normalizeId(value, index) {
    var match = String(value === undefined ? index + 1 : value).match(/\d+/);
    if (!match) throw new Error('编号必须为01–06');
    var number = Number(match[0]);
    if (!Number.isInteger(number) || number < 1 || number > 6) throw new Error('编号必须为01–06');
    return String(number).padStart(2, '0');
  }

  function normalizeItems(value, expectedCount) {
    var source = Array.isArray(value) ? value : value && value.items;
    if (!Array.isArray(source)) throw new Error('JSON必须包含items数组');
    var count = Number(expectedCount) || source.length;
    if (source.length !== count) throw new Error('文案数量应为' + count + '条，当前为' + source.length + '条');
    var map = new Map();
    source.forEach(function (item, index) {
      if (!item || typeof item !== 'object') throw new Error('第' + (index + 1) + '条不是对象');
      var id = normalizeId(item.id, index);
      var title = String(item.title || '').trim();
      var description = String(item.description || item.desc || '').trim();
      if (!title || !description) throw new Error('编号' + id + '缺少标题或描述');
      if (title.length > 40 || description.length > 120) throw new Error('编号' + id + '文案长度超限');
      if (map.has(id)) throw new Error('编号重复：' + id);
      map.set(id, { id: id, title: title, description: description });
    });
    var ordered = [];
    for (var i = 1; i <= count; i += 1) {
      var id = String(i).padStart(2, '0');
      if (!map.has(id)) throw new Error('缺少编号：' + id);
      ordered.push(map.get(id));
    }
    return ordered;
  }

  function parseItemsText(text, expectedCount) {
    var value = normalizeJsonText(text);
    var candidates = [];
    candidates.push(value);
    var objectStart = value.indexOf('{');
    var objectEnd = value.lastIndexOf('}');
    if (objectStart >= 0 && objectEnd > objectStart) candidates.push(value.slice(objectStart, objectEnd + 1));
    var arrayStart = value.indexOf('[');
    var arrayEnd = value.lastIndexOf(']');
    if (arrayStart >= 0 && arrayEnd > arrayStart) candidates.push(value.slice(arrayStart, arrayEnd + 1));
    var lastError = null;
    for (var i = 0; i < candidates.length; i += 1) {
      try {
        return normalizeItems(JSON.parse(candidates[i]), expectedCount);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error('未找到有效JSON');
  }

  function extractJsonCandidates(text) {
    var value = String(text || '');
    var results = [];
    for (var start = 0; start < value.length; start += 1) {
      if (value[start] !== '{' && value[start] !== '[') continue;
      var open = value[start];
      var close = open === '{' ? '}' : ']';
      var depth = 0;
      var inString = false;
      var escaped = false;
      for (var index = start; index < value.length; index += 1) {
        var char = value[index];
        if (inString) {
          if (escaped) escaped = false;
          else if (char === '\\') escaped = true;
          else if (char === '"') inString = false;
          continue;
        }
        if (char === '"') inString = true;
        else if (char === open) depth += 1;
        else if (char === close) {
          depth -= 1;
          if (depth === 0) {
            results.push(value.slice(start, index + 1));
            start = index;
            break;
          }
        }
      }
    }
    return results;
  }

  function findLastItemsJson(text, expectedCount) {
    var candidates = extractJsonCandidates(text);
    for (var index = candidates.length - 1; index >= 0; index -= 1) {
      try {
        return normalizeItems(JSON.parse(candidates[index]), expectedCount);
      } catch (_) {
        // Continue looking backward for the latest valid response.
      }
    }
    throw new Error('页面中没有找到符合编号规则的items JSON');
  }

  function dataUrlToBlob(dataUrl) {
    var parts = String(dataUrl || '').split(',');
    if (parts.length !== 2) throw new Error('分析图数据无效');
    var mimeMatch = parts[0].match(/^data:([^;]+);base64$/);
    if (!mimeMatch) throw new Error('分析图格式无效');
    var binary = atob(parts[1]);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mimeMatch[1] });
  }

  root.GddWorkflowUtils = {
    normalizeItems: normalizeItems,
    parseItemsText: parseItemsText,
    findLastItemsJson: findLastItemsJson,
    dataUrlToBlob: dataUrlToBlob
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
