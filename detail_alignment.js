(function (root) {
  'use strict';

  var RATIOS = {
    portrait: {
      4: [[0.18, 0.25, 'left'], [0.82, 0.25, 'right'], [0.18, 0.67, 'left'], [0.82, 0.67, 'right']],
      6: [[0.18, 0.20, 'left'], [0.82, 0.20, 'right'], [0.18, 0.47, 'left'], [0.82, 0.47, 'right'], [0.18, 0.74, 'left'], [0.82, 0.74, 'right']]
    },
    square: {
      4: [[0.17, 0.24, 'left'], [0.83, 0.24, 'right'], [0.17, 0.67, 'left'], [0.83, 0.67, 'right']],
      6: [[0.17, 0.19, 'left'], [0.83, 0.19, 'right'], [0.17, 0.48, 'left'], [0.83, 0.48, 'right'], [0.17, 0.77, 'left'], [0.83, 0.77, 'right']]
    }
  };

  function buildSlots(layoutKey, count, width, height) {
    if (layoutKey !== 'portrait' && layoutKey !== 'square') throw new Error('layoutKey must be portrait or square');
    if (count !== 4 && count !== 6) throw new Error('count must be 4 or 6');
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new Error('canvas size must be positive');
    }
    return RATIOS[layoutKey][count].map(function (slot) {
      return { x: Math.round(width * slot[0]), y: Math.round(height * slot[1]), side: slot[2] };
    });
  }

  function selfTest() {
    var four = buildSlots('portrait', 4, 1800, 2400);
    if (four.length !== 4 || four[0].x !== 324 || four[1].side !== 'right') throw new Error('four-detail alignment self-test failed');
    var six = buildSlots('square', 6, 2000, 2000);
    if (six.length !== 6 || six[5].y !== 1540) throw new Error('six-detail alignment self-test failed');
    var threw = false;
    try { buildSlots('portrait', 5, 1800, 2400); } catch (error) { threw = true; }
    if (!threw) throw new Error('invalid count must throw');
    return true;
  }

  var api = { buildSlots: buildSlots, selfTest: selfTest };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.GarmentDetailAlignment = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
