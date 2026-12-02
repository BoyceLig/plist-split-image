import type { SliceRect } from './slice-grid';
import { LocalizedError } from './i18n';

/** Coordinates are integer pixel boundaries relative to the original cell. */
export interface FrameAnchor {
    x: number;
    y: number;
}

export interface RenderSlice extends SliceRect {
    source?: SliceRect;
    offsetX?: number;
    offsetY?: number;
    alignmentPoint?: FrameAnchor;
}

export interface ContentBounds {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface AlignmentLayout {
    frameWidth: number;
    frameHeight: number;
    gridWidth: number;
    gridHeight: number;
    textureWidth: number;
    textureHeight: number;
    contentWidth: number;
    contentHeight: number;
    anchor: FrameAnchor;
    padding: { left: number; right: number; top: number; bottom: number };
    frames: RenderSlice[];
}

export function nextPowerOfTwo(value: number): number {
    if (!Number.isFinite(value) || value <= 0) {
        throw new LocalizedError('error_finite_size');
    }
    return 2 ** Math.ceil(Math.log2(value));
}

export function validateCanvasSize(width: number, height: number): void {
    if (![width, height].every(value => Number.isSafeInteger(value) && value > 0 && value <= 16384) ||
        width * height > 64 * 1024 * 1024) {
        throw new LocalizedError('error_canvas_size');
    }
}

export function cellCenter(rect: SliceRect): FrameAnchor {
    return { x: Math.round(rect.width / 2), y: Math.round(rect.height / 2) };
}

/** Ignore RGB in fully transparent pixels, but retain every nonzero alpha, including antialiasing. */
export function findContentBounds(width: number, height: number, pixels: ArrayLike<number>,
    rects: readonly SliceRect[]): (ContentBounds | null)[] {
    if (pixels.length !== width * height * 4) {
        throw new LocalizedError('error_pixels');
    }
    return rects.map(rect => {
        const left = Math.max(0, rect.x);
        const top = Math.max(0, rect.y);
        const right = Math.min(width, rect.x + rect.width);
        const bottom = Math.min(height, rect.y + rect.height);
        let minX = right;
        let minY = bottom;
        let maxX = left - 1;
        let maxY = top - 1;
        for (let y = top; y < bottom; y++) {
            for (let x = left; x < right; x++) {
                if (pixels[(y * width + x) * 4 + 3] > 0) {
                    minX = Math.min(minX, x);
                    maxX = Math.max(maxX, x);
                    minY = Math.min(minY, y);
                    maxY = Math.max(maxY, y);
                }
            }
        }
        return maxX < minX || maxY < minY ? null : {
            x: minX - rect.x, y: minY - rect.y, width: maxX - minX + 1, height: maxY - minY + 1,
        };
    });
}

/** Choose the closest POT to the requested padding, reducing padding only when all content still fits. */
function paddedDimension(content: number, padding: number, powerOfTwo: boolean): number {
    const requested = content + padding * 2;
    if (!powerOfTwo) { return requested; }
    const upper = nextPowerOfTwo(requested);
    const lower = upper / 2;
    return lower >= content && requested - lower <= upper - requested ? lower : upper;
}

export function computeAlignment(rects: readonly SliceRect[], anchors: readonly (FrameAnchor | undefined)[],
    powerOfTwo = true, edgePadding = 0, bounds?: readonly (ContentBounds | null)[]): AlignmentLayout {
    if (!rects.length) {
        throw new LocalizedError('error_grid_required');
    }
    if (!Number.isSafeInteger(edgePadding) || edgePadding < 0) {
        throw new LocalizedError('error_padding');
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let rows = 0;
    let columns = 0;
    const points = rects.map((rect, index) => {
        const point = anchors[index] || cellCenter(rect);
        if (![point.x, point.y].every(Number.isInteger) || point.x < 0 || point.x > rect.width ||
            point.y < 0 || point.y > rect.height) {
            throw new LocalizedError('error_point_bounds', { row: rect.row + 1, column: rect.col + 1 });
        }
        const content = bounds ? bounds[index] : { x: 0, y: 0, width: rect.width, height: rect.height };
        if (content) {
            minX = Math.min(minX, content.x - point.x);
            minY = Math.min(minY, content.y - point.y);
            maxX = Math.max(maxX, content.x + content.width - point.x);
            maxY = Math.max(maxY, content.y + content.height - point.y);
        }
        rows = Math.max(rows, rect.row + 1);
        columns = Math.max(columns, rect.col + 1);
        return point;
    });
    if (!Number.isFinite(minX)) {
        minX = minY = 0;
        maxX = maxY = 1;
    }
    // Keep an explicitly chosen point reachable when it is outside the visible artwork.
    minX = Math.min(0, minX);
    minY = Math.min(0, minY);
    maxX = Math.max(0, maxX);
    maxY = Math.max(0, maxY);
    const contentWidth = Math.max(1, maxX - minX);
    const contentHeight = Math.max(1, maxY - minY);
    const frameWidth = paddedDimension(contentWidth, edgePadding, powerOfTwo);
    const frameHeight = paddedDimension(contentHeight, edgePadding, powerOfTwo);
    const padding = {
        left: Math.floor((frameWidth - contentWidth) / 2), right: Math.ceil((frameWidth - contentWidth) / 2),
        top: Math.floor((frameHeight - contentHeight) / 2), bottom: Math.ceil((frameHeight - contentHeight) / 2),
    };
    const anchor = { x: padding.left - minX, y: padding.top - minY };
    const gridWidth = columns * frameWidth;
    const gridHeight = rows * frameHeight;
    validateCanvasSize(gridWidth, gridHeight);
    // Only individual frames use POT sizing. The texture ends at the last cell, with no unused columns or rows.
    const textureWidth = gridWidth;
    const textureHeight = gridHeight;
    return {
        frameWidth, frameHeight, gridWidth, gridHeight, textureWidth, textureHeight, contentWidth, contentHeight, anchor, padding,
        frames: rects.map((rect, index) => {
            const content = bounds ? bounds[index] : { x: 0, y: 0, width: rect.width, height: rect.height };
            return {
                row: rect.row, col: rect.col,
                x: Math.round(rect.col * frameWidth), y: Math.round(rect.row * frameHeight),
                width: Math.round(frameWidth), height: Math.round(frameHeight),
                source: content ? {
                    row: rect.row, col: rect.col, x: rect.x + content.x, y: rect.y + content.y,
                    width: content.width, height: content.height,
                } : { ...rect, width: 0, height: 0 },
                offsetX: content ? anchor.x + content.x - points[index].x : 0,
                offsetY: content ? anchor.y + content.y - points[index].y : 0,
                alignmentPoint: anchor,
            };
        }),
    };
}
