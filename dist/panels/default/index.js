"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const fs_extra_1 = require("fs-extra");
const path_1 = require("path");
const drag_image_1 = require("./drag-image");
const slice_grid_1 = require("./slice-grid");
const atlas_1 = require("./atlas");
const slice_preview_1 = require("./slice-preview");
const slice_playback_1 = require("./slice-playback");
const slice_alignment_1 = require("./slice-alignment");
const i18n_1 = require("./i18n");
const imageLoaders = new WeakMap();
const panelCleanups = new WeakMap();
const panelCloseGuards = new WeakMap();
const panelLanguageRefresh = new WeakMap();
function currentDragInfo() {
    const area = Editor.UI.DragArea;
    return (area === null || area === void 0 ? void 0 : area.currentDragInfo) ? JSON.parse(JSON.stringify(area.currentDragInfo)) : null;
}
/**
 * @zh 如果希望兼容 3.3 之前的版本可以使用下方的代码
 * @en You can add the code below if you want compatibility with versions prior to 3.3
 */
// Editor.Panel.define = Editor.Panel.define || function(options: any) { return options }
module.exports = Editor.Panel.define({
    listeners: {
        show() { var _a; console.log('show'); (_a = panelLanguageRefresh.get(this)) === null || _a === void 0 ? void 0 : _a(); },
        hide() { console.log('hide'); },
    },
    template: (0, fs_extra_1.readFileSync)((0, path_1.join)(__dirname, '../../../static/template/default/index.html'), 'utf-8'),
    style: (0, fs_extra_1.readFileSync)((0, path_1.join)(__dirname, '../../../static/style/default/index.css'), 'utf-8'),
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
        async dropAsset(...args) {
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
        try {
            (0, i18n_1.setLanguagePreference)(localStorage.getItem(i18n_1.languageStorageKey) || 'auto');
        }
        catch (_a) {
            (0, i18n_1.setLanguagePreference)('auto');
        }
        const languageSelect = this.$.language;
        languageSelect.value = (0, i18n_1.getLanguagePreference)();
        let filePath = '';
        let fileName = '';
        let textureFileName = '';
        let imgNativeWidth = 0;
        let imgNativeHeight = 0;
        let imgElement;
        let anchors = [];
        let alignmentEnabled = false;
        let picking = false;
        let continuousPicking = false;
        let selectedAnchor = -1;
        const anchorUndo = [];
        const rememberAnchorEdit = () => {
            anchorUndo.push({
                anchors: anchors.map(point => point ? Object.assign({}, point) : undefined),
                alignmentEnabled, picking, continuousPicking, selectedAnchor,
            });
            if (anchorUndo.length > 100) {
                anchorUndo.shift();
            }
        };
        let gridSettingsKey = '';
        let customGrid = {};
        let selectedBoundary = null;
        let hoveredBoundary = null;
        let suppressGridClick = false;
        let gridDrawHandle = null;
        let dragging = null;
        let sourcePixels = null;
        let contentKey = '';
        let contentBounds = [];
        let overviewView = { zoom: 1, offsetX: 0, offsetY: 0 };
        let panning = null;
        const canvas = this.$.canvas;
        const overlapCanvas = this.$.overlapCanvas;
        const playbackCanvas = this.$.playbackCanvas;
        const exportCanvas = document.createElement('canvas');
        let loadId = 0;
        let loading = false;
        let exporting = false;
        let playbackRects = [];
        let playbackError = null;
        const playButton = this.$.playBtn;
        const updatePlayButton = () => {
            playButton.disabled = loading || playbackRects.length === 0 || !!playbackError;
            playButton.textContent = (0, i18n_1.t)(player.isPlaying ? 'pause' : 'play');
            playButton.setAttribute('aria-pressed', String(player.isPlaying));
        };
        const renderPlayback = () => {
            if (imgElement) {
                this.$.playbackInfo.textContent = (0, slice_preview_1.drawFrame)(playbackCanvas, this.$.playbackArea, imgElement, playbackRects, player.index);
            }
            else {
                this.$.playbackInfo.textContent = (0, i18n_1.t)('playback_empty');
            }
            if (playbackError) {
                this.$.playbackInfo.textContent = (0, i18n_1.errorMessage)(playbackError);
            }
            this.$.playbackInfo.setAttribute('data-error', String(!!playbackError));
            updatePlayButton();
        };
        const player = new slice_playback_1.FramePlayer(renderPlayback, {
            now: () => performance.now(),
            request: callback => requestAnimationFrame(callback),
            cancel: id => cancelAnimationFrame(id),
        });
        const readCrop = () => {
            const parse = (element) => {
                const value = Number(element === null || element === void 0 ? void 0 : element.value);
                return Number.isFinite(value) ? value : 0;
            };
            return {
                top: parse(this.$.cropTop),
                bottom: parse(this.$.cropBottom),
                left: parse(this.$.cropLeft),
                right: parse(this.$.cropRight),
            };
        };
        let statusMessage = () => (0, i18n_1.t)('status_empty');
        const refreshStatus = () => {
            const message = statusMessage();
            this.$.status.textContent = message;
            this.$.status.title = message;
        };
        const setStatus = (message, error = false) => {
            statusMessage = message;
            this.$.status.setAttribute('data-error', String(error));
            refreshStatus();
        };
        const updateOverviewControls = () => {
            this.$.zoomValue.textContent = `${Math.round(overviewView.zoom * 100)}%`;
            this.$.resetZoomBtn.disabled = !imgElement || loading || exporting || !!dragging || !!panning ||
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
            }
            catch (_a) {
                valid = false; /* Invalid settings are explained by drawImage. */
            }
            for (const key of ['sliceBtn', 'plistBtn']) {
                this.$[key].disabled = loading || exporting || !!dragging || !!panning || !imgElement || !valid;
            }
            for (const key of ['row', 'column', 'cropTop', 'cropBottom', 'cropLeft', 'cropRight', 'powerOfTwo', 'edgePadding']) {
                this.$[key].disabled = loading || exporting || !!dragging || !!panning;
            }
            languageSelect.disabled = loading || exporting || !!dragging || !!panning;
            this.$.pickCenterBtn.disabled = loading || exporting || !!dragging || !!panning || !imgElement;
            this.$.resetCenterBtn.disabled = loading || exporting || !!dragging || !!panning || !alignmentEnabled;
            this.$.resetGridBtn.disabled = loading || exporting || !!dragging || !!panning || !imgElement ||
                (!customGrid.columns && !customGrid.rows);
            updateOverviewControls();
        };
        const refreshOutputs = async (directory) => {
            const assetPath = (0, path_1.relative)((0, path_1.join)(Editor.Project.path, 'assets'), directory);
            if ((0, path_1.isAbsolute)(assetPath) || assetPath === '..' || assetPath.startsWith('../') || assetPath.startsWith('..\\')) {
                return false;
            }
            const url = `db://assets${assetPath ? `/${assetPath.replace(/\\/g, '/')}` : ''}`;
            const refreshed = await Editor.Message.request('asset-db', 'refresh-asset', url);
            if (!refreshed) {
                throw new i18n_1.LocalizedError('error_refresh');
            }
            return true;
        };
        panelCloseGuards.set(this, () => {
            if (exporting) {
                setStatus(() => (0, i18n_1.t)('export_close_wait'));
            }
            return !exporting;
        });
        const readSlices = () => {
            const rows = Number(this.$.row.value);
            const columns = Number(this.$.column.value);
            const crop = readCrop();
            const key = JSON.stringify([imgNativeWidth, imgNativeHeight, rows, columns, crop]);
            const sameSettings = key === gridSettingsKey;
            const rects = (0, slice_grid_1.computeSlices)(imgNativeWidth, imgNativeHeight, rows, columns, crop, sameSettings ? customGrid : {});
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
        const imageStatus = () => (0, i18n_1.t)('image_status', { file: textureFileName, width: imgNativeWidth, height: imgNativeHeight });
        const readAlignment = (rects) => {
            if (!alignmentEnabled) {
                return null;
            }
            if (!sourcePixels) {
                (0, slice_alignment_1.validateCanvasSize)(imgNativeWidth, imgNativeHeight);
                const analysisCanvas = document.createElement('canvas');
                analysisCanvas.width = imgNativeWidth;
                analysisCanvas.height = imgNativeHeight;
                const context = analysisCanvas.getContext('2d', { willReadFrequently: true });
                if (!context) {
                    throw new i18n_1.LocalizedError('error_pixels');
                }
                context.drawImage(imgElement, 0, 0);
                sourcePixels = context.getImageData(0, 0, imgNativeWidth, imgNativeHeight).data;
                analysisCanvas.width = analysisCanvas.height = 1;
            }
            const key = JSON.stringify(rects);
            if (contentKey !== key) {
                contentBounds = (0, slice_alignment_1.findContentBounds)(imgNativeWidth, imgNativeHeight, sourcePixels, rects);
                contentKey = key;
            }
            return (0, slice_alignment_1.computeAlignment)(rects, anchors, this.$.powerOfTwo.checked, Number(this.$.edgePadding.value), contentBounds);
        };
        const updateAlignmentInfo = (rects, layout = readAlignment(rects)) => {
            const count = rects.filter((_, index) => anchors[index]).length;
            this.$.pickCenterBtn.textContent = (0, i18n_1.t)(picking ? 'finish_picking' : alignmentEnabled ? 'adjust_points' : 'pick_points');
            this.$.pickCenterBtn.setAttribute('aria-pressed', String(picking));
            this.$.previewImg.setAttribute('data-picking', String(picking));
            const next = rects.find((_, index) => !anchors[index]);
            const selected = rects[selectedAnchor];
            const point = anchors[selectedAnchor];
            const selection = selected && point ? (0, i18n_1.t)('alignment_selected', { row: selected.row + 1, column: selected.col + 1,
                x: point.x, y: point.y }) : '';
            const completed = (0, i18n_1.t)(picking && continuousPicking ? 'alignment_continuous' : 'alignment_complete');
            this.$.alignmentInfo.textContent = layout
                ? (0, i18n_1.t)('alignment_info', Object.assign(Object.assign({ count, total: rects.length, progress: next ? (0, i18n_1.t)('alignment_next', { row: next.row + 1, column: next.col + 1 }) : completed, contentWidth: layout.contentWidth, contentHeight: layout.contentHeight, frameWidth: layout.frameWidth, frameHeight: layout.frameHeight }, layout.padding), { x: layout.anchor.x, y: layout.anchor.y, textureWidth: layout.textureWidth, textureHeight: layout.textureHeight, selection }))
                : (0, i18n_1.t)('alignment_help_detailed');
            this.$.alignmentInfo.setAttribute('data-error', 'false');
        };
        const updateGridInfo = (rects) => {
            var _a;
            const widths = rects.filter(rect => rect.row === 0).map(rect => rect.width);
            const heights = rects.filter(rect => rect.col === 0).map(rect => rect.height);
            const summarize = (values) => values.slice(0, 12).join(' / ') + (values.length > 12 ? ' / …' : '');
            const active = (dragging === null || dragging === void 0 ? void 0 : dragging.boundary) || hoveredBoundary || selectedBoundary;
            const coordinate = active ? (active.axis === 'column' ? (0, slice_grid_1.gridLines)(rects).columns : (0, slice_grid_1.gridLines)(rects).rows)[active.index] : undefined;
            this.$.gridInfo.textContent = (0, i18n_1.t)('grid_info', { widths: summarize(widths), heights: summarize(heights),
                detail: active && coordinate !== undefined
                    ? (0, i18n_1.t)(active.axis === 'column' ? 'grid_column' : 'grid_row', { index: active.index + 1, coordinate })
                    : (0, i18n_1.t)('grid_drag') });
            canvas.setAttribute('data-grid-axis', ((_a = ((dragging === null || dragging === void 0 ? void 0 : dragging.boundary) || hoveredBoundary)) === null || _a === void 0 ? void 0 : _a.axis) || '');
        };
        const drawImage = (updateStatus = false, resetPlayback = false) => {
            if (!imgElement) {
                return;
            }
            try {
                const rects = readSlices();
                const layout = (0, slice_grid_1.computeAtlasLayout)(imgNativeWidth, imgNativeHeight, rects);
                const alignment = readAlignment(rects);
                const frames = (alignment === null || alignment === void 0 ? void 0 : alignment.frames) || rects;
                (0, slice_preview_1.drawOverview)(canvas, this.$.previewImg, imgElement, rects, layout, alignmentEnabled ? anchors : [], picking, (dragging === null || dragging === void 0 ? void 0 : dragging.boundary) || hoveredBoundary || selectedBoundary, overviewView);
                updateGridInfo(rects);
                const opacity = Number(this.$.overlapOpacity.value);
                this.$.opacityValue.textContent = `${Math.round(opacity * 100)}%`;
                this.$.overlapInfo.textContent = (0, slice_preview_1.drawOverlap)(overlapCanvas, this.$.overlapArea, imgElement, frames, opacity);
                playbackRects = (0, slice_playback_1.orderSlices)(frames, this.$.playbackOrder.value === 'column' ? 'column' : 'row');
                if (resetPlayback) {
                    player.setFrames(playbackRects.length);
                }
                else {
                    renderPlayback();
                }
                updateAlignmentInfo(rects, alignment);
                updateExportButtons();
                if (updateStatus) {
                    setStatus(() => imageStatus() + (layout.expanded ? (0, i18n_1.t)('expanded_image', { width: layout.width, height: layout.height }) : ''));
                }
            }
            catch (error) {
                const message = (0, i18n_1.errorMessage)(error);
                (0, slice_preview_1.drawOverview)(canvas, this.$.previewImg, imgElement, [], (0, slice_grid_1.computeAtlasLayout)(imgNativeWidth, imgNativeHeight, []), [], false, null, overviewView);
                (0, slice_preview_1.drawOverlap)(overlapCanvas, this.$.overlapArea, imgElement, [], 0.35);
                this.$.overlapInfo.textContent = message;
                playbackRects = [];
                player.setFrames(0);
                this.$.playbackInfo.textContent = message;
                this.$.alignmentInfo.textContent = message;
                this.$.alignmentInfo.setAttribute('data-error', 'true');
                for (const key of ['sliceBtn', 'plistBtn']) {
                    this.$[key].disabled = true;
                }
                setStatus(() => (0, i18n_1.errorMessage)(error), true);
            }
        };
        const undoAnchorEdit = () => {
            // Validate the current grid first; readSlices clears history when its geometry changes.
            try {
                readSlices();
            }
            catch (_a) {
                return;
            }
            const previous = anchorUndo.pop();
            if (!previous) {
                return;
            }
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
            if (!imgElement) {
                return;
            }
            let rects;
            try {
                rects = readSlices();
            }
            catch (_a) {
                return;
            }
            (0, slice_preview_1.drawOverview)(canvas, this.$.previewImg, imgElement, rects, (0, slice_grid_1.computeAtlasLayout)(imgNativeWidth, imgNativeHeight, rects), alignmentEnabled ? anchors : [], picking, (dragging === null || dragging === void 0 ? void 0 : dragging.boundary) || hoveredBoundary || selectedBoundary, overviewView);
            updateGridInfo(rects);
            updateOverviewControls();
        };
        const gridPointer = (event, rects) => {
            const bounds = canvas.getBoundingClientRect();
            if (!bounds.width || !bounds.height) {
                return null;
            }
            const layout = (0, slice_grid_1.computeAtlasLayout)(imgNativeWidth, imgNativeHeight, rects);
            const point = (0, slice_preview_1.overviewSourcePoint)(canvas.width, canvas.height, layout, (event.clientX - bounds.left) * canvas.width / bounds.width, (event.clientY - bounds.top) * canvas.height / bounds.height, overviewView);
            const scale = (0, slice_preview_1.overviewTransform)(canvas.width, canvas.height, layout, overviewView).scale;
            const hit = (0, slice_grid_1.hitGridBoundary)(rects, point.x, point.y, 6 * canvas.width / bounds.width / scale, 6 * canvas.height / bounds.height / scale);
            return { point, hit };
        };
        const resetOverview = () => {
            if (!imgElement || loading || exporting || dragging || panning) {
                return;
            }
            overviewView = { zoom: 1, offsetX: 0, offsetY: 0 };
            hoveredBoundary = null;
            redrawGrid();
        };
        this.$.resetZoomBtn.onclick = resetOverview;
        this.$.previewImg.addEventListener('wheel', event => {
            var _a;
            if (!imgElement) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (loading || exporting || dragging || panning || !event.deltaY) {
                return;
            }
            let rects;
            try {
                rects = readSlices();
            }
            catch (_b) {
                return;
            }
            const bounds = canvas.getBoundingClientRect();
            if (!bounds.width || !bounds.height) {
                return;
            }
            const layout = (0, slice_grid_1.computeAtlasLayout)(imgNativeWidth, imgNativeHeight, rects);
            const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.height : 1);
            overviewView = (0, slice_preview_1.zoomOverviewAt)(canvas.width, canvas.height, layout, overviewView, Math.exp(Math.max(-1, Math.min(1, -delta * 0.002))), (event.clientX - bounds.left) * canvas.width / bounds.width, (event.clientY - bounds.top) * canvas.height / bounds.height);
            hoveredBoundary = ((_a = gridPointer(event, rects)) === null || _a === void 0 ? void 0 : _a.hit) || null;
            redrawGrid();
        }, { passive: false });
        const updateOverviewPan = (event) => {
            if (!panning) {
                return;
            }
            const bounds = canvas.getBoundingClientRect();
            overviewView = (0, slice_preview_1.panOverviewBy)(bounds.width, bounds.height, panning.view, event.clientX - panning.startX, event.clientY - panning.startY);
            redrawGrid();
        };
        const finishOverviewPan = (cancel = false) => {
            if (!panning) {
                return;
            }
            const pan = panning;
            panning = null;
            if (cancel) {
                overviewView = pan.view;
            }
            canvas.setAttribute('data-panning', 'false');
            if (canvas.hasPointerCapture(pan.pointerId)) {
                canvas.releasePointerCapture(pan.pointerId);
            }
            redrawGrid();
            updateExportButtons();
        };
        const applyBoundary = (boundary, position) => {
            const previous = readSlices();
            const nextLines = (0, slice_grid_1.moveGridBoundary)(previous, boundary, position);
            if (JSON.stringify(nextLines) === JSON.stringify((0, slice_grid_1.gridLines)(previous))) {
                return;
            }
            if (!dragging) {
                anchorUndo.length = 0;
            }
            customGrid = nextLines;
            const next = readSlices();
            anchors = (0, slice_grid_1.rebaseSlicePoints)((dragging === null || dragging === void 0 ? void 0 : dragging.rects) || previous, next, (dragging === null || dragging === void 0 ? void 0 : dragging.anchors) || anchors);
            if (selectedAnchor >= 0 && !anchors[selectedAnchor]) {
                selectedAnchor = -1;
            }
        };
        const finishBoundaryDrag = (cancel = false) => {
            if (!dragging) {
                return;
            }
            const drag = dragging;
            dragging = null;
            if (gridDrawHandle !== null) {
                cancelAnimationFrame(gridDrawHandle);
                gridDrawHandle = null;
            }
            if (cancel) {
                customGrid = drag.lines;
                anchors = drag.anchors;
                picking = drag.picking;
            }
            else {
                const rects = readSlices();
                if (JSON.stringify((0, slice_grid_1.gridLines)(rects)) !== JSON.stringify((0, slice_grid_1.gridLines)(drag.rects))) {
                    anchorUndo.length = 0;
                }
                if (alignmentEnabled && rects.some((_, index) => !anchors[index])) {
                    picking = true;
                }
            }
            if (canvas.hasPointerCapture(drag.pointerId)) {
                canvas.releasePointerCapture(drag.pointerId);
            }
            drawImage(false, true);
        };
        this.$.resetGridBtn.onclick = () => {
            if (loading || exporting || dragging || panning || !imgElement) {
                return;
            }
            const previous = readSlices();
            customGrid = {};
            const next = readSlices();
            if (JSON.stringify((0, slice_grid_1.gridLines)(previous)) !== JSON.stringify((0, slice_grid_1.gridLines)(next))) {
                anchorUndo.length = 0;
            }
            anchors = (0, slice_grid_1.rebaseSlicePoints)(previous, next, anchors);
            selectedBoundary = hoveredBoundary = null;
            if (alignmentEnabled && next.some((_, index) => !anchors[index])) {
                picking = true;
            }
            drawImage(true, true);
        };
        canvas.addEventListener('pointerdown', event => {
            if (event.button === 1) {
                event.preventDefault();
                event.stopPropagation();
                if (loading || exporting || dragging || panning || !imgElement) {
                    return;
                }
                panning = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, view: Object.assign({}, overviewView) };
                hoveredBoundary = null;
                canvas.setAttribute('data-panning', 'true');
                canvas.setPointerCapture(event.pointerId);
                canvas.focus();
                redrawGrid();
                updateExportButtons();
                return;
            }
            if (event.button !== 0 || loading || exporting || dragging || panning || !imgElement) {
                return;
            }
            let rects;
            try {
                rects = readSlices();
            }
            catch (_a) {
                return;
            }
            const location = gridPointer(event, rects);
            suppressGridClick = false;
            if (!(location === null || location === void 0 ? void 0 : location.hit)) {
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
                anchors: anchors.map(point => point ? Object.assign({}, point) : undefined),
                lines: customGrid, picking,
            };
            canvas.setPointerCapture(event.pointerId);
            canvas.focus();
            redrawGrid();
            updateExportButtons();
        });
        canvas.addEventListener('pointermove', event => {
            if (loading || exporting || !imgElement) {
                return;
            }
            if (panning) {
                if (panning.pointerId !== event.pointerId) {
                    return;
                }
                event.preventDefault();
                if (!(event.buttons & 4)) {
                    finishOverviewPan();
                    return;
                }
                updateOverviewPan(event);
                return;
            }
            let rects;
            try {
                rects = readSlices();
            }
            catch (_a) {
                return;
            }
            const location = gridPointer(event, rects);
            if (!location) {
                return;
            }
            if (dragging && dragging.pointerId === event.pointerId) {
                event.preventDefault();
                applyBoundary(dragging.boundary, dragging.boundary.axis === 'column' ? location.point.x : location.point.y);
                if (gridDrawHandle === null) {
                    gridDrawHandle = requestAnimationFrame(() => { gridDrawHandle = null; drawImage(false, true); });
                }
            }
            else if (JSON.stringify(hoveredBoundary) !== JSON.stringify(location.hit)) {
                hoveredBoundary = location.hit;
                redrawGrid();
            }
        });
        canvas.addEventListener('pointerup', event => {
            if ((panning === null || panning === void 0 ? void 0 : panning.pointerId) === event.pointerId) {
                updateOverviewPan(event);
                finishOverviewPan();
                return;
            }
            if (!dragging || dragging.pointerId !== event.pointerId) {
                return;
            }
            const location = gridPointer(event, readSlices());
            if (location) {
                applyBoundary(dragging.boundary, dragging.boundary.axis === 'column' ? location.point.x : location.point.y);
            }
            finishBoundaryDrag();
        });
        canvas.addEventListener('pointercancel', event => {
            if ((panning === null || panning === void 0 ? void 0 : panning.pointerId) === event.pointerId) {
                finishOverviewPan(true);
            }
            if ((dragging === null || dragging === void 0 ? void 0 : dragging.pointerId) === event.pointerId) {
                finishBoundaryDrag(true);
            }
        });
        canvas.addEventListener('lostpointercapture', event => {
            if ((panning === null || panning === void 0 ? void 0 : panning.pointerId) === event.pointerId) {
                finishOverviewPan();
            }
            if ((dragging === null || dragging === void 0 ? void 0 : dragging.pointerId) === event.pointerId) {
                finishBoundaryDrag();
            }
        });
        canvas.addEventListener('auxclick', event => {
            if (event.button === 1) {
                event.preventDefault();
                event.stopPropagation();
            }
        });
        canvas.addEventListener('pointerleave', () => {
            if (!dragging && !panning && hoveredBoundary) {
                hoveredBoundary = null;
                redrawGrid();
            }
        });
        const exportContext = (width, height) => {
            (0, slice_alignment_1.validateCanvasSize)(width, height);
            exportCanvas.width = width;
            exportCanvas.height = height;
            const context = exportCanvas.getContext('2d');
            if (!context || exportCanvas.width !== width || exportCanvas.height !== height) {
                throw new i18n_1.LocalizedError('error_canvas');
            }
            context.clearRect(0, 0, width, height);
            context.imageSmoothingEnabled = false;
            return context;
        };
        const pngBuffer = () => {
            const data = exportCanvas.toDataURL('image/png');
            if (!data.startsWith('data:image/png;base64,')) {
                throw new i18n_1.LocalizedError('error_png');
            }
            return Buffer.from(data.split(',')[1], 'base64');
        };
        const decodeImage = (source) => new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => reject(new i18n_1.LocalizedError('error_decode'));
            image.src = source;
        });
        this.$.pickCenterBtn.onclick = () => {
            if (loading || exporting || dragging || panning || !imgElement) {
                return;
            }
            const beginPicking = !picking;
            continuousPicking = false;
            if (beginPicking) {
                try {
                    continuousPicking = readSlices().every((_, index) => anchors[index]);
                }
                catch ( /* drawImage keeps grid validation visible. */_a) { /* drawImage keeps grid validation visible. */ }
            }
            alignmentEnabled = true;
            picking = beginPicking;
            drawImage(false, true);
            canvas.focus();
        };
        this.$.resetCenterBtn.onclick = () => {
            if (loading || exporting || dragging || panning) {
                return;
            }
            if (anchors.some(point => point)) {
                rememberAnchorEdit();
            }
            alignmentEnabled = false;
            picking = false;
            continuousPicking = false;
            anchors = [];
            selectedAnchor = -1;
            drawImage(true, true);
            canvas.focus();
        };
        canvas.addEventListener('click', event => {
            if (event.button !== 0 || panning) {
                return;
            }
            if (suppressGridClick) {
                suppressGridClick = false;
                return;
            }
            if (!picking || loading || exporting || !imgElement) {
                return;
            }
            try {
                const rects = readSlices();
                const layout = (0, slice_grid_1.computeAtlasLayout)(imgNativeWidth, imgNativeHeight, rects);
                const bounds = canvas.getBoundingClientRect();
                if (!bounds.width || !bounds.height) {
                    return;
                }
                const point = (0, slice_preview_1.overviewSourcePoint)(canvas.width, canvas.height, layout, (event.clientX - bounds.left) * canvas.width / bounds.width, (event.clientY - bounds.top) * canvas.height / bounds.height, overviewView);
                const index = rects.findIndex(rect => point.x >= rect.x && point.x < rect.x + rect.width &&
                    point.y >= rect.y && point.y < rect.y + rect.height);
                if (index < 0) {
                    return;
                }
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
                if (!continuousPicking && rects.every((_, frame) => anchors[frame])) {
                    picking = false;
                }
                canvas.focus();
                drawImage(false, true);
            }
            catch (error) {
                setStatus(() => (0, i18n_1.errorMessage)(error), true);
            }
        });
        canvas.addEventListener('contextmenu', event => {
            var _a;
            if (!alignmentEnabled || !imgElement) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (loading || exporting || dragging || panning) {
                return;
            }
            try {
                const rects = readSlices();
                const point = (_a = gridPointer(event, rects)) === null || _a === void 0 ? void 0 : _a.point;
                if (!point) {
                    return;
                }
                const index = rects.findIndex(rect => point.x >= rect.x && point.x < rect.x + rect.width &&
                    point.y >= rect.y && point.y < rect.y + rect.height);
                if (index < 0 || !anchors[index]) {
                    return;
                }
                rememberAnchorEdit();
                anchors[index] = undefined;
                selectedAnchor = index;
                selectedBoundary = hoveredBoundary = null;
                picking = true;
                canvas.focus();
                drawImage(false, true);
            }
            catch (error) {
                setStatus(() => (0, i18n_1.errorMessage)(error), true);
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
                if (!loading && !exporting && !dragging && !panning && imgElement) {
                    undoAnchorEdit();
                }
                return;
            }
            if (loading || exporting || dragging || panning) {
                return;
            }
            if (!event.ctrlKey && !event.metaKey && ['+', '=', '-', '0'].includes(event.key)) {
                event.preventDefault();
                event.stopPropagation();
                if (event.key === '0') {
                    resetOverview();
                    return;
                }
                if (!imgElement) {
                    return;
                }
                try {
                    const rects = readSlices();
                    overviewView = (0, slice_preview_1.zoomOverviewAt)(canvas.width, canvas.height, (0, slice_grid_1.computeAtlasLayout)(imgNativeWidth, imgNativeHeight, rects), overviewView, event.key === '-' ? 1 / 1.2 : 1.2, canvas.width / 2, canvas.height / 2);
                    hoveredBoundary = null;
                    redrawGrid();
                }
                catch ( /* Grid validation remains visible in the status area. */_a) { /* Grid validation remains visible in the status area. */ }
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
                    const lines = (0, slice_grid_1.gridLines)(readSlices());
                    const value = (vertical ? lines.columns : lines.rows)[selectedBoundary.index];
                    applyBoundary(selectedBoundary, value + delta * (event.shiftKey ? 10 : 1));
                    if (alignmentEnabled && readSlices().some((_, index) => !anchors[index])) {
                        picking = true;
                    }
                    drawImage(false, true);
                }
                return;
            }
            if (loading || exporting || !alignmentEnabled || !anchors[selectedAnchor]) {
                return;
            }
            const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
            if (!delta) {
                return;
            }
            event.preventDefault();
            const rect = readSlices()[selectedAnchor];
            const point = anchors[selectedAnchor];
            const step = event.shiftKey ? 10 : 1;
            const next = {
                x: Math.max(0, Math.min(rect.width, point.x + delta[0] * step)),
                y: Math.max(0, Math.min(rect.height, point.y + delta[1] * step)),
            };
            if (next.x === point.x && next.y === point.y) {
                return;
            }
            rememberAnchorEdit();
            anchors[selectedAnchor] = next;
            drawImage(false, true);
        });
        this.$.powerOfTwo.addEventListener('change', () => drawImage(false, true));
        this.$.edgePadding.addEventListener('input', () => drawImage(false, true));
        const exportImages = async (atlas) => {
            if (exporting) {
                setStatus(() => (0, i18n_1.t)('export_wait'));
                return;
            }
            if (loading) {
                setStatus(() => (0, i18n_1.t)('export_loading_wait'));
                return;
            }
            if (!imgElement) {
                setStatus(() => (0, i18n_1.t)('export_need_image'), true);
                return;
            }
            exporting = true;
            updateExportButtons();
            try {
                const rects = readSlices();
                const image = imgElement;
                const directory = filePath;
                const name = fileName;
                const layout = (0, slice_grid_1.computeAtlasLayout)(imgNativeWidth, imgNativeHeight, rects);
                const alignment = readAlignment(rects);
                if (alignment && !rects.every((_, index) => anchors[index])) {
                    throw new i18n_1.LocalizedError('error_points_required');
                }
                const frames = (alignment === null || alignment === void 0 ? void 0 : alignment.frames) || rects;
                const renderSheet = (width, height) => {
                    const context = exportContext(width, height);
                    for (const frame of frames) {
                        (0, slice_preview_1.drawSlicePixels)(context, image, frame, frame.x, frame.y);
                    }
                    return pngBuffer();
                };
                let saved;
                setStatus(() => (0, i18n_1.t)(atlas ? 'generating_atlas' : 'slicing_images'));
                if (atlas) {
                    const texture = `${name}_aligned.png`;
                    if (alignment) {
                        await (0, fs_extra_1.writeFile)((0, path_1.join)(directory, texture), renderSheet(alignment.textureWidth, alignment.textureHeight));
                    }
                    else {
                        const context = exportContext(layout.width, layout.height);
                        context.drawImage(image, layout.offsetX, layout.offsetY);
                        await (0, fs_extra_1.writeFile)((0, path_1.join)(directory, texture), pngBuffer());
                    }
                    const atlasPath = (0, path_1.join)(directory, `${name}.plist`);
                    await (0, fs_extra_1.writeFile)(atlasPath, (0, atlas_1.createPlist)(name, texture, (alignment === null || alignment === void 0 ? void 0 : alignment.textureWidth) || layout.width, (alignment === null || alignment === void 0 ? void 0 : alignment.textureHeight) || layout.height, (alignment === null || alignment === void 0 ? void 0 : alignment.frames) || layout.rects));
                    saved = () => (0, i18n_1.t)('exported_atlas', { path: atlasPath, count: rects.length, texture,
                        width: (alignment === null || alignment === void 0 ? void 0 : alignment.textureWidth) || layout.width, height: (alignment === null || alignment === void 0 ? void 0 : alignment.textureHeight) || layout.height,
                        frameSize: alignment ? (0, i18n_1.t)('exported_frame_size', { width: alignment.frameWidth, height: alignment.frameHeight }) : '' });
                }
                else {
                    for (const frame of frames) {
                        const context = exportContext(frame.width, frame.height);
                        (0, slice_preview_1.drawSlicePixels)(context, image, frame, 0, 0);
                        await (0, fs_extra_1.writeFile)((0, path_1.join)(directory, `${name}_${frame.row}_${frame.col}.png`), pngBuffer());
                    }
                    saved = () => (0, i18n_1.t)('exported_slices', { count: rects.length, directory, example: `${name}_0_0.png`,
                        more: rects.length > 1 ? (0, i18n_1.t)('exported_more') : '',
                        alignment: alignment ? (0, i18n_1.t)('exported_alignment', { width: alignment.frameWidth, height: alignment.frameHeight }) : '' });
                }
                setStatus(() => `${saved()} · ${(0, i18n_1.t)('refreshing_assets')}`);
                try {
                    const refreshed = await refreshOutputs(directory);
                    setStatus(() => `${saved()} · ${(0, i18n_1.t)(refreshed ? 'assets_refreshed' : 'assets_external')}`);
                }
                catch (error) {
                    setStatus(() => `${saved()} · ${(0, i18n_1.t)('assets_refresh_failed', { error: (0, i18n_1.errorMessage)(error) })}`, true);
                }
            }
            catch (error) {
                setStatus(() => (0, i18n_1.errorMessage)(error), true);
            }
            finally {
                exporting = false;
                updateExportButtons();
            }
        };
        this.$.sliceBtn.onclick = () => exportImages(false);
        this.$.plistBtn.onclick = () => exportImages(true);
        const loadDroppedImage = async (info, file) => {
            var _a;
            if (exporting) {
                setStatus(() => (0, i18n_1.t)('replace_wait'));
                return;
            }
            finishBoundaryDrag(true);
            finishOverviewPan(true);
            const currentLoadId = ++loadId;
            loading = true;
            updateExportButtons();
            player.pause();
            updatePlayButton();
            setStatus(() => (0, i18n_1.t)('loading_image'));
            try {
                let imagePath;
                if (file) {
                    imagePath = file.path || '';
                    if (!imagePath) {
                        imagePath = ((_a = require('electron').webUtils) === null || _a === void 0 ? void 0 : _a.getPathForFile(file)) || '';
                    }
                    if (!(0, drag_image_1.isImagePath)(file.name) || !imagePath) {
                        throw new i18n_1.LocalizedError('error_disk_image');
                    }
                }
                else {
                    imagePath = await (0, drag_image_1.resolveImagePath)(info, value => Editor.Message.request('asset-db', 'query-path', value));
                }
                const buffer = await (0, fs_extra_1.readFile)(imagePath);
                const mime = (0, path_1.extname)(imagePath).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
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
                filePath = (0, path_1.dirname)(imagePath);
                fileName = (0, path_1.basename)(imagePath, (0, path_1.extname)(imagePath));
                textureFileName = (0, path_1.basename)(imagePath);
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
            }
            catch (error) {
                if (currentLoadId === loadId) {
                    setStatus(() => (0, i18n_1.errorMessage)(error), true);
                }
            }
            finally {
                if (currentLoadId === loadId) {
                    loading = false;
                    updateExportButtons();
                    updatePlayButton();
                }
            }
        };
        imageLoaders.set(this, loadDroppedImage);
        if (this.$.previewImg) {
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
                var _a;
                e.preventDefault();
                e.stopPropagation();
                const file = (_a = e.dataTransfer) === null || _a === void 0 ? void 0 : _a.files[0];
                const info = currentDragInfo();
                await loadDroppedImage(info, file);
            };
        }
        for (const key of ['row', 'column', 'cropTop', 'cropBottom', 'cropLeft', 'cropRight']) {
            this.$[key].addEventListener('input', () => drawImage(true, true));
        }
        this.$.overlapOpacity.addEventListener('input', () => drawImage(true));
        this.$.playbackOrder.addEventListener('change', () => drawImage(false, true));
        this.$.playbackFps.addEventListener('input', () => {
            try {
                player.setFps(Number(this.$.playbackFps.value));
                playbackError = null;
            }
            catch (error) {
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
            }
            else {
                player.play();
            }
            updatePlayButton();
        };
        const refreshLanguage = () => {
            for (const key of ['controls', 'status', 'previewImg', 'previewPanels']) {
                const root = this.$[key];
                root.lang = (0, i18n_1.getLanguage)() === 'zh' ? 'zh-CN' : 'en';
                (0, i18n_1.translateElement)(root);
            }
            updatePlayButton();
            drawImage();
            refreshStatus();
        };
        languageSelect.addEventListener('change', () => {
            (0, i18n_1.setLanguagePreference)(languageSelect.value);
            try {
                localStorage.setItem(i18n_1.languageStorageKey, (0, i18n_1.getLanguagePreference)());
            }
            catch ( /* Language switching also works when browser storage is unavailable. */_a) { /* Language switching also works when browser storage is unavailable. */ }
            refreshLanguage();
        });
        panelLanguageRefresh.set(this, refreshLanguage);
        refreshLanguage();
        updateExportButtons();
        const resize = () => drawImage();
        const observer = new ResizeObserver(resize);
        observer.observe(this.$.previewImg);
        observer.observe(this.$.overlapArea);
        observer.observe(this.$.playbackArea);
        window.addEventListener('resize', resize);
        panelCleanups.set(this, () => {
            player.pause();
            if (gridDrawHandle !== null) {
                cancelAnimationFrame(gridDrawHandle);
                gridDrawHandle = null;
            }
            const drag = dragging;
            dragging = null;
            if (drag && canvas.hasPointerCapture(drag.pointerId)) {
                canvas.releasePointerCapture(drag.pointerId);
            }
            const pan = panning;
            panning = null;
            canvas.setAttribute('data-panning', 'false');
            if (pan && canvas.hasPointerCapture(pan.pointerId)) {
                canvas.releasePointerCapture(pan.pointerId);
            }
            observer.disconnect();
            window.removeEventListener('resize', resize);
            loadId++;
        });
    },
    beforeClose() {
        var _a;
        return (_a = panelCloseGuards.get(this)) === null || _a === void 0 ? void 0 : _a();
    },
    close() {
        var _a;
        imageLoaders.delete(this);
        (_a = panelCleanups.get(this)) === null || _a === void 0 ? void 0 : _a();
        panelCleanups.delete(this);
        panelCloseGuards.delete(this);
        panelLanguageRefresh.delete(this);
    }
});
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW5kZXguanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi8uLi9zb3VyY2UvcGFuZWxzL2RlZmF1bHQvaW5kZXgudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7QUFBQSx1Q0FBNkQ7QUFDN0QsK0JBQThFO0FBQzlFLDZDQUF1RTtBQUN2RSw2Q0FDeUU7QUFDekUsbUNBQXNDO0FBQ3RDLG1EQUM0RjtBQUM1RixxREFBNEQ7QUFDNUQsdURBQXFJO0FBQ3JJLGlDQUEwSjtBQUUxSixNQUFNLFlBQVksR0FBRyxJQUFJLE9BQU8sRUFBa0UsQ0FBQztBQUNuRyxNQUFNLGFBQWEsR0FBRyxJQUFJLE9BQU8sRUFBc0IsQ0FBQztBQUN4RCxNQUFNLGdCQUFnQixHQUFHLElBQUksT0FBTyxFQUF5QixDQUFDO0FBQzlELE1BQU0sb0JBQW9CLEdBQUcsSUFBSSxPQUFPLEVBQXNCLENBQUM7QUFFL0QsU0FBUyxlQUFlO0lBQ3BCLE1BQU0sSUFBSSxHQUFJLE1BQU0sQ0FBQyxFQUF1RSxDQUFDLFFBQVEsQ0FBQztJQUN0RyxPQUFPLENBQUEsSUFBSSxhQUFKLElBQUksdUJBQUosSUFBSSxDQUFFLGVBQWUsRUFBQyxDQUFDLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQyxJQUFJLENBQUMsU0FBUyxDQUFDLElBQUksQ0FBQyxlQUFlLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUM7QUFDM0YsQ0FBQztBQUNEOzs7R0FHRztBQUNILHlGQUF5RjtBQUN6RixNQUFNLENBQUMsT0FBTyxHQUFHLE1BQU0sQ0FBQyxLQUFLLENBQUMsTUFBTSxDQUFDO0lBQ2pDLFNBQVMsRUFBRTtRQUNQLElBQUksYUFBSyxPQUFPLENBQUMsR0FBRyxDQUFDLE1BQU0sQ0FBQyxDQUFDLENBQUMsTUFBQSxvQkFBb0IsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLDJDQUFJLENBQUMsQ0FBQyxDQUFDO1FBQ25FLElBQUksS0FBSyxPQUFPLENBQUMsR0FBRyxDQUFDLE1BQU0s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QUM7UUFDOUIsb0JBQW9CLENBQUMsTUFBTSxDQUFDLElBQUksQ0FBQyxDQUFDO0lBQ3RDLENBQUM7Q0FDSixDQUFDLENBQUMiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgeyByZWFkRmlsZSwgcmVhZEZpbGVTeW5jLCB3cml0ZUZpbGUgfSBmcm9tICdmcy1leHRyYSc7XG5pbXBvcnQgeyBiYXNlbmFtZSwgZGlybmFtZSwgZXh0bmFtZSwgaXNBYnNvbHV0ZSwgam9pbiwgcmVsYXRpdmUgfSBmcm9tICdwYXRoJztcbmltcG9ydCB7IERyYWdJbmZvLCBpc0ltYWdlUGF0aCwgcmVzb2x2ZUltYWdlUGF0aCB9IGZyb20gJy4vZHJhZy1pbWFnZSc7XG5pbXBvcnQgeyBjb21wdXRlU2xpY2VzLCBjb21wdXRlQXRsYXNMYXlvdXQsIGdyaWRMaW5lcywgbW92ZUdyaWRCb3VuZGFyeSwgaGl0R3JpZEJvdW5kYXJ5LCByZWJhc2VTbGljZVBvaW50cyxcbiAgICBDcm9wTWFyZ2luLCBHcmlkTGluZXMsIEdyaWRCb3VuZGFyeSwgU2xpY2VSZWN0IH0gZnJvbSAnLi9zbGljZS1ncmlkJztcbmltcG9ydCB7IGNyZWF0ZVBsaXN0IH0gZnJvbSAnLi9hdGxhcyc7XG5pbXBvcnQgeyBkcmF3T3ZlcnZpZXcsIGRyYXdPdmVybGFwLCBkcmF3RnJhbWUsIGRyYXdTbGljZVBpeGVscywgb3ZlcnZpZXdTb3VyY2VQb2ludCxcbiAgICBvdmVydmlld1RyYW5zZm9ybSwgem9vbU92ZXJ2aWV3QXQsIHBhbk92ZXJ2aWV3QnksIE92ZXJ2aWV3VmlldyB9IGZyb20gJy4vc2xpY2UtcHJldmlldyc7XG5pbXBvcnQgeyBGcmFtZVBsYXllciwgb3JkZXJTbGljZXMgfSBmcm9tICcuL3NsaWNlLXBsYXliYWNrJztcbmltcG9ydCB7IGNvbXB1dGVBbGlnbm1lbnQsIGZpbmRDb250ZW50Qm91bmRzLCB2YWxpZGF0ZUNhbnZhc1NpemUsIEZyYW1lQW5jaG9yLCBSZW5kZXJTbGljZSwgQ29udGVudEJvdW5kcyB9IGZyb20gJy4vc2xpY2UtYWxpZ25tZW50JztcbmltcG9ydCB7IHQsIExvY2FsaXplZEVycm9yLCBlcnJvck1lc3NhZ2UsIHRyYW5zbGF0ZUVsZW1lbnQsIGdldExhbmd1YWdlLCBnZXRMYW5ndWFnZVByZWZlcmVuY2UsIHNldExhbmd1YWdlUHJlZmVyZW5jZSwgbGFuZ3VhZ2VTdG9yYWdlS2V5IH0gZnJvbSAnLi9pMThuJztcblxuY29uc3QgaW1hZ2VMb2FkZXJzID0gbmV3IFdlYWtNYXA8b2JqZWN0LCAoaW5mbz86IERyYWdJbmZvIHwgbnVsbCwgZmlsZT86IEZpbGUpID0+IFByb21pc2U8dm9pZD4+KCk7XG5jb25zdCBwYW5lbENsZWFudXBzID0gbmV3IFdlYWtNYXA8b2JqZWN0LCAoKSA9PiB2b2lkPigpO1xuY29uc3QgcGFuZWxDbG9zZUd1YXJkcyA9IG5ldyBXZWFrTWFwPG9iamVjdCwgKCkgPT4gYm9vbGVhbj4oKTtcbmNvbnN0IHBhbmVsTGFuZ3VhZ2VSZWZyZXNoID0gbmV3IFdlYWtNYXA8b2JqZWN0LCAoKSA9PiB2b2lkPigpO1xuXG5mdW5jdGlvbiBjdXJyZW50RHJhZ0luZm8oKTogRHJhZ0luZm8gfCBudWxsIHtcbiAgICBjb25zdCBhcmVhID0gKEVkaXRvci5VSSBhcyB0eXBlb2YgRWRpdG9yLlVJICYgeyBEcmFnQXJlYT86IHsgY3VycmVudERyYWdJbmZvPzogRHJhZ0luZm8gfSB9KS5EcmFnQXJlYTtcbiAgICByZXR1cm4gYXJlYT8uY3VycmVudERyYWdJbmZvID8gSlNPTi5wYXJzZShKU09OLnN0cmluZ2lmeShhcmVhLmN1cnJlbnREcmFnSW5mbykpIDogbnVsbDtcbn1cbi8qKlxuICogQHpoIOWmguaenOW4jOacm+WFvOWuuSAzLjMg5LmL5YmN55qE54mI5pys5Y+v5Lul5L2/55So5LiL5pa555qE5Luj56CBXG4gKiBAZW4gWW91IGNhbiBhZGQgdGhlIGNvZGUgYmVsb3cgaWYgeW91IHdhbnQgY29tcGF0aWJpbGl0eSB3aXRoIHZlcnNpb25zIHByaW9yIHRvIDMuM1xuICovXG4vLyBFZGl0b3IuUGFuZWwuZGVmaW5lID0gRWRpdG9yLlBhbmVsLmRlZmluZSB8fCBmdW5jdGlvbihvcHRpb25zOiBhbnkpIHsgcmV0dXJuIG9wdGlvbnMgfVxubW9kdWxlLmV4cG9ydHMgPSBFZGl0b3IuUGFuZWwuZGVmaW5lKHtcbiAgICBsaXN0ZW5lcnM6IHtcbiAgICAgICAgc2hvdygpIHsgY29uc29sZS5sb2coJ3Nob3cnKTsgcGFuZWxMYW5ndWFnZVJlZnJlc2guZ2V0KHRoaXMpPy4oKTsgfSxcbiAgICAgICAgaGlkZSgpIHsgY29uc29sZS5sb2coJ2hpZGUnKTsgfSxcbiAgICB9LFxuICAgIHRlbXBsYXRlOiByZWFkRmlsZVN5bmMoam9pbihfX2Rpcm5hbWUsICcuLi8uLi8uLi9zdGF0aWMvdGVtcGxhdGUvZGVmYXVsdC9pbmRleC5odG1sJyksICd1dGYtOCcpLFxuICAgIHN0eWxlOiByZWFkRmlsZVN5bmMoam9pbihfX2Rpcm5hbWUsICcuLi8uLi8uLi9zdGF0aWMvc3R5bGUvZGVmYXVsdC9pbmRleC5jc3MnKSwgJ3V0Zi04JyksXG4gICAgJDoge1xuICAgICAgICBjb250cm9sczogJyNjb250cm9scycsXG4gICAgICAgIGxhbmd1YWdlOiAnI2xhbmd1YWdlJyxcbiAgICAgICAgcHJldmlld1BhbmVsczogJyNwcmV2aWV3UGFuZWxzJyxcbiAgICAgICAgc2xpY2VCdG46ICcjc2xpY2VCdG4nLFxuICAgICAgICBwbGlzdEJ0bjogJyNwbGlzdEJ0bicsXG4gICAgICAgIHByZXZpZXdJbWc6ICcjcHJldmlld0ltZycsXG4gICAgICAgIGNhbnZhczogJyNjYW52YXMnLFxuICAgICAgICB6b29tVmFsdWU6ICcjem9vbVZhbHVlJyxcbiAgICAgICAgcmVzZXRab29tQnRuOiAnI3Jlc2V0Wm9vbUJ0bicsXG4gICAgICAgIHJvdzogJyNyb3cnLFxuICAgICAgICBjb2x1bW46ICcjY29sdW1uJyxcbiAgICAgICAgcmVzZXRHcmlkQnRuOiAnI3Jlc2V0R3JpZEJ0bicsXG4gICAgICAgIGdyaWRJbmZvOiAnI2dyaWRJbmZvJyxcbiAgICAgICAgY3JvcFRvcDogJyNjcm9wVG9wJyxcbiAgICAgICAgY3JvcEJvdHRvbTogJyNjcm9wQm90dG9tJyxcbiAgICAgICAgY3JvcExlZnQ6ICcjY3JvcExlZnQnLFxuICAgICAgICBjcm9wUmlnaHQ6ICcjY3JvcFJpZ2h0JyxcbiAgICAgICAgc3RhdHVzOiAnI3N0YXR1cycsXG4gICAgICAgIG92ZXJsYXBBcmVhOiAnI292ZXJsYXBBcmVhJyxcbiAgICAgICAgb3ZlcmxhcENhbnZhczogJyNvdmVybGFwQ2FudmFzJyxcbiAgICAgICAgb3ZlcmxhcEluZm86ICcjb3ZlcmxhcEluZm8nLFxuICAgICAgICBvdmVybGFwT3BhY2l0eTogJyNvdmVybGFwT3BhY2l0eScsXG4gICAgICAgIG9wYWNpdHlWYWx1ZTogJyNvcGFjaXR5VmFsdWUnLFxuICAgICAgICBwbGF5YmFja0FyZWE6ICcjcGxheWJhY2tBcmVhJyxcbiAgICAgICAgcGxheWJhY2tDYW52YXM6ICcjcGxheWJhY2tDYW52YXMnLFxuICAgICAgICBwbGF5YmFja0luZm86ICcjcGxheWJhY2tJbmZvJyxcbiAgICAgICAgcGxheWJhY2tGcHM6ICcjcGxheWJhY2tGcHMnLFxuICAgICAgICBwbGF5YmFja09yZGVyOiAnI3BsYXliYWNrT3JkZXInLFxuICAgICAgICBwbGF5QnRuOiAnI3BsYXlCdG4nLFxuICAgICAgICBwaWNrQ2VudGVyQnRuOiAnI3BpY2tDZW50ZXJCdG4nLFxuICAgICAgICByZXNldENlbnRlckJ0bjogJyNyZXNldENlbnRlckJ0bicsXG4gICAgICAgIHBvd2VyT2ZUd286ICcjcG93ZXJPZlR3bycsXG4gICAgICAgIGVkZ2VQYWRkaW5nOiAnI2VkZ2VQYWRkaW5nJyxcbiAgICAgICAgYWxpZ25tZW50SW5mbzogJyNhbGlnbm1lbnRJbmZvJyxcbiAgICB9LFxuICAgIG1ldGhvZHM6IHtcbiAgICAgICAgYXN5bmMgZHJvcEFzc2V0KC4uLmFyZ3M6IGFueVtdKSB7XG4gICAgICAgICAgICAvLyDmtojmga/lj4LmlbDlj6/og73nm7TmjqXmmK8gRHJhZ0luZm/vvIzkuZ/lj6/og73luKYgZXZlbnQg5YmN57yAXG4gICAgICAgICAgICBjb25zdCBsb2FkZXIgPSBpbWFnZUxvYWRlcnMuZ2V0KHRoaXMpO1xuICAgICAgICAgICAgaWYgKCFsb2FkZXIpIHtcbiAgICAgICAgICAgICAgICBjb25zb2xlLndhcm4oJ2Ryb3BBc3NldDogcGFuZWwgbG9hZGVyIG5vdCByZWFkeScpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGNvbnN0IGluZm8gPSBhcmdzLmZpbmQoYXJnID0+IGFyZyAmJiB0eXBlb2YgYXJnID09PSAnb2JqZWN0JyAmJiB0eXBlb2YgYXJnLnZhbHVlID09PSAnc3RyaW5nJykgfHwgY3VycmVudERyYWdJbmZvKCk7XG4gICAgICAgICAgICBhd2FpdCBsb2FkZXIoaW5mbyk7XG4gICAgICAgIH0sXG4gICAgfSxcbiAgICByZWFkeSgpIHtcbiAgICAgICAgdHJ5IHsgc2V0TGFuZ3VhZ2VQcmVmZXJlbmNlKGxvY2FsU3RvcmFnZS5nZXRJdGVtKGxhbmd1YWdlU3RvcmFnZUtleSkgfHwgJ2F1dG8nKTsgfVxuICAgICAgICBjYXRjaCB7IHNldExhbmd1YWdlUHJlZmVyZW5jZSgnYXV0bycpOyB9XG4gICAgICAgIGNvbnN0IGxhbmd1YWdlU2VsZWN0ID0gdGhpcy4kLmxhbmd1YWdlISBhcyBIVE1MU2VsZWN0RWxlbWVudDtcbiAgICAgICAgbGFuZ3VhZ2VTZWxlY3QudmFsdWUgPSBnZXRMYW5ndWFnZVByZWZlcmVuY2UoKTtcbiAgICAgICAgbGV0IGZpbGVQYXRoID0gJyc7XG4gICAgICAgIGxldCBmaWxlTmFtZSA9ICcnO1xuICAgICAgICBsZXQgdGV4dHVyZUZpbGVOYW1lID0gJyc7XG4gICAgICAgIGxldCBpbWdOYXRpdmVXaWR0aCA9IDA7XG4gICAgICAgIGxldCBpbWdOYXRpdmVIZWlnaHQgPSAwO1xuICAgICAgICBsZXQgaW1nRWxlbWVudDogSFRNTEltYWdlRWxlbWVudDtcbiAgICAgICAgbGV0IGFuY2hvcnM6IChGcmFtZUFuY2hvciB8IHVuZGVmaW5lZClbXSA9IFtdO1xuICAgICAgICBsZXQgYWxpZ25tZW50RW5hYmxlZCA9IGZhbHNlO1xuICAgICAgICBsZXQgcGlja2luZyA9IGZhbHNlO1xuICAgICAgICBsZXQgY29udGludW91c1BpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgbGV0IHNlbGVjdGVkQW5jaG9yID0gLTE7XG4gICAgICAgIGNvbnN0IGFuY2hvclVuZG86IHtcbiAgICAgICAgICAgIGFuY2hvcnM6IChGcmFtZUFuY2hvciB8IHVuZGVmaW5lZClbXTtcbiAgICAgICAgICAgIGFsaWdubWVudEVuYWJsZWQ6IGJvb2xlYW47IHBpY2tpbmc6IGJvb2xlYW47IGNvbnRpbnVvdXNQaWNraW5nOiBib29sZWFuOyBzZWxlY3RlZEFuY2hvcjogbnVtYmVyO1xuICAgICAgICB9W10gPSBbXTtcbiAgICAgICAgY29uc3QgcmVtZW1iZXJBbmNob3JFZGl0ID0gKCkgPT4ge1xuICAgICAgICAgICAgYW5jaG9yVW5kby5wdXNoKHtcbiAgICAgICAgICAgICAgICBhbmNob3JzOiBhbmNob3JzLm1hcChwb2ludCA9PiBwb2ludCA/IHsgLi4ucG9pbnQgfSA6IHVuZGVmaW5lZCksXG4gICAgICAgICAgICAgICAgYWxpZ25tZW50RW5hYmxlZCwgcGlja2luZywgY29udGludW91c1BpY2tpbmcsIHNlbGVjdGVkQW5jaG9yLFxuICAgICAgICAgICAgfSk7XG4gICAgICAgICAgICBpZiAoYW5jaG9yVW5kby5sZW5ndGggPiAxMDApIHsgYW5jaG9yVW5kby5zaGlmdCgpOyB9XG4gICAgICAgIH07XG4gICAgICAgIGxldCBncmlkU2V0dGluZ3NLZXkgPSAnJztcbiAgICAgICAgbGV0IGN1c3RvbUdyaWQ6IFBhcnRpYWw8R3JpZExpbmVzPiA9IHt9O1xuICAgICAgICBsZXQgc2VsZWN0ZWRCb3VuZGFyeTogR3JpZEJvdW5kYXJ5IHwgbnVsbCA9IG51bGw7XG4gICAgICAgIGxldCBob3ZlcmVkQm91bmRhcnk6IEdyaWRCb3VuZGFyeSB8IG51bGwgPSBudWxsO1xuICAgICAgICBsZXQgc3VwcHJlc3NHcmlkQ2xpY2sgPSBmYWxzZTtcbiAgICAgICAgbGV0IGdyaWREcmF3SGFuZGxlOiBudW1iZXIgfCBudWxsID0gbnVsbDtcbiAgICAgICAgbGV0IGRyYWdnaW5nOiB7XG4gICAgICAgICAgICBib3VuZGFyeTogR3JpZEJvdW5kYXJ5OyBwb2ludGVySWQ6IG51bWJlcjsgcmVjdHM6IFNsaWNlUmVjdFtdO1xuICAgICAgICAgICAgYW5jaG9yczogKEZyYW1lQW5jaG9yIHwgdW5kZWZpbmVkKVtdOyBsaW5lczogUGFydGlhbDxHcmlkTGluZXM+OyBwaWNraW5nOiBib29sZWFuO1xuICAgICAgICB9IHwgbnVsbCA9IG51bGw7XG4gICAgICAgIGxldCBzb3VyY2VQaXhlbHM6IFVpbnQ4Q2xhbXBlZEFycmF5IHwgbnVsbCA9IG51bGw7XG4gICAgICAgIGxldCBjb250ZW50S2V5ID0gJyc7XG4gICAgICAgIGxldCBjb250ZW50Qm91bmRzOiAoQ29udGVudEJvdW5kcyB8IG51bGwpW10gPSBbXTtcbiAgICAgICAgbGV0IG92ZXJ2aWV3VmlldzogT3ZlcnZpZXdWaWV3ID0geyB6b29tOiAxLCBvZmZzZXRYOiAwLCBvZmZzZXRZOiAwIH07XG4gICAgICAgIGxldCBwYW5uaW5nOiB7IHBvaW50ZXJJZDogbnVtYmVyOyBzdGFydFg6IG51bWJlcjsgc3RhcnRZOiBudW1iZXI7IHZpZXc6IE92ZXJ2aWV3VmlldyB9IHwgbnVsbCA9IG51bGw7XG4gICAgICAgIGNvbnN0IGNhbnZhcyA9IHRoaXMuJC5jYW52YXMhIGFzIEhUTUxDYW52YXNFbGVtZW50O1xuICAgICAgICBjb25zdCBvdmVybGFwQ2FudmFzID0gdGhpcy4kLm92ZXJsYXBDYW52YXMhIGFzIEhUTUxDYW52YXNFbGVtZW50O1xuICAgICAgICBjb25zdCBwbGF5YmFja0NhbnZhcyA9IHRoaXMuJC5wbGF5YmFja0NhbnZhcyEgYXMgSFRNTENhbnZhc0VsZW1lbnQ7XG4gICAgICAgIGNvbnN0IGV4cG9ydENhbnZhcyA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2NhbnZhcycpO1xuICAgICAgICBsZXQgbG9hZElkID0gMDtcbiAgICAgICAgbGV0IGxvYWRpbmcgPSBmYWxzZTtcbiAgICAgICAgbGV0IGV4cG9ydGluZyA9IGZhbHNlO1xuICAgICAgICBsZXQgcGxheWJhY2tSZWN0czogUmVuZGVyU2xpY2VbXSA9IFtdO1xuICAgICAgICBsZXQgcGxheWJhY2tFcnJvcjogdW5rbm93biA9IG51bGw7XG4gICAgICAgIGNvbnN0IHBsYXlCdXR0b24gPSB0aGlzLiQucGxheUJ0biEgYXMgSFRNTEVsZW1lbnQgJiB7IGRpc2FibGVkOiBib29sZWFuIH07XG4gICAgICAgIGNvbnN0IHVwZGF0ZVBsYXlCdXR0b24gPSAoKSA9PiB7XG4gICAgICAgICAgICBwbGF5QnV0dG9uLmRpc2FibGVkID0gbG9hZGluZyB8fCBwbGF5YmFja1JlY3RzLmxlbmd0aCA9PT0gMCB8fCAhIXBsYXliYWNrRXJyb3I7XG4gICAgICAgICAgICBwbGF5QnV0dG9uLnRleHRDb250ZW50ID0gdChwbGF5ZXIuaXNQbGF5aW5nID8gJ3BhdXNlJyA6ICdwbGF5Jyk7XG4gICAgICAgICAgICBwbGF5QnV0dG9uLnNldEF0dHJpYnV0ZSgnYXJpYS1wcmVzc2VkJywgU3RyaW5nKHBsYXllci5pc1BsYXlpbmcpKTtcbiAgICAgICAgfTtcbiAgICAgICAgY29uc3QgcmVuZGVyUGxheWJhY2sgPSAoKSA9PiB7XG4gICAgICAgICAgICBpZiAoaW1nRWxlbWVudCkge1xuICAgICAgICAgICAgICAgIHRoaXMuJC5wbGF5YmFja0luZm8hLnRleHRDb250ZW50ID0gZHJhd0ZyYW1lKHBsYXliYWNrQ2FudmFzLCB0aGlzLiQucGxheWJhY2tBcmVhISxcbiAgICAgICAgICAgICAgICAgICAgaW1nRWxlbWVudCwgcGxheWJhY2tSZWN0cywgcGxheWVyLmluZGV4KTtcbiAgICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAgICAgdGhpcy4kLnBsYXliYWNrSW5mbyEudGV4dENvbnRlbnQgPSB0KCdwbGF5YmFja19lbXB0eScpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKHBsYXliYWNrRXJyb3IpIHtcbiAgICAgICAgICAgICAgICB0aGlzLiQucGxheWJhY2tJbmZvIS50ZXh0Q29udGVudCA9IGVycm9yTWVzc2FnZShwbGF5YmFja0Vycm9yKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHRoaXMuJC5wbGF5YmFja0luZm8hLnNldEF0dHJpYnV0ZSgnZGF0YS1lcnJvcicsIFN0cmluZyghIXBsYXliYWNrRXJyb3IpKTtcbiAgICAgICAgICAgIHVwZGF0ZVBsYXlCdXR0b24oKTtcbiAgICAgICAgfTtcbiAgICAgICAgY29uc3QgcGxheWVyID0gbmV3IEZyYW1lUGxheWVyKHJlbmRlclBsYXliYWNrLCB7XG4gICAgICAgICAgICBub3c6ICgpID0+IHBlcmZvcm1hbmNlLm5vdygpLFxuICAgICAgICAgICAgcmVxdWVzdDogY2FsbGJhY2sgPT4gcmVxdWVzdEFuaW1hdGlvbkZyYW1lKGNhbGxiYWNrKSxcbiAgICAgICAgICAgIGNhbmNlbDogaWQgPT4gY2FuY2VsQW5pbWF0aW9uRnJhbWUoaWQpLFxuICAgICAgICB9KTtcblxuICAgICAgICBjb25zdCByZWFkQ3JvcCA9ICgpOiBDcm9wTWFyZ2luID0+IHtcbiAgICAgICAgICAgIGNvbnN0IHBhcnNlID0gKGVsZW1lbnQ/OiBIVE1MSW5wdXRFbGVtZW50KSA9PiB7XG4gICAgICAgICAgICAgICAgY29uc3QgdmFsdWUgPSBOdW1iZXIoZWxlbWVudD8udmFsdWUpO1xuICAgICAgICAgICAgICAgIHJldHVybiBOdW1iZXIuaXNGaW5pdGUodmFsdWUpID8gdmFsdWUgOiAwO1xuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIHJldHVybiB7XG4gICAgICAgICAgICAgICAgdG9wOiBwYXJzZSh0aGlzLiQuY3JvcFRvcCBhcyBIVE1MSW5wdXRFbGVtZW50IHwgdW5kZWZpbmVkKSxcbiAgICAgICAgICAgICAgICBib3R0b206IHBhcnNlKHRoaXMuJC5jcm9wQm90dG9tIGFzIEhUTUxJbnB1dEVsZW1lbnQgfCB1bmRlZmluZWQpLFxuICAgICAgICAgICAgICAgIGxlZnQ6IHBhcnNlKHRoaXMuJC5jcm9wTGVmdCBhcyBIVE1MSW5wdXRFbGVtZW50IHwgdW5kZWZpbmVkKSxcbiAgICAgICAgICAgICAgICByaWdodDogcGFyc2UodGhpcy4kLmNyb3BSaWdodCBhcyBIVE1MSW5wdXRFbGVtZW50IHwgdW5kZWZpbmVkKSxcbiAgICAgICAgICAgIH07XG4gICAgICAgIH07XG5cbiAgICAgICAgbGV0IHN0YXR1c01lc3NhZ2UgPSAoKSA9PiB0KCdzdGF0dXNfZW1wdHknKTtcbiAgICAgICAgY29uc3QgcmVmcmVzaFN0YXR1cyA9ICgpID0+IHtcbiAgICAgICAgICAgIGNvbnN0IG1lc3NhZ2UgPSBzdGF0dXNNZXNzYWdlKCk7XG4gICAgICAgICAgICB0aGlzLiQuc3RhdHVzIS50ZXh0Q29udGVudCA9IG1lc3NhZ2U7XG4gICAgICAgICAgICB0aGlzLiQuc3RhdHVzIS50aXRsZSA9IG1lc3NhZ2U7XG4gICAgICAgIH07XG4gICAgICAgIGNvbnN0IHNldFN0YXR1cyA9IChtZXNzYWdlOiAoKSA9PiBzdHJpbmcsIGVycm9yID0gZmFsc2UpID0+IHtcbiAgICAgICAgICAgIHN0YXR1c01lc3NhZ2UgPSBtZXNzYWdlO1xuICAgICAgICAgICAgdGhpcy4kLnN0YXR1cyEuc2V0QXR0cmlidXRlKCdkYXRhLWVycm9yJywgU3RyaW5nKGVycm9yKSk7XG4gICAgICAgICAgICByZWZyZXNoU3RhdHVzKCk7XG4gICAgICAgIH07XG4gICAgICAgIGNvbnN0IHVwZGF0ZU92ZXJ2aWV3Q29udHJvbHMgPSAoKSA9PiB7XG4gICAgICAgICAgICB0aGlzLiQuem9vbVZhbHVlIS50ZXh0Q29udGVudCA9IGAke01hdGgucm91bmQob3ZlcnZpZXdWaWV3Lnpvb20gKiAxMDApfSVgO1xuICAgICAgICAgICAgKHRoaXMuJC5yZXNldFpvb21CdG4hIGFzIEhUTUxFbGVtZW50ICYgeyBkaXNhYmxlZDogYm9vbGVhbiB9KS5kaXNhYmxlZCA9ICFpbWdFbGVtZW50IHx8IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmcgfHwgISFwYW5uaW5nIHx8XG4gICAgICAgICAgICAgICAgb3ZlcnZpZXdWaWV3Lnpvb20gPT09IDEgJiYgb3ZlcnZpZXdWaWV3Lm9mZnNldFggPT09IDAgJiYgb3ZlcnZpZXdWaWV3Lm9mZnNldFkgPT09IDA7XG4gICAgICAgIH07XG4gICAgICAgIGNvbnN0IHVwZGF0ZUV4cG9ydEJ1dHRvbnMgPSAoKSA9PiB7XG4gICAgICAgICAgICBsZXQgdmFsaWQgPSBmYWxzZTtcbiAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgY29uc3QgcmVjdHMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICAgICAgdmFsaWQgPSAhYWxpZ25tZW50RW5hYmxlZCB8fCByZWN0cy5ldmVyeSgoXywgaW5kZXgpID0+IGFuY2hvcnNbaW5kZXhdKTtcbiAgICAgICAgICAgICAgICBpZiAodmFsaWQgJiYgYWxpZ25tZW50RW5hYmxlZCkge1xuICAgICAgICAgICAgICAgICAgICByZWFkQWxpZ25tZW50KHJlY3RzKTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICB9IGNhdGNoIHsgdmFsaWQgPSBmYWxzZTsgLyogSW52YWxpZCBzZXR0aW5ncyBhcmUgZXhwbGFpbmVkIGJ5IGRyYXdJbWFnZS4gKi8gfVxuICAgICAgICAgICAgZm9yIChjb25zdCBrZXkgb2YgWydzbGljZUJ0bicsICdwbGlzdEJ0biddIGFzIGNvbnN0KSB7XG4gICAgICAgICAgICAgICAgKHRoaXMuJFtrZXldISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfSkuZGlzYWJsZWQgPSBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhIWRyYWdnaW5nIHx8ICEhcGFubmluZyB8fCAhaW1nRWxlbWVudCB8fCAhdmFsaWQ7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBmb3IgKGNvbnN0IGtleSBvZiBbJ3JvdycsICdjb2x1bW4nLCAnY3JvcFRvcCcsICdjcm9wQm90dG9tJywgJ2Nyb3BMZWZ0JywgJ2Nyb3BSaWdodCcsICdwb3dlck9mVHdvJywgJ2VkZ2VQYWRkaW5nJ10gYXMgY29uc3QpIHtcbiAgICAgICAgICAgICAgICAodGhpcy4kW2tleV0hIGFzIEhUTUxJbnB1dEVsZW1lbnQpLmRpc2FibGVkID0gbG9hZGluZyB8fCBleHBvcnRpbmcgfHwgISFkcmFnZ2luZyB8fCAhIXBhbm5pbmc7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBsYW5ndWFnZVNlbGVjdC5kaXNhYmxlZCA9IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmcgfHwgISFwYW5uaW5nO1xuICAgICAgICAgICAgKHRoaXMuJC5waWNrQ2VudGVyQnRuISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfSkuZGlzYWJsZWQgPSBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhIWRyYWdnaW5nIHx8ICEhcGFubmluZyB8fCAhaW1nRWxlbWVudDtcbiAgICAgICAgICAgICh0aGlzLiQucmVzZXRDZW50ZXJCdG4hIGFzIEhUTUxFbGVtZW50ICYgeyBkaXNhYmxlZDogYm9vbGVhbiB9KS5kaXNhYmxlZCA9IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmcgfHwgISFwYW5uaW5nIHx8ICFhbGlnbm1lbnRFbmFibGVkO1xuICAgICAgICAgICAgKHRoaXMuJC5yZXNldEdyaWRCdG4hIGFzIEhUTUxFbGVtZW50ICYgeyBkaXNhYmxlZDogYm9vbGVhbiB9KS5kaXNhYmxlZCA9IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmcgfHwgISFwYW5uaW5nIHx8ICFpbWdFbGVtZW50IHx8XG4gICAgICAgICAgICAgICAgKCFjdXN0b21HcmlkLmNvbHVtbnMgJiYgIWN1c3RvbUdyaWQucm93cyk7XG4gICAgICAgICAgICB1cGRhdGVPdmVydmlld0NvbnRyb2xzKCk7XG4gICAgICAgIH07XG4gICAgICAgIGNvbnN0IHJlZnJlc2hPdXRwdXRzID0gYXN5bmMgKGRpcmVjdG9yeTogc3RyaW5nKSA9PiB7XG4gICAgICAgICAgICBjb25zdCBhc3NldFBhdGggPSByZWxhdGl2ZShqb2luKEVkaXRvci5Qcm9qZWN0LnBhdGgsICdhc3NldHMnKSwgZGlyZWN0b3J5KTtcbiAgICAgICAgICAgIGlmIChpc0Fic29sdXRlKGFzc2V0UGF0aCkgfHwgYXNzZXRQYXRoID09PSAnLi4nIHx8IGFzc2V0UGF0aC5zdGFydHNXaXRoKCcuLi8nKSB8fCBhc3NldFBhdGguc3RhcnRzV2l0aCgnLi5cXFxcJykpIHtcbiAgICAgICAgICAgICAgICByZXR1cm4gZmFsc2U7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBjb25zdCB1cmwgPSBgZGI6Ly9hc3NldHMke2Fzc2V0UGF0aCA/IGAvJHthc3NldFBhdGgucmVwbGFjZSgvXFxcXC9nLCAnLycpfWAgOiAnJ31gO1xuICAgICAgICAgICAgY29uc3QgcmVmcmVzaGVkID0gYXdhaXQgRWRpdG9yLk1lc3NhZ2UucmVxdWVzdCgnYXNzZXQtZGInLCAncmVmcmVzaC1hc3NldCcsIHVybCk7XG4gICAgICAgICAgICBpZiAoIXJlZnJlc2hlZCkge1xuICAgICAgICAgICAgICAgIHRocm93IG5ldyBMb2NhbGl6ZWRFcnJvcignZXJyb3JfcmVmcmVzaCcpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgcmV0dXJuIHRydWU7XG4gICAgICAgIH07XG4gICAgICAgIHBhbmVsQ2xvc2VHdWFyZHMuc2V0KHRoaXMsICgpID0+IHtcbiAgICAgICAgICAgIGlmIChleHBvcnRpbmcpIHtcbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoKCkgPT4gdCgnZXhwb3J0X2Nsb3NlX3dhaXQnKSk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICByZXR1cm4gIWV4cG9ydGluZztcbiAgICAgICAgfSk7XG5cbiAgICAgICAgY29uc3QgcmVhZFNsaWNlcyA9ICgpID0+IHtcbiAgICAgICAgICAgIGNvbnN0IHJvd3MgPSBOdW1iZXIoKHRoaXMuJC5yb3chIGFzIEhUTUxJbnB1dEVsZW1lbnQpLnZhbHVlKTtcbiAgICAgICAgICAgIGNvbnN0IGNvbHVtbnMgPSBOdW1iZXIoKHRoaXMuJC5jb2x1bW4hIGFzIEhUTUxJbnB1dEVsZW1lbnQpLnZhbHVlKTtcbiAgICAgICAgICAgIGNvbnN0IGNyb3AgPSByZWFkQ3JvcCgpO1xuICAgICAgICAgICAgY29uc3Qga2V5ID0gSlNPTi5zdHJpbmdpZnkoW2ltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJvd3MsIGNvbHVtbnMsIGNyb3BdKTtcbiAgICAgICAgICAgIGNvbnN0IHNhbWVTZXR0aW5ncyA9IGtleSA9PT0gZ3JpZFNldHRpbmdzS2V5O1xuICAgICAgICAgICAgY29uc3QgcmVjdHMgPSBjb21wdXRlU2xpY2VzKGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJvd3MsIGNvbHVtbnMsIGNyb3AsIHNhbWVTZXR0aW5ncyA/IGN1c3RvbUdyaWQgOiB7fSk7XG4gICAgICAgICAgICBpZiAoIXNhbWVTZXR0aW5ncykge1xuICAgICAgICAgICAgICAgIGlmIChncmlkU2V0dGluZ3NLZXkpIHtcbiAgICAgICAgICAgICAgICAgICAgYW5jaG9yVW5kby5sZW5ndGggPSAwO1xuICAgICAgICAgICAgICAgICAgICBhbmNob3JzID0gW107XG4gICAgICAgICAgICAgICAgICAgIHNlbGVjdGVkQW5jaG9yID0gLTE7XG4gICAgICAgICAgICAgICAgICAgIHBpY2tpbmcgPSBhbGlnbm1lbnRFbmFibGVkO1xuICAgICAgICAgICAgICAgICAgICBjb250aW51b3VzUGlja2luZyA9IGZhbHNlO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBjdXN0b21HcmlkID0ge307XG4gICAgICAgICAgICAgICAgc2VsZWN0ZWRCb3VuZGFyeSA9IGhvdmVyZWRCb3VuZGFyeSA9IG51bGw7XG4gICAgICAgICAgICAgICAgZ3JpZFNldHRpbmdzS2V5ID0ga2V5O1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgcmV0dXJuIHJlY3RzO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IGltYWdlU3RhdHVzID0gKCkgPT4gdCgnaW1hZ2Vfc3RhdHVzJywgeyBmaWxlOiB0ZXh0dXJlRmlsZU5hbWUsIHdpZHRoOiBpbWdOYXRpdmVXaWR0aCwgaGVpZ2h0OiBpbWdOYXRpdmVIZWlnaHQgfSk7XG5cbiAgICAgICAgY29uc3QgcmVhZEFsaWdubWVudCA9IChyZWN0czogUmVuZGVyU2xpY2VbXSkgPT4ge1xuICAgICAgICAgICAgaWYgKCFhbGlnbm1lbnRFbmFibGVkKSB7IHJldHVybiBudWxsOyB9XG4gICAgICAgICAgICBpZiAoIXNvdXJjZVBpeGVscykge1xuICAgICAgICAgICAgICAgIHZhbGlkYXRlQ2FudmFzU2l6ZShpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0KTtcbiAgICAgICAgICAgICAgICBjb25zdCBhbmFseXNpc0NhbnZhcyA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2NhbnZhcycpO1xuICAgICAgICAgICAgICAgIGFuYWx5c2lzQ2FudmFzLndpZHRoID0gaW1nTmF0aXZlV2lkdGg7XG4gICAgICAgICAgICAgICAgYW5hbHlzaXNDYW52YXMuaGVpZ2h0ID0gaW1nTmF0aXZlSGVpZ2h0O1xuICAgICAgICAgICAgICAgIGNvbnN0IGNvbnRleHQgPSBhbmFseXNpc0NhbnZhcy5nZXRDb250ZXh0KCcyZCcsIHsgd2lsbFJlYWRGcmVxdWVudGx5OiB0cnVlIH0pO1xuICAgICAgICAgICAgICAgIGlmICghY29udGV4dCkgeyB0aHJvdyBuZXcgTG9jYWxpemVkRXJyb3IoJ2Vycm9yX3BpeGVscycpOyB9XG4gICAgICAgICAgICAgICAgY29udGV4dC5kcmF3SW1hZ2UoaW1nRWxlbWVudCwgMCwgMCk7XG4gICAgICAgICAgICAgICAgc291cmNlUGl4ZWxzID0gY29udGV4dC5nZXRJbWFnZURhdGEoMCwgMCwgaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCkuZGF0YTtcbiAgICAgICAgICAgICAgICBhbmFseXNpc0NhbnZhcy53aWR0aCA9IGFuYWx5c2lzQ2FudmFzLmhlaWdodCA9IDE7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBjb25zdCBrZXkgPSBKU09OLnN0cmluZ2lmeShyZWN0cyk7XG4gICAgICAgICAgICBpZiAoY29udGVudEtleSAhPT0ga2V5KSB7XG4gICAgICAgICAgICAgICAgY29udGVudEJvdW5kcyA9IGZpbmRDb250ZW50Qm91bmRzKGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHNvdXJjZVBpeGVscywgcmVjdHMpO1xuICAgICAgICAgICAgICAgIGNvbnRlbnRLZXkgPSBrZXk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICByZXR1cm4gY29tcHV0ZUFsaWdubWVudChyZWN0cywgYW5jaG9ycywgKHRoaXMuJC5wb3dlck9mVHdvISBhcyBIVE1MSW5wdXRFbGVtZW50KS5jaGVja2VkLFxuICAgICAgICAgICAgICAgIE51bWJlcigodGhpcy4kLmVkZ2VQYWRkaW5nISBhcyBIVE1MSW5wdXRFbGVtZW50KS52YWx1ZSksIGNvbnRlbnRCb3VuZHMpO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IHVwZGF0ZUFsaWdubWVudEluZm8gPSAocmVjdHM6IFJlbmRlclNsaWNlW10sIGxheW91dCA9IHJlYWRBbGlnbm1lbnQocmVjdHMpKSA9PiB7XG4gICAgICAgICAgICBjb25zdCBjb3VudCA9IHJlY3RzLmZpbHRlcigoXywgaW5kZXgpID0+IGFuY2hvcnNbaW5kZXhdKS5sZW5ndGg7XG4gICAgICAgICAgICB0aGlzLiQucGlja0NlbnRlckJ0biEudGV4dENvbnRlbnQgPSB0KHBpY2tpbmcgPyAnZmluaXNoX3BpY2tpbmcnIDogYWxpZ25tZW50RW5hYmxlZCA/ICdhZGp1c3RfcG9pbnRzJyA6ICdwaWNrX3BvaW50cycpO1xuICAgICAgICAgICAgdGhpcy4kLnBpY2tDZW50ZXJCdG4hLnNldEF0dHJpYnV0ZSgnYXJpYS1wcmVzc2VkJywgU3RyaW5nKHBpY2tpbmcpKTtcbiAgICAgICAgICAgIHRoaXMuJC5wcmV2aWV3SW1nIS5zZXRBdHRyaWJ1dGUoJ2RhdGEtcGlja2luZycsIFN0cmluZyhwaWNraW5nKSk7XG4gICAgICAgICAgICBjb25zdCBuZXh0ID0gcmVjdHMuZmluZCgoXywgaW5kZXgpID0+ICFhbmNob3JzW2luZGV4XSk7XG4gICAgICAgICAgICBjb25zdCBzZWxlY3RlZCA9IHJlY3RzW3NlbGVjdGVkQW5jaG9yXTtcbiAgICAgICAgICAgIGNvbnN0IHBvaW50ID0gYW5jaG9yc1tzZWxlY3RlZEFuY2hvcl07XG4gICAgICAgICAgICBjb25zdCBzZWxlY3Rpb24gPSBzZWxlY3RlZCAmJiBwb2ludCA/IHQoJ2FsaWdubWVudF9zZWxlY3RlZCcsIHsgcm93OiBzZWxlY3RlZC5yb3cgKyAxLCBjb2x1bW46IHNlbGVjdGVkLmNvbCArIDEsXG4gICAgICAgICAgICAgICAgeDogcG9pbnQueCwgeTogcG9pbnQueSB9KSA6ICcnO1xuICAgICAgICAgICAgY29uc3QgY29tcGxldGVkID0gdChwaWNraW5nICYmIGNvbnRpbnVvdXNQaWNraW5nID8gJ2FsaWdubWVudF9jb250aW51b3VzJyA6ICdhbGlnbm1lbnRfY29tcGxldGUnKTtcbiAgICAgICAgICAgIHRoaXMuJC5hbGlnbm1lbnRJbmZvIS50ZXh0Q29udGVudCA9IGxheW91dFxuICAgICAgICAgICAgICAgID8gdCgnYWxpZ25tZW50X2luZm8nLCB7IGNvdW50LCB0b3RhbDogcmVjdHMubGVuZ3RoLFxuICAgICAgICAgICAgICAgICAgICBwcm9ncmVzczogbmV4dCA/IHQoJ2FsaWdubWVudF9uZXh0JywgeyByb3c6IG5leHQucm93ICsgMSwgY29sdW1uOiBuZXh0LmNvbCArIDEgfSkgOiBjb21wbGV0ZWQsXG4gICAgICAgICAgICAgICAgICAgIGNvbnRlbnRXaWR0aDogbGF5b3V0LmNvbnRlbnRXaWR0aCwgY29udGVudEhlaWdodDogbGF5b3V0LmNvbnRlbnRIZWlnaHQsXG4gICAgICAgICAgICAgICAgICAgIGZyYW1lV2lkdGg6IGxheW91dC5mcmFtZVdpZHRoLCBmcmFtZUhlaWdodDogbGF5b3V0LmZyYW1lSGVpZ2h0LCAuLi5sYXlvdXQucGFkZGluZyxcbiAgICAgICAgICAgICAgICAgICAgeDogbGF5b3V0LmFuY2hvci54LCB5OiBsYXlvdXQuYW5jaG9yLnksIHRleHR1cmVXaWR0aDogbGF5b3V0LnRleHR1cmVXaWR0aCwgdGV4dHVyZUhlaWdodDogbGF5b3V0LnRleHR1cmVIZWlnaHQsIHNlbGVjdGlvbiB9KVxuICAgICAgICAgICAgICAgIDogdCgnYWxpZ25tZW50X2hlbHBfZGV0YWlsZWQnKTtcbiAgICAgICAgICAgIHRoaXMuJC5hbGlnbm1lbnRJbmZvIS5zZXRBdHRyaWJ1dGUoJ2RhdGEtZXJyb3InLCAnZmFsc2UnKTtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCB1cGRhdGVHcmlkSW5mbyA9IChyZWN0czogU2xpY2VSZWN0W10pID0+IHtcbiAgICAgICAgICAgIGNvbnN0IHdpZHRocyA9IHJlY3RzLmZpbHRlcihyZWN0ID0+IHJlY3Qucm93ID09PSAwKS5tYXAocmVjdCA9PiByZWN0LndpZHRoKTtcbiAgICAgICAgICAgIGNvbnN0IGhlaWdodHMgPSByZWN0cy5maWx0ZXIocmVjdCA9PiByZWN0LmNvbCA9PT0gMCkubWFwKHJlY3QgPT4gcmVjdC5oZWlnaHQpO1xuICAgICAgICAgICAgY29uc3Qgc3VtbWFyaXplID0gKHZhbHVlczogbnVtYmVyW10pID0+IHZhbHVlcy5zbGljZSgwLCAxMikuam9pbignIC8gJykgKyAodmFsdWVzLmxlbmd0aCA+IDEyID8gJyAvIOKApicgOiAnJyk7XG4gICAgICAgICAgICBjb25zdCBhY3RpdmUgPSBkcmFnZ2luZz8uYm91bmRhcnkgfHwgaG92ZXJlZEJvdW5kYXJ5IHx8IHNlbGVjdGVkQm91bmRhcnk7XG4gICAgICAgICAgICBjb25zdCBjb29yZGluYXRlID0gYWN0aXZlID8gKGFjdGl2ZS5heGlzID09PSAnY29sdW1uJyA/IGdyaWRMaW5lcyhyZWN0cykuY29sdW1ucyA6IGdyaWRMaW5lcyhyZWN0cykucm93cylbYWN0aXZlLmluZGV4XSA6IHVuZGVmaW5lZDtcbiAgICAgICAgICAgIHRoaXMuJC5ncmlkSW5mbyEudGV4dENvbnRlbnQgPSB0KCdncmlkX2luZm8nLCB7IHdpZHRoczogc3VtbWFyaXplKHdpZHRocyksIGhlaWdodHM6IHN1bW1hcml6ZShoZWlnaHRzKSxcbiAgICAgICAgICAgICAgICBkZXRhaWw6IGFjdGl2ZSAmJiBjb29yZGluYXRlICE9PSB1bmRlZmluZWRcbiAgICAgICAgICAgICAgICAgICAgPyB0KGFjdGl2ZS5heGlzID09PSAnY29sdW1uJyA/ICdncmlkX2NvbHVtbicgOiAnZ3JpZF9yb3cnLCB7IGluZGV4OiBhY3RpdmUuaW5kZXggKyAxLCBjb29yZGluYXRlIH0pXG4gICAgICAgICAgICAgICAgICAgIDogdCgnZ3JpZF9kcmFnJykgfSk7XG4gICAgICAgICAgICBjYW52YXMuc2V0QXR0cmlidXRlKCdkYXRhLWdyaWQtYXhpcycsIChkcmFnZ2luZz8uYm91bmRhcnkgfHwgaG92ZXJlZEJvdW5kYXJ5KT8uYXhpcyB8fCAnJyk7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgZHJhd0ltYWdlID0gKHVwZGF0ZVN0YXR1cyA9IGZhbHNlLCByZXNldFBsYXliYWNrID0gZmFsc2UpID0+IHtcbiAgICAgICAgICAgIGlmICghaW1nRWxlbWVudCkge1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgY29uc3QgcmVjdHMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICAgICAgY29uc3QgbGF5b3V0ID0gY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJlY3RzKTtcbiAgICAgICAgICAgICAgICBjb25zdCBhbGlnbm1lbnQgPSByZWFkQWxpZ25tZW50KHJlY3RzKTtcbiAgICAgICAgICAgICAgICBjb25zdCBmcmFtZXMgPSBhbGlnbm1lbnQ/LmZyYW1lcyB8fCByZWN0cztcbiAgICAgICAgICAgICAgICBkcmF3T3ZlcnZpZXcoY2FudmFzLCB0aGlzLiQucHJldmlld0ltZyEsIGltZ0VsZW1lbnQsIHJlY3RzLCBsYXlvdXQsIGFsaWdubWVudEVuYWJsZWQgPyBhbmNob3JzIDogW10sIHBpY2tpbmcsXG4gICAgICAgICAgICAgICAgICAgIGRyYWdnaW5nPy5ib3VuZGFyeSB8fCBob3ZlcmVkQm91bmRhcnkgfHwgc2VsZWN0ZWRCb3VuZGFyeSwgb3ZlcnZpZXdWaWV3KTtcbiAgICAgICAgICAgICAgICB1cGRhdGVHcmlkSW5mbyhyZWN0cyk7XG4gICAgICAgICAgICAgICAgY29uc3Qgb3BhY2l0eSA9IE51bWJlcigodGhpcy4kLm92ZXJsYXBPcGFjaXR5ISBhcyBIVE1MSW5wdXRFbGVtZW50KS52YWx1ZSk7XG4gICAgICAgICAgICAgICAgdGhpcy4kLm9wYWNpdHlWYWx1ZSEudGV4dENvbnRlbnQgPSBgJHtNYXRoLnJvdW5kKG9wYWNpdHkgKiAxMDApfSVgO1xuICAgICAgICAgICAgICAgIHRoaXMuJC5vdmVybGFwSW5mbyEudGV4dENvbnRlbnQgPSBkcmF3T3ZlcmxhcChvdmVybGFwQ2FudmFzLCB0aGlzLiQub3ZlcmxhcEFyZWEhLCBpbWdFbGVtZW50LCBmcmFtZXMsIG9wYWNpdHkpO1xuICAgICAgICAgICAgICAgIHBsYXliYWNrUmVjdHMgPSBvcmRlclNsaWNlcyhmcmFtZXMsXG4gICAgICAgICAgICAgICAgICAgICh0aGlzLiQucGxheWJhY2tPcmRlciEgYXMgSFRNTFNlbGVjdEVsZW1lbnQpLnZhbHVlID09PSAnY29sdW1uJyA/ICdjb2x1bW4nIDogJ3JvdycpO1xuICAgICAgICAgICAgICAgIGlmIChyZXNldFBsYXliYWNrKSB7XG4gICAgICAgICAgICAgICAgICAgIHBsYXllci5zZXRGcmFtZXMocGxheWJhY2tSZWN0cy5sZW5ndGgpO1xuICAgICAgICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAgICAgICAgIHJlbmRlclBsYXliYWNrKCk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIHVwZGF0ZUFsaWdubWVudEluZm8ocmVjdHMsIGFsaWdubWVudCk7XG4gICAgICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICAgICAgICAgIGlmICh1cGRhdGVTdGF0dXMpIHtcbiAgICAgICAgICAgICAgICAgICAgc2V0U3RhdHVzKCgpID0+IGltYWdlU3RhdHVzKCkgKyAobGF5b3V0LmV4cGFuZGVkID8gdCgnZXhwYW5kZWRfaW1hZ2UnLCB7IHdpZHRoOiBsYXlvdXQud2lkdGgsIGhlaWdodDogbGF5b3V0LmhlaWdodCB9KSA6ICcnKSk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgICAgICAgICAgICBjb25zdCBtZXNzYWdlID0gZXJyb3JNZXNzYWdlKGVycm9yKTtcbiAgICAgICAgICAgICAgICBkcmF3T3ZlcnZpZXcoY2FudmFzLCB0aGlzLiQucHJldmlld0ltZyEsIGltZ0VsZW1lbnQsIFtdLCBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgW10pLFxuICAgICAgICAgICAgICAgICAgICBbXSwgZmFsc2UsIG51bGwsIG92ZXJ2aWV3Vmlldyk7XG4gICAgICAgICAgICAgICAgZHJhd092ZXJsYXAob3ZlcmxhcENhbnZhcywgdGhpcy4kLm92ZXJsYXBBcmVhISwgaW1nRWxlbWVudCwgW10sIDAuMzUpO1xuICAgICAgICAgICAgICAgIHRoaXMuJC5vdmVybGFwSW5mbyEudGV4dENvbnRlbnQgPSBtZXNzYWdlO1xuICAgICAgICAgICAgICAgIHBsYXliYWNrUmVjdHMgPSBbXTtcbiAgICAgICAgICAgICAgICBwbGF5ZXIuc2V0RnJhbWVzKDApO1xuICAgICAgICAgICAgICAgIHRoaXMuJC5wbGF5YmFja0luZm8hLnRleHRDb250ZW50ID0gbWVzc2FnZTtcbiAgICAgICAgICAgICAgICB0aGlzLiQuYWxpZ25tZW50SW5mbyEudGV4dENvbnRlbnQgPSBtZXNzYWdlO1xuICAgICAgICAgICAgICAgIHRoaXMuJC5hbGlnbm1lbnRJbmZvIS5zZXRBdHRyaWJ1dGUoJ2RhdGEtZXJyb3InLCAndHJ1ZScpO1xuICAgICAgICAgICAgICAgIGZvciAoY29uc3Qga2V5IG9mIFsnc2xpY2VCdG4nLCAncGxpc3RCdG4nXSBhcyBjb25zdCkge1xuICAgICAgICAgICAgICAgICAgICAodGhpcy4kW2tleV0hIGFzIEhUTUxFbGVtZW50ICYgeyBkaXNhYmxlZDogYm9vbGVhbiB9KS5kaXNhYmxlZCA9IHRydWU7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIHNldFN0YXR1cygoKSA9PiBlcnJvck1lc3NhZ2UoZXJyb3IpLCB0cnVlKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCB1bmRvQW5jaG9yRWRpdCA9ICgpID0+IHtcbiAgICAgICAgICAgIC8vIFZhbGlkYXRlIHRoZSBjdXJyZW50IGdyaWQgZmlyc3Q7IHJlYWRTbGljZXMgY2xlYXJzIGhpc3Rvcnkgd2hlbiBpdHMgZ2VvbWV0cnkgY2hhbmdlcy5cbiAgICAgICAgICAgIHRyeSB7IHJlYWRTbGljZXMoKTsgfSBjYXRjaCB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgcHJldmlvdXMgPSBhbmNob3JVbmRvLnBvcCgpO1xuICAgICAgICAgICAgaWYgKCFwcmV2aW91cykgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGFuY2hvcnMgPSBwcmV2aW91cy5hbmNob3JzO1xuICAgICAgICAgICAgYWxpZ25tZW50RW5hYmxlZCA9IHByZXZpb3VzLmFsaWdubWVudEVuYWJsZWQ7XG4gICAgICAgICAgICBwaWNraW5nID0gcHJldmlvdXMucGlja2luZztcbiAgICAgICAgICAgIGNvbnRpbnVvdXNQaWNraW5nID0gcHJldmlvdXMuY29udGludW91c1BpY2tpbmc7XG4gICAgICAgICAgICBzZWxlY3RlZEFuY2hvciA9IHByZXZpb3VzLnNlbGVjdGVkQW5jaG9yO1xuICAgICAgICAgICAgc2VsZWN0ZWRCb3VuZGFyeSA9IGhvdmVyZWRCb3VuZGFyeSA9IG51bGw7XG4gICAgICAgICAgICBjYW52YXMuZm9jdXMoKTtcbiAgICAgICAgICAgIGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSk7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgcmVkcmF3R3JpZCA9ICgpID0+IHtcbiAgICAgICAgICAgIGlmICghaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGxldCByZWN0czogU2xpY2VSZWN0W107XG4gICAgICAgICAgICB0cnkgeyByZWN0cyA9IHJlYWRTbGljZXMoKTsgfSBjYXRjaCB7IHJldHVybjsgfVxuICAgICAgICAgICAgZHJhd092ZXJ2aWV3KGNhbnZhcywgdGhpcy4kLnByZXZpZXdJbWchLCBpbWdFbGVtZW50LCByZWN0cyxcbiAgICAgICAgICAgICAgICBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcmVjdHMpLCBhbGlnbm1lbnRFbmFibGVkID8gYW5jaG9ycyA6IFtdLCBwaWNraW5nLFxuICAgICAgICAgICAgICAgIGRyYWdnaW5nPy5ib3VuZGFyeSB8fCBob3ZlcmVkQm91bmRhcnkgfHwgc2VsZWN0ZWRCb3VuZGFyeSwgb3ZlcnZpZXdWaWV3KTtcbiAgICAgICAgICAgIHVwZGF0ZUdyaWRJbmZvKHJlY3RzKTtcbiAgICAgICAgICAgIHVwZGF0ZU92ZXJ2aWV3Q29udHJvbHMoKTtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCBncmlkUG9pbnRlciA9IChldmVudDogeyBjbGllbnRYOiBudW1iZXI7IGNsaWVudFk6IG51bWJlciB9LCByZWN0czogU2xpY2VSZWN0W10pID0+IHtcbiAgICAgICAgICAgIGNvbnN0IGJvdW5kcyA9IGNhbnZhcy5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcbiAgICAgICAgICAgIGlmICghYm91bmRzLndpZHRoIHx8ICFib3VuZHMuaGVpZ2h0KSB7IHJldHVybiBudWxsOyB9XG4gICAgICAgICAgICBjb25zdCBsYXlvdXQgPSBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcmVjdHMpO1xuICAgICAgICAgICAgY29uc3QgcG9pbnQgPSBvdmVydmlld1NvdXJjZVBvaW50KGNhbnZhcy53aWR0aCwgY2FudmFzLmhlaWdodCwgbGF5b3V0LFxuICAgICAgICAgICAgICAgIChldmVudC5jbGllbnRYIC0gYm91bmRzLmxlZnQpICogY2FudmFzLndpZHRoIC8gYm91bmRzLndpZHRoLFxuICAgICAgICAgICAgICAgIChldmVudC5jbGllbnRZIC0gYm91bmRzLnRvcCkgKiBjYW52YXMuaGVpZ2h0IC8gYm91bmRzLmhlaWdodCwgb3ZlcnZpZXdWaWV3KTtcbiAgICAgICAgICAgIGNvbnN0IHNjYWxlID0gb3ZlcnZpZXdUcmFuc2Zvcm0oY2FudmFzLndpZHRoLCBjYW52YXMuaGVpZ2h0LCBsYXlvdXQsIG92ZXJ2aWV3Vmlldykuc2NhbGU7XG4gICAgICAgICAgICBjb25zdCBoaXQgPSBoaXRHcmlkQm91bmRhcnkocmVjdHMsIHBvaW50LngsIHBvaW50LnksXG4gICAgICAgICAgICAgICAgNiAqIGNhbnZhcy53aWR0aCAvIGJvdW5kcy53aWR0aCAvIHNjYWxlLCA2ICogY2FudmFzLmhlaWdodCAvIGJvdW5kcy5oZWlnaHQgLyBzY2FsZSk7XG4gICAgICAgICAgICByZXR1cm4geyBwb2ludCwgaGl0IH07XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgcmVzZXRPdmVydmlldyA9ICgpID0+IHtcbiAgICAgICAgICAgIGlmICghaW1nRWxlbWVudCB8fCBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZyB8fCBwYW5uaW5nKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgb3ZlcnZpZXdWaWV3ID0geyB6b29tOiAxLCBvZmZzZXRYOiAwLCBvZmZzZXRZOiAwIH07XG4gICAgICAgICAgICBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICB9O1xuICAgICAgICB0aGlzLiQucmVzZXRab29tQnRuIS5vbmNsaWNrID0gcmVzZXRPdmVydmlldztcbiAgICAgICAgdGhpcy4kLnByZXZpZXdJbWchLmFkZEV2ZW50TGlzdGVuZXIoJ3doZWVsJywgZXZlbnQgPT4ge1xuICAgICAgICAgICAgaWYgKCFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgIGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8IHBhbm5pbmcgfHwgIWV2ZW50LmRlbHRhWSkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGxldCByZWN0czogU2xpY2VSZWN0W107XG4gICAgICAgICAgICB0cnkgeyByZWN0cyA9IHJlYWRTbGljZXMoKTsgfSBjYXRjaCB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgYm91bmRzID0gY2FudmFzLmdldEJvdW5kaW5nQ2xpZW50UmVjdCgpO1xuICAgICAgICAgICAgaWYgKCFib3VuZHMud2lkdGggfHwgIWJvdW5kcy5oZWlnaHQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBsYXlvdXQgPSBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcmVjdHMpO1xuICAgICAgICAgICAgY29uc3QgZGVsdGEgPSBldmVudC5kZWx0YVkgKiAoZXZlbnQuZGVsdGFNb2RlID09PSAxID8gMTYgOiBldmVudC5kZWx0YU1vZGUgPT09IDIgPyBjYW52YXMuaGVpZ2h0IDogMSk7XG4gICAgICAgICAgICBvdmVydmlld1ZpZXcgPSB6b29tT3ZlcnZpZXdBdChjYW52YXMud2lkdGgsIGNhbnZhcy5oZWlnaHQsIGxheW91dCwgb3ZlcnZpZXdWaWV3LFxuICAgICAgICAgICAgICAgIE1hdGguZXhwKE1hdGgubWF4KC0xLCBNYXRoLm1pbigxLCAtZGVsdGEgKiAwLjAwMikpKSxcbiAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WCAtIGJvdW5kcy5sZWZ0KSAqIGNhbnZhcy53aWR0aCAvIGJvdW5kcy53aWR0aCxcbiAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WSAtIGJvdW5kcy50b3ApICogY2FudmFzLmhlaWdodCAvIGJvdW5kcy5oZWlnaHQpO1xuICAgICAgICAgICAgaG92ZXJlZEJvdW5kYXJ5ID0gZ3JpZFBvaW50ZXIoZXZlbnQsIHJlY3RzKT8uaGl0IHx8IG51bGw7XG4gICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgIH0sIHsgcGFzc2l2ZTogZmFsc2UgfSk7XG5cbiAgICAgICAgY29uc3QgdXBkYXRlT3ZlcnZpZXdQYW4gPSAoZXZlbnQ6IHsgY2xpZW50WDogbnVtYmVyOyBjbGllbnRZOiBudW1iZXIgfSkgPT4ge1xuICAgICAgICAgICAgaWYgKCFwYW5uaW5nKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgYm91bmRzID0gY2FudmFzLmdldEJvdW5kaW5nQ2xpZW50UmVjdCgpO1xuICAgICAgICAgICAgb3ZlcnZpZXdWaWV3ID0gcGFuT3ZlcnZpZXdCeShib3VuZHMud2lkdGgsIGJvdW5kcy5oZWlnaHQsIHBhbm5pbmcudmlldyxcbiAgICAgICAgICAgICAgICBldmVudC5jbGllbnRYIC0gcGFubmluZy5zdGFydFgsIGV2ZW50LmNsaWVudFkgLSBwYW5uaW5nLnN0YXJ0WSk7XG4gICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgIH07XG4gICAgICAgIGNvbnN0IGZpbmlzaE92ZXJ2aWV3UGFuID0gKGNhbmNlbCA9IGZhbHNlKSA9PiB7XG4gICAgICAgICAgICBpZiAoIXBhbm5pbmcpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBwYW4gPSBwYW5uaW5nO1xuICAgICAgICAgICAgcGFubmluZyA9IG51bGw7XG4gICAgICAgICAgICBpZiAoY2FuY2VsKSB7IG92ZXJ2aWV3VmlldyA9IHBhbi52aWV3OyB9XG4gICAgICAgICAgICBjYW52YXMuc2V0QXR0cmlidXRlKCdkYXRhLXBhbm5pbmcnLCAnZmFsc2UnKTtcbiAgICAgICAgICAgIGlmIChjYW52YXMuaGFzUG9pbnRlckNhcHR1cmUocGFuLnBvaW50ZXJJZCkpIHsgY2FudmFzLnJlbGVhc2VQb2ludGVyQ2FwdHVyZShwYW4ucG9pbnRlcklkKTsgfVxuICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IGFwcGx5Qm91bmRhcnkgPSAoYm91bmRhcnk6IEdyaWRCb3VuZGFyeSwgcG9zaXRpb246IG51bWJlcikgPT4ge1xuICAgICAgICAgICAgY29uc3QgcHJldmlvdXMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICBjb25zdCBuZXh0TGluZXMgPSBtb3ZlR3JpZEJvdW5kYXJ5KHByZXZpb3VzLCBib3VuZGFyeSwgcG9zaXRpb24pO1xuICAgICAgICAgICAgaWYgKEpTT04uc3RyaW5naWZ5KG5leHRMaW5lcykgPT09IEpTT04uc3RyaW5naWZ5KGdyaWRMaW5lcyhwcmV2aW91cykpKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgaWYgKCFkcmFnZ2luZykgeyBhbmNob3JVbmRvLmxlbmd0aCA9IDA7IH1cbiAgICAgICAgICAgIGN1c3RvbUdyaWQgPSBuZXh0TGluZXM7XG4gICAgICAgICAgICBjb25zdCBuZXh0ID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgYW5jaG9ycyA9IHJlYmFzZVNsaWNlUG9pbnRzKGRyYWdnaW5nPy5yZWN0cyB8fCBwcmV2aW91cywgbmV4dCwgZHJhZ2dpbmc/LmFuY2hvcnMgfHwgYW5jaG9ycyk7XG4gICAgICAgICAgICBpZiAoc2VsZWN0ZWRBbmNob3IgPj0gMCAmJiAhYW5jaG9yc1tzZWxlY3RlZEFuY2hvcl0pIHsgc2VsZWN0ZWRBbmNob3IgPSAtMTsgfVxuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IGZpbmlzaEJvdW5kYXJ5RHJhZyA9IChjYW5jZWwgPSBmYWxzZSkgPT4ge1xuICAgICAgICAgICAgaWYgKCFkcmFnZ2luZykgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IGRyYWcgPSBkcmFnZ2luZztcbiAgICAgICAgICAgIGRyYWdnaW5nID0gbnVsbDtcbiAgICAgICAgICAgIGlmIChncmlkRHJhd0hhbmRsZSAhPT0gbnVsbCkgeyBjYW5jZWxBbmltYXRpb25GcmFtZShncmlkRHJhd0hhbmRsZSk7IGdyaWREcmF3SGFuZGxlID0gbnVsbDsgfVxuICAgICAgICAgICAgaWYgKGNhbmNlbCkge1xuICAgICAgICAgICAgICAgIGN1c3RvbUdyaWQgPSBkcmFnLmxpbmVzO1xuICAgICAgICAgICAgICAgIGFuY2hvcnMgPSBkcmFnLmFuY2hvcnM7XG4gICAgICAgICAgICAgICAgcGlja2luZyA9IGRyYWcucGlja2luZztcbiAgICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAgICAgY29uc3QgcmVjdHMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICAgICAgaWYgKEpTT04uc3RyaW5naWZ5KGdyaWRMaW5lcyhyZWN0cykpICE9PSBKU09OLnN0cmluZ2lmeShncmlkTGluZXMoZHJhZy5yZWN0cykpKSB7IGFuY2hvclVuZG8ubGVuZ3RoID0gMDsgfVxuICAgICAgICAgICAgICAgIGlmIChhbGlnbm1lbnRFbmFibGVkICYmIHJlY3RzLnNvbWUoKF8sIGluZGV4KSA9PiAhYW5jaG9yc1tpbmRleF0pKSB7IHBpY2tpbmcgPSB0cnVlOyB9XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAoY2FudmFzLmhhc1BvaW50ZXJDYXB0dXJlKGRyYWcucG9pbnRlcklkKSkgeyBjYW52YXMucmVsZWFzZVBvaW50ZXJDYXB0dXJlKGRyYWcucG9pbnRlcklkKTsgfVxuICAgICAgICAgICAgZHJhd0ltYWdlKGZhbHNlLCB0cnVlKTtcbiAgICAgICAgfTtcblxuICAgICAgICB0aGlzLiQucmVzZXRHcmlkQnRuIS5vbmNsaWNrID0gKCkgPT4ge1xuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8IHBhbm5pbmcgfHwgIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBwcmV2aW91cyA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgIGN1c3RvbUdyaWQgPSB7fTtcbiAgICAgICAgICAgIGNvbnN0IG5leHQgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICBpZiAoSlNPTi5zdHJpbmdpZnkoZ3JpZExpbmVzKHByZXZpb3VzKSkgIT09IEpTT04uc3RyaW5naWZ5KGdyaWRMaW5lcyhuZXh0KSkpIHsgYW5jaG9yVW5kby5sZW5ndGggPSAwOyB9XG4gICAgICAgICAgICBhbmNob3JzID0gcmViYXNlU2xpY2VQb2ludHMocHJldmlvdXMsIG5leHQsIGFuY2hvcnMpO1xuICAgICAgICAgICAgc2VsZWN0ZWRCb3VuZGFyeSA9IGhvdmVyZWRCb3VuZGFyeSA9IG51bGw7XG4gICAgICAgICAgICBpZiAoYWxpZ25tZW50RW5hYmxlZCAmJiBuZXh0LnNvbWUoKF8sIGluZGV4KSA9PiAhYW5jaG9yc1tpbmRleF0pKSB7IHBpY2tpbmcgPSB0cnVlOyB9XG4gICAgICAgICAgICBkcmF3SW1hZ2UodHJ1ZSwgdHJ1ZSk7XG4gICAgICAgIH07XG5cbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJkb3duJywgZXZlbnQgPT4ge1xuICAgICAgICAgICAgaWYgKGV2ZW50LmJ1dHRvbiA9PT0gMSkge1xuICAgICAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZXZlbnQuc3RvcFByb3BhZ2F0aW9uKCk7XG4gICAgICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8IHBhbm5pbmcgfHwgIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgcGFubmluZyA9IHsgcG9pbnRlcklkOiBldmVudC5wb2ludGVySWQsIHN0YXJ0WDogZXZlbnQuY2xpZW50WCwgc3RhcnRZOiBldmVudC5jbGllbnRZLCB2aWV3OiB7IC4uLm92ZXJ2aWV3VmlldyB9IH07XG4gICAgICAgICAgICAgICAgaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgICAgICBjYW52YXMuc2V0QXR0cmlidXRlKCdkYXRhLXBhbm5pbmcnLCAndHJ1ZScpO1xuICAgICAgICAgICAgICAgIGNhbnZhcy5zZXRQb2ludGVyQ2FwdHVyZShldmVudC5wb2ludGVySWQpO1xuICAgICAgICAgICAgICAgIGNhbnZhcy5mb2N1cygpO1xuICAgICAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgICAgICAgICB1cGRhdGVFeHBvcnRCdXR0b25zKCk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKGV2ZW50LmJ1dHRvbiAhPT0gMCB8fCBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZyB8fCBwYW5uaW5nIHx8ICFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgbGV0IHJlY3RzOiBTbGljZVJlY3RbXTtcbiAgICAgICAgICAgIHRyeSB7IHJlY3RzID0gcmVhZFNsaWNlcygpOyB9IGNhdGNoIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBsb2NhdGlvbiA9IGdyaWRQb2ludGVyKGV2ZW50LCByZWN0cyk7XG4gICAgICAgICAgICBzdXBwcmVzc0dyaWRDbGljayA9IGZhbHNlO1xuICAgICAgICAgICAgaWYgKCFsb2NhdGlvbj8uaGl0KSB7XG4gICAgICAgICAgICAgICAgc2VsZWN0ZWRCb3VuZGFyeSA9IG51bGw7XG4gICAgICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICBldmVudC5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgIHNlbGVjdGVkQm91bmRhcnkgPSBob3ZlcmVkQm91bmRhcnkgPSBsb2NhdGlvbi5oaXQ7XG4gICAgICAgICAgICBzZWxlY3RlZEFuY2hvciA9IC0xO1xuICAgICAgICAgICAgc3VwcHJlc3NHcmlkQ2xpY2sgPSB0cnVlO1xuICAgICAgICAgICAgZHJhZ2dpbmcgPSB7XG4gICAgICAgICAgICAgICAgYm91bmRhcnk6IGxvY2F0aW9uLmhpdCwgcG9pbnRlcklkOiBldmVudC5wb2ludGVySWQsIHJlY3RzLFxuICAgICAgICAgICAgICAgIGFuY2hvcnM6IGFuY2hvcnMubWFwKHBvaW50ID0+IHBvaW50ID8geyAuLi5wb2ludCB9IDogdW5kZWZpbmVkKSxcbiAgICAgICAgICAgICAgICBsaW5lczogY3VzdG9tR3JpZCwgcGlja2luZyxcbiAgICAgICAgICAgIH07XG4gICAgICAgICAgICBjYW52YXMuc2V0UG9pbnRlckNhcHR1cmUoZXZlbnQucG9pbnRlcklkKTtcbiAgICAgICAgICAgIGNhbnZhcy5mb2N1cygpO1xuICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICB9KTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJtb3ZlJywgZXZlbnQgPT4ge1xuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgaWYgKHBhbm5pbmcpIHtcbiAgICAgICAgICAgICAgICBpZiAocGFubmluZy5wb2ludGVySWQgIT09IGV2ZW50LnBvaW50ZXJJZCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgICAgIGlmICghKGV2ZW50LmJ1dHRvbnMgJiA0KSkgeyBmaW5pc2hPdmVydmlld1BhbigpOyByZXR1cm47IH1cbiAgICAgICAgICAgICAgICB1cGRhdGVPdmVydmlld1BhbihldmVudCk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgbGV0IHJlY3RzOiBTbGljZVJlY3RbXTtcbiAgICAgICAgICAgIHRyeSB7IHJlY3RzID0gcmVhZFNsaWNlcygpOyB9IGNhdGNoIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBsb2NhdGlvbiA9IGdyaWRQb2ludGVyKGV2ZW50LCByZWN0cyk7XG4gICAgICAgICAgICBpZiAoIWxvY2F0aW9uKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgaWYgKGRyYWdnaW5nICYmIGRyYWdnaW5nLnBvaW50ZXJJZCA9PT0gZXZlbnQucG9pbnRlcklkKSB7XG4gICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBhcHBseUJvdW5kYXJ5KGRyYWdnaW5nLmJvdW5kYXJ5LCBkcmFnZ2luZy5ib3VuZGFyeS5heGlzID09PSAnY29sdW1uJyA/IGxvY2F0aW9uLnBvaW50LnggOiBsb2NhdGlvbi5wb2ludC55KTtcbiAgICAgICAgICAgICAgICBpZiAoZ3JpZERyYXdIYW5kbGUgPT09IG51bGwpIHtcbiAgICAgICAgICAgICAgICAgICAgZ3JpZERyYXdIYW5kbGUgPSByZXF1ZXN0QW5pbWF0aW9uRnJhbWUoKCkgPT4geyBncmlkRHJhd0hhbmRsZSA9IG51bGw7IGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSk7IH0pO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH0gZWxzZSBpZiAoSlNPTi5zdHJpbmdpZnkoaG92ZXJlZEJvdW5kYXJ5KSAhPT0gSlNPTi5zdHJpbmdpZnkobG9jYXRpb24uaGl0KSkge1xuICAgICAgICAgICAgICAgIGhvdmVyZWRCb3VuZGFyeSA9IGxvY2F0aW9uLmhpdDtcbiAgICAgICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgICAgICB9XG4gICAgICAgIH0pO1xuICAgICAgICBjYW52YXMuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcnVwJywgZXZlbnQgPT4ge1xuICAgICAgICAgICAgaWYgKHBhbm5pbmc/LnBvaW50ZXJJZCA9PT0gZXZlbnQucG9pbnRlcklkKSB7XG4gICAgICAgICAgICAgICAgdXBkYXRlT3ZlcnZpZXdQYW4oZXZlbnQpO1xuICAgICAgICAgICAgICAgIGZpbmlzaE92ZXJ2aWV3UGFuKCk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKCFkcmFnZ2luZyB8fCBkcmFnZ2luZy5wb2ludGVySWQgIT09IGV2ZW50LnBvaW50ZXJJZCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IGxvY2F0aW9uID0gZ3JpZFBvaW50ZXIoZXZlbnQsIHJlYWRTbGljZXMoKSk7XG4gICAgICAgICAgICBpZiAobG9jYXRpb24pIHsgYXBwbHlCb3VuZGFyeShkcmFnZ2luZy5ib3VuZGFyeSwgZHJhZ2dpbmcuYm91bmRhcnkuYXhpcyA9PT0gJ2NvbHVtbicgPyBsb2NhdGlvbi5wb2ludC54IDogbG9jYXRpb24ucG9pbnQueSk7IH1cbiAgICAgICAgICAgIGZpbmlzaEJvdW5kYXJ5RHJhZygpO1xuICAgICAgICB9KTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJjYW5jZWwnLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAocGFubmluZz8ucG9pbnRlcklkID09PSBldmVudC5wb2ludGVySWQpIHsgZmluaXNoT3ZlcnZpZXdQYW4odHJ1ZSk7IH1cbiAgICAgICAgICAgIGlmIChkcmFnZ2luZz8ucG9pbnRlcklkID09PSBldmVudC5wb2ludGVySWQpIHsgZmluaXNoQm91bmRhcnlEcmFnKHRydWUpOyB9XG4gICAgICAgIH0pO1xuICAgICAgICBjYW52YXMuYWRkRXZlbnRMaXN0ZW5lcignbG9zdHBvaW50ZXJjYXB0dXJlJywgZXZlbnQgPT4ge1xuICAgICAgICAgICAgaWYgKHBhbm5pbmc/LnBvaW50ZXJJZCA9PT0gZXZlbnQucG9pbnRlcklkKSB7IGZpbmlzaE92ZXJ2aWV3UGFuKCk7IH1cbiAgICAgICAgICAgIGlmIChkcmFnZ2luZz8ucG9pbnRlcklkID09PSBldmVudC5wb2ludGVySWQpIHsgZmluaXNoQm91bmRhcnlEcmFnKCk7IH1cbiAgICAgICAgfSk7XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdhdXhjbGljaycsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChldmVudC5idXR0b24gPT09IDEpIHsgZXZlbnQucHJldmVudERlZmF1bHQoKTsgZXZlbnQuc3RvcFByb3BhZ2F0aW9uKCk7IH1cbiAgICAgICAgfSk7XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVybGVhdmUnLCAoKSA9PiB7XG4gICAgICAgICAgICBpZiAoIWRyYWdnaW5nICYmICFwYW5uaW5nICYmIGhvdmVyZWRCb3VuZGFyeSkgeyBob3ZlcmVkQm91bmRhcnkgPSBudWxsOyByZWRyYXdHcmlkKCk7IH1cbiAgICAgICAgfSk7XG5cbiAgICAgICAgY29uc3QgZXhwb3J0Q29udGV4dCA9ICh3aWR0aDogbnVtYmVyLCBoZWlnaHQ6IG51bWJlcikgPT4ge1xuICAgICAgICAgICAgdmFsaWRhdGVDYW52YXNTaXplKHdpZHRoLCBoZWlnaHQpO1xuICAgICAgICAgICAgZXhwb3J0Q2FudmFzLndpZHRoID0gd2lkdGg7XG4gICAgICAgICAgICBleHBvcnRDYW52YXMuaGVpZ2h0ID0gaGVpZ2h0O1xuICAgICAgICAgICAgY29uc3QgY29udGV4dCA9IGV4cG9ydENhbnZhcy5nZXRDb250ZXh0KCcyZCcpO1xuICAgICAgICAgICAgaWYgKCFjb250ZXh0IHx8IGV4cG9ydENhbnZhcy53aWR0aCAhPT0gd2lkdGggfHwgZXhwb3J0Q2FudmFzLmhlaWdodCAhPT0gaGVpZ2h0KSB7XG4gICAgICAgICAgICAgICAgdGhyb3cgbmV3IExvY2FsaXplZEVycm9yKCdlcnJvcl9jYW52YXMnKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGNvbnRleHQuY2xlYXJSZWN0KDAsIDAsIHdpZHRoLCBoZWlnaHQpO1xuICAgICAgICAgICAgY29udGV4dC5pbWFnZVNtb290aGluZ0VuYWJsZWQgPSBmYWxzZTtcbiAgICAgICAgICAgIHJldHVybiBjb250ZXh0O1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IHBuZ0J1ZmZlciA9ICgpID0+IHtcbiAgICAgICAgICAgIGNvbnN0IGRhdGEgPSBleHBvcnRDYW52YXMudG9EYXRhVVJMKCdpbWFnZS9wbmcnKTtcbiAgICAgICAgICAgIGlmICghZGF0YS5zdGFydHNXaXRoKCdkYXRhOmltYWdlL3BuZztiYXNlNjQsJykpIHtcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgTG9jYWxpemVkRXJyb3IoJ2Vycm9yX3BuZycpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgcmV0dXJuIEJ1ZmZlci5mcm9tKGRhdGEuc3BsaXQoJywnKVsxXSwgJ2Jhc2U2NCcpO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IGRlY29kZUltYWdlID0gKHNvdXJjZTogc3RyaW5nKSA9PiBuZXcgUHJvbWlzZTxIVE1MSW1hZ2VFbGVtZW50PigocmVzb2x2ZSwgcmVqZWN0KSA9PiB7XG4gICAgICAgICAgICBjb25zdCBpbWFnZSA9IG5ldyBJbWFnZSgpO1xuICAgICAgICAgICAgaW1hZ2Uub25sb2FkID0gKCkgPT4gcmVzb2x2ZShpbWFnZSk7XG4gICAgICAgICAgICBpbWFnZS5vbmVycm9yID0gKCkgPT4gcmVqZWN0KG5ldyBMb2NhbGl6ZWRFcnJvcignZXJyb3JfZGVjb2RlJykpO1xuICAgICAgICAgICAgaW1hZ2Uuc3JjID0gc291cmNlO1xuICAgICAgICB9KTtcblxuICAgICAgICB0aGlzLiQucGlja0NlbnRlckJ0biEub25jbGljayA9ICgpID0+IHtcbiAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZyB8fCBwYW5uaW5nIHx8ICFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgYmVnaW5QaWNraW5nID0gIXBpY2tpbmc7XG4gICAgICAgICAgICBjb250aW51b3VzUGlja2luZyA9IGZhbHNlO1xuICAgICAgICAgICAgaWYgKGJlZ2luUGlja2luZykge1xuICAgICAgICAgICAgICAgIHRyeSB7IGNvbnRpbnVvdXNQaWNraW5nID0gcmVhZFNsaWNlcygpLmV2ZXJ5KChfLCBpbmRleCkgPT4gYW5jaG9yc1tpbmRleF0pOyB9XG4gICAgICAgICAgICAgICAgY2F0Y2ggeyAvKiBkcmF3SW1hZ2Uga2VlcHMgZ3JpZCB2YWxpZGF0aW9uIHZpc2libGUuICovIH1cbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGFsaWdubWVudEVuYWJsZWQgPSB0cnVlO1xuICAgICAgICAgICAgcGlja2luZyA9IGJlZ2luUGlja2luZztcbiAgICAgICAgICAgIGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSk7XG4gICAgICAgICAgICBjYW52YXMuZm9jdXMoKTtcbiAgICAgICAgfTtcbiAgICAgICAgdGhpcy4kLnJlc2V0Q2VudGVyQnRuIS5vbmNsaWNrID0gKCkgPT4ge1xuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8IHBhbm5pbmcpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBpZiAoYW5jaG9ycy5zb21lKHBvaW50ID0+IHBvaW50KSkgeyByZW1lbWJlckFuY2hvckVkaXQoKTsgfVxuICAgICAgICAgICAgYWxpZ25tZW50RW5hYmxlZCA9IGZhbHNlO1xuICAgICAgICAgICAgcGlja2luZyA9IGZhbHNlO1xuICAgICAgICAgICAgY29udGludW91c1BpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgIGFuY2hvcnMgPSBbXTtcbiAgICAgICAgICAgIHNlbGVjdGVkQW5jaG9yID0gLTE7XG4gICAgICAgICAgICBkcmF3SW1hZ2UodHJ1ZSwgdHJ1ZSk7XG4gICAgICAgICAgICBjYW52YXMuZm9jdXMoKTtcbiAgICAgICAgfTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgZXZlbnQgPT4ge1xuICAgICAgICAgICAgaWYgKGV2ZW50LmJ1dHRvbiAhPT0gMCB8fCBwYW5uaW5nKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgaWYgKHN1cHByZXNzR3JpZENsaWNrKSB7IHN1cHByZXNzR3JpZENsaWNrID0gZmFsc2U7IHJldHVybjsgfVxuICAgICAgICAgICAgaWYgKCFwaWNraW5nIHx8IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBjb25zdCByZWN0cyA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgICAgICBjb25zdCBsYXlvdXQgPSBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcmVjdHMpO1xuICAgICAgICAgICAgICAgIGNvbnN0IGJvdW5kcyA9IGNhbnZhcy5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcbiAgICAgICAgICAgICAgICBpZiAoIWJvdW5kcy53aWR0aCB8fCAhYm91bmRzLmhlaWdodCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgICAgICBjb25zdCBwb2ludCA9IG92ZXJ2aWV3U291cmNlUG9pbnQoY2FudmFzLndpZHRoLCBjYW52YXMuaGVpZ2h0LCBsYXlvdXQsXG4gICAgICAgICAgICAgICAgICAgIChldmVudC5jbGllbnRYIC0gYm91bmRzLmxlZnQpICogY2FudmFzLndpZHRoIC8gYm91bmRzLndpZHRoLFxuICAgICAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WSAtIGJvdW5kcy50b3ApICogY2FudmFzLmhlaWdodCAvIGJvdW5kcy5oZWlnaHQsIG92ZXJ2aWV3Vmlldyk7XG4gICAgICAgICAgICAgICAgY29uc3QgaW5kZXggPSByZWN0cy5maW5kSW5kZXgocmVjdCA9PiBwb2ludC54ID49IHJlY3QueCAmJiBwb2ludC54IDwgcmVjdC54ICsgcmVjdC53aWR0aCAmJlxuICAgICAgICAgICAgICAgICAgICBwb2ludC55ID49IHJlY3QueSAmJiBwb2ludC55IDwgcmVjdC55ICsgcmVjdC5oZWlnaHQpO1xuICAgICAgICAgICAgICAgIGlmIChpbmRleCA8IDApIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgY29uc3QgcmVjdCA9IHJlY3RzW2luZGV4XTtcbiAgICAgICAgICAgICAgICBjb25zdCBuZXh0ID0ge1xuICAgICAgICAgICAgICAgICAgICB4OiBNYXRoLm1heCgwLCBNYXRoLm1pbihyZWN0LndpZHRoLCBNYXRoLnJvdW5kKHBvaW50LnggLSByZWN0LngpKSksXG4gICAgICAgICAgICAgICAgICAgIHk6IE1hdGgubWF4KDAsIE1hdGgubWluKHJlY3QuaGVpZ2h0LCBNYXRoLnJvdW5kKHBvaW50LnkgLSByZWN0LnkpKSksXG4gICAgICAgICAgICAgICAgfTtcbiAgICAgICAgICAgICAgICBjb25zdCBwcmV2aW91cyA9IGFuY2hvcnNbaW5kZXhdO1xuICAgICAgICAgICAgICAgIGlmICghcHJldmlvdXMgfHwgcHJldmlvdXMueCAhPT0gbmV4dC54IHx8IHByZXZpb3VzLnkgIT09IG5leHQueSkge1xuICAgICAgICAgICAgICAgICAgICByZW1lbWJlckFuY2hvckVkaXQoKTtcbiAgICAgICAgICAgICAgICAgICAgYW5jaG9yc1tpbmRleF0gPSBuZXh0O1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBzZWxlY3RlZEFuY2hvciA9IGluZGV4O1xuICAgICAgICAgICAgICAgIGlmICghY29udGludW91c1BpY2tpbmcgJiYgcmVjdHMuZXZlcnkoKF8sIGZyYW1lKSA9PiBhbmNob3JzW2ZyYW1lXSkpIHsgcGlja2luZyA9IGZhbHNlOyB9XG4gICAgICAgICAgICAgICAgY2FudmFzLmZvY3VzKCk7XG4gICAgICAgICAgICAgICAgZHJhd0ltYWdlKGZhbHNlLCB0cnVlKTtcbiAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKCgpID0+IGVycm9yTWVzc2FnZShlcnJvciksIHRydWUpO1xuICAgICAgICAgICAgfVxuICAgICAgICB9KTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ2NvbnRleHRtZW51JywgZXZlbnQgPT4ge1xuICAgICAgICAgICAgaWYgKCFhbGlnbm1lbnRFbmFibGVkIHx8ICFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgIGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8IHBhbm5pbmcpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgICAgIGNvbnN0IHJlY3RzID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgICAgIGNvbnN0IHBvaW50ID0gZ3JpZFBvaW50ZXIoZXZlbnQsIHJlY3RzKT8ucG9pbnQ7XG4gICAgICAgICAgICAgICAgaWYgKCFwb2ludCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgICAgICBjb25zdCBpbmRleCA9IHJlY3RzLmZpbmRJbmRleChyZWN0ID0+IHBvaW50LnggPj0gcmVjdC54ICYmIHBvaW50LnggPCByZWN0LnggKyByZWN0LndpZHRoICYmXG4gICAgICAgICAgICAgICAgICAgIHBvaW50LnkgPj0gcmVjdC55ICYmIHBvaW50LnkgPCByZWN0LnkgKyByZWN0LmhlaWdodCk7XG4gICAgICAgICAgICAgICAgaWYgKGluZGV4IDwgMCB8fCAhYW5jaG9yc1tpbmRleF0pIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgcmVtZW1iZXJBbmNob3JFZGl0KCk7XG4gICAgICAgICAgICAgICAgYW5jaG9yc1tpbmRleF0gPSB1bmRlZmluZWQ7XG4gICAgICAgICAgICAgICAgc2VsZWN0ZWRBbmNob3IgPSBpbmRleDtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgICAgICBwaWNraW5nID0gdHJ1ZTtcbiAgICAgICAgICAgICAgICBjYW52YXMuZm9jdXMoKTtcbiAgICAgICAgICAgICAgICBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpO1xuICAgICAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoKCkgPT4gZXJyb3JNZXNzYWdlKGVycm9yKSwgdHJ1ZSk7XG4gICAgICAgICAgICB9XG4gICAgICAgIH0pO1xuICAgICAgICBjYW52YXMuYWRkRXZlbnRMaXN0ZW5lcigna2V5ZG93bicsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChldmVudC5rZXkgPT09ICdFc2NhcGUnICYmIHBhbm5pbmcpIHtcbiAgICAgICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgICAgIGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgICAgIGZpbmlzaE92ZXJ2aWV3UGFuKHRydWUpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChldmVudC5rZXkgPT09ICdFc2NhcGUnICYmIGRyYWdnaW5nKSB7XG4gICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBmaW5pc2hCb3VuZGFyeURyYWcodHJ1ZSk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKChldmVudC5jdHJsS2V5IHx8IGV2ZW50Lm1ldGFLZXkpICYmICFldmVudC5hbHRLZXkgJiYgIWV2ZW50LnNoaWZ0S2V5ICYmIGV2ZW50LmtleS50b0xvd2VyQ2FzZSgpID09PSAneicpIHtcbiAgICAgICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgICAgIGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgICAgIGlmICghbG9hZGluZyAmJiAhZXhwb3J0aW5nICYmICFkcmFnZ2luZyAmJiAhcGFubmluZyAmJiBpbWdFbGVtZW50KSB7IHVuZG9BbmNob3JFZGl0KCk7IH1cbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAobG9hZGluZyB8fCBleHBvcnRpbmcgfHwgZHJhZ2dpbmcgfHwgcGFubmluZykgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGlmICghZXZlbnQuY3RybEtleSAmJiAhZXZlbnQubWV0YUtleSAmJiBbJysnLCAnPScsICctJywgJzAnXS5pbmNsdWRlcyhldmVudC5rZXkpKSB7XG4gICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBldmVudC5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBpZiAoZXZlbnQua2V5ID09PSAnMCcpIHsgcmVzZXRPdmVydmlldygpOyByZXR1cm47IH1cbiAgICAgICAgICAgICAgICBpZiAoIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgcmVjdHMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICAgICAgICAgIG92ZXJ2aWV3VmlldyA9IHpvb21PdmVydmlld0F0KGNhbnZhcy53aWR0aCwgY2FudmFzLmhlaWdodCxcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbXB1dGVBdGxhc0xheW91dChpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByZWN0cyksIG92ZXJ2aWV3VmlldyxcbiAgICAgICAgICAgICAgICAgICAgICAgIGV2ZW50LmtleSA9PT0gJy0nID8gMSAvIDEuMiA6IDEuMiwgY2FudmFzLndpZHRoIC8gMiwgY2FudmFzLmhlaWdodCAvIDIpO1xuICAgICAgICAgICAgICAgICAgICBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgICAgICAgICAgfSBjYXRjaCB7IC8qIEdyaWQgdmFsaWRhdGlvbiByZW1haW5zIHZpc2libGUgaW4gdGhlIHN0YXR1cyBhcmVhLiAqLyB9XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKGV2ZW50LmtleSA9PT0gJ0VzY2FwZScgJiYgc2VsZWN0ZWRCb3VuZGFyeSkge1xuICAgICAgICAgICAgICAgIHNlbGVjdGVkQm91bmRhcnkgPSBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAoc2VsZWN0ZWRCb3VuZGFyeSkge1xuICAgICAgICAgICAgICAgIGNvbnN0IHZlcnRpY2FsID0gc2VsZWN0ZWRCb3VuZGFyeS5heGlzID09PSAnY29sdW1uJztcbiAgICAgICAgICAgICAgICBjb25zdCBkZWx0YSA9IGV2ZW50LmtleSA9PT0gKHZlcnRpY2FsID8gJ0Fycm93TGVmdCcgOiAnQXJyb3dVcCcpID8gLTFcbiAgICAgICAgICAgICAgICAgICAgOiBldmVudC5rZXkgPT09ICh2ZXJ0aWNhbCA/ICdBcnJvd1JpZ2h0JyA6ICdBcnJvd0Rvd24nKSA/IDEgOiAwO1xuICAgICAgICAgICAgICAgIGlmIChkZWx0YSkge1xuICAgICAgICAgICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgICAgICAgICBjb25zdCBsaW5lcyA9IGdyaWRMaW5lcyhyZWFkU2xpY2VzKCkpO1xuICAgICAgICAgICAgICAgICAgICBjb25zdCB2YWx1ZSA9ICh2ZXJ0aWNhbCA/IGxpbmVzLmNvbHVtbnMgOiBsaW5lcy5yb3dzKVtzZWxlY3RlZEJvdW5kYXJ5LmluZGV4XTtcbiAgICAgICAgICAgICAgICAgICAgYXBwbHlCb3VuZGFyeShzZWxlY3RlZEJvdW5kYXJ5LCB2YWx1ZSArIGRlbHRhICogKGV2ZW50LnNoaWZ0S2V5ID8gMTAgOiAxKSk7XG4gICAgICAgICAgICAgICAgICAgIGlmIChhbGlnbm1lbnRFbmFibGVkICYmIHJlYWRTbGljZXMoKS5zb21lKChfLCBpbmRleCkgPT4gIWFuY2hvcnNbaW5kZXhdKSkgeyBwaWNraW5nID0gdHJ1ZTsgfVxuICAgICAgICAgICAgICAgICAgICBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAobG9hZGluZyB8fCBleHBvcnRpbmcgfHwgIWFsaWdubWVudEVuYWJsZWQgfHwgIWFuY2hvcnNbc2VsZWN0ZWRBbmNob3JdKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgZGVsdGEgPSB7IEFycm93TGVmdDogWy0xLCAwXSwgQXJyb3dSaWdodDogWzEsIDBdLCBBcnJvd1VwOiBbMCwgLTFdLCBBcnJvd0Rvd246IFswLCAxXSB9W2V2ZW50LmtleV07XG4gICAgICAgICAgICBpZiAoIWRlbHRhKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgIGNvbnN0IHJlY3QgPSByZWFkU2xpY2VzKClbc2VsZWN0ZWRBbmNob3JdO1xuICAgICAgICAgICAgY29uc3QgcG9pbnQgPSBhbmNob3JzW3NlbGVjdGVkQW5jaG9yXSE7XG4gICAgICAgICAgICBjb25zdCBzdGVwID0gZXZlbnQuc2hpZnRLZXkgPyAxMCA6IDE7XG4gICAgICAgICAgICBjb25zdCBuZXh0ID0ge1xuICAgICAgICAgICAgICAgIHg6IE1hdGgubWF4KDAsIE1hdGgubWluKHJlY3Qud2lkdGgsIHBvaW50LnggKyBkZWx0YVswXSAqIHN0ZXApKSxcbiAgICAgICAgICAgICAgICB5OiBNYXRoLm1heCgwLCBNYXRoLm1pbihyZWN0LmhlaWdodCwgcG9pbnQueSArIGRlbHRhWzFdICogc3RlcCkpLFxuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIGlmIChuZXh0LnggPT09IHBvaW50LnggJiYgbmV4dC55ID09PSBwb2ludC55KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgcmVtZW1iZXJBbmNob3JFZGl0KCk7XG4gICAgICAgICAgICBhbmNob3JzW3NlbGVjdGVkQW5jaG9yXSA9IG5leHQ7XG4gICAgICAgICAgICBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpO1xuICAgICAgICB9KTtcbiAgICAgICAgdGhpcy4kLnBvd2VyT2ZUd28hLmFkZEV2ZW50TGlzdGVuZXIoJ2NoYW5nZScsICgpID0+IGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSkpO1xuICAgICAgICB0aGlzLiQuZWRnZVBhZGRpbmchLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4gZHJhd0ltYWdlKGZhbHNlLCB0cnVlKSk7XG5cbiAgICAgICAgY29uc3QgZXhwb3J0SW1hZ2VzID0gYXN5bmMgKGF0bGFzOiBib29sZWFuKSA9PiB7XG4gICAgICAgICAgICBpZiAoZXhwb3J0aW5nKSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKCgpID0+IHQoJ2V4cG9ydF93YWl0JykpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChsb2FkaW5nKSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKCgpID0+IHQoJ2V4cG9ydF9sb2FkaW5nX3dhaXQnKSk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKCFpbWdFbGVtZW50KSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKCgpID0+IHQoJ2V4cG9ydF9uZWVkX2ltYWdlJyksIHRydWUpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGV4cG9ydGluZyA9IHRydWU7XG4gICAgICAgICAgICB1cGRhdGVFeHBvcnRCdXR0b25zKCk7XG4gICAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgICAgIGNvbnN0IHJlY3RzID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgICAgIGNvbnN0IGltYWdlID0gaW1nRWxlbWVudDtcbiAgICAgICAgICAgICAgICBjb25zdCBkaXJlY3RvcnkgPSBmaWxlUGF0aDtcbiAgICAgICAgICAgICAgICBjb25zdCBuYW1lID0gZmlsZU5hbWU7XG4gICAgICAgICAgICAgICAgY29uc3QgbGF5b3V0ID0gY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJlY3RzKTtcbiAgICAgICAgICAgICAgICBjb25zdCBhbGlnbm1lbnQgPSByZWFkQWxpZ25tZW50KHJlY3RzKTtcbiAgICAgICAgICAgICAgICBpZiAoYWxpZ25tZW50ICYmICFyZWN0cy5ldmVyeSgoXywgaW5kZXgpID0+IGFuY2hvcnNbaW5kZXhdKSkge1xuICAgICAgICAgICAgICAgICAgICB0aHJvdyBuZXcgTG9jYWxpemVkRXJyb3IoJ2Vycm9yX3BvaW50c19yZXF1aXJlZCcpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBjb25zdCBmcmFtZXMgPSBhbGlnbm1lbnQ/LmZyYW1lcyB8fCByZWN0cztcbiAgICAgICAgICAgICAgICBjb25zdCByZW5kZXJTaGVldCA9ICh3aWR0aDogbnVtYmVyLCBoZWlnaHQ6IG51bWJlcikgPT4ge1xuICAgICAgICAgICAgICAgICAgICBjb25zdCBjb250ZXh0ID0gZXhwb3J0Q29udGV4dCh3aWR0aCwgaGVpZ2h0KTtcbiAgICAgICAgICAgICAgICAgICAgZm9yIChjb25zdCBmcmFtZSBvZiBmcmFtZXMpIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIGRyYXdTbGljZVBpeGVscyhjb250ZXh0LCBpbWFnZSwgZnJhbWUsIGZyYW1lLngsIGZyYW1lLnkpO1xuICAgICAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgICAgIHJldHVybiBwbmdCdWZmZXIoKTtcbiAgICAgICAgICAgICAgICB9O1xuICAgICAgICAgICAgICAgIGxldCBzYXZlZDogKCkgPT4gc3RyaW5nO1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cygoKSA9PiB0KGF0bGFzID8gJ2dlbmVyYXRpbmdfYXRsYXMnIDogJ3NsaWNpbmdfaW1hZ2VzJykpO1xuICAgICAgICAgICAgICAgIGlmIChhdGxhcykge1xuICAgICAgICAgICAgICAgICAgICBjb25zdCB0ZXh0dXJlID0gYCR7bmFtZX1fYWxpZ25lZC5wbmdgO1xuICAgICAgICAgICAgICAgICAgICBpZiAoYWxpZ25tZW50KSB7XG4gICAgICAgICAgICAgICAgICAgICAgICBhd2FpdCB3cml0ZUZpbGUoam9pbihkaXJlY3RvcnksIHRleHR1cmUpLCByZW5kZXJTaGVldChhbGlnbm1lbnQudGV4dHVyZVdpZHRoLCBhbGlnbm1lbnQudGV4dHVyZUhlaWdodCkpO1xuICAgICAgICAgICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgICAgICAgICAgY29uc3QgY29udGV4dCA9IGV4cG9ydENvbnRleHQobGF5b3V0LndpZHRoLCBsYXlvdXQuaGVpZ2h0KTtcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnRleHQuZHJhd0ltYWdlKGltYWdlLCBsYXlvdXQub2Zmc2V0WCwgbGF5b3V0Lm9mZnNldFkpO1xuICAgICAgICAgICAgICAgICAgICAgICAgYXdhaXQgd3JpdGVGaWxlKGpvaW4oZGlyZWN0b3J5LCB0ZXh0dXJlKSwgcG5nQnVmZmVyKCkpO1xuICAgICAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IGF0bGFzUGF0aCA9IGpvaW4oZGlyZWN0b3J5LCBgJHtuYW1lfS5wbGlzdGApO1xuICAgICAgICAgICAgICAgICAgICBhd2FpdCB3cml0ZUZpbGUoYXRsYXNQYXRoLFxuICAgICAgICAgICAgICAgICAgICAgICAgY3JlYXRlUGxpc3QobmFtZSwgdGV4dHVyZSwgYWxpZ25tZW50Py50ZXh0dXJlV2lkdGggfHwgbGF5b3V0LndpZHRoLFxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIGFsaWdubWVudD8udGV4dHVyZUhlaWdodCB8fCBsYXlvdXQuaGVpZ2h0LCBhbGlnbm1lbnQ/LmZyYW1lcyB8fCBsYXlvdXQucmVjdHMpKTtcbiAgICAgICAgICAgICAgICAgICAgc2F2ZWQgPSAoKSA9PiB0KCdleHBvcnRlZF9hdGxhcycsIHsgcGF0aDogYXRsYXNQYXRoLCBjb3VudDogcmVjdHMubGVuZ3RoLCB0ZXh0dXJlLFxuICAgICAgICAgICAgICAgICAgICAgICAgd2lkdGg6IGFsaWdubWVudD8udGV4dHVyZVdpZHRoIHx8IGxheW91dC53aWR0aCwgaGVpZ2h0OiBhbGlnbm1lbnQ/LnRleHR1cmVIZWlnaHQgfHwgbGF5b3V0LmhlaWdodCxcbiAgICAgICAgICAgICAgICAgICAgICAgIGZyYW1lU2l6ZTogYWxpZ25tZW50ID8gdCgnZXhwb3J0ZWRfZnJhbWVfc2l6ZScsIHsgd2lkdGg6IGFsaWdubWVudC5mcmFtZVdpZHRoLCBoZWlnaHQ6IGFsaWdubWVudC5mcmFtZUhlaWdodCB9KSA6ICcnIH0pO1xuICAgICAgICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAgICAgICAgIGZvciAoY29uc3QgZnJhbWUgb2YgZnJhbWVzKSB7XG4gICAgICAgICAgICAgICAgICAgICAgICBjb25zdCBjb250ZXh0ID0gZXhwb3J0Q29udGV4dChmcmFtZS53aWR0aCwgZnJhbWUuaGVpZ2h0KTtcbiAgICAgICAgICAgICAgICAgICAgICAgIGRyYXdTbGljZVBpeGVscyhjb250ZXh0LCBpbWFnZSwgZnJhbWUsIDAsIDApO1xuICAgICAgICAgICAgICAgICAgICAgICAgYXdhaXQgd3JpdGVGaWxlKGpvaW4oZGlyZWN0b3J5LCBgJHtuYW1lfV8ke2ZyYW1lLnJvd31fJHtmcmFtZS5jb2x9LnBuZ2ApLCBwbmdCdWZmZXIoKSk7XG4gICAgICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICAgICAgc2F2ZWQgPSAoKSA9PiB0KCdleHBvcnRlZF9zbGljZXMnLCB7IGNvdW50OiByZWN0cy5sZW5ndGgsIGRpcmVjdG9yeSwgZXhhbXBsZTogYCR7bmFtZX1fMF8wLnBuZ2AsXG4gICAgICAgICAgICAgICAgICAgICAgICBtb3JlOiByZWN0cy5sZW5ndGggPiAxID8gdCgnZXhwb3J0ZWRfbW9yZScpIDogJycsXG4gICAgICAgICAgICAgICAgICAgICAgICBhbGlnbm1lbnQ6IGFsaWdubWVudCA/IHQoJ2V4cG9ydGVkX2FsaWdubWVudCcsIHsgd2lkdGg6IGFsaWdubWVudC5mcmFtZVdpZHRoLCBoZWlnaHQ6IGFsaWdubWVudC5mcmFtZUhlaWdodCB9KSA6ICcnIH0pO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoKCkgPT4gYCR7c2F2ZWQoKX0gwrcgJHt0KCdyZWZyZXNoaW5nX2Fzc2V0cycpfWApO1xuICAgICAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IHJlZnJlc2hlZCA9IGF3YWl0IHJlZnJlc2hPdXRwdXRzKGRpcmVjdG9yeSk7XG4gICAgICAgICAgICAgICAgICAgIHNldFN0YXR1cygoKSA9PiBgJHtzYXZlZCgpfSDCtyAke3QocmVmcmVzaGVkID8gJ2Fzc2V0c19yZWZyZXNoZWQnIDogJ2Fzc2V0c19leHRlcm5hbCcpfWApO1xuICAgICAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICAgICAgICAgIHNldFN0YXR1cygoKSA9PiBgJHtzYXZlZCgpfSDCtyAke3QoJ2Fzc2V0c19yZWZyZXNoX2ZhaWxlZCcsIHsgZXJyb3I6IGVycm9yTWVzc2FnZShlcnJvcikgfSl9YCwgdHJ1ZSk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoKCkgPT4gZXJyb3JNZXNzYWdlKGVycm9yKSwgdHJ1ZSk7XG4gICAgICAgICAgICB9IGZpbmFsbHkge1xuICAgICAgICAgICAgICAgIGV4cG9ydGluZyA9IGZhbHNlO1xuICAgICAgICAgICAgICAgIHVwZGF0ZUV4cG9ydEJ1dHRvbnMoKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgfTtcblxuICAgICAgICB0aGlzLiQuc2xpY2VCdG4hLm9uY2xpY2sgPSAoKSA9PiBleHBvcnRJbWFnZXMoZmFsc2UpO1xuICAgICAgICB0aGlzLiQucGxpc3RCdG4hLm9uY2xpY2sgPSAoKSA9PiBleHBvcnRJbWFnZXModHJ1ZSk7XG5cbiAgICAgICAgY29uc3QgbG9hZERyb3BwZWRJbWFnZSA9IGFzeW5jIChpbmZvPzogRHJhZ0luZm8gfCBudWxsLCBmaWxlPzogRmlsZSkgPT4ge1xuICAgICAgICAgICAgaWYgKGV4cG9ydGluZykge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cygoKSA9PiB0KCdyZXBsYWNlX3dhaXQnKSk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgZmluaXNoQm91bmRhcnlEcmFnKHRydWUpO1xuICAgICAgICAgICAgZmluaXNoT3ZlcnZpZXdQYW4odHJ1ZSk7XG4gICAgICAgICAgICBjb25zdCBjdXJyZW50TG9hZElkID0gKytsb2FkSWQ7XG4gICAgICAgICAgICBsb2FkaW5nID0gdHJ1ZTtcbiAgICAgICAgICAgIHVwZGF0ZUV4cG9ydEJ1dHRvbnMoKTtcbiAgICAgICAgICAgIHBsYXllci5wYXVzZSgpO1xuICAgICAgICAgICAgdXBkYXRlUGxheUJ1dHRvbigpO1xuICAgICAgICAgICAgc2V0U3RhdHVzKCgpID0+IHQoJ2xvYWRpbmdfaW1hZ2UnKSk7XG4gICAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgICAgIGxldCBpbWFnZVBhdGg6IHN0cmluZztcbiAgICAgICAgICAgICAgICBpZiAoZmlsZSkge1xuICAgICAgICAgICAgICAgICAgICBpbWFnZVBhdGggPSAoZmlsZSBhcyBGaWxlICYgeyBwYXRoPzogc3RyaW5nIH0pLnBhdGggfHwgJyc7XG4gICAgICAgICAgICAgICAgICAgIGlmICghaW1hZ2VQYXRoKSB7XG4gICAgICAgICAgICAgICAgICAgICAgICBpbWFnZVBhdGggPSByZXF1aXJlKCdlbGVjdHJvbicpLndlYlV0aWxzPy5nZXRQYXRoRm9yRmlsZShmaWxlKSB8fCAnJztcbiAgICAgICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgICAgICBpZiAoIWlzSW1hZ2VQYXRoKGZpbGUubmFtZSkgfHwgIWltYWdlUGF0aCkge1xuICAgICAgICAgICAgICAgICAgICAgICAgdGhyb3cgbmV3IExvY2FsaXplZEVycm9yKCdlcnJvcl9kaXNrX2ltYWdlJyk7XG4gICAgICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgICAgICBpbWFnZVBhdGggPSBhd2FpdCByZXNvbHZlSW1hZ2VQYXRoKGluZm8sIHZhbHVlID0+IEVkaXRvci5NZXNzYWdlLnJlcXVlc3QoJ2Fzc2V0LWRiJywgJ3F1ZXJ5LXBhdGgnLCB2YWx1ZSkpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBjb25zdCBidWZmZXIgPSBhd2FpdCByZWFkRmlsZShpbWFnZVBhdGgpO1xuICAgICAgICAgICAgICAgIGNvbnN0IG1pbWUgPSBleHRuYW1lKGltYWdlUGF0aCkudG9Mb3dlckNhc2UoKSA9PT0gJy5wbmcnID8gJ2ltYWdlL3BuZycgOiAnaW1hZ2UvanBlZyc7XG4gICAgICAgICAgICAgICAgaWYgKGN1cnJlbnRMb2FkSWQgIT09IGxvYWRJZCkge1xuICAgICAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIGNvbnN0IGltYWdlID0gYXdhaXQgZGVjb2RlSW1hZ2UoYGRhdGE6JHttaW1lfTtiYXNlNjQsJHtidWZmZXIudG9TdHJpbmcoJ2Jhc2U2NCcpfWApO1xuICAgICAgICAgICAgICAgIGlmIChjdXJyZW50TG9hZElkICE9PSBsb2FkSWQpIHtcbiAgICAgICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBpbWdFbGVtZW50ID0gaW1hZ2U7XG4gICAgICAgICAgICAgICAgb3ZlcnZpZXdWaWV3ID0geyB6b29tOiAxLCBvZmZzZXRYOiAwLCBvZmZzZXRZOiAwIH07XG4gICAgICAgICAgICAgICAgc291cmNlUGl4ZWxzID0gbnVsbDtcbiAgICAgICAgICAgICAgICBjb250ZW50S2V5ID0gJyc7XG4gICAgICAgICAgICAgICAgaW1nTmF0aXZlV2lkdGggPSBpbWFnZS5uYXR1cmFsV2lkdGg7XG4gICAgICAgICAgICAgICAgaW1nTmF0aXZlSGVpZ2h0ID0gaW1hZ2UubmF0dXJhbEhlaWdodDtcbiAgICAgICAgICAgICAgICBmaWxlUGF0aCA9IGRpcm5hbWUoaW1hZ2VQYXRoKTtcbiAgICAgICAgICAgICAgICBmaWxlTmFtZSA9IGJhc2VuYW1lKGltYWdlUGF0aCwgZXh0bmFtZShpbWFnZVBhdGgpKTtcbiAgICAgICAgICAgICAgICB0ZXh0dXJlRmlsZU5hbWUgPSBiYXNlbmFtZShpbWFnZVBhdGgpO1xuICAgICAgICAgICAgICAgIGFuY2hvclVuZG8ubGVuZ3RoID0gMDtcbiAgICAgICAgICAgICAgICBhbmNob3JzID0gW107XG4gICAgICAgICAgICAgICAgYWxpZ25tZW50RW5hYmxlZCA9IGZhbHNlO1xuICAgICAgICAgICAgICAgIHBpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICBjb250aW51b3VzUGlja2luZyA9IGZhbHNlO1xuICAgICAgICAgICAgICAgIHNlbGVjdGVkQW5jaG9yID0gLTE7XG4gICAgICAgICAgICAgICAgZ3JpZFNldHRpbmdzS2V5ID0gJyc7XG4gICAgICAgICAgICAgICAgY3VzdG9tR3JpZCA9IHt9O1xuICAgICAgICAgICAgICAgIHNlbGVjdGVkQm91bmRhcnkgPSBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgICAgIGRyYXdJbWFnZSh0cnVlLCB0cnVlKTtcbiAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICAgICAgaWYgKGN1cnJlbnRMb2FkSWQgPT09IGxvYWRJZCkge1xuICAgICAgICAgICAgICAgICAgICBzZXRTdGF0dXMoKCkgPT4gZXJyb3JNZXNzYWdlKGVycm9yKSwgdHJ1ZSk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSBmaW5hbGx5IHtcbiAgICAgICAgICAgICAgICBpZiAoY3VycmVudExvYWRJZCA9PT0gbG9hZElkKSB7XG4gICAgICAgICAgICAgICAgICAgIGxvYWRpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICAgICAgICAgICAgICB1cGRhdGVQbGF5QnV0dG9uKCk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfVxuICAgICAgICB9O1xuICAgICAgICBpbWFnZUxvYWRlcnMuc2V0KHRoaXMsIGxvYWREcm9wcGVkSW1hZ2UpO1xuXG4gICAgICAgIGlmKHRoaXMuJC5wcmV2aWV3SW1nKXtcbiAgICAgICAgICAgIGxldCBwcmV2aWV3SW1nID0gdGhpcy4kLnByZXZpZXdJbWc7XG4gICAgICAgICAgICBwcmV2aWV3SW1nLm9uZHJhZ2VudGVyID0gKGUpID0+IHtcbiAgICAgICAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZS5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBcbiAgICAgICAgICAgIH07XG4gICAgICAgICAgICBwcmV2aWV3SW1nLm9uZHJhZ292ZXIgPSAoZSkgPT4ge1xuICAgICAgICAgICAgICAgIGUucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBlLnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIHByZXZpZXdJbWcub25kcmFnbGVhdmUgPSAoZSkgPT4ge1xuICAgICAgICAgICAgICAgIFxuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIHByZXZpZXdJbWcub25kcm9wID0gYXN5bmMgKGUpID0+IHtcbiAgICAgICAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZS5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBjb25zdCBmaWxlID0gZS5kYXRhVHJhbnNmZXI/LmZpbGVzWzBdO1xuICAgICAgICAgICAgICAgIGNvbnN0IGluZm8gPSBjdXJyZW50RHJhZ0luZm8oKTtcbiAgICAgICAgICAgICAgICBhd2FpdCBsb2FkRHJvcHBlZEltYWdlKGluZm8sIGZpbGUpO1xuICAgICAgICAgICAgfTtcbiAgICAgICAgfVxuXG5cbiAgICAgICAgZm9yIChjb25zdCBrZXkgb2YgWydyb3cnLCAnY29sdW1uJywgJ2Nyb3BUb3AnLCAnY3JvcEJvdHRvbScsICdjcm9wTGVmdCcsICdjcm9wUmlnaHQnXSBhcyBjb25zdCkge1xuICAgICAgICAgICAgdGhpcy4kW2tleV0hLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4gZHJhd0ltYWdlKHRydWUsIHRydWUpKTtcbiAgICAgICAgfVxuICAgICAgICB0aGlzLiQub3ZlcmxhcE9wYWNpdHkhLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4gZHJhd0ltYWdlKHRydWUpKTtcbiAgICAgICAgdGhpcy4kLnBsYXliYWNrT3JkZXIhLmFkZEV2ZW50TGlzdGVuZXIoJ2NoYW5nZScsICgpID0+IGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSkpO1xuICAgICAgICB0aGlzLiQucGxheWJhY2tGcHMhLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4ge1xuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBwbGF5ZXIuc2V0RnBzKE51bWJlcigodGhpcy4kLnBsYXliYWNrRnBzISBhcyBIVE1MSW5wdXRFbGVtZW50KS52YWx1ZSkpO1xuICAgICAgICAgICAgICAgIHBsYXliYWNrRXJyb3IgPSBudWxsO1xuICAgICAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgICAgICAgICAgICBwbGF5ZXIucGF1c2UoKTtcbiAgICAgICAgICAgICAgICBwbGF5YmFja0Vycm9yID0gZXJyb3I7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICByZW5kZXJQbGF5YmFjaygpO1xuICAgICAgICB9KTtcbiAgICAgICAgcGxheUJ1dHRvbi5vbmNsaWNrID0gKCkgPT4ge1xuICAgICAgICAgICAgaWYgKHBsYXlCdXR0b24uZGlzYWJsZWQpIHtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAocGxheWVyLmlzUGxheWluZykge1xuICAgICAgICAgICAgICAgIHBsYXllci5wYXVzZSgpO1xuICAgICAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICAgICAgICBwbGF5ZXIucGxheSgpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgdXBkYXRlUGxheUJ1dHRvbigpO1xuICAgICAgICB9O1xuICAgICAgICBjb25zdCByZWZyZXNoTGFuZ3VhZ2UgPSAoKSA9PiB7XG4gICAgICAgICAgICBmb3IgKGNvbnN0IGtleSBvZiBbJ2NvbnRyb2xzJywgJ3N0YXR1cycsICdwcmV2aWV3SW1nJywgJ3ByZXZpZXdQYW5lbHMnXSBhcyBjb25zdCkge1xuICAgICAgICAgICAgICAgIGNvbnN0IHJvb3QgPSB0aGlzLiRba2V5XSE7XG4gICAgICAgICAgICAgICAgcm9vdC5sYW5nID0gZ2V0TGFuZ3VhZ2UoKSA9PT0gJ3poJyA/ICd6aC1DTicgOiAnZW4nO1xuICAgICAgICAgICAgICAgIHRyYW5zbGF0ZUVsZW1lbnQocm9vdCk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICB1cGRhdGVQbGF5QnV0dG9uKCk7XG4gICAgICAgICAgICBkcmF3SW1hZ2UoKTtcbiAgICAgICAgICAgIHJlZnJlc2hTdGF0dXMoKTtcbiAgICAgICAgfTtcbiAgICAgICAgbGFuZ3VhZ2VTZWxlY3QuYWRkRXZlbnRMaXN0ZW5lcignY2hhbmdlJywgKCkgPT4ge1xuICAgICAgICAgICAgc2V0TGFuZ3VhZ2VQcmVmZXJlbmNlKGxhbmd1YWdlU2VsZWN0LnZhbHVlKTtcbiAgICAgICAgICAgIHRyeSB7IGxvY2FsU3RvcmFnZS5zZXRJdGVtKGxhbmd1YWdlU3RvcmFnZUtleSwgZ2V0TGFuZ3VhZ2VQcmVmZXJlbmNlKCkpOyB9XG4gICAgICAgICAgICBjYXRjaCB7IC8qIExhbmd1YWdlIHN3aXRjaGluZyBhbHNvIHdvcmtzIHdoZW4gYnJvd3NlciBzdG9yYWdlIGlzIHVuYXZhaWxhYmxlLiAqLyB9XG4gICAgICAgICAgICByZWZyZXNoTGFuZ3VhZ2UoKTtcbiAgICAgICAgfSk7XG4gICAgICAgIHBhbmVsTGFuZ3VhZ2VSZWZyZXNoLnNldCh0aGlzLCByZWZyZXNoTGFuZ3VhZ2UpO1xuICAgICAgICByZWZyZXNoTGFuZ3VhZ2UoKTtcbiAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICBjb25zdCByZXNpemUgPSAoKSA9PiBkcmF3SW1hZ2UoKTtcbiAgICAgICAgY29uc3Qgb2JzZXJ2ZXIgPSBuZXcgUmVzaXplT2JzZXJ2ZXIocmVzaXplKTtcbiAgICAgICAgb2JzZXJ2ZXIub2JzZXJ2ZSh0aGlzLiQucHJldmlld0ltZyEpO1xuICAgICAgICBvYnNlcnZlci5vYnNlcnZlKHRoaXMuJC5vdmVybGFwQXJlYSEpO1xuICAgICAgICBvYnNlcnZlci5vYnNlcnZlKHRoaXMuJC5wbGF5YmFja0FyZWEhKTtcbiAgICAgICAgd2luZG93LmFkZEV2ZW50TGlzdGVuZXIoJ3Jlc2l6ZScsIHJlc2l6ZSk7XG4gICAgICAgIHBhbmVsQ2xlYW51cHMuc2V0KHRoaXMsICgpID0+IHtcbiAgICAgICAgICAgIHBsYXllci5wYXVzZSgpO1xuICAgICAgICAgICAgaWYgKGdyaWREcmF3SGFuZGxlICE9PSBudWxsKSB7IGNhbmNlbEFuaW1hdGlvbkZyYW1lKGdyaWREcmF3SGFuZGxlKTsgZ3JpZERyYXdIYW5kbGUgPSBudWxsOyB9XG4gICAgICAgICAgICBjb25zdCBkcmFnID0gZHJhZ2dpbmc7XG4gICAgICAgICAgICBkcmFnZ2luZyA9IG51bGw7XG4gICAgICAgICAgICBpZiAoZHJhZyAmJiBjYW52YXMuaGFzUG9pbnRlckNhcHR1cmUoZHJhZy5wb2ludGVySWQpKSB7IGNhbnZhcy5yZWxlYXNlUG9pbnRlckNhcHR1cmUoZHJhZy5wb2ludGVySWQpOyB9XG4gICAgICAgICAgICBjb25zdCBwYW4gPSBwYW5uaW5nO1xuICAgICAgICAgICAgcGFubmluZyA9IG51bGw7XG4gICAgICAgICAgICBjYW52YXMuc2V0QXR0cmlidXRlKCdkYXRhLXBhbm5pbmcnLCAnZmFsc2UnKTtcbiAgICAgICAgICAgIGlmIChwYW4gJiYgY2FudmFzLmhhc1BvaW50ZXJDYXB0dXJlKHBhbi5wb2ludGVySWQpKSB7IGNhbnZhcy5yZWxlYXNlUG9pbnRlckNhcHR1cmUocGFuLnBvaW50ZXJJZCk7IH1cbiAgICAgICAgICAgIG9ic2VydmVyLmRpc2Nvbm5lY3QoKTtcbiAgICAgICAgICAgIHdpbmRvdy5yZW1vdmVFdmVudExpc3RlbmVyKCdyZXNpemUnLCByZXNpemUpO1xuICAgICAgICAgICAgbG9hZElkKys7XG4gICAgICAgIH0pO1xuICAgIH0sXG4gICAgYmVmb3JlQ2xvc2UoKSB7XG4gICAgICAgIHJldHVybiBwYW5lbENsb3NlR3VhcmRzLmdldCh0aGlzKT8uKCk7XG4gICAgfSxcbiAgICBjbG9zZSgpIHtcbiAgICAgICAgaW1hZ2VMb2FkZXJzLmRlbGV0ZSh0aGlzKTtcbiAgICAgICAgcGFuZWxDbGVhbnVwcy5nZXQodGhpcyk/LigpO1xuICAgICAgICBwYW5lbENsZWFudXBzLmRlbGV0ZSh0aGlzKTtcbiAgICAgICAgcGFuZWxDbG9zZUd1YXJkcy5kZWxldGUodGhpcyk7XG4gICAgICAgIHBhbmVsTGFuZ3VhZ2VSZWZyZXNoLmRlbGV0ZSh0aGlzKTtcbiAgICB9XG59KTtcbiJdfQ==