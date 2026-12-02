import { readFile, readFileSync, writeFile } from 'fs-extra';
import { basename, dirname, extname, isAbsolute, join, relative } from 'path';
import { DragInfo, isImagePath, resolveImagePath } from './drag-image';
import { computeSlices, computeAtlasLayout, gridLines, moveGridBoundary, hitGridBoundary, rebaseSlicePoints,
    CropMargin, GridLines, GridBoundary, SliceRect } from './slice-grid';
import { createPlist } from './atlas';
import { drawOverview, drawOverlap, drawFrame, drawSlicePixels, overviewSourcePoint,
    overviewTransform, zoomOverviewAt, panOverviewBy, OverviewView } from './slice-preview';
import { FramePlayer, orderSlices } from './slice-playback';
import { computeAlignment, findContentBounds, validateCanvasSize, FrameAnchor, RenderSlice, ContentBounds } from './slice-alignment';
import { t, LocalizedError, errorMessage, translateElement, getLanguage, getLanguagePreference, setLanguagePreference, languageStorageKey } from './i18n';
import { panelOptionNames, loadPanelOptions, savePanelOptions, sanitizePanelOptions } from './settings';

const imageLoaders = new WeakMap<object, (info?: DragInfo | null, file?: File) => Promise<void>>();
const panelCleanups = new WeakMap<object, () => void>();
const panelCloseGuards = new WeakMap<object, () => boolean>();
const panelLanguageRefresh = new WeakMap<object, () => void>();

function currentDragInfo(): DragInfo | null {
    const area = (Editor.UI as typeof Editor.UI & { DragArea?: { currentDragInfo?: DragInfo } }).DragArea;
    return area?.currentDragInfo ? JSON.parse(JSON.stringify(area.currentDragInfo)) : null;
}
/**
 * @zh 如果希望兼容 3.3 之前的版本可以使用下方的代码
 * @en You can add the code below if you want compatibility with versions prior to 3.3
 */
