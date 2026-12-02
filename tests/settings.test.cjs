const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {defaultPanelOptions, panelOptionNames, sanitizePanelOptions, panelOptionsStorageKey,
    loadPanelOptions, savePanelOptions} = require('../dist/panels/default/settings');
const selected = {row: 2, column: 3, cropTop: 1, cropBottom: -2, cropLeft: 3, cropRight: -4,
    edgePadding: 7, powerOfTwo: false, playbackOrder: 'column', playbackFps: 24, overlapOpacity: 0.65};
const memoryStorage = () => {
    const values = new Map();
    return {values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)};
};

test('every configurable input/select is saved, with language covered by its existing preference', () => {
    const html = fs.readFileSync(path.join(__dirname, '../static/template/default/index.html'), 'utf8');
    const controls = [...html.matchAll(/<(?:input|select)\b[^>]*\bid="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(controls.filter(id => id !== 'language').sort(), [...panelOptionNames].sort());
    for (const name of panelOptionNames) {
        const tag = [...html.matchAll(/<(?:input|select)\b[^>]*>/g)].map(match => match[0]).find(tag => tag.includes(`id="${name}"`));
        if (name === 'powerOfTwo') assert.equal(tag.includes('checked'), defaultPanelOptions[name]);
        else if (name === 'playbackOrder') assert.match(html, new RegExp(`<option value="${defaultPanelOptions[name]}" selected`));
        else assert.equal(Number(tag.match(/\bvalue="([^"]+)"/)[1]), defaultPanelOptions[name], name);
    }
});

test('all valid options round-trip through a compact versioned browser-storage record', () => {
    const storage = memoryStorage();
    assert.deepEqual(loadPanelOptions(storage, 'I:/project'), defaultPanelOptions);
    assert.equal(savePanelOptions(storage, 'I:/project', selected), true);
    assert.deepEqual(loadPanelOptions(storage, 'I:/project'), selected);
    const record = JSON.parse(storage.getItem(panelOptionsStorageKey('I:/project')));
    assert.deepEqual(record, {version: 1, values: selected});
    assert.ok(storage.getItem(panelOptionsStorageKey('I:/project')).length < 400);
});

test('projects are isolated and Windows path spelling does not split the same project', () => {
    const storage = memoryStorage();
    savePanelOptions(storage, 'I:\\CocosProject\\FoolishBird\\', selected);
    assert.deepEqual(loadPanelOptions(storage, 'i:/cocosproject/foolishbird'), selected);
    assert.deepEqual(loadPanelOptions(storage, 'I:/CocosProject/Other'), defaultPanelOptions);
    assert.notEqual(panelOptionsStorageKey('/Project'), panelOptionsStorageKey('/project'));
});

test('unfinished or invalid edits retain the last valid value rather than blanking saved options', () => {
    const edited = sanitizePanelOptions({row: 0, column: undefined, cropTop: NaN, cropBottom: 0.5,
        cropLeft: '', cropRight: Infinity, edgePadding: -1, powerOfTwo: 'false',
        playbackOrder: 'invalid', playbackFps: 121, overlapOpacity: 1.1}, selected);
    assert.deepEqual(edited, selected);
    assert.deepEqual(sanitizePanelOptions({row: 4, playbackFps: 37}, selected), {...selected, row: 4, playbackFps: 37});
    assert.deepEqual(sanitizePanelOptions({cropTop: -5, edgePadding: 0, powerOfTwo: false, overlapOpacity: 0}),
        {...defaultPanelOptions, cropTop: -5, edgePadding: 0, powerOfTwo: false, overlapOpacity: 0});
});

test('malformed/unsupported storage records and partial records recover field by field', () => {
    const storage = memoryStorage(), key = panelOptionsStorageKey('project');
    for (const raw of ['{', 'null', 'false', '[]', '123', '{"version":2,"values":{"row":5}}', '{"version":1,"values":[]}']) {
        storage.setItem(key, raw);
        assert.deepEqual(loadPanelOptions(storage, 'project'), defaultPanelOptions, raw);
    }
    storage.setItem(key, JSON.stringify({version:1, values:{row:3, playbackFps:25, cropTop:-4, edgePadding:-1, overlapOpacity:null}}));
    assert.deepEqual(loadPanelOptions(storage, 'project'), {...defaultPanelOptions, row:3, playbackFps:25, cropTop:-4});
});

test('source images, paths, alignment points and all unknown fields are excluded from saved values', () => {
    const storage = memoryStorage();
    savePanelOptions(storage, 'project', {...selected, imagePath:'secret.png', image:'data:image/png;base64,AAA',
        sourcePixels:[1,2,3], anchors:[{x:1,y:2}], customGrid:{columns:[20]}, overviewView:{zoom:2}});
    const raw = storage.getItem(panelOptionsStorageKey('project'));
    assert.deepEqual(JSON.parse(raw).values, selected);
    assert.doesNotMatch(raw, /secret|data:image|imagePath|sourcePixels|anchors|customGrid|overviewView/);
    assert.deepEqual(sanitizePanelOptions(Object.create({row:99})), defaultPanelOptions);
});

test('disabled storage and quota errors do not prevent using the panel', () => {
    const storage = {getItem(){throw Error('disabled');}, setItem(){throw Error('quota');}};
    assert.deepEqual(loadPanelOptions(storage, 'project'), defaultPanelOptions);
    assert.equal(savePanelOptions(storage, 'project', selected), false);
    assert.deepEqual(loadPanelOptions(undefined, 'project'), defaultPanelOptions);
    assert.equal(savePanelOptions(undefined, 'project', selected), false);
});
