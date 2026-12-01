const { test } = require('node:test');
const assert = require('node:assert/strict');
const { overviewTransform, overviewSourcePoint, zoomOverviewAt, panOverviewBy } = require('../dist/panels/default/slice-preview');
const { computeSlices, computeAtlasLayout, hitGridBoundary } = require('../dist/panels/default/slice-grid');
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const fit = {zoom: 1, offsetX: 0, offsetY: 0};
const layout = {width: 220, height: 90, offsetX: 20, offsetY: 10};

test('default zoom preserves the existing fitted preview and letterboxing', () => {
    const view = overviewTransform(600, 300, layout);
    close(view.scale, 600 / 220);
    close(view.x, 0);
    close(view.y, (300 - 90 * view.scale) / 2);
    assert.deepEqual(overviewTransform(600, 300, layout, fit), view);
});

test('cursor-anchored zoom preserves the same source pixel through margins and repeated zooming', () => {
    for (const [x,y] of [[12,20],[300,150],[575,260]]) {
        const initial = overviewSourcePoint(600,300,layout,x,y,fit);
        let view = fit;
        for (const factor of [1.25, 1.7, 0.5, 3, 0.75]) {
            view = zoomOverviewAt(600,300,layout,view,factor,x,y);
            const point = overviewSourcePoint(600,300,layout,x,y,view);
            close(point.x, initial.x);
            close(point.y, initial.y);
        }
    }
});

test('picked points and divider hit tolerance use the same zoom transform as rendering', () => {
    const rects = computeSlices(90,48,1,3,{top:0,bottom:0,left:-4,right:0},{columns:[18,55]});
    const atlas = computeAtlasLayout(90,48,rects);
    const view = zoomOverviewAt(900,300,atlas,fit,4,355,190);
    const transform = overviewTransform(900,300,atlas,view);
    for(const [x,y] of [[8,34],[35,36],[71,33]]) {
        const canvasX = transform.x + (x + atlas.offsetX) * transform.scale;
        const canvasY = transform.y + (y + atlas.offsetY) * transform.scale;
        const point = overviewSourcePoint(900,300,atlas,canvasX,canvasY,view);
        close(point.x,x); close(point.y,y);
    }
    const at = overviewSourcePoint(900,300,atlas,transform.x + (18+atlas.offsetX)*transform.scale+5,
        transform.y+(25+atlas.offsetY)*transform.scale,view);
    assert.deepEqual(hitGridBoundary(rects,at.x,at.y,6/transform.scale,6/transform.scale),{axis:'column',index:0});
    const outside = overviewSourcePoint(900,300,atlas,transform.x+(18+atlas.offsetX)*transform.scale+7,
        transform.y+(25+atlas.offsetY)*transform.scale,view);
    assert.equal(hitGridBoundary(rects,outside.x,outside.y,6/transform.scale,6/transform.scale),null);
});

test('zoom clamps at 10% and 3200%, ignores invalid deltas, and does not mutate previous state', () => {
    const before = {...fit};
    assert.equal(zoomOverviewAt(600,300,layout,before,1000,300,150).zoom,32);
    assert.equal(zoomOverviewAt(600,300,layout,before,0.00001,300,150).zoom,0.1);
    assert.equal(zoomOverviewAt(600,300,layout,before,NaN,300,150),before);
    assert.equal(zoomOverviewAt(600,300,layout,before,-1,300,150),before);
    assert.deepEqual(before,fit);
});

test('normalized view keeps image coordinates stable when the preview resizes proportionally', () => {
    const view = zoomOverviewAt(600,300,layout,fit,3.5,220,115);
    const before = overviewSourcePoint(600,300,layout,180,95,view);
    const after = overviewSourcePoint(1200,600,layout,360,190,view);
    close(before.x,after.x); close(before.y,after.y);
    let restored = view;
    restored = zoomOverviewAt(600,300,layout,restored,1/3.5,220,115);
    close(restored.zoom,1); close(restored.offsetX,0); close(restored.offsetY,0);
});

test('panning translates the preview exactly while preserving zoom and picked source coordinates', () => {
    for (const zoom of [0.1, 1, 3.5, 32]) {
        const view = {zoom, offsetX:0.12, offsetY:-0.08};
        const previous = {...view};
        const panned = panOverviewBy(600,300,view,90,-40);
        assert.equal(panned.zoom,zoom);
        const before = overviewTransform(600,300,layout,view);
        const after = overviewTransform(600,300,layout,panned);
        close(after.x-before.x,90); close(after.y-before.y,-40);
        const point = overviewSourcePoint(600,300,layout,260,180,view);
        const moved = overviewSourcePoint(600,300,layout,350,140,panned);
        close(moved.x,point.x); close(moved.y,point.y);
        assert.deepEqual(view,previous);
    }
});

test('CSS-sized pan deltas preserve normalized motion across canvas resolutions', () => {
    assert.deepEqual(panOverviewBy(300,150,fit,45,-20),panOverviewBy(600,300,fit,90,-40));
    const view = panOverviewBy(600,300,fit,90,-40);
    const before = overviewSourcePoint(600,300,layout,230,110,view);
    const resized = overviewSourcePoint(1200,600,layout,460,220,view);
    close(before.x,resized.x); close(before.y,resized.y);
});

test('panning ignores invalid dimensions and deltas instead of corrupting the view', () => {
    for (const args of [[0,300,1,2],[600,-1,1,2],[Infinity,300,1,2],[600,NaN,1,2],[600,300,NaN,2],[600,300,1,Infinity]]) {
        assert.equal(panOverviewBy(args[0],args[1],fit,args[2],args[3]),fit);
    }
});
