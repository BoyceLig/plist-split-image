import type { SliceRect } from './slice-grid';

function escapeXml(value: string): string {
    return value.replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

/**
 * Round every coordinate to an integer before serializing.
 * Cocos Creator's image trim / thumbnail pipeline rejects floating-point
 * textureRect and spriteSize values with
 * "Expected integer for width/left but received ...". We are the authoring
 * tool, so we guarantee that every pixel-boundary coordinate written into
 * the plist is a whole integer.
 */
function i(value: number): number {
    return Math.round(value);
}

export function createPlist(name: string, texture: string, width: number, height: number, rects: readonly SliceRect[]): string {
    const escapedName = escapeXml(name);
    const escapedTexture = escapeXml(texture);
    const lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple Computer//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0">',
        '    <dict>',
        '        <key>frames</key>',
        '        <dict>',
    ];
    for (const rect of rects) {
        const x = i(rect.x);
        const y = i(rect.y);
        const w = i(rect.width);
        const h = i(rect.height);
        lines.push(
            `            <key>${escapedName}_${rect.row}_${rect.col}.png</key>`,
            '            <dict>',
            '                <key>aliases</key>',
            '                <array/>',
            '                <key>spriteOffset</key>',
            '                <string>{0,0}</string>',
            '                <key>textureRotated</key>',
            '                <false/>',
            '                <key>spriteSize</key>',
            `                <string>{${w},${h}}</string>`,
            '                <key>spriteSourceSize</key>',
            `                <string>{${w},${h}}</string>`,
            '                <key>textureRect</key>',
            `                <string>{{${x},${y}},{${w},${h}}}</string>`,
            '            </dict>',
        );
    }
    lines.push(
        '        </dict>',
        '        <key>metadata</key>',
        '        <dict>',
        '            <key>format</key>',
        '            <integer>3</integer>',
        '            <key>realTextureFileName</key>',
        `            <string>${escapedTexture}</string>`,
        '            <key>textureFileName</key>',
        `            <string>${escapedTexture}</string>`,
        '            <key>size</key>',
        `            <string>{${i(width)},${i(height)}}</string>`,
        '            <key>smartupdate</key>',
        '            <string>$TexturePacker:SmartUpdate$</string>',
        '        </dict>',
        '    </dict>',
        '</plist>',
    );
    return lines.join('\n');
}
