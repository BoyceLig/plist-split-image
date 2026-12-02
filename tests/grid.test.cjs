const { test } = require('node:test');
const assert = require('node:assert/strict');
const { computeSlices, gridLines, moveGridBoundary, hitGridBoundary, rebaseSlicePoints } = require('../dist/panels/default/slice-grid');
const zero = {top: 0, bottom: 0, left: 0, right: 0};

test('custom row and column boundaries tile the whole source without gaps or overlaps', () => {
    const rects = computeSlices(90, 48, 2, 3, zero, {columns: [18, 55], rows: [15]});
    assert.deepEqual(rects.map(rect => [rect.x, rect.y, rect.width, rect.height]), [
        [0,0,18,15], [18,0,37,15], [55,0,35,15],
        [0,15,18,33], [18,15,37,33], [55,15,35,33],
    ]);
    const coverage = new Uint8Array(90 * 48);
    for (const rect of rects) for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) coverage[y * 90 + x]++;
    assert.ok(coverage.every(value => value === 1));
    assert.deepEqual(gridLines(rects), {columns: [18,55], rows: [15]});
});

test('dragging clamps to neighbors and always keeps at least one pixel per cell', () => {
    const rects = computeSlices(90, 48, 2, 3, zero, {columns: [18,55], rows: [15]});
    assert.deepEqual(moveGridBoundary(rects, {axis: 'column', index: 0}, 1000).columns, [54,55]);
    assert.deepEqual(moveGridBoundary(rects, {axis: 'column', index: 1}, -1000).columns, [18,19]);
    assert.deepEqual(moveGridBoundary(rects, {axis: 'row', index: 0}, 200).rows, [47]);
    assert.deepEqual(moveGridBoundary(rects, {axis: 'column', index: 0}, 22.6).columns, [23,55]);
    assert.throws(() => moveGridBoundary(rects, {axis: 'row', index: 1}, 20), {key: 'error_divider'});
});

test('divider hit testing excludes fixed outer edges and respects display-scaled tolerance', () => {
    const rects = computeSlices(90, 48, 2, 3, zero, {columns: [18,55], rows: [15]});
    assert.deepEqual(hitGridBoundary(rects, 19, 25, 2, 2), {axis: 'column', index: 0});
    assert.deepEqual(hitGridBoundary(rects, 40, 14, 2, 2), {axis: 'row', index: 0});
    assert.equal(hitGridBoundary(rects, 22, 25, 2, 2), null);
    assert.equal(hitGridBoundary(rects, 0, 24, 2, 2), null);
    assert.equal(hitGridBoundary(rects, 90, 24, 2, 2), null);
    assert.equal(hitGridBoundary(rects, 18, 52, 2, 2), null);
});

test('moving boundaries preserves picked source-image locations and clears only excluded points', () => {
    const before = computeSlices(90, 48, 1, 3, zero);
    const after = computeSlices(90, 48, 1, 3, zero, {columns: [18,55]});
    const points = [{x: 8, y: 34}, {x: 5, y: 36}, {x: 11, y: 33}];
    const rebased = rebaseSlicePoints(before, after, points);
    assert.deepEqual(rebased, [{x:8,y:34},{x:17,y:36},{x:16,y:33}]);
    rebased.forEach((point, index) => assert.equal(after[index].x + point.x, before[index].x + points[index].x));
    const crossed = computeSlices(90, 48, 1, 3, zero, {columns: [5,55]});
    assert.deepEqual(rebaseSlicePoints(before, crossed, points), [undefined,{x:30,y:36},{x:16,y:33}]);
});

test('manual boundaries support negative crop margins and cannot cross or mismatch row count', () => {
    const crop = {top: -2, bottom: 1, left: -4, right: 2};
    const rects = computeSlices(30, 20, 2, 3, crop, {columns: [3,20], rows: [8]});
    assert.deepEqual(rects[0], {row:0,col:0,x:-4,y:-2,width:7,height:10});
    assert.deepEqual(rects.at(-1), {row:1,col:2,x:20,y:8,width:8,height:11});
    assert.throws(() => computeSlices(30,20,2,3,crop,{columns:[3,3]}), {key: 'error_divider_order'});
    assert.throws(() => computeSlices(30,20,2,3,crop,{columns:[3.5,20]}), {key: 'error_divider_order'});
    assert.throws(() => computeSlices(30,20,2,3,crop,{rows:[]}), {key: 'error_divider_count'});
    assert.deepEqual(computeSlices(90,48,1,3,zero).map(rect => rect.width), [30,30,30]);
});
