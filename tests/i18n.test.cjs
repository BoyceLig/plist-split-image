const {test, afterEach} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const i18n = require('../dist/panels/default/i18n');
const en = require('../i18n/en');
const zh = require('../i18n/zh');
const root = path.join(__dirname, '..');
const placeholders = text => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]))].sort();
const interpolate = (text, values = {}) => text.replace(/\{(\w+)\}/g, (token, key) => Object.hasOwn(values, key) ? String(values[key]) : token);
afterEach(() => {delete global.Editor; i18n.setLanguagePreference('auto');});

test('Chinese and English dictionaries have identical keys and interpolation parameters', () => {
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
    for (const key of Object.keys(en)) {
        assert.equal(typeof en[key], 'string', key);
        assert.ok(en[key].length && zh[key].length, key);
        assert.deepEqual(placeholders(zh[key]), placeholders(en[key]), key);
        if (key !== 'language_zh') assert.doesNotMatch(en[key], /\p{Script=Han}/u, key);
    }
});

test('auto maps Simplified and Traditional Chinese to zh and all other languages to en', () => {
    for (const locale of ['zh', 'zh-CN', 'zh-SG', 'zh-TW', 'zh-HK', 'zh-MO', 'zh-Hans', 'zh-Hant-TW', 'ZH_tw']) {
        assert.equal(i18n.resolveLanguage(locale), 'zh', locale);
    }
    for (const locale of ['en', 'en-US', 'ja', 'ko', 'fr', 'de', 'es', '', 'zhang']) {
        assert.equal(i18n.resolveLanguage(locale), 'en', locale);
    }
});

test('manual language choices override the editor without changing its language', () => {
    let locale = 'zh';
    const calls = [];
    global.Editor = {I18n: {getLanguage: () => locale, t: (key, values) => {
        calls.push(key);
        return interpolate((locale === 'zh' ? zh : en)[key.replace('plist-split-image.', '')] || key, values);
    }, select: () => assert.fail('Panel language must not change the editor language')}};
    assert.equal(i18n.t('pick_points'), zh.pick_points);
    assert.deepEqual(calls, ['plist-split-image.pick_points']);
    i18n.setLanguagePreference('en');
    assert.equal(i18n.t('pick_points'), en.pick_points);
    assert.equal(calls.length, 1);
    locale = 'ja';
    i18n.setLanguagePreference('zh');
    assert.equal(i18n.t('pick_points'), zh.pick_points);
    i18n.setLanguagePreference('auto');
    assert.equal(i18n.t('pick_points'), en.pick_points);
    locale = 'zh-Hant';
    assert.equal(i18n.t('pick_points'), zh.pick_points);
    assert.equal(i18n.getLanguagePreference(), 'auto');
});

test('missing native keys use the same dictionaries and invalid saved choices return to auto', () => {
    global.Editor = {I18n: {getLanguage: () => 'zh', t: key => key}};
    assert.equal(i18n.t('canvas_hint'), zh.canvas_hint);
    global.Editor.I18n.t = key => 'i18n:' + key;
    assert.equal(i18n.t('canvas_hint'), zh.canvas_hint);
    i18n.setLanguagePreference('invalid');
    assert.equal(i18n.getLanguagePreference(), 'auto');
    delete global.Editor;
    assert.equal(i18n.t('canvas_hint'), en.canvas_hint);
});

test('translation preserves literal file paths and re-renders existing errors after language changes', () => {
    const file = 'I:\\图片\\{count} $&.png';
    const values = {file, width: 123, height: 456};
    assert.equal(i18n.t('image_status', values), interpolate(en.image_status, values));
    const error = new i18n.LocalizedError('error_point_bounds', {row: 2, column: 3});
    assert.match(i18n.errorMessage(error), /row 2, column 3/);
    i18n.setLanguagePreference('zh');
    assert.equal(i18n.errorMessage(error), '第 2 行第 3 列的重合点超出切片范围。');
    assert.equal(i18n.errorMessage(new Error(file)), file);
});

test('all UI translation keys exist in both dictionaries and runtime strings contain no hardcoded Chinese', () => {
    const template = fs.readFileSync(path.join(root, 'static/template/default/index.html'), 'utf8');
    assert.doesNotMatch(template, /\p{Script=Han}/u);
    for (const [, key] of template.matchAll(/data-i18n(?:-title|-aria-label)?="([^"]+)"/g)) {
        assert.ok(Object.hasOwn(en, key) && Object.hasOwn(zh, key), key);
    }
    const sourceDir = path.join(root, 'source/panels/default');
    for (const file of fs.readdirSync(sourceDir).filter(file => file.endsWith('.ts'))) {
        const source = ts.createSourceFile(file, fs.readFileSync(path.join(sourceDir, file), 'utf8'), ts.ScriptTarget.Latest, true);
        const check = node => {
            if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
                assert.doesNotMatch(node.text, /\p{Script=Han}/u, file + ': ' + node.text);
            }
            if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't') {
                const checkKey = arg => {
                    if (ts.isStringLiteral(arg)) assert.ok(Object.hasOwn(en, arg.text), file + ': ' + arg.text);
                    else if (ts.isConditionalExpression(arg)) {checkKey(arg.whenTrue); checkKey(arg.whenFalse);}
                };
                if (node.arguments[0]) checkKey(node.arguments[0]);
            }
            ts.forEachChild(node, check);
        };
        check(source);
    }
});
