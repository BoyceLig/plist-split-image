import { LocalizedError } from './i18n';

export interface CropMargin {
    top: number;
    bottom: number;
    left: number;
    right: number;
}

export interface SliceRect {
    row: number;
    col: number;
    x: number;
    y: number;
    width: number;
    height: number;
}

/** Interior divider coordinates in original-image pixels. Outer crop edges stay fixed. */
export interface GridLines {
    columns: number[];
    rows: number[];
}

export interface GridBoundary {
    axis: 'column' | 'row';
    index: number;
}

export interface SliceIntersection {
    sx: number;
    sy: number;
    width: number;
    height: number;
    dx: number;
    dy: number;
}

export interface AtlasLayout {
    width: number;
    height: number;
    offsetX: number;
    offsetY: number;
    rects: SliceRect[];
    expanded: boolean;
}

function validateImageSize(nativeWidth: number, nativeHeight: number): void {
    if (!Number.isInteger(nativeWidth) || nativeWidth < 1 || !Number.isInteger(nativeHeight) || nativeHeight < 1) {
        throw new LocalizedError('error_integer_size');
    }
}

export function effectiveRegion(nativeWidth: number, nativeHeight: number, crop: CropMargin) {
    validateImageSize(nativeWidth, nativeHeight);
    const { left, right, top, bottom } = crop;
    if (![left, right, top, bottom].every(Number.isInteger)) {
        throw new LocalizedError('error_integer_margins');
    }
    return {
        x: left,
        y: top,
        width: nativeWidth - left - right,
        height: nativeHeight - top - bottom,
    };
}

/**
 * 在有效区域内按行列均分，返回整数像素的切片矩形。
 * 相邻切片共享取整后的边界，保证无缝隙、无重叠，且总宽高等于有效区域。
 */
