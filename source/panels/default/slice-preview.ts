import { sliceIntersection, gridLines } from './slice-grid';
import type { AtlasLayout, SliceRect, GridBoundary } from './slice-grid';
import type { FrameAnchor, RenderSlice } from './slice-alignment';

/** Translation is normalized to the fixed preview size, so resizing the panel preserves the view. */
import { t } from './i18n';

export interface OverviewView {
    zoom: number;
    offsetX: number;
    offsetY: number;
}

const fittedView: OverviewView = { zoom: 1, offsetX: 0, offsetY: 0 };

/** Move only the preview, using deltas in the same coordinate space as width and height. */
export function panOverviewBy(width: number, height: number, view: OverviewView,
    deltaX: number, deltaY: number): OverviewView {
    if (![width, height, deltaX, deltaY].every(Number.isFinite) || width <= 0 || height <= 0) { return view; }
    return { ...view, offsetX: view.offsetX + deltaX / width, offsetY: view.offsetY + deltaY / height };
}

export function overviewTransform(width: number, height: number, layout: AtlasLayout, view: OverviewView = fittedView) {
    const scale = Math.min(width / layout.width, height / layout.height) * view.zoom;
    return {
        scale,
        x: (width - layout.width * scale) / 2 + view.offsetX * width,
        y: (height - layout.height * scale) / 2 + view.offsetY * height,
    };
}

/** Change only the view, keeping the same image coordinate beneath the pointer. */
export function zoomOverviewAt(width: number, height: number, layout: AtlasLayout, view: OverviewView,
    factor: number, pointerX: number, pointerY: number): OverviewView {
    if (width <= 0 || height <= 0 || ![factor, pointerX, pointerY].every(Number.isFinite) || factor <= 0) { return view; }
    const zoom = Math.max(0.1, Math.min(32, view.zoom * factor));
    if (zoom === view.zoom) { return view; }
    const previous = overviewTransform(width, height, layout, view);
    const next = overviewTransform(width, height, layout, { zoom, offsetX: 0, offsetY: 0 });
    const ratio = next.scale / previous.scale;
    return {
        zoom,
        offsetX: (pointerX - (pointerX - previous.x) * ratio - next.x) / width,
        offsetY: (pointerY - (pointerY - previous.y) * ratio - next.y) / height,
    };
}

/** Uses the same letterboxing and transparent outer margins as drawOverview. */
export function overviewSourcePoint(width: number, height: number, layout: AtlasLayout, x: number, y: number,
    view: OverviewView = fittedView): FrameAnchor {
    const transform = overviewTransform(width, height, layout, view);
    return {
        x: (x - transform.x) / transform.scale - layout.offsetX,
        y: (y - transform.y) / transform.scale - layout.offsetY,
    };
}

/** Share the exact crop and translation between previews, individual PNGs, and the atlas. */
export function drawSlicePixels(context: CanvasRenderingContext2D, image: HTMLImageElement, frame: RenderSlice,
    left: number, top: number, scale = 1): void {
    const source = frame.source || frame;
    const intersection = sliceIntersection(source, image.naturalWidth, image.naturalHeight);
    if (intersection) {
        context.drawImage(image, intersection.sx, intersection.sy, intersection.width, intersection.height,
            left + ((frame.offsetX || 0) + intersection.dx) * scale,
            top + ((frame.offsetY || 0) + intersection.dy) * scale,
            intersection.width * scale, intersection.height * scale);
    }
}

function prepareCanvas(canvas: HTMLCanvasElement, area: HTMLElement): CanvasRenderingContext2D | null {
    const width = Math.floor(area.clientWidth);
    const height = Math.floor(area.clientHeight);
    canvas.width = Number.isFinite(width) && width > 0 ? width : 1;
    canvas.height = Number.isFinite(height) && height > 0 ? height : 1;
    const context = canvas.getContext('2d');
    if (context) {
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.globalAlpha = 1;
        context.imageSmoothingEnabled = false;
    }
    return width > 0 && height > 0 ? context : null;
}

function drawAlignmentGuide(context: CanvasRenderingContext2D, canvas: HTMLCanvasElement, frame: RenderSlice,
    scale: number, left: number, top: number): void {
    const point = frame.alignmentPoint;
    const x = point ? left + point.x * scale : canvas.width / 2;
    const y = point ? top + point.y * scale : canvas.height / 2;
    context.globalAlpha = 1;
    context.strokeStyle = '#80cfff';
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, canvas.height);
    context.moveTo(0, y);
    context.lineTo(canvas.width, y);
    context.stroke();
    if (point) {
        context.fillStyle = '#38bdf8';
        context.beginPath();
        context.arc(x, y, 3, 0, Math.PI * 2);
        context.fill();
    }
}

