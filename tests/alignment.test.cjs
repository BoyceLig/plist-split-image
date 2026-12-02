const { test } = require('node:test');
const assert = require('node:assert/strict');
const { computeAlignment, findContentBounds } = require('../dist/panels/default/slice-alignment');
const { computeSlices } = require('../dist/panels/default/slice-grid');
const { overviewSourcePoint } = require('../dist/panels/default/slice-preview');
const zero = {top: 0, bottom: 0, left: 0, right: 0};

test('all anchors coincide without forcing the union to be symmetric or clipping uneven cells', () => {
    const rects = computeSlices(107, 59, 2, 3, {top: -3, bottom: 1, left: -2, right: 0});
    const points = rects.map((rect, i) => ({x: i % 2 ? rect.width : 0, y: i % 3 ? 1 : rect.height}));
    const layout = computeAlignment(rects, points);
    assert.equal(layout.frames.length, 6);
    assert.equal(Math.log2(layout.frameWidth) % 1, 0);
    assert.equal(Math.log2(layout.frameHeight) % 1, 0);
    assert.equal(layout.textureWidth, layout.frameWidth * 3);
    assert.equal(layout.textureHeight, layout.frameHeight * 2);
    layout.frames.forEach((frame, i) => {
        assert.equal(frame.offsetX + points[i].x, layout.anchor.x);
        assert.equal(frame.offsetY + points[i].y, layout.anchor.y);
        assert.ok(frame.offsetX >= 0 && frame.offsetY >= 0);
        assert.ok(frame.offsetX + frame.source.width <= frame.width);
        assert.ok(frame.offsetY + frame.source.height <= frame.height);
        assert.equal(frame.x, frame.col * frame.width);
        assert.equal(frame.y, frame.row * frame.height);
    });
});

test('unrounded dimensions can be odd and do not add symmetric space around off-center anchors', () => {
    for (let width = 1; width < 35; width++) {
        for (const x of [0, Math.round(width / 2), width]) {
            const rects = computeSlices(width, 5, 1, 1, zero);
            const layout = computeAlignment(rects, [{x, y: 3}], false);
            const frame = layout.frames[0];
            assert.ok(Number.isInteger(frame.offsetX) && Number.isInteger(frame.offsetY));
            assert.equal(frame.width, width);
            assert.equal(frame.height, 5);
            assert.equal(frame.offsetX + x, layout.anchor.x);
            assert.equal(frame.offsetY + 3, layout.anchor.y);
            assert.equal(layout.anchor.x, x);
            assert.equal(layout.anchor.y, 3);
        }
    }
});

test('rebaking preserves the common off-center point without adding padding repeatedly', () => {
    const original = computeSlices(101, 27, 1, 6, zero);
    const layout = computeAlignment(original, original.map((rect, i) => ({x: i + 1, y: i + 4})));
    const baked = computeSlices(layout.gridWidth, layout.gridHeight, 1, 6, zero);
    const bounds = layout.frames.map(frame => ({x: frame.offsetX, y: frame.offsetY, width: frame.source.width, height: frame.source.height}));
    const again = computeAlignment(baked, baked.map(() => layout.anchor), true, 0, bounds);
    assert.equal(again.frameWidth, layout.frameWidth);
    assert.equal(again.frameHeight, layout.frameHeight);
    assert.equal(again.frames.length, 6);
    assert.equal(again.textureWidth, layout.textureWidth);
});

test('atlas has no trailing POT expansion even with non-POT row and column counts', () => {
    const rects = computeSlices(10240, 6144, 3, 5, zero);
    const layout = computeAlignment(rects, rects.map(() => ({x: 0, y: 0})));
    assert.equal(layout.gridWidth, 10240);
    assert.equal(layout.gridHeight, 6144);
    assert.equal(layout.textureWidth, layout.gridWidth);
    assert.equal(layout.textureHeight, layout.gridHeight);
    assert.throws(() => computeAlignment(rects, [{x: -1, y: 1}]), {key: 'error_point_bounds'});
    assert.throws(() => computeAlignment([{row: 0, col: 0, x: 0, y: 0, width: 20000, height: 10}], []), {key: 'error_canvas_size'});
});