export function computeSlices(nativeWidth: number, nativeHeight: number, row: number, col: number, crop: CropMargin,
    lines: Partial<GridLines> = {}): SliceRect[] {
    if (!Number.isInteger(row) || row < 1 || !Number.isInteger(col) || col < 1) {
        throw new LocalizedError('error_integer_grid');
    }
    const region = effectiveRegion(nativeWidth, nativeHeight, crop);
    if (region.width < col || region.height < row) {
        throw new LocalizedError('error_crop_size');
    }
    const edges = (start: number, size: number, count: number, custom?: number[]) => {
        const interior = custom || Array.from({ length: count - 1 }, (_, index) => start + Math.round(size * (index + 1) / count));
        if (interior.length !== count - 1) {
            throw new LocalizedError('error_divider_count');
        }
        const values = [start, ...interior, start + size];
        if (values.some((value, index) => !Number.isInteger(value) || index > 0 && value <= values[index - 1])) {
            throw new LocalizedError('error_divider_order');
        }
        return values;
    };
    const xs = edges(region.x, region.width, col, lines.columns);
    const ys = edges(region.y, region.height, row, lines.rows);
    const rects: SliceRect[] = [];
    for (let i = 0; i < row; i++) {
        const y0 = ys[i];
        const y1 = ys[i + 1];
        for (let j = 0; j < col; j++) {
            const x0 = xs[j];
            const x1 = xs[j + 1];
            rects.push({ row: i, col: j, x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
        }
    }
    return rects;
}

export function gridLines(rects: readonly SliceRect[]): GridLines {
    return {
        columns: rects.filter(rect => rect.row === 0 && rect.col > 0).sort((a, b) => a.col - b.col).map(rect => rect.x),
        rows: rects.filter(rect => rect.col === 0 && rect.row > 0).sort((a, b) => a.row - b.row).map(rect => rect.y),
    };
}

export function moveGridBoundary(rects: readonly SliceRect[], boundary: GridBoundary, position: number): GridLines {
    const lines = gridLines(rects);
    const axis = boundary.axis === 'column' ? lines.columns : lines.rows;
    if (!Number.isInteger(boundary.index) || boundary.index < 0 || boundary.index >= axis.length || !Number.isFinite(position)) {
        throw new LocalizedError('error_divider');
    }
    const first = rects[0];
    const vertical = boundary.axis === 'column';
    const start = vertical ? first.x : first.y;
    const end = Math.max(...rects.map(rect => vertical ? rect.x + rect.width : rect.y + rect.height));
    const previous = boundary.index === 0 ? start : axis[boundary.index - 1];
    const next = boundary.index === axis.length - 1 ? end : axis[boundary.index + 1];
    axis[boundary.index] = Math.max(previous + 1, Math.min(next - 1, Math.round(position)));
    return lines;
}

/** Hit tolerance is supplied in image pixels so handles stay the same visual size at every zoom. */
export function hitGridBoundary(rects: readonly SliceRect[], x: number, y: number,
    toleranceX: number, toleranceY: number): GridBoundary | null {
    if (!rects.length) { return null; }
    const first = rects[0];
    const right = Math.max(...rects.map(rect => rect.x + rect.width));
    const bottom = Math.max(...rects.map(rect => rect.y + rect.height));
    if (x < first.x - toleranceX || x > right + toleranceX || y < first.y - toleranceY || y > bottom + toleranceY) {
        return null;
    }
    const lines = gridLines(rects);
    let selected: GridBoundary | null = null;
    let distance = 1;
    lines.columns.forEach((value, index) => {
        const normalized = Math.abs(x - value) / toleranceX;
        if (normalized <= distance) { distance = normalized; selected = { axis: 'column', index }; }
    });
    lines.rows.forEach((value, index) => {
        const normalized = Math.abs(y - value) / toleranceY;
        if (normalized < distance) { distance = normalized; selected = { axis: 'row', index }; }
    });
    return selected;
}

/** Keep picked features at the same image position when a divider changes the cell origin. */
export function rebaseSlicePoints<T extends { x: number; y: number }>(previous: readonly SliceRect[], next: readonly SliceRect[],
    points: readonly (T | undefined)[]): (T | undefined)[] {
    return next.map((rect, index) => {
        const old = previous[index];
        const point = points[index];
        if (!old || !point) { return undefined; }
        const x = old.x + point.x - rect.x;
        const y = old.y + point.y - rect.y;
        return x < 0 || y < 0 || x > rect.width || y > rect.height ? undefined : { ...point, x, y };
    });
}

export function sliceIntersection(rect: SliceRect, nativeWidth: number, nativeHeight: number): SliceIntersection | null {
    validateImageSize(nativeWidth, nativeHeight);
    const sx = Math.max(0, rect.x);
    const sy = Math.max(0, rect.y);
    const right = Math.min(nativeWidth, rect.x + rect.width);
    const bottom = Math.min(nativeHeight, rect.y + rect.height);
    if (right <= sx || bottom <= sy) {
        return null;
    }
    return {
        sx,
        sy,
        width: right - sx,
        height: bottom - sy,
        dx: sx - rect.x,
        dy: sy - rect.y,
    };
}

export function computeAtlasLayout(nativeWidth: number, nativeHeight: number, rects: readonly SliceRect[]): AtlasLayout {
    validateImageSize(nativeWidth, nativeHeight);
    let minX = 0;
    let minY = 0;
    let maxX = nativeWidth;
    let maxY = nativeHeight;
    for (const rect of rects) {
        minX = Math.min(minX, rect.x);
        minY = Math.min(minY, rect.y);
        maxX = Math.max(maxX, rect.x + rect.width);
        maxY = Math.max(maxY, rect.y + rect.height);
    }
    const width = maxX - minX;
    const height = maxY - minY;
    const offsetX = Math.max(0, -minX);
    const offsetY = Math.max(0, -minY);
    return {
        width,
        height,
        offsetX,
        offsetY,
        rects: rects.map(rect => ({ ...rect, x: rect.x + offsetX, y: rect.y + offsetY })),
        expanded: width !== nativeWidth || height !== nativeHeight,
    };
}
