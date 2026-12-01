'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

// Optional hint only: npm resolves the declared dependencies itself.
// Use npm's JavaScript entry point to avoid Windows npm.cmd spawn failures.
function checkCreatorTypes() {
    const packageJSON = JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8'));
    const requirement = packageJSON.devDependencies?.['@cocos/creator-types'];
    const version = typeof requirement === 'string' && requirement.match(/\d+\.\d+\.\d+/)?.[0];
    const npmEntry = process.env.npm_execpath;
    if (!version || !npmEntry) return;

    const result = spawnSync(process.execPath, [
        npmEntry, 'view', `@cocos/creator-types@${version}`, 'version', '--json',
    ], {
        encoding: 'utf8', timeout: 10000, windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error || result.status !== 0 || !result.stdout?.trim()) {
        console.warn('[plist-split-image] Optional Creator type-version check unavailable; npm will resolve the declared dependencies.');
        return;
    }
    let published;
    try {
        published = JSON.parse(result.stdout);
    } catch {
        console.warn('[plist-split-image] Optional type-version response could not be read; continuing installation.');
        return;
    }
    const versions = Array.isArray(published) ? published : [published];
    if (!versions.includes(version)) {
        console.warn(`[plist-split-image] Creator types ${version} were not confirmed. If needed, use Developer -> Export Interface Definition in Creator.`);
    }
}

try {
    checkCreatorTypes();
} catch (error) {
    console.warn('[plist-split-image] Optional type-version check skipped:', error.message);
}
