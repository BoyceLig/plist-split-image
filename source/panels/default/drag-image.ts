import { extname } from 'path';
import { LocalizedError } from './i18n';

export interface DragInfo {
    value?: string;
    type?: string;
    extends?: string[];
    additional?: DragInfo[];
}

const imageTypes = ['cc.ImageAsset', 'cc.Texture2D', 'cc.SpriteFrame'];

export function isImagePath(file: string): boolean {
    return ['.png', '.jpg', '.jpeg'].includes(extname(file).toLowerCase());
}

export async function resolveImagePath(
    info: DragInfo | null | undefined,
    queryPath: (value: string) => Promise<string | null>,
): Promise<string> {
    const entries = info ? [info, ...(info.additional || [])] : [];
    const entry = entries.find(item => item.value && (
        !item.type || imageTypes.includes(item.type) ||
        item.extends?.some(type => imageTypes.includes(type))
    ));
    if (!entry?.value) {
        throw new LocalizedError('error_image_type');
    }

    const values = [entry.value];
    if (entry.value.includes('@')) {
        values.push(entry.value.split('@')[0]);
    }
    for (const value of values) {
        const file = await queryPath(value);
        if (file && isImagePath(file)) {
            return file;
        }
    }
    throw new LocalizedError('error_image_source');
}