// Editor.Panel.define = Editor.Panel.define || function(options: any) { return options }
module.exports = Editor.Panel.define({
    listeners: {
        show() { console.log('show'); panelLanguageRefresh.get(this)?.(); },
        hide() { console.log('hide'); },
    },
    template: readFileSync(join(__dirname, '../../../static/template/default/index.html'), 'utf-8'),
    style: readFileSync(join(__dirname, '../../../static/style/default/index.css'), 'utf-8'),
    $: {
        controls: '#controls',
        language: '#language',
        previewPanels: '#previewPanels',
        sliceBtn: '#sliceBtn',
        plistBtn: '#plistBtn',
        previewImg: '#previewImg',
        canvas: '#canvas',
        zoomValue: '#zoomValue',
        resetZoomBtn: '#resetZoomBtn',
        row: '#row',
        column: '#column',
        resetGridBtn: '#resetGridBtn',
        gridInfo: '#gridInfo',
        cropTop: '#cropTop',
        cropBottom: '#cropBottom',
        cropLeft: '#cropLeft',
        cropRight: '#cropRight',
        status: '#status',
        overlapArea: '#overlapArea',
        overlapCanvas: '#overlapCanvas',
        overlapInfo: '#overlapInfo',
        overlapOpacity: '#overlapOpacity',
        opacityValue: '#opacityValue',
        playbackArea: '#playbackArea',
        playbackCanvas: '#playbackCanvas',
        playbackInfo: '#playbackInfo',
        playbackFps: '#playbackFps',
        playbackOrder: '#playbackOrder',
        playBtn: '#playBtn',
        pickCenterBtn: '#pickCenterBtn',
        resetCenterBtn: '#resetCenterBtn',
        powerOfTwo: '#powerOfTwo',
        edgePadding: '#edgePadding',
        alignmentInfo: '#alignmentInfo',
    },
    methods: {
        async dropAsset(...args: any[]) {
            // 消息参数可能直接是 DragInfo，也可能带 event 前缀
            const loader = imageLoaders.get(this);
            if (!loader) {
                console.warn('dropAsset: panel loader not ready');
                return;
            }
            const info = args.find(arg => arg && typeof arg === 'object' && typeof arg.value === 'string') || currentDragInfo();
            await loader(info);
        },
    },
    ready() {
        let optionStorage: Storage | undefined;
        try { optionStorage = localStorage; } catch { /* The panel also works with browser storage disabled. */ }
        const optionsProject = Editor.Project.path;
        let savedOptions = loadPanelOptions(optionStorage, optionsProject);
        for (const name of panelOptionNames) {
            const control = this.$[name]! as HTMLInputElement | HTMLSelectElement;
            if (name === 'powerOfTwo') { (control as HTMLInputElement).checked = savedOptions.powerOfTwo; }
            else { control.value = String(savedOptions[name]); }
        }
        this.$.opacityValue!.textContent = `${Math.round(savedOptions.overlapOpacity * 100)}%`;
        const rememberOptions = () => {
            const values: Record<string, unknown> = {};
            for (const name of panelOptionNames) {
                const control = this.$[name]! as HTMLInputElement | HTMLSelectElement;
                values[name] = name === 'powerOfTwo' ? (control as HTMLInputElement).checked
                    : name === 'playbackOrder' ? control.value
                    : control.value.trim() === '' ? undefined : Number(control.value);
            }
            savedOptions = sanitizePanelOptions(values, savedOptions);
            savePanelOptions(optionStorage, optionsProject, savedOptions);
        };
        for (const name of panelOptionNames) {
            this.$[name]!.addEventListener('input', rememberOptions);
            this.$[name]!.addEventListener('change', rememberOptions);
        }
        try { setLanguagePreference(optionStorage?.getItem(languageStorageKey) || 'auto'); }
        catch { setLanguagePreference('auto'); }
        const languageSelect = this.$.language! as HTMLSelectElement;
        languageSelect.value = getLanguagePreference();
        let filePath = '';
        let fileName = '';
        let textureFileName = '';
        let imgNativeWidth = 0;
        let imgNativeHeight = 0;
        let imgElement: HTMLImageElement;
        let anchors: (FrameAnchor | undefined)[] = [];
        let alignmentEnabled = false;
        let picking = false;
        let continuousPicking = false;
        let selectedAnchor = -1;
        const anchorUndo: {
            anchors: (FrameAnchor | undefined)[];
            alignmentEnabled: boolean; picking: boolean; continuousPicking: boolean; selectedAnchor: number;
        }[] = [];
        const rememberAnchorEdit = () => {
            anchorUndo.push({
                anchors: anchors.map(point => point ? { ...point } : undefined),
                alignmentEnabled, picking, continuousPicking, selectedAnchor,
            });
            if (anchorUndo.length > 100) { anchorUndo.shift(); }
        };
        let gridSettingsKey = '';
        let customGrid: Partial<GridLines> = {};
        let selectedBoundary: GridBoundary | null = null;
        let hoveredBoundary: GridBoundary | null = null;
        let suppressGridClick = false;
        let gridDrawHandle: number | null = null;
        let dragging: {
            boundary: GridBoundary; pointerId: number; rects: SliceRect[];
            anchors: (FrameAnchor | undefined)[]; lines: Partial<GridLines>; picking: boolean;
        } | null = null;
        let sourcePixels: Uint8ClampedArray | null = null;
        let contentKey = '';
        let contentBounds: (ContentBounds | null)[] = [];
        let overviewView: OverviewView = { zoom: 1, offsetX: 0, offsetY: 0 };
        let panning: { pointerId: number; startX: number; startY: number; view: OverviewView } | null = null;
        const canvas = this.$.canvas! as HTMLCanvasElement;
        const overlapCanvas = this.$.overlapCanvas! as HTMLCanvasElement;
        const playbackCanvas = this.$.playbackCanvas! as HTMLCanvasElement;
        const exportCanvas = document.createElement('canvas');
        let loadId = 0;
        let loading = false;
        let exporting = false;
        let playbackRects: RenderSlice[] = [];
        let playbackError: unknown = null;
        const playButton = this.$.playBtn! as HTMLElement & { disabled: boolean };
        const updatePlayButton = () => {
            playButton.disabled = loading || playbackRects.length === 0 || !!playbackError;
            playButton.textContent = t(player.isPlaying ? 'pause' : 'play');
            playButton.setAttribute('aria-pressed', String(player.isPlaying));
        };
        const renderPlayback = () => {
            if (imgElement) {
                this.$.playbackInfo!.textContent = drawFrame(playbackCanvas, this.$.playbackArea!,
                    imgElement, playbackRects, player.index);
            } else {
                this.$.playbackInfo!.textContent = t('playback_empty');
            }
            if (playbackError) {
                this.$.playbackInfo!.textContent = errorMessage(playbackError);
            }
            this.$.playbackInfo!.setAttribute('data-error', String(!!playbackError));
            updatePlayButton();
        };
        const player = new FramePlayer(renderPlayback, {
            now: () => performance.now(),
            request: callback => requestAnimationFrame(callback),
            cancel: id => cancelAnimationFrame(id),
        });
        player.setFps(savedOptions.playbackFps);

        const readCrop = (): CropMargin => {
            const parse = (element?: HTMLInputElement) => {
                const value = Number(element?.value);
                return Number.isFinite(value) ? value : 0;
            };
            return {
                top: parse(this.$.cropTop as HTMLInputElement | undefined),
                bottom: parse(this.$.cropBottom as HTMLInputElement | undefined),
                left: parse(this.$.cropLeft as HTMLInputElement | undefined),
                right: parse(this.$.cropRight as HTMLInputElement | undefined),
            };
        };

        let statusMessage = () => t('status_empty');
        const refreshStatus = () => {
            const message = statusMessage();
            this.$.status!.textContent = message;
            this.$.status!.title = message;
        };
        const setStatus = (message: () => string, error = false) => {
            statusMessage = message;
            this.$.status!.setAttribute('data-error', String(error));
            refreshStatus();
        };
        const updateOverviewControls = () => {
            this.$.zoomValue!.textContent = `${Math.round(overviewView.zoom * 100)}%`;
            (this.$.resetZoomBtn! as HTMLElement & { disabled: boolean }).disabled = !imgElement || loading || exporting || !!dragging || !!panning ||
                overviewView.zoom === 1 && overviewView.offsetX === 0 && overviewView.offsetY === 0;
        };
        const updateExportButtons = () => {
            let valid = false;
            try {
                const rects = readSlices();
                valid = !alignmentEnabled || rects.every((_, index) => anchors[index]);
                if (valid && alignmentEnabled) {
                    readAlignment(rects);
                }
            } catch { valid = false; /* Invalid settings are explained by drawImage. */ }
            for (const key of ['sliceBtn', 'plistBtn'] as const) {
                (this.$[key]! as HTMLElement & { disabled: boolean }).disabled = loading || exporting || !!dragging || !!panning || !imgElement || !valid;
            }
            for (const key of ['row', 'column', 'cropTop', 'cropBottom', 'cropLeft', 'cropRight', 'powerOfTwo', 'edgePadding'] as const) {
                (this.$[key]! as HTMLInputElement).disabled = loading || exporting || !!dragging || !!panning;
            }
            languageSelect.disabled = loading || exporting || !!dragging || !!panning;
            (this.$.pickCenterBtn! as HTMLElement & { disabled: boolean }).disabled = loading || exporting || !!dragging || !!panning || !imgElement;
            (this.$.resetCenterBtn! as HTMLElement & { disabled: boolean }).disabled = loading || exporting || !!dragging || !!panning || !alignmentEnabled;
            (this.$.resetGridBtn! as HTMLElement & { disabled: boolean }).disabled = loading || exporting || !!dragging || !!panning || !imgElement ||
                (!customGrid.columns && !customGrid.rows);
            updateOverviewControls();
        };
        const refreshOutputs = async (directory: string) => {
            const assetPath = relative(join(Editor.Project.path, 'assets'), directory);
            if (isAbsolute(assetPath) || assetPath === '..' || assetPath.startsWith('../') || assetPath.startsWith('..\\')) {
                return false;
            }
            const url = `db://assets${assetPath ? `/${assetPath.replace(/\\/g, '/')}` : ''}`;
            const refreshed = await Editor.Message.request('asset-db', 'refresh-asset', url);
            if (!refreshed) {
                throw new LocalizedError('error_refresh');
            }
            return true;
        };
        panelCloseGuards.set(this, () => {
            if (exporting) {
                setStatus(() => t('export_close_wait'));
            }
            return !exporting;
        });

        const readSlices = () => {
            const rows = Number((this.$.row! as HTMLInputElement).value);
            const columns = Number((this.$.column! as HTMLInputElement).value);
            const crop = readCrop();
            const key = JSON.stringify([imgNativeWidth, imgNativeHeight, rows, columns, crop]);
            const sameSettings = key === gridSettingsKey;
            const rects = computeSlices(imgNativeWidth, imgNativeHeight, rows, columns, crop, sameSettings ? customGrid : {});
            if (!sameSettings) {
                if (gridSettingsKey) {
                    anchorUndo.length = 0;
                    anchors = [];
                    selectedAnchor = -1;
                    picking = alignmentEnabled;
                    continuousPicking = false;
                }
                customGrid = {};
                selectedBoundary = hoveredBoundary = null;
                gridSettingsKey = key;
            }
            return rects;
        };

        const imageStatus = () => t('image_status', { file: textureFileName, width: imgNativeWidth, height: imgNativeHeight });

        const readAlignment = (rects: RenderSlice[]) => {
            if (!alignmentEnabled) { return null; }
            if (!sourcePixels) {
                validateCanvasSize(imgNativeWidth, imgNativeHeight);
                const analysisCanvas = document.createElement('canvas');
                analysisCanvas.width = imgNativeWidth;
                analysisCanvas.height = imgNativeHeight;
                const context = analysisCanvas.getContext('2d', { willReadFrequently: true });
                if (!context) { throw new LocalizedError('error_pixels'); }
                context.drawImage(imgElement, 0, 0);
                sourcePixels = context.getImageData(0, 0, imgNativeWidth, imgNativeHeight).data;
                analysisCanvas.width = analysisCanvas.height = 1;
            }
            const key = JSON.stringify(rects);
            if (contentKey !== key) {
                contentBounds = findContentBounds(imgNativeWidth, imgNativeHeight, sourcePixels, rects);
                contentKey = key;
            }
            return computeAlignment(rects, anchors, (this.$.powerOfTwo! as HTMLInputElement).checked,
                Number((this.$.edgePadding! as HTMLInputElement).value), contentBounds);
        };

        const updateAlignmentInfo = (rects: RenderSlice[], layout = readAlignment(rects)) => {
            const count = rects.filter((_, index) => anchors[index]).length;
            this.$.pickCenterBtn!.textContent = t(picking ? 'finish_picking' : alignmentEnabled ? 'adjust_points' : 'pick_points');
            this.$.pickCenterBtn!.setAttribute('aria-pressed', String(picking));
            this.$.previewImg!.setAttribute('data-picking', String(picking));
            const next = rects.find((_, index) => !anchors[index]);
            const selected = rects[selectedAnchor];
            const point = anchors[selectedAnchor];
            const selection = selected && point ? t('alignment_selected', { row: selected.row + 1, column: selected.col + 1,
                x: point.x, y: point.y }) : '';
            const completed = t(picking && continuousPicking ? 'alignment_continuous' : 'alignment_complete');
            this.$.alignmentInfo!.textContent = layout
                ? t('alignment_info', { count, total: rects.length,
                    progress: next ? t('alignment_next', { row: next.row + 1, column: next.col + 1 }) : completed,
                    contentWidth: layout.contentWidth, contentHeight: layout.contentHeight,
                    frameWidth: layout.frameWidth, frameHeight: layout.frameHeight, ...layout.padding,
                    x: layout.anchor.x, y: layout.anchor.y, textureWidth: layout.textureWidth, textureHeight: layout.textureHeight, selection })
                : t('alignment_help_detailed');
            this.$.alignmentInfo!.setAttribute('data-error', 'false');
        };

        const updateGridInfo = (rects: SliceRect[]) => {
            const widths = rects.filter(rect => rect.row === 0).map(rect => rect.width);
            const heights = rects.filter(rect => rect.col === 0).map(rect => rect.height);
            const summarize = (values: number[]) => values.slice(0, 12).join(' / ') + (values.length > 12 ? ' / …' : '');
            const active = dragging?.boundary || hoveredBoundary || selectedBoundary;
            const coordinate = active ? (active.axis === 'column' ? gridLines(rects).columns : gridLines(rects).rows)[active.index] : undefined;
            this.$.gridInfo!.textContent = t('grid_info', { widths: summarize(widths), heights: summarize(heights),
                detail: active && coordinate !== undefined
                    ? t(active.axis === 'column' ? 'grid_column' : 'grid_row', { index: active.index + 1, coordinate })
                    : t('grid_drag') });
            canvas.setAttribute('data-grid-axis', (dragging?.boundary || hoveredBoundary)?.axis || '');
        };

        const drawImage = (updateStatus = false, resetPlayback = false) => {
            if (!imgElement) {
                return;
            }
            try {
                const rects = readSlices();
                const layout = computeAtlasLayout(imgNativeWidth, imgNativeHeight, rects);
                const alignment = readAlignment(rects);
                const frames = alignment?.frames || rects;
                drawOverview(canvas, this.$.previewImg!, imgElement, rects, layout, alignmentEnabled ? anchors : [], picking,
                    dragging?.boundary || hoveredBoundary || selectedBoundary, overviewView);
                updateGridInfo(rects);
                const opacity = Number((this.$.overlapOpacity! as HTMLInputElement).value);
                this.$.opacityValue!.textContent = `${Math.round(opacity * 100)}%`;
                this.$.overlapInfo!.textContent = drawOverlap(overlapCanvas, this.$.overlapArea!, imgElement, frames, opacity);
                playbackRects = orderSlices(frames,
                    (this.$.playbackOrder! as HTMLSelectElement).value === 'column' ? 'column' : 'row');
                if (resetPlayback) {
                    player.setFrames(playbackRects.length);
                } else {
                    renderPlayback();
                }
                updateAlignmentInfo(rects, alignment);
                updateExportButtons();
                if (updateStatus) {
                    setStatus(() => imageStatus() + (layout.expanded ? t('expanded_image', { width: layout.width, height: layout.height }) : ''));
                }
            } catch (error) {
                const message = errorMessage(error);
                drawOverview(canvas, this.$.previewImg!, imgElement, [], computeAtlasLayout(imgNativeWidth, imgNativeHeight, []),
                    [], false, null, overviewView);
                drawOverlap(overlapCanvas, this.$.overlapArea!, imgElement, [], 0.35);
                this.$.overlapInfo!.textContent = message;
                playbackRects = [];
                player.setFrames(0);
                this.$.playbackInfo!.textContent = message;
                this.$.alignmentInfo!.textContent = message;
                this.$.alignmentInfo!.setAttribute('data-error', 'true');
                for (const key of ['sliceBtn', 'plistBtn'] as const) {
                    (this.$[key]! as HTMLElement & { disabled: boolean }).disabled = true;
                }
                setStatus(() => errorMessage(error), true);
            }
        };

        const undoAnchorEdit = () => {
            // Validate the current grid first; readSlices clears history when its geometry changes.
            try { readSlices(); } catch { return; }
            const previous = anchorUndo.pop();
            if (!previous) { return; }
            anchors = previous.anchors;
            alignmentEnabled = previous.alignmentEnabled;
            picking = previous.picking;
            continuousPicking = previous.continuousPicking;
            selectedAnchor = previous.selectedAnchor;
            selectedBoundary = hoveredBoundary = null;
            canvas.focus();
            drawImage(false, true);
        };

        const redrawGrid = () => {
            if (!imgElement) { return; }
            let rects: SliceRect[];
            try { rects = readSlices(); } catch { return; }
            drawOverview(canvas, this.$.previewImg!, imgElement, rects,
                computeAtlasLayout(imgNativeWidth, imgNativeHeight, rects), alignmentEnabled ? anchors : [], picking,
                dragging?.boundary || hoveredBoundary || selectedBoundary, overviewView);
            updateGridInfo(rects);
            updateOverviewControls();
        };

        const gridPointer = (event: { clientX: number; clientY: number }, rects: SliceRect[]) => {
            const bounds = canvas.getBoundingClientRect();
            if (!bounds.width || !bounds.height) { return null; }
            const layout = computeAtlasLayout(imgNativeWidth, imgNativeHeight, rects);
            const point = overviewSourcePoint(canvas.width, canvas.height, layout,
                (event.clientX - bounds.left) * canvas.width / bounds.width,
                (event.clientY - bounds.top) * canvas.height / bounds.height, overviewView);
            const scale = overviewTransform(canvas.width, canvas.height, layout, overviewView).scale;
            const hit = hitGridBoundary(rects, point.x, point.y,
                6 * canvas.width / bounds.width / scale, 6 * canvas.height / bounds.height / scale);
            return { point, hit };
        };

        const resetOverview = () => {
            if (!imgElement || loading || exporting || dragging || panning) { return; }
            overviewView = { zoom: 1, offsetX: 0, offsetY: 0 };
            hoveredBoundary = null;
            redrawGrid();
        };
        this.$.resetZoomBtn!.onclick = resetOverview;
        this.$.previewImg!.addEventListener('wheel', event => {
            if (!imgElement) { return; }
            event.preventDefault();
            event.stopPropagation();
            if (loading || exporting || dragging || panning || !event.deltaY) { return; }
            let rects: SliceRect[];
            try { rects = readSlices(); } catch { return; }
            const bounds = canvas.getBoundingClientRect();
            if (!bounds.width || !bounds.height) { return; }
            const layout = computeAtlasLayout(imgNativeWidth, imgNativeHeight, rects);
            const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.height : 1);
            overviewView = zoomOverviewAt(canvas.width, canvas.height, layout, overviewView,
                Math.exp(Math.max(-1, Math.min(1, -delta * 0.002))),
                (event.clientX - bounds.left) * canvas.width / bounds.width,
                (event.clientY - bounds.top) * canvas.height / bounds.height);
            hoveredBoundary = gridPointer(event, rects)?.hit || null;
            redrawGrid();
        }, { passive: false });

        const updateOverviewPan = (event: { clientX: number; clientY: number }) => {
            if (!panning) { return; }
            const bounds = canvas.getBoundingClientRect();
            overviewView = panOverviewBy(bounds.width, bounds.height, panning.view,
                event.clientX - panning.startX, event.clientY - panning.startY);
            redrawGrid();
        };
        const finishOverviewPan = (cancel = false) => {
            if (!panning) { return; }
            const pan = panning;
            panning = null;
            if (cancel) { overviewView = pan.view; }
            canvas.setAttribute('data-panning', 'false');
            if (canvas.hasPointerCapture(pan.pointerId)) { canvas.releasePointerCapture(pan.pointerId); }
            redrawGrid();
            updateExportButtons();
        };

        const applyBoundary = (boundary: GridBoundary, position: number) => {
            const previous = readSlices();
            const nextLines = moveGridBoundary(previous, boundary, position);
            if (JSON.stringify(nextLines) === JSON.stringify(gridLines(previous))) { return; }
            if (!dragging) { anchorUndo.length = 0; }
            customGrid = nextLines;
            const next = readSlices();
            anchors = rebaseSlicePoints(dragging?.rects || previous, next, dragging?.anchors || anchors);
            if (selectedAnchor >= 0 && !anchors[selectedAnchor]) { selectedAnchor = -1; }
        };

        const finishBoundaryDrag = (cancel = false) => {
            if (!dragging) { return; }
            const drag = dragging;
            dragging = null;
            if (gridDrawHandle !== null) { cancelAnimationFrame(gridDrawHandle); gridDrawHandle = null; }
            if (cancel) {
                customGrid = drag.lines;
                anchors = drag.anchors;
                picking = drag.picking;
            } else {
                const rects = readSlices();
                if (JSON.stringify(gridLines(rects)) !== JSON.stringify(gridLines(drag.rects))) { anchorUndo.length = 0; }
                if (alignmentEnabled && rects.some((_, index) => !anchors[index])) { picking = true; }
            }
            if (canvas.hasPointerCapture(drag.pointerId)) { canvas.releasePointerCapture(drag.pointerId); }
            drawImage(false, true);
        };

        this.$.resetGridBtn!.onclick = () => {
            if (loading || exporting || dragging || panning || !imgElement) { return; }
            const previous = readSlices();
            customGrid = {};
            const next = readSlices();
            if (JSON.stringify(gridLines(previous)) !== JSON.stringify(gridLines(next))) { anchorUndo.length = 0; }
            anchors = rebaseSlicePoints(previous, next, anchors);
            selectedBoundary = hoveredBoundary = null;
            if (alignmentEnabled && next.some((_, index) => !anchors[index])) { picking = true; }
            drawImage(true, true);
        };

        canvas.addEventListener('pointerdown', event => {
            if (event.button === 1) {
                event.preventDefault();
                event.stopPropagation();
                if (loading || exporting || dragging || panning || !imgElement) { return; }
                panning = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, view: { ...overviewView } };
                hoveredBoundary = null;
                canvas.setAttribute('data-panning', 'true');
                canvas.setPointerCapture(event.pointerId);
                canvas.focus();
                redrawGrid();
                updateExportButtons();
                return;
            }
            if (event.button !== 0 || loading || exporting || dragging || panning || !imgElement) { return; }
            let rects: SliceRect[];
            try { rects = readSlices(); } catch { return; }
            const location = gridPointer(event, rects);
            suppressGridClick = false;
            if (!location?.hit) {
                selectedBoundary = null;
                redrawGrid();
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            selectedBoundary = hoveredBoundary = location.hit;
            selectedAnchor = -1;
            suppressGridClick = true;
            dragging = {
                boundary: location.hit, pointerId: event.pointerId, rects,
                anchors: anchors.map(point => point ? { ...point } : undefined),
                lines: customGrid, picking,
            };
            canvas.setPointerCapture(event.pointerId);
            canvas.focus();
            redrawGrid();
            updateExportButtons();
        });
        canvas.addEventListener('pointermove', event => {
            if (loading || exporting || !imgElement) { return; }
            if (panning) {
                if (panning.pointerId !== event.pointerId) { return; }
                event.preventDefault();
                if (!(event.buttons & 4)) { finishOverviewPan(); return; }
                updateOverviewPan(event);
                return;
            }
            let rects: SliceRect[];
            try { rects = readSlices(); } catch { return; }
            const location = gridPointer(event, rects);
            if (!location) { return; }
            if (dragging && dragging.pointerId === event.pointerId) {
                event.preventDefault();
                applyBoundary(dragging.boundary, dragging.boundary.axis === 'column' ? location.point.x : location.point.y);
                if (gridDrawHandle === null) {
                    gridDrawHandle = requestAnimationFrame(() => { gridDrawHandle = null; drawImage(false, true); });
                }
            } else if (JSON.stringify(hoveredBoundary) !== JSON.stringify(location.hit)) {
                hoveredBoundary = location.hit;
                redrawGrid();
            }
        });
        canvas.addEventListener('pointerup', event => {
            if (panning?.pointerId === event.pointerId) {
                updateOverviewPan(event);
                finishOverviewPan();
                return;
            }
            if (!dragging || dragging.pointerId !== event.pointerId) { return; }
            const location = gridPointer(event, readSlices());
            if (location) { applyBoundary(dragging.boundary, dragging.boundary.axis === 'column' ? location.point.x : location.point.y); }
            finishBoundaryDrag();
        });
        canvas.addEventListener('pointercancel', event => {
            if (panning?.pointerId === event.pointerId) { finishOverviewPan(true); }
            if (dragging?.pointerId === event.pointerId) { finishBoundaryDrag(true); }
        });
        canvas.addEventListener('lostpointercapture', event => {
            if (panning?.pointerId === event.pointerId) { finishOverviewPan(); }
            if (dragging?.pointerId === event.pointerId) { finishBoundaryDrag(); }
        });
        canvas.addEventListener('auxclick', event => {
            if (event.button === 1) { event.preventDefault(); event.stopPropagation(); }
        });
        canvas.addEventListener('pointerleave', () => {
            if (!dragging && !panning && hoveredBoundary) { hoveredBoundary = null; redrawGrid(); }
        });

        const exportContext = (width: number, height: number) => {
            validateCanvasSize(width, height);
            exportCanvas.width = width;
            exportCanvas.height = height;
            const context = exportCanvas.getContext('2d');
            if (!context || exportCanvas.width !== width || exportCanvas.height !== height) {
                throw new LocalizedError('error_canvas');
            }
            context.clearRect(0, 0, width, height);
            context.imageSmoothingEnabled = false;
            return context;
        };

        const pngBuffer = () => {
            const data = exportCanvas.toDataURL('image/png');
            if (!data.startsWith('data:image/png;base64,')) {
                throw new LocalizedError('error_png');
            }
            return Buffer.from(data.split(',')[1], 'base64');
        };

        const decodeImage = (source: string) => new Promise<HTMLImageElement>((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => reject(new LocalizedError('error_decode'));
            image.src = source;
        });

        this.$.pickCenterBtn!.onclick = () => {
            if (loading || exporting || dragging || panning || !imgElement) { return; }
            const beginPicking = !picking;
            continuousPicking = false;
            if (beginPicking) {
                try { continuousPicking = readSlices().every((_, index) => anchors[index]); }
                catch { /* drawImage keeps grid validation visible. */ }
            }
            alignmentEnabled = true;
            picking = beginPicking;
            drawImage(false, true);
            canvas.focus();
        };
        this.$.resetCenterBtn!.onclick = () => {
            if (loading || exporting || dragging || panning) { return; }
            if (anchors.some(point => point)) { rememberAnchorEdit(); }
            alignmentEnabled = false;
            picking = false;
            continuousPicking = false;
            anchors = [];
            selectedAnchor = -1;
            drawImage(true, true);
            canvas.focus();
        };
        canvas.addEventListener('click', event => {
            if (event.button !== 0 || panning) { return; }
            if (suppressGridClick) { suppressGridClick = false; return; }
            if (!picking || loading || exporting || !imgElement) { return; }
            try {
                const rects = readSlices();
                const layout = computeAtlasLayout(imgNativeWidth, imgNativeHeight, rects);
                const bounds = canvas.getBoundingClientRect();
                if (!bounds.width || !bounds.height) { return; }
                const point = overviewSourcePoint(canvas.width, canvas.height, layout,
                    (event.clientX - bounds.left) * canvas.width / bounds.width,
                    (event.clientY - bounds.top) * canvas.height / bounds.height, overviewView);
                const index = rects.findIndex(rect => point.x >= rect.x && point.x < rect.x + rect.width &&
                    point.y >= rect.y && point.y < rect.y + rect.height);
                if (index < 0) { return; }
                const rect = rects[index];
                const next = {
                    x: Math.max(0, Math.min(rect.width, Math.round(point.x - rect.x))),
                    y: Math.max(0, Math.min(rect.height, Math.round(point.y - rect.y))),
                };
                const previous = anchors[index];
                if (!previous || previous.x !== next.x || previous.y !== next.y) {
                    rememberAnchorEdit();
                    anchors[index] = next;
                }
                selectedAnchor = index;
                if (!continuousPicking && rects.every((_, frame) => anchors[frame])) { picking = false; }
                canvas.focus();
                drawImage(false, true);
            } catch (error) {
                setStatus(() => errorMessage(error), true);
            }
        });
        canvas.addEventListener('contextmenu', event => {
            if (!alignmentEnabled || !imgElement) { return; }
            event.preventDefault();
            event.stopPropagation();
            if (loading || exporting || dragging || panning) { return; }
            try {
                const rects = readSlices();
                const point = gridPointer(event, rects)?.point;
                if (!point) { return; }
                const index = rects.findIndex(rect => point.x >= rect.x && point.x < rect.x + rect.width &&
                    point.y >= rect.y && point.y < rect.y + rect.height);
                if (index < 0 || !anchors[index]) { return; }
                rememberAnchorEdit();
                anchors[index] = undefined;
                selectedAnchor = index;
                selectedBoundary = hoveredBoundary = null;
                picking = true;
                canvas.focus();
                drawImage(false, true);
            } catch (error) {
                setStatus(() => errorMessage(error), true);
            }
        });
        canvas.addEventListener('keydown', event => {
            if (event.key === 'Escape' && panning) {
                event.preventDefault();
                event.stopPropagation();
                finishOverviewPan(true);
                return;
            }
            if (event.key === 'Escape' && dragging) {
                event.preventDefault();
                finishBoundaryDrag(true);
                return;
            }
            if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'z') {
                event.preventDefault();
                event.stopPropagation();
                if (!loading && !exporting && !dragging && !panning && imgElement) { undoAnchorEdit(); }
                return;
            }
            if (loading || exporting || dragging || panning) { return; }
            if (!event.ctrlKey && !event.metaKey && ['+', '=', '-', '0'].includes(event.key)) {
                event.preventDefault();
                event.stopPropagation();
                if (event.key === '0') { resetOverview(); return; }
                if (!imgElement) { return; }
                try {
                    const rects = readSlices();
                    overviewView = zoomOverviewAt(canvas.width, canvas.height,
                        computeAtlasLayout(imgNativeWidth, imgNativeHeight, rects), overviewView,
                        event.key === '-' ? 1 / 1.2 : 1.2, canvas.width / 2, canvas.height / 2);
                    hoveredBoundary = null;
                    redrawGrid();
                } catch { /* Grid validation remains visible in the status area. */ }
                return;
            }
            if (event.key === 'Escape' && selectedBoundary) {
                selectedBoundary = hoveredBoundary = null;
                redrawGrid();
                return;
            }
            if (selectedBoundary) {
                const vertical = selectedBoundary.axis === 'column';
                const delta = event.key === (vertical ? 'ArrowLeft' : 'ArrowUp') ? -1
                    : event.key === (vertical ? 'ArrowRight' : 'ArrowDown') ? 1 : 0;
                if (delta) {
                    event.preventDefault();
                    const lines = gridLines(readSlices());
                    const value = (vertical ? lines.columns : lines.rows)[selectedBoundary.index];
                    applyBoundary(selectedBoundary, value + delta * (event.shiftKey ? 10 : 1));
                    if (alignmentEnabled && readSlices().some((_, index) => !anchors[index])) { picking = true; }
                    drawImage(false, true);
                }
                return;
            }
            if (loading || exporting || !alignmentEnabled || !anchors[selectedAnchor]) { return; }
            const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
            if (!delta) { return; }
            event.preventDefault();
            const rect = readSlices()[selectedAnchor];
            const point = anchors[selectedAnchor]!;
            const step = event.shiftKey ? 10 : 1;
            const next = {
                x: Math.max(0, Math.min(rect.width, point.x + delta[0] * step)),
                y: Math.max(0, Math.min(rect.height, point.y + delta[1] * step)),
            };
            if (next.x === point.x && next.y === point.y) { return; }
            rememberAnchorEdit();
            anchors[selectedAnchor] = next;
            drawImage(false, true);
        });
        this.$.powerOfTwo!.addEventListener('change', () => drawImage(false, true));
        this.$.edgePadding!.addEventListener('input', () => drawImage(false, true));

        const exportImages = async (atlas: boolean) => {
            if (exporting) {
                setStatus(() => t('export_wait'));
                return;
            }
            if (loading) {
                setStatus(() => t('export_loading_wait'));
                return;
            }
            if (!imgElement) {
                setStatus(() => t('export_need_image'), true);
                return;
            }
            exporting = true;
            updateExportButtons();
            try {
                const rects = readSlices();
                const image = imgElement;
                const directory = filePath;
                const name = fileName;
                const layout = computeAtlasLayout(imgNativeWidth, imgNativeHeight, rects);
                const alignment = readAlignment(rects);
                if (alignment && !rects.every((_, index) => anchors[index])) {
                    throw new LocalizedError('error_points_required');
                }
                const frames = alignment?.frames || rects;
                const renderSheet = (width: number, height: number) => {
                    const context = exportContext(width, height);
                    for (const frame of frames) {
                        drawSlicePixels(context, image, frame, frame.x, frame.y);
                    }
                    return pngBuffer();
                };
                let saved: () => string;
                setStatus(() => t(atlas ? 'generating_atlas' : 'slicing_images'));
                if (atlas) {
                    const texture = `${name}_aligned.png`;
                    if (alignment) {
                        await writeFile(join(directory, texture), renderSheet(alignment.textureWidth, alignment.textureHeight));
                    } else {
                        const context = exportContext(layout.width, layout.height);
                        context.drawImage(image, layout.offsetX, layout.offsetY);
                        await writeFile(join(directory, texture), pngBuffer());
                    }
                    const atlasPath = join(directory, `${name}.plist`);
                    await writeFile(atlasPath,
                        createPlist(name, texture, alignment?.textureWidth || layout.width,
                            alignment?.textureHeight || layout.height, alignment?.frames || layout.rects));
                    saved = () => t('exported_atlas', { path: atlasPath, count: rects.length, texture,
                        width: alignment?.textureWidth || layout.width, height: alignment?.textureHeight || layout.height,
                        frameSize: alignment ? t('exported_frame_size', { width: alignment.frameWidth, height: alignment.frameHeight }) : '' });
                } else {
                    for (const frame of frames) {
                        const context = exportContext(frame.width, frame.height);
                        drawSlicePixels(context, image, frame, 0, 0);
                        await writeFile(join(directory, `${name}_${frame.row}_${frame.col}.png`), pngBuffer());
                    }
                    saved = () => t('exported_slices', { count: rects.length, directory, example: `${name}_0_0.png`,
                        more: rects.length > 1 ? t('exported_more') : '',
                        alignment: alignment ? t('exported_alignment', { width: alignment.frameWidth, height: alignment.frameHeight }) : '' });
                }
                setStatus(() => `${saved()} · ${t('refreshing_assets')}`);
                try {
                    const refreshed = await refreshOutputs(directory);
                    setStatus(() => `${saved()} · ${t(refreshed ? 'assets_refreshed' : 'assets_external')}`);
                } catch (error) {
                    setStatus(() => `${saved()} · ${t('assets_refresh_failed', { error: errorMessage(error) })}`, true);
                }
            } catch (error) {
                setStatus(() => errorMessage(error), true);
            } finally {
                exporting = false;
                updateExportButtons();
            }
        };

        this.$.sliceBtn!.onclick = () => exportImages(false);
        this.$.plistBtn!.onclick = () => exportImages(true);

        const loadDroppedImage = async (info?: DragInfo | null, file?: File) => {
            if (exporting) {
                setStatus(() => t('replace_wait'));
                return;
            }
            finishBoundaryDrag(true);
            finishOverviewPan(true);
            const currentLoadId = ++loadId;
            loading = true;
            updateExportButtons();
            player.pause();
            updatePlayButton();
            setStatus(() => t('loading_image'));
            try {
                let imagePath: string;
                if (file) {
                    imagePath = (file as File & { path?: string }).path || '';
                    if (!imagePath) {
                        imagePath = require('electron').webUtils?.getPathForFile(file) || '';
                    }
                    if (!isImagePath(file.name) || !imagePath) {
                        throw new LocalizedError('error_disk_image');
                    }
                } else {
                    imagePath = await resolveImagePath(info, value => Editor.Message.request('asset-db', 'query-path', value));
                }
                const buffer = await readFile(imagePath);
                const mime = extname(imagePath).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
                if (currentLoadId !== loadId) {
                    return;
                }
                const image = await decodeImage(`data:${mime};base64,${buffer.toString('base64')}`);
                if (currentLoadId !== loadId) {
                    return;
                }
                imgElement = image;
                overviewView = { zoom: 1, offsetX: 0, offsetY: 0 };
                sourcePixels = null;
                contentKey = '';
                imgNativeWidth = image.naturalWidth;
                imgNativeHeight = image.naturalHeight;
                filePath = dirname(imagePath);
                fileName = basename(imagePath, extname(imagePath));
                textureFileName = basename(imagePath);
                anchorUndo.length = 0;
                anchors = [];
                alignmentEnabled = false;
                picking = false;
                continuousPicking = false;
                selectedAnchor = -1;
                gridSettingsKey = '';
                customGrid = {};
                selectedBoundary = hoveredBoundary = null;
                drawImage(true, true);
            } catch (error) {
                if (currentLoadId === loadId) {
                    setStatus(() => errorMessage(error), true);
                }
            } finally {
                if (currentLoadId === loadId) {
                    loading = false;
                    updateExportButtons();
                    updatePlayButton();
                }
            }
        };
        imageLoaders.set(this, loadDroppedImage);

        if(this.$.previewImg){
            let previewImg = this.$.previewImg;
            previewImg.ondragenter = (e) => {
                e.preventDefault();
                e.stopPropagation();
                
            };
            previewImg.ondragover = (e) => {
                e.preventDefault();
                e.stopPropagation();
            };
            previewImg.ondragleave = (e) => {
                
            };
            previewImg.ondrop = async (e) => {
                e.preventDefault();
                e.stopPropagation();
                const file = e.dataTransfer?.files[0];
                const info = currentDragInfo();
                await loadDroppedImage(info, file);
            };
        }


        for (const key of ['row', 'column', 'cropTop', 'cropBottom', 'cropLeft', 'cropRight'] as const) {
            this.$[key]!.addEventListener('input', () => drawImage(true, true));
        }
        this.$.overlapOpacity!.addEventListener('input', () => drawImage(true));
        this.$.playbackOrder!.addEventListener('change', () => drawImage(false, true));
        this.$.playbackFps!.addEventListener('input', () => {
            try {
                player.setFps(Number((this.$.playbackFps! as HTMLInputElement).value));
                playbackError = null;
            } catch (error) {
                player.pause();
                playbackError = error;
            }
            renderPlayback();
        });
        playButton.onclick = () => {
            if (playButton.disabled) {
                return;
            }
            if (player.isPlaying) {
                player.pause();
            } else {
                player.play();
            }
            updatePlayButton();
        };
        const refreshLanguage = () => {
            for (const key of ['controls', 'status', 'previewImg', 'previewPanels'] as const) {
                const root = this.$[key]!;
                root.lang = getLanguage() === 'zh' ? 'zh-CN' : 'en';
                translateElement(root);
            }
            updatePlayButton();
            drawImage();
            refreshStatus();
        };
        languageSelect.addEventListener('change', () => {
            setLanguagePreference(languageSelect.value);
            try { optionStorage?.setItem(languageStorageKey, getLanguagePreference()); }
            catch { /* Language switching also works when browser storage is unavailable. */ }
            refreshLanguage();
        });
        panelLanguageRefresh.set(this, refreshLanguage);
        refreshLanguage();
        updateExportButtons();
        const resize = () => drawImage();
        const observer = new ResizeObserver(resize);
        observer.observe(this.$.previewImg!);
        observer.observe(this.$.overlapArea!);
        observer.observe(this.$.playbackArea!);
        window.addEventListener('resize', resize);
        panelCleanups.set(this, () => {
            rememberOptions();
            player.pause();
            if (gridDrawHandle !== null) { cancelAnimationFrame(gridDrawHandle); gridDrawHandle = null; }
            const drag = dragging;
            dragging = null;
            if (drag && canvas.hasPointerCapture(drag.pointerId)) { canvas.releasePointerCapture(drag.pointerId); }
            const pan = panning;
            panning = null;
            canvas.setAttribute('data-panning', 'false');
            if (pan && canvas.hasPointerCapture(pan.pointerId)) { canvas.releasePointerCapture(pan.pointerId); }
            observer.disconnect();
            window.removeEventListener('resize', resize);
            loadId++;
        });
    },
    beforeClose() {
        return panelCloseGuards.get(this)?.();
    },
    close() {
        imageLoaders.delete(this);
        panelCleanups.get(this)?.();
        panelCleanups.delete(this);
        panelCloseGuards.delete(this);
        panelLanguageRefresh.delete(this);
    }
});
