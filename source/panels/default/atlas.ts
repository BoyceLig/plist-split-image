import type { SliceRect } from './slice-grid';

function escapeXml(value: string): string {
    return value.replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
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
            `                <string>{${rect.width},${rect.height}}</string>`,
            '                <key>spriteSourceSize</key>',
            `                <string>{${rect.width},${rect.height}}</string>`,
            '                <key>textureRect</key>',
            `                <string>{{${rect.x},${rect.y}},{${rect.width},${rect.height}}}</string>`,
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
        `            <string>{${width},${height}}</string>`,
        '            <key>smartupdate</key>',
        '            <string>$TexturePacker:SmartUpdate$</string>',
        '        </dict>',
        '    </dict>',
        '</plist>',
    );
    return lines.join('\n');
}