export function drawOverview(canvas: HTMLCanvasElement, area: HTMLElement, image: HTMLImageElement,
    rects: readonly SliceRect[], layout: AtlasLayout, anchors: readonly (FrameAnchor | undefined)[] = [], picking = false,
    activeBoundary: GridBoundary | null = null, view: OverviewView = fittedView): void {
    const context = prepareCanvas(canvas, area);
    if (!context || image.naturalWidth < 1 || image.naturalHeight < 1 || layout.width < 1 || layout.height < 1) {
        return;
    }
    const { scale, x, y } = overviewTransform(canvas.width, canvas.height, layout, view);
    context.drawImage(image, 0, 0, image.naturalWidth, image.naturalHeight,
        x + layout.offsetX * scale, y + layout.offsetY * scale,
        image.naturalWidth * scale, image.naturalHeight * scale);
    context.strokeStyle = '#ff5555';
    context.lineWidth = 1;
    const nextIndex = picking ? rects.findIndex((_, index) => !anchors[index]) : -1;
    for (let index = 0; index < rects.length; index++) {
        const rect = rects[index];
        context.strokeStyle = index === nextIndex ? '#ffd166' : '#ff5555';
        context.strokeRect(x + (rect.x + layout.offsetX) * scale, y + (rect.y + layout.offsetY) * scale,
            rect.width * scale, rect.height * scale);
        const anchor = anchors[index];
        if (anchor) {
            const px = x + (rect.x + anchor.x + layout.offsetX) * scale;
            const py = y + (rect.y + anchor.y + layout.offsetY) * scale;
            context.strokeStyle = '#072b49';
            context.fillStyle = '#38bdf8';
            context.lineWidth = 2;
            context.beginPath();
            context.arc(px, py, 4, 0, Math.PI * 2);
            context.fill();
            context.stroke();
            context.strokeStyle = '#7dd3fc';
            context.lineWidth = 1;
            context.beginPath();
            context.moveTo(px - 8, py);
            context.lineTo(px + 8, py);
            context.moveTo(px, py - 8);
            context.lineTo(px, py + 8);
            context.stroke();
        }
    }
    if (activeBoundary && rects.length) {
        const lines = gridLines(rects);
        const vertical = activeBoundary.axis === 'column';
        const coordinate = (vertical ? lines.columns : lines.rows)[activeBoundary.index];
        if (coordinate !== undefined) {
            const first = rects[0];
            const right = Math.max(...rects.map(rect => rect.x + rect.width));
            const bottom = Math.max(...rects.map(rect => rect.y + rect.height));
            context.strokeStyle = '#ffd166';
            context.lineWidth = 3;
            context.beginPath();
            context.moveTo(x + ((vertical ? coordinate : first.x) + layout.offsetX) * scale,
                y + ((vertical ? first.y : coordinate) + layout.offsetY) * scale);
            context.lineTo(x + ((vertical ? coordinate : right) + layout.offsetX) * scale,
                y + ((vertical ? bottom : coordinate) + layout.offsetY) * scale);
            context.stroke();
        }
    }
}

export function drawOverlap(canvas: HTMLCanvasElement, area: HTMLElement, image: HTMLImageElement,
    rects: readonly RenderSlice[], opacity: number): string {
    const context = prepareCanvas(canvas, area);
    if (rects.length === 0) {
        return t('overlap_no_slices');
    }
    let minWidth = Infinity;
    let minHeight = Infinity;
    let maxWidth = 0;
    let maxHeight = 0;
    for (const rect of rects) {
        minWidth = Math.min(minWidth, rect.width);
        minHeight = Math.min(minHeight, rect.height);
        maxWidth = Math.max(maxWidth, rect.width);
        maxHeight = Math.max(maxHeight, rect.height);
    }
    const widthInfo = minWidth === maxWidth ? String(maxWidth) : `${minWidth}–${maxWidth}`;
    const heightInfo = minHeight === maxHeight ? String(maxHeight) : `${minHeight}–${maxHeight}`;
    const info = t('overlap_info', { count: rects.length, width: widthInfo, height: heightInfo,
        alignment: t(rects[0].source ? 'alignment_picked' : 'alignment_centered') });
    if (!context || image.naturalWidth < 1 || image.naturalHeight < 1 || maxWidth < 1 || maxHeight < 1) {
        return info;
    }
    const scale = Math.min(canvas.width / maxWidth, canvas.height / maxHeight);
    context.globalAlpha = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 0.35;
    for (const rect of rects) {
        const x = (canvas.width - rect.width * scale) / 2;
        const y = (canvas.height - rect.height * scale) / 2;
        drawSlicePixels(context, image, rect, x, y, scale);
    }
    drawAlignmentGuide(context, canvas, rects[0], scale,
        (canvas.width - rects[0].width * scale) / 2, (canvas.height - rects[0].height * scale) / 2);
    return info;
}

export function drawFrame(canvas: HTMLCanvasElement, area: HTMLElement, image: HTMLImageElement,
    rects: readonly RenderSlice[], index: number): string {
    const context = prepareCanvas(canvas, area);
    const rect = rects[index];
    if (!rect) {
        return t('playback_empty');
    }
    const info = t('playback_info', { index: index + 1, total: rects.length, row: rect.row + 1,
        column: rect.col + 1, width: rect.width, height: rect.height });
    let maxWidth = 0;
    let maxHeight = 0;
    for (const frame of rects) {
        maxWidth = Math.max(maxWidth, frame.width);
        maxHeight = Math.max(maxHeight, frame.height);
    }
    if (!context || maxWidth < 1 || maxHeight < 1) {
        return info;
    }
    const scale = Math.min(canvas.width / maxWidth, canvas.height / maxHeight);
    const x = (canvas.width - rect.width * scale) / 2;
    const y = (canvas.height - rect.height * scale) / 2;
    drawSlicePixels(context, image, rect, x, y, scale);
    if (rect.alignmentPoint) {
        drawAlignmentGuide(context, canvas, rect, scale, x, y);
    }
    return info;
}
