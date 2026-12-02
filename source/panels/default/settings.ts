export interface PanelOptions {
    row: number;
    column: number;
    cropTop: number;
    cropBottom: number;
    cropLeft: number;
    cropRight: number;
    edgePadding: number;
    powerOfTwo: boolean;
    playbackOrder: 'row' | 'column';
    playbackFps: number;
    overlapOpacity: number;
}

export const defaultPanelOptions: Readonly<PanelOptions> = {
    row: 1,
    column: 1,
    cropTop: 0,
    cropBottom: 0,
    cropLeft: 0,
    cropRight: 0,
    edgePadding: 0,
    powerOfTwo: true,
    playbackOrder: 'row',
    playbackFps: 12,
    overlapOpacity: 0.35,
};

export const panelOptionNames = Object.keys(defaultPanelOptions) as (keyof PanelOptions)[];
export const panelOptionsStoragePrefix = 'plist-split-image.options.v1:';

type OptionStorage = Pick<Storage, 'getItem' | 'setItem'>;
const integer = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value);
const positiveInteger = (value: unknown) => integer(value) && (value as number) > 0;
const valid: Record<keyof PanelOptions, (value: unknown) => boolean> = {
    row: positiveInteger,
    column: positiveInteger,
    cropTop: integer,
    cropBottom: integer,
    cropLeft: integer,
    cropRight: integer,
    edgePadding: value => integer(value) && (value as number) >= 0,
    powerOfTwo: value => typeof value === 'boolean',
    playbackOrder: value => value === 'row' || value === 'column',
    playbackFps: value => positiveInteger(value) && (value as number) <= 120,
    overlapOpacity: value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1,
};

/** Whitelist options only. Invalid/incomplete edits retain the last valid value. */
export function sanitizePanelOptions(value: unknown, fallback: Readonly<PanelOptions> = defaultPanelOptions): PanelOptions {
    const result = { ...fallback };
    if (!value || typeof value !== 'object' || Array.isArray(value)) { return result; }
    const input = value as Record<string, unknown>;
    for (const name of panelOptionNames) {
        if (Object.prototype.hasOwnProperty.call(input, name) && valid[name](input[name])) {
            Object.assign(result, { [name]: input[name] });
        }
    }
    return result;
}

/** Keep different projects' grid/margin preferences independent. Never key by an image path. */
export function panelOptionsStorageKey(projectPath: string): string {
    let project = projectPath.replace(/\\/g, '/').replace(/\/+$/, '');
    if (/^[a-z]:\//i.test(project)) { project = project.toLowerCase(); }
    return panelOptionsStoragePrefix + (project || 'default');
}

export function loadPanelOptions(storage: OptionStorage | undefined, projectPath: string): PanelOptions {
    try {
        const stored = JSON.parse(storage?.getItem(panelOptionsStorageKey(projectPath)) || 'null');
        if (stored?.version === 1) { return sanitizePanelOptions(stored.values); }
    } catch { /* A disabled store or a malformed record must not prevent the panel from opening. */ }
    return { ...defaultPanelOptions };
}

export function savePanelOptions(storage: OptionStorage | undefined, projectPath: string, value: PanelOptions): boolean {
    if (!storage) { return false; }
    try {
        storage.setItem(panelOptionsStorageKey(projectPath), JSON.stringify({ version: 1, values: sanitizePanelOptions(value) }));
        return true;
    } catch { return false; }
}