test('visible union trims old transparent margins and applies exactly the requested four-sided padding', () => {
    const rects = computeSlices(200, 80, 1, 2, zero);
    const points = [{x: 40, y: 60}, {x: 55, y: 59}];
    const bounds = [{x: 30, y: 10, width: 30, height: 55}, {x: 40, y: 12, width: 28, height: 53}];
    const layout = computeAlignment(rects, points, false, 3, bounds);
    assert.equal(layout.contentWidth, 35);
    assert.equal(layout.contentHeight, 56);
    assert.equal(layout.frameWidth, 41);
    assert.equal(layout.frameHeight, 62);
    assert.deepEqual(layout.padding, {left: 3, right: 3, top: 3, bottom: 3});
    assert.deepEqual(layout.anchor, {x: 18, y: 53});
    assert.notEqual(layout.anchor.y, layout.frameHeight / 2);
    layout.frames.forEach((frame, i) => {
        assert.equal(frame.offsetX + points[i].x - bounds[i].x, layout.anchor.x);
        assert.equal(frame.offsetY + points[i].y - bounds[i].y, layout.anchor.y);
        assert.deepEqual(frame.source, {...rects[i], x: rects[i].x + bounds[i].x, y: bounds[i].y, width: bounds[i].width, height: bounds[i].height});
    });
    const baked = computeSlices(layout.gridWidth, layout.gridHeight, 1, 2, zero);
    const rebaked = computeAlignment(baked, baked.map(() => layout.anchor), false, 3,
        layout.frames.map(frame => ({x: frame.offsetX, y: frame.offsetY, width: frame.source.width, height: frame.source.height})));
    assert.equal(rebaked.frameWidth, layout.frameWidth);
    assert.equal(rebaked.frameHeight, layout.frameHeight);
});

test('POT chooses the nearest feasible size and can decrease padding without losing content', () => {
    const rect = [{row: 0, col: 0, x: 0, y: 0, width: 20, height: 30}];
    const bounds = [{x: 5, y: 10, width: 12, height: 15}];
    const exact = computeAlignment(rect, [{x: 10, y: 22}], false, 4, bounds);
    assert.deepEqual([exact.frameWidth, exact.frameHeight], [20, 23]);
    const pot = computeAlignment(rect, [{x: 10, y: 22}], true, 4, bounds);
    assert.deepEqual([pot.frameWidth, pot.frameHeight], [16, 16]);
    assert.deepEqual(pot.padding, {left: 2, right: 2, top: 0, bottom: 1});
    const larger = computeAlignment(rect, [{x: 10, y: 22}], true, 7, bounds);
    assert.deepEqual([larger.frameWidth, larger.frameHeight], [32, 32]);
    assert.throws(() => computeAlignment(rect, [], false, -1, bounds), {key: 'error_padding'});
    assert.throws(() => computeAlignment(rect, [], false, 0.5, bounds), {key: 'error_padding'});
});

test('alpha scan includes faint edge pixels, ignores invisible RGB, and keeps empty cells empty', () => {
    const pixels = new Uint8ClampedArray(12 * 6 * 4);
    const put = (x, y, alpha) => pixels.set([255, 128, 64, alpha], (y * 12 + x) * 4);
    put(0, 0, 0);
    put(1, 2, 1);
    put(2, 4, 255);
    put(8, 5, 0);
    const rects = computeSlices(12, 6, 1, 3, zero);
    const bounds = findContentBounds(12, 6, pixels, rects);
    assert.deepEqual(bounds, [{x: 1, y: 2, width: 2, height: 3}, null, null]);
    const layout = computeAlignment(rects, [{x: 2, y: 4}, {x: 3, y: 1}, {x: 0, y: 5}], false, 1, bounds);
    assert.deepEqual([layout.frameWidth, layout.frameHeight], [4, 5]);
    assert.equal(layout.frames[1].source.width, 0);
    assert.equal(layout.frames[2].source.height, 0);
    const expanded = [{row: 0, col: 0, x: -2, y: -3, width: 6, height: 9}];
    assert.deepEqual(findContentBounds(12, 6, pixels, expanded), [{x: 3, y: 5, width: 2, height: 3}]);
    const empty = computeAlignment(rects, [], false, 2, [null, null, null]);
    assert.deepEqual([empty.frameWidth, empty.frameHeight], [5, 5]);
});

test('click coordinates invert preview letterboxing and negative margins', () => {
    const layout = {width: 220, height: 90, offsetX: 20, offsetY: 10};
    const scale = Math.min(600 / layout.width, 300 / layout.height);
    const left = (600 - layout.width * scale) / 2;
    const top = (300 - layout.height * scale) / 2;
    const point = overviewSourcePoint(600, 300, layout, left + (32 + 20) * scale, top + (45 + 10) * scale);
    assert.ok(Math.abs(point.x - 32) < 1e-10);
    assert.ok(Math.abs(point.y - 45) < 1e-10);
});

test('six frames occupy exactly six columns in the aligned texture', () => {
    const rects = computeSlices(186, 45, 1, 6, zero);
    const layout = computeAlignment(rects, rects.map(() => ({x: 13, y: 32})), true);
    assert.equal(layout.frameWidth, 32);
    assert.equal(layout.frameHeight, 64);
    assert.equal(layout.textureWidth, 192);
    assert.equal(layout.textureHeight, 64);
    assert.equal(Math.max(...layout.frames.map(frame => frame.x + frame.width)), layout.textureWidth);
    assert.equal(Math.max(...layout.frames.map(frame => frame.y + frame.height)), layout.textureHeight);
});
