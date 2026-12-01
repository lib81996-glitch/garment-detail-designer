(function (root) {
  'use strict';

  function assertFiniteNumber(value, name) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError(name + ' must be a finite number');
    }
  }

  function clamp(value, min, max) {
    assertFiniteNumber(value, 'value');
    assertFiniteNumber(min, 'min');
    assertFiniteNumber(max, 'max');
    if (min > max) throw new RangeError('min must be <= max');
    return Math.min(max, Math.max(min, value));
  }

  function distance(ax, ay, bx, by) {
    [ax, ay, bx, by].forEach(function (value, index) {
      assertFiniteNumber(value, ['ax', 'ay', 'bx', 'by'][index]);
    });
    var dx = bx - ax;
    var dy = by - ay;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function circleBoundaryPoint(cx, cy, radius, targetX, targetY) {
    [cx, cy, radius, targetX, targetY].forEach(function (value, index) {
      assertFiniteNumber(value, ['cx', 'cy', 'radius', 'targetX', 'targetY'][index]);
    });
    if (radius <= 0) throw new RangeError('radius must be > 0');
    var dx = targetX - cx;
    var dy = targetY - cy;
    var length = Math.sqrt(dx * dx + dy * dy);
    if (length === 0) return { x: cx + radius, y: cy };
    return {
      x: cx + (dx / length) * radius,
      y: cy + (dy / length) * radius
    };
  }

  function pointInRoundedRect(x, y, cx, cy, width, height, radius) {
    [x, y, cx, cy, width, height, radius].forEach(function (value, index) {
      assertFiniteNumber(value, ['x', 'y', 'cx', 'cy', 'width', 'height', 'radius'][index]);
    });
    if (width <= 0 || height <= 0) throw new RangeError('width and height must be > 0');
    var halfWidth = width / 2;
    var halfHeight = height / 2;
    var r = clamp(radius, 0, Math.min(halfWidth, halfHeight));
    var dx = Math.abs(x - cx);
    var dy = Math.abs(y - cy);
    if (dx > halfWidth || dy > halfHeight) return false;
    if (r === 0 || dx <= halfWidth - r || dy <= halfHeight - r) return true;
    var cornerX = dx - (halfWidth - r);
    var cornerY = dy - (halfHeight - r);
    return cornerX * cornerX + cornerY * cornerY <= r * r;
  }

  function roundedRectBoundaryPoint(cx, cy, width, height, radius, targetX, targetY) {
    [cx, cy, width, height, radius, targetX, targetY].forEach(function (value, index) {
      assertFiniteNumber(value, ['cx', 'cy', 'width', 'height', 'radius', 'targetX', 'targetY'][index]);
    });
    if (width <= 0 || height <= 0) throw new RangeError('width and height must be > 0');
    var dx = targetX - cx;
    var dy = targetY - cy;
    var length = Math.sqrt(dx * dx + dy * dy);
    if (length === 0) return { x: cx + width / 2, y: cy };
    var ux = dx / length;
    var uy = dy / length;
    var low = 0;
    var high = Math.sqrt(width * width + height * height);
    for (var i = 0; i < 42; i += 1) {
      var middle = (low + high) / 2;
      var x = cx + ux * middle;
      var y = cy + uy * middle;
      if (pointInRoundedRect(x, y, cx, cy, width, height, radius)) low = middle;
      else high = middle;
    }
    return { x: cx + ux * low, y: cy + uy * low };
  }

  function pointToRelative(pointX, pointY, rect) {
    [pointX, pointY, rect.x, rect.y, rect.width, rect.height].forEach(function (value, index) {
      assertFiniteNumber(value, ['pointX', 'pointY', 'rect.x', 'rect.y', 'rect.width', 'rect.height'][index]);
    });
    if (rect.width <= 0 || rect.height <= 0) throw new RangeError('rect width and height must be > 0');
    return {
      x: (pointX - rect.x) / rect.width,
      y: (pointY - rect.y) / rect.height
    };
  }

  function relativeToPoint(relativeX, relativeY, rect) {
    [relativeX, relativeY, rect.x, rect.y, rect.width, rect.height].forEach(function (value, index) {
      assertFiniteNumber(value, ['relativeX', 'relativeY', 'rect.x', 'rect.y', 'rect.width', 'rect.height'][index]);
    });
    if (rect.width <= 0 || rect.height <= 0) throw new RangeError('rect width and height must be > 0');
    return {
      x: rect.x + relativeX * rect.width,
      y: rect.y + relativeY * rect.height
    };
  }

  function pointInCircle(x, y, cx, cy, radius) {
    return distance(x, y, cx, cy) <= radius;
  }

  function pointInRect(x, y, rect) {
    return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
  }

  function selfTest() {
    function near(actual, expected, epsilon, label) {
      if (Math.abs(actual - expected) > epsilon) {
        throw new Error(label + ': expected ' + expected + ', got ' + actual);
      }
    }

    var edge = circleBoundaryPoint(0, 0, 10, 20, 0);
    near(edge.x, 10, 0.000001, 'circle boundary x');
    near(edge.y, 0, 0.000001, 'circle boundary y');

    var roundedEdge = roundedRectBoundaryPoint(0, 0, 200, 100, 20, 500, 0);
    near(roundedEdge.x, 100, 0.0001, 'rounded rectangle boundary x');
    near(roundedEdge.y, 0, 0.0001, 'rounded rectangle boundary y');
    if (!pointInRoundedRect(90, 0, 0, 0, 200, 100, 20)) throw new Error('rounded rectangle inside point failed');
    if (pointInRoundedRect(99, 49, 0, 0, 200, 100, 20)) throw new Error('rounded rectangle corner rejection failed');

    var rect = { x: 100, y: 200, width: 400, height: 800 };
    var relative = pointToRelative(300, 600, rect);
    near(relative.x, 0.5, 0.000001, 'relative x');
    near(relative.y, 0.5, 0.000001, 'relative y');
    var point = relativeToPoint(relative.x, relative.y, rect);
    near(point.x, 300, 0.000001, 'round-trip x');
    near(point.y, 600, 0.000001, 'round-trip y');

    var threw = false;
    try { circleBoundaryPoint(0, 0, 0, 1, 1); } catch (error) { threw = true; }
    if (!threw) throw new Error('zero radius must throw');
    return true;
  }

  var api = {
    clamp: clamp,
    distance: distance,
    circleBoundaryPoint: circleBoundaryPoint,
    roundedRectBoundaryPoint: roundedRectBoundaryPoint,
    pointToRelative: pointToRelative,
    relativeToPoint: relativeToPoint,
    pointInCircle: pointInCircle,
    pointInRoundedRect: pointInRoundedRect,
    pointInRect: pointInRect,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.GarmentGeometry = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
