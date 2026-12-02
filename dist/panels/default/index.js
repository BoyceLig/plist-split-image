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
const settings_1 = require("./settings");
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
        let optionStorage;
        try {
            optionStorage = localStorage;
        }
        catch ( /* The panel also works with browser storage disabled. */_a) { /* The panel also works with browser storage disabled. */ }
        const optionsProject = Editor.Project.path;
        let savedOptions = (0, settings_1.loadPanelOptions)(optionStorage, optionsProject);
        for (const name of settings_1.panelOptionNames) {
            const control = this.$[name];
            if (name === 'powerOfTwo') {
                control.checked = savedOptions.powerOfTwo;
            }
            else {
                control.value = String(savedOptions[name]);
            }
        }
        this.$.opacityValue.textContent = `${Math.round(savedOptions.overlapOpacity * 100)}%`;
        const rememberOptions = () => {
            const values = {};
            for (const name of settings_1.panelOptionNames) {
                const control = this.$[name];
                values[name] = name === 'powerOfTwo' ? control.checked
                    : name === 'playbackOrder' ? control.value
                        : control.value.trim() === '' ? undefined : Number(control.value);
            }
            savedOptions = (0, settings_1.sanitizePanelOptions)(values, savedOptions);
            (0, settings_1.savePanelOptions)(optionStorage, optionsProject, savedOptions);
        };
        for (const name of settings_1.panelOptionNames) {
            this.$[name].addEventListener('input', rememberOptions);
            this.$[name].addEventListener('change', rememberOptions);
        }
        try {
            (0, i18n_1.setLanguagePreference)((optionStorage === null || optionStorage === void 0 ? void 0 : optionStorage.getItem(i18n_1.languageStorageKey)) || 'auto');
        }
        catch (_b) {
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
        player.setFps(savedOptions.playbackFps);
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
                optionStorage === null || optionStorage === void 0 ? void 0 : optionStorage.setItem(i18n_1.languageStorageKey, (0, i18n_1.getLanguagePreference)());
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
            rememberOptions();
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
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW5kZXguanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi8uLi9zb3VyY2UvcGFuZWxzL2RlZmF1bHQvaW5kZXgudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7QUFBQSx1Q0FBNkQ7QUFDN0QsK0JBQThFO0FBQzlFLDZDQUF1RTtBQUN2RSw2Q0FDeUU7QUFDekUsbUNBQXNDO0FBQ3RDLG1EQUM0RjtBQUM1RixxREFBNEQ7QUFDNUQsdURBQXFJO0FBQ3JJLGlDQUEwSjtBQUMxSix5Q0FBd0c7QUFFeEcsTUFBTSxZQUFZLEdBQUcsSUFBSSxPQUFPLEVBQWtFLENBQUM7QUFDbkcsTUFBTSxhQUFhLEdBQUcsSUFBSSxPQUFPLEVBQXNCLENBQUM7QUFDeEQsTUFBTSxnQkFBZ0IsR0FBRyxJQUFJLE9BQU8sRUFBeUIsQ0FBQztBQUM5RCxNQUFNLG9CQUFvQixHQUFHLElBQUksT0FBTyxFQUFzQixDQUFDO0FBRS9ELFNBQVMsZUFBZTtJQUNwQixNQUFNLElBQUksR0FBSSxNQUFNLENBQUMsRUFBdUUsQ0FBQyxRQUFRLENBQUM7SUFDdEcsT0FBTyxDQUFBLElBQUksYUFBSixJQUFJLHVCQUFKLElBQUksQ0FBRSxlQUFlLEVBQUMsQ0FBQyxDQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsSUFBSSxDQUFDLFNBQVMsQ0FBQyxJQUFJLENBQUMsZUFBZSxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDO0FBQzNGLENBQUM7QUFDRDs7O0dBR0c7QUFDSCx5RkFBeUY7QUFDekYsTUFBTSxDQUFDLE9BQU8sR0FBRyxNQUFNLENBQUMsS0FBSyxDQUFDLE1BQU0sQ0FBQztJQUNqQyxTQUFTLEVBQUU7UUFDUCxJQUFJLGFBQUssT0FBTyxDQUFDLEdBQUcsQ0FBQyxNQUFNLENBQUMsQ0FBQyxDQUFDLE1BQUEsb0JBQW9CLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQywyQ0FBSSxDQUFDLENBQUMsQ0FBQztRQUNuRSxJQUFJLEtBQUssT0FBTyxDQUFDLEdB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QyxDQUFDLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQyxDQUFDO1lBQzVFLE1BQU0sT0FBTyxHQUFHLEtBQUssQ0FBQyxNQUFNLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxJQUFJLENBQUMsR0FBRyxLQUFLLENBQUMsQ0FBQyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLElBQUksQ0FBQyxNQUFNLENBQUMsQ0FBQztZQUM5RSxNQUFNLFNBQVMsR0FBRyxDQUFDLE1BQWdCLEVBQUUsRUFBRSxDQUFDLE1BQU0sQ0FBQyxLQUFLLENBQUMsQ0FBQyxFQUFFLEVBQUUsQ0FBQyxDQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsR0FBRyxDQUFDLE1BQU0sQ0FBQyxNQUFNLEdBQUcsRUFBRSxDQUFDLENBQUMsQ0FBQyxNQUFNLENBQUMsQ0FBQyxDQUFDLEVBQUUsQ0FBQyxDQUFDO1lBQzdHLE1BQU0sTUFBTSxHQUFHLENBQUEsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLFFBQVEsS0FBSSxlQUFlLElBQUksZ0JBQWdCLENBQUM7WUFDekUsTUFBTSxVQUFVLEdBQUcsTUFBTSxDQUFDLENBQUMsQ0FBQyxDQUFDLE1BQU0sQ0FBQyxJQUFJLEtBQUssUUFBUSxDQUFDLENBQUMsQ0FBQyxJQUFBLHNCQUFTLEVBQUMsS0FBSyxDQUFDLENBQUMsT0FBTyxDQUFDLENBQUMsQ0FBQyxJQUFBLHNCQUFTLEVBQUMsS0FBSyxDQUFDLENBQUMsSUFBSSxDQUFDLENBQUMsTUFBTSxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsQ0FBQyxTQUFTLENBQUM7WUFDcEksSUFBSSxDQUFDLENBQUMsQ0FBQyxRQUFTLENBQUMsV0FBVyxHQUFHLElBQUEsUUFBQyxFQUFDLFdBQVcsRUFBRSxFQUFFLE1BQU0sRUFBRSxTQUFTLENBQUMsTUFBTSxDQUFDLEVBQUUsT0FBTyxFQUFFLFNBQVMsQ0FBQyxPQUFPLENBQUM7Z0JBQ2xHLE1BQU0sRUFBRSxNQUFNLElBQUksVUFBVSxLQUFLLFNBQVM7b0JBQ3RDLENBQUMsQ0FBQyxJQUFBLFFBQUMsRUFBQyxNQUFNLENBQUMsSUFBSSxLQUFLLFFBQVEsQ0FBQyxDQUFDLENBQUMsYUFBYSxDQUFDLENBQUMsQ0FBQyxVQUFVLEVBQUUsRUFBRSxLQUFLLEVBQUUsTUFBTSxDQUFDLEtBQUssR0FBRyxDQUFDLEVBQUUsVUFBVSxFQUFFLENBQUM7b0JBQ25HLENBQUMsQ0FBQyxJQUFBLFFBQUMsRUFBQyxXQUFXLENBQUMsRUFBRSxDQUFDLENBQUM7WUFDNUIsTUFBTSxDQUFDLFlBQVksQ0FBQyxnQkFBZ0IsRUFBRSxDQUFBLE1BQUEsQ0FBQyxDQUFBLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxRQUFRLEtBQUksZUFBZSxDQUFDLDBDQUFFLElBQUksS0FBSSxFQUFFLENBQUMsQ0FBQztRQUMvRixDQUFDLENBQUM7UUFFRixNQUFNLFNBQVMsR0FBRyxDQUFDLFlBQVksR0FBRyxLQUFLLEVBQUUsYUFBYSxHQUFHLEtBQUssRUFBRSxFQUFFO1lBQzlELElBQUksQ0FBQyxVQUFVLEVBQUUsQ0FBQztnQkFDZCxPQUFPO1lBQ1gsQ0FBQztZQUNELElBQUksQ0FBQztnQkFDRCxNQUFNLEtBQUssR0FBRyxVQUFVLEVBQUUsQ0FBQztnQkFDM0IsTUFBTSxNQUFNLEdBQUcsSUFBQSwrQkFBa0IsRUFBQyxjQUFjLEVBQUUsZUFBZSxFQUFFLEtBQUssQ0FBQyxDQUFDO2dCQUMxRSxNQUFNLFNBQVMsR0FBRyxhQUFhLENBQUMsS0FBSyxDQUFDLENBQUM7Z0JBQ3ZDLE1BQU0sTUFBTSxHQUFHLENBQUEsU0FBUyxhQUFULFNBQVMsdUJBQVQsU0FBUyxDQUFFLE1BQU0sS0FBSSxLQUFLLENBQUM7Z0JBQzFDLElBQUEsNEJBQVksRUFBQyxNQUFNLEVBQUUsSUFBSSxDQUFDLENBQUMsQ0FBQyxVQUFXLEVBQUUsVUFBVSxFQUFFLEtBQUssRUFBRSxNQUFNLEVBQUUsZ0JBQWdCLENBQUMsQ0FBQyxDQUFDLE9BQU8sQ0FBQyxDQUFDLENBQUMsRUFBRSxFQUFFLE9BQU8sRUFDeEcsQ0FBQSxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsUUFBUSxLQUFJLGVBQWUsSUFBSSxnQkFBZ0IsRUFBRSxZQUFZLENBQUMsQ0FBQztnQkFDN0UsY0FBYyxDQUFDLEtBQUssQ0FBQyxDQUFDO2dCQUN0QixNQUFNLE9BQU8sR0FBRyxNQUFNLENBQUUsSUFBSSxDQUFDLENBQUMsQ0FBQyxjQUFvQyxDQUFDLEtBQUssQ0FBQyxDQUFDO2dCQUMzRSxJQUFJLENBQUMsQ0FBQyxDQUFDLFlBQWEsQ0FBQyxXQUFXLEdBQUcsR0FBRyxJQUFJLENBQUMsS0FBSyxDQUFDLE9BQU8sR0FBRyxHQUFHLENBQUMsR0FBRyxDQUFDO2dCQUNuRSxJQUFJLENBQUMsQ0FBQyxDQUFDLFdBQVksQ0FBQyxXQUFXLEdBQUcsSUFBQSwyQkFBVyxFQUFDLGFBQWEsRUFBRSxJQUFJLENBQUMsQ0FBQyxDQUFDLFdBQVksRUFBRSxVQUFVLEVBQUUsTUFBTSxFQUFFLE9BQU8sQ0FBQyxDQUFDO2dCQUMvRyxhQUFhLEdBQUcsSUFBQSw0QkFBVyxFQUFDLE1BQU0sRUFDN0IsSUFBSSxDQUFDLENBQUMsQ0FBQyxhQUFvQyxDQUFDLEtBQUssS0FBSyxRQUFRLENBQUMsQ0FBQyxDQUFDLFFBQVEsQ0FBQyxDQUFDLENBQUMsS0FBSyxDQUFDLENBQUM7Z0JBQ3hGLElBQUksYUFBYSxFQUFFLENBQUM7b0JBQ2hCLE1BQU0sQ0FBQyxTQUFTLENBQUMsYUFBYSxDQUFDLE1BQU0sQ0FBQyxDQUFDO2dCQUMzQyxDQUFDO3FCQUFNLENBQUM7b0JBQ0osY0FBYyxFQUFFLENBQUM7Z0JBQ3JCLENBQUM7Z0JBQ0QsbUJBQW1CLENBQUMsS0FBSyxFQUFFLFNBQVMsQ0FBQyxDQUFDO2dCQUN0QyxtQkFBbUIsRUFBRSxDQUFDO2dCQUN0QixJQUFJLFlBQVksRUFBRSxDQUFDO29CQUNmLFNBQVMsQ0FBQyxHQUFHLEVBQUUsQ0FBQyxXQUFXLEVBQUUsR0FBRyxDQUFDLE1BQU0sQ0FBQyxRQUFRLENBQUMsQ0FBQyxDQUFDLElBQUEsUUFBQyxFQUFDLGdCQUFnQixFQUFFLEVBQUUsS0FBSyxFQUFFLE1BQU0sQ0FBQyxLQUFLLEVBQUUsTUFBTSxFQUFFLE1BQU0sQ0FBQyxNQUFNLEVBQUUsQ0FBQyxDQUFDLENBQUMsQ0FBQyxFQUFFLENBQUMsQ0FBQyxDQUFDO2dCQUNsSSxDQUFDO1lBQ0wsQ0FBQztZQUFDLE9BQU8sS0FBSyxFQUFFLENBQUM7Z0JBQ2IsTUFBTSxPQUFPLEdBQUcsSUFBQSxtQkFBWSxFQUFDLEtBQUssQ0FBQyxDQUFDO2dCQUNwQyxJQUFBLDRCQUFZLEVBQUMsTUFBTSxFQUFFLElBQUksQ0FBQyxDQUFDLENBQUMsVUFBVyxFQUFFLFVBQVUsRUFBRSxFQUFFLEVBQUUsSUFBQSwrQkFBa0IsRUFBQyxjQUFjLEVBQUUsZUFBZSxFQUFFLEVBQUUsQ0FBQyxFQUM1RyxFQUFFLEVBQUUsS0FBSyxFQUFFLElBQUksRUFBRSxZQUFZLENBQUMsQ0FBQztnQkFDbkMsSUFBQSwyQkFBVyxFQUFDLGFBQWEsRUFBRSxJQUFJLENBQUMsQ0FBQyxDQUFDLFdBQVksRUFBRSxVQUFVLEVBQUUsRUFBRSxFQUFFLElBQUksQ0FBQyxDQUFDO2dCQUN0RSxJQUFJLENBQUMsQ0FBQyxDQUFDLFdBQVksQ0FBQyxXQUFXLEdBQUcsT0FBTyxDQUFDO2dCQUMxQyxhQUFhLEdBQUcsRUFBRSxDQUFDO2dCQUNuQixNQUFNLENBQUMsU0FBUyxDQUFDLENBQUMsQ0FBQyxDQUFDO2dCQUNwQixJQUFJLENBQUMsQ0FBQyxDQUFDLFlBQWEsQ0FBQyxXQUFXLEdBQUcsT0FBTyxDQUFDO2dCQUMzQyxJQUFJLENBQUMsQ0FBQyxDQUFDLGFBQWMsQ0FBQyxXQUFXLEdBQUcsT0FBTyxDQUFDO2dCQUM1QyxJQUFJLENBQUMsQ0FBQyxDQUFDLGFBQWMsQ0FBQyxZQUFZLENBQUMsWUFBWSxFQUFFLE1BQU0sQ0FBQyxDQUFDO2dCQUN6RCxLQUFLLE1BQU0sR0FBRyxJQUFJLENBQUMsVUFBVSxFQUFFLFVBQVUsQ0FBVSxFQUFFLENBQUM7b0JBQ2pELElBQUksQ0FBQyxDQUFDLENBQUMsR0FBRyxDQUEwQyxDQUFDLFFBQVEsR0FBRyxJQUFJLENBQUM7Z0JBQzFFLENBQUM7Z0JBQ0QsU0FBUyxDQUFDLEdBQUcsRUFBRSxDQUFDLElBQUEsbUJBQVksRUFBQyxLQUFLLENBQUMsRUFBRSxJQUFJLENBQUMsQ0FBQztZQUMvQyxDQUFDO1FBQ0wsQ0FBQyxDQUFDO1FBRUYsTUFBTSxjQUFjLEdBQUcsR0FBRyxFQUFFO1lBQ3hCLHdGQUF3RjtZQUN4RixJQUFJLENBQUM7Z0JBQUMsVUFBVSxFQUFFLENBQUM7WUFBQyxDQUFDO1lBQUMsV0FBTSxDQUFDO2dCQUFDLE9BQU87WUFBQyxDQUFDO1lBQ3ZDLE1BQU0sUUFBUSxHQUFHLFVBQVUsQ0FBQyxHQUFHLEVBQUUsQ0FBQztZQUNsQyxJQUFJLENBQUMsUUFBUSxFQUFFLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDMUIsT0FBTyxHQUFHLFFBQVEsQ0FBQyxPQUFPLENBQUM7WUFDM0IsZ0JBQWdCLEdBQUcsUUFBUSxDQUFDLGdCQUFnQixDQUFDO1lBQzdDLE9BQU8sR0FBRyxRQUFRLENBQUMsT0FBTyxDQUFDO1lBQzNCLGlCQUFpQixHQUFHLFFBQVEsQ0FBQyxpQkFBaUIsQ0FBQztZQUMvQyxjQUFjLEdBQUcsUUFBUSxDQUFDLGNBQWMsQ0FBQztZQUN6QyxnQkFBZ0IsR0FBRyxlQUFlLEdBQUcsSUFBSSxDQUFDO1lBQzFDLE1BQU0sQ0FBQyxLQUFLLEVBQUUsQ0FBQztZQUNmLFNBQVMsQ0FBQyxLQUFLLEVBQUUsSUFBSSxDQUFDLENBQUM7UUFDM0IsQ0FBQyxDQUFDO1FBRUYsTUFBTSxVQUFVLEdBQUcsR0FBRyxFQUFFO1lBQ3BCLElBQUksQ0FBQyxVQUFVLEVBQUUsQ0FBQztnQkFBQyxPQUFPO1lBQUMsQ0FBQztZQUM1QixJQUFJLEtBQWtCLENBQUM7WUFDdkIsSUFBSSxDQUFDO2dCQUFDLEtBQUssR0FBRyxVQUFVLEVBQUUsQ0FBQztZQUFDLENBQUM7WUFBQyxXQUFNLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDL0MsSUFBQSw0QkFBWSxFQUFDLE1BQU0sRUFBRSxJQUFJLENBQUMsQ0FBQyxDQUFDLFVBQVcsRUFBRSxVQUFVLEVBQUUsS0FBSyxFQUN0RCxJQUFBLCtCQUFrQixFQUFDLGNBQWMsRUFBRSxlQUFlLEVBQUUsS0FBSyxDQUFDLEVBQUUsZ0JBQWdCLENBQUMsQ0FBQyxDQUFDLE9BQU8sQ0FBQyxDQUFDLENBQUMsRUFBRSxFQUFFLE9BQU8sRUFDcEcsQ0FBQSxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsUUFBUSxLQUFJLGVBQWUsSUFBSSxnQkFBZ0IsRUFBRSxZQUFZLENBQUMsQ0FBQztZQUM3RSxjQUFjLENBQUMsS0FBSyxDQUFDLENBQUM7WUFDdEIsc0JBQXNCLEVBQUUsQ0FBQztRQUM3QixDQUFDLENBQUM7UUFFRixNQUFNLFdBQVcsR0FBRyxDQUFDLEtBQTJDLEVBQUUsS0FBa0IsRUFBRSxFQUFFO1lBQ3BGLE1BQU0sTUFBTSxHQUFHLE1BQU0sQ0FBQyxxQkFBcUIsRUFBRSxDQUFDO1lBQzlDLElBQUksQ0FBQyxNQUFNLENBQUMsS0FBSyxJQUFJLENBQUMsTUFBTSxDQUFDLE1BQU0sRUFBRSxDQUFDO2dCQUFDLE9BQU8sSUFBSSxDQUFDO1lBQUMsQ0FBQztZQUNyRCxNQUFNLE1BQU0sR0FBRyxJQUFBLCtCQUFrQixFQUFDLGNBQWMsRUFBRSxlQUFlLEVBQUUsS0FBSyxDQUFDLENBQUM7WUFDMUUsTUFBTSxLQUFLLEdBQUcsSUFBQSxtQ0FBbUIsRUFBQyxNQUFNLENBQUMsS0FBSyxFQUFFLE1BQU0sQ0FBQyxNQUFNLEVBQUUsTUFBTSxFQUNqRSxDQUFDLEtBQUssQ0FBQyxPQUFPLEdBQUcsTUFBTSxDQUFDLElBQUksQ0FBQyxHQUFHLE1BQU0sQ0FBQyxLQUFLLEdBQUcsTUFBTSxDQUFDLEtBQUssRUFDM0QsQ0FBQyxLQUFLLENBQUMsT0FBTyxHQUFHLE1BQU0sQ0FBQyxHQUFHLENBQUMsR0FBRyxNQUFNLENBQUMsTUFBTSxHQUFHLE1BQU0sQ0FBQyxNQUFNLEVBQUUsWUFBWSxDQUFDLENBQUM7WUFDaEYsTUFBTSxLQUFLLEdBQUcsSUFBQSxpQ0FBaUIsRUFBQyxNQUFNLENBQUMsS0FBSyxFQUFFLE1BQU0sQ0FBQyxNQUFNLEVBQUUsTUFBTSxFQUFFLFlBQVksQ0FBQyxDQUFDLEtBQUssQ0FBQztZQUN6RixNQUFNLEdBQUcsR0FBRyxJQUFBLDRCQUFlLEVBQUMsS0FBSyxFQUFFLEtBQUssQ0FBQyxDQUFDLEVBQUUsS0FBSyxDQUFDLENBQUMsRUFDL0MsQ0FBQyxHQUFHLE1BQU0sQ0FBQyxLQUFLLEdBQUcsTUFBTSxDQUFDLEtBQUssR0FBRyxLQUFLLEVBQUUsQ0FBQyxHQUFHLE1BQU0sQ0FBQyxNQUFNLEdBQUcsTUFBTSxDQUFDLE1BQU0sR0FBRyxLQUFLLENBQUMsQ0FBQztZQUN4RixPQUFPLEVBQUUsS0FBSyxFQUFFLEdBQUcsRUFBRSxDQUFDO1FBQzFCLENBQUMsQ0FBQztRQUVGLE1BQU0sYUFBYSxHQUFHLEdBQUcsRUFBRTtZQUN2QixJQUFJLENBQUMsVUFBVSxJQUFJLE9BQU8sSUFBSSxTQUFTLElBQUksUUFBUSxJQUFJLE9BQU8sRUFBRSxDQUFDO2dCQUFDLE9BQU87WUFBQyxDQUFDO1lBQzNFLFlBQVksR0FBRyxFQUFFLElBQUksRUFBRSxDQUFDLEVBQUUsT0FBTyxFQUFFLENBQUMsRUFBRSxPQUFPLEVBQUUsQ0FBQyxFQUFFLENBQUM7WUFDbkQsZUFBZSxHQUFHLElBQUksQ0FBQztZQUN2QixVQUFVLEVBQUUsQ0FBQztRQUNqQixDQUFDLENBQUM7UUFDRixJQUFJLENBQUMsQ0FBQyxDQUFDLFlBQWEsQ0FBQyxPQUFPLEdBQUcsYUFBYSxDQUFDO1FBQzdDLElBQUksQ0FBQyxDQUFDLENBQUMsVUFBVyxDQUFDLGdCQUFnQixDQUFDLE9BQU8sRUFBRSxLQUFLLENBQUMsRUFBRTs7WUFDakQsSUFBSSxDQUFDLFVBQVUsRUFBRSxDQUFDO2dCQUFDLE9BQU87WUFBQyxDQUFDO1lBQzVCLEtBQUssQ0FBQyxjQUFjLEVBQUUsQ0FBQztZQUN2QixLQUFLLENBQUMsZUFBZSxFQUFFLENBQUM7WUFDeEIsSUFBSSxPQUFPLElBQUksU0FBUyxJQUFJLFFBQVEsSUFBSSxPQUFPLElBQUksQ0FBQyxLQUFLLENBQUMsTUFBTSxFQUFFLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDN0UsSUFBSSxLQUFrQixDQUFDO1lBQ3ZCLElBQUksQ0FBQztnQkFBQyxLQUFLLEdBQUcsVUFBVSxFQUFFLENBQUM7WUFBQyxDQUFDO1lBQUMsV0FBTSxDQUFDO2dCQUFDLE9BQU87WUFBQyxDQUFDO1lBQy9DLE1BQU0sTUFBTSxHQUFHLE1BQU0sQ0FBQyxxQkFBcUIsRUFBRSxDQUFDO1lBQzlDLElBQUksQ0FBQyxNQUFNLENBQUMsS0FBSyxJQUFJLENBQUMsTUFBTSxDQUFDLE1BQU0sRUFBRSxDQUFDO2dCQUFDLE9BQU87WUFBQyxDQUFDO1lBQ2hELE1BQU0sTUFBTSxHQUFHLElBQUEsK0JBQWtCLEVBQUMsY0FBYyxFQUFFLGVBQWUsRUFBRSxLQUFLLENBQUMsQ0FBQztZQUMxRSxNQUFNLEtBQUssR0FBRyxLQUFLLENBQUMsTUFBTSxHQUFHLENBQUMsS0FBSyxDQUFDLFNBQVMsS0FBSyxDQUFDLENBQUMsQ0FBQyxDQUFDLEVBQUUsQ0FBQyxDQUFDLENBQUMsS0FBSyxDQUFDLFNBQVMsS0FBSyxDQUFDLENBQUMsQ0FBQyxDQUFDLE1BQU0sQ0FBQyxNQUFNLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQyxDQUFDO1lBQ3RHLFlBQVksR0FBRyxJQUFBLDhCQUFjLEVBQUMsTUFBTSxDQUFDLEtBQUssRUFBRSxNQUFNLENBQUMsTUFBTSxFQUFFLE1BQU0sRUFBRSxZQUFZLEVBQzNFLElBQUksQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEdBQUcsQ0FBQyxDQUFDLENBQUMsRUFBRSxJQUFJLENBQUMsR0FBRyxDQUFDLENBQUMsRUFBRSxDQUFDLEtBQUssR0FBRyxLQUFLLENBQUMsQ0FBQyxDQUFDLEVBQ25ELENBQUMsS0FBSyxDQUFDLE9BQU8sR0FBRyxNQUFNLENBQUMsSUFBSSxDQUFDLEdBQUcsTUFBTSxDQUFDLEtBQUssR0FBRyxNQUFNLENBQUMsS0FBSyxFQUMzRCxDQUFDLEtBQUssQ0FBQyxPQUFPLEdBQUcsTUFBTSxDQUFDLEdBQUcsQ0FBQyxHQUFHLE1BQU0sQ0FBQyxNQUFNLEdBQUcsTUFBTSxDQUFDLE1BQU0sQ0FBQyxDQUFDO1lBQ2xFLGVBQWUsR0FBRyxDQUFBLE1BQUEsV0FBVyxDQUFDLEtBQUssRUFBRSxLQUFLLENBQUMsMENBQUUsR0FBRyxLQUFJLElBQUksQ0FBQztZQUN6RCxVQUFVLEVBQUUsQ0FBQztRQUNqQixDQUFDLEVBQUUsRUFBRSxPQUFPLEVBQUUsS0FBSyxFQUFFLENBQUMsQ0FBQztRQUV2QixNQUFNLGlCQUFpQixHQUFHLENBQUMsS0FBMkMsRUFBRSxFQUFFO1lBQ3RFLElBQUksQ0FBQyxPQUFPLEVBQUUsQ0FBQztnQkFBQyxPQUFPO1lBQUMsQ0FBQztZQUN6QixNQUFNLE1BQU0sR0FBRyxNQUFNLENBQUMscUJBQXFCLEVBQUUsQ0FBQztZQUM5QyxZQUFZLEdBQUcsSUFBQSw2QkFBYSxFQUFDLE1BQU0sQ0FBQyxLQUFLLEVBQUUsTUFBTSxDQUFDLE1BQU0sRUFBRSxPQUFPLENBQUMsSUFBSSxFQUNsRSxLQUFLLENBQUMsT0FBTyxHQUFHLE9BQU8sQ0FBQyxNQUFNLEVBQUUsS0FBSyxDQUFDLE9BQU8sR0FBRyxPQUFPLENBQUMsTUFBTSxDQUFDLENBQUM7WUFDcEUsVUFBVSxFQUFFLENBQUM7UUFDakIsQ0FBQyxDQUFDO1FBQ0YsTUFBTSxpQkFBaUIsR0FBRyxDQUFDLE1BQU0sR0FBRyxLQUFLLEVBQUUsRUFBRTtZQUN6QyxJQUFJLENBQUMsT0FBTyxFQUFFLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDekIsTUFBTSxHQUFHLEdBQUcsT0FBTyxDQUFDO1lBQ3BCLE9BQU8sR0FBRyxJQUFJLENBQUM7WUFDZixJQUFJLE1BQU0sRUFBRSxDQUFDO2dCQUFDLFlBQVksR0FBRyxHQUFHLENBQUMsSUFBSSxDQUFDO1lBQUMsQ0FBQztZQUN4QyxNQUFNLENBQUMsWUFBWSxDQUFDLGNBQWMsRUFBRSxPQUFPLENBQUMsQ0FBQztZQUM3QyxJQUFJLE1BQU0sQ0FBQyxpQkFBaUIsQ0FBQyxHQUFHLENBQUMsU0FBUyxDQUFDLEVBQUUsQ0FBQztnQkFBQyxNQUFNLENBQUMscUJBQXFCLENBQUMsR0FBRyxDQUFDLFNBQVMsQ0FBQyxDQUFDO1lBQUMsQ0FBQztZQUM3RixVQUFVLEVBQUUsQ0FBQztZQUNiLG1CQUFtQixFQUFFLENBQUM7UUFDMUIsQ0FBQyxDQUFDO1FBRUYsTUFBTSxhQUFhLEdBQUcsQ0FBQyxRQUFzQixFQUFFLFFBQWdCLEVBQUUsRUFBRTtZQUMvRCxNQUFNLFFBQVEsR0FBRyxVQUFVLEVBQUUsQ0FBQztZQUM5QixNQUFNLFNBQVMsR0FBRyxJQUFBLDZCQUFnQixFQUFDLFFBQVEsRUFBRSxRQUFRLEVBQUUsUUFBUSxDQUFDLENBQUM7WUFDakUsSUFBSSxJQUFJLENBQUMsU0FBUyxDQUFDLFNBQVMsQ0FBQyxLQUFLLElBQUksQ0FBQyxTQUFTLENBQUMsSUFBQSxzQkFBUyxFQUFDLFFBQVEsQ0FBQyxDQUFDLEVBQUUsQ0FBQztnQkFBQyxPQUFPO1lBQUMsQ0FBQztZQUNsRixJQUFJLENBQUMsUUFBUSxFQUFFLENBQUM7Z0JBQUMsVUFBVSxDQUFDLE1BQU0sR0FBRyxDQUFDLENBQUM7WUFBQyxDQUFDO1lBQ3pDLFVBQVUsR0FBRyxTQUFTLENBQUM7WUFDdkIsTUFBTSxJQUFJLEdBQUcsVUFBVSxFQUFFLENBQUM7WUFDMUIsT0FBTyxHQUFHLElBQUEsOEJBQWlCLEVBQUMsQ0FBQSxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsS0FBSyxLQUFJLFFBQVEsRUFBRSxJQUFJLEVBQUUsQ0FBQSxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsT0FBTyxLQUFJLE9BQU8sQ0FBQyxDQUFDO1lBQzdGLElBQUksY0FBYyxJQUFJLENBQUMsSUFBSSxDQUFDLE9BQU8sQ0FBQyxjQUFjLENBQUMsRUFBRSxDQUFDO2dCQUFDLGNBQWMsR0FBRyxDQUFDLENBQUMsQ0FBQztZQUFDLENBQUM7UUFDakYsQ0FBQyxDQUFDO1FBRUYsTUFBTSxrQkFBa0IsR0FBRyxDQUFDLE1BQU0sR0FBRyxLQUFLLEVBQUUsRUFBRTtZQUMxQyxJQUFJLENBQUMsUUFBUSxFQUFFLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDMUIsTUFBTSxJQUFJLEdBQUcsUUFBUSxDQUFDO1lBQ3RCLFFBQVEsR0FBRyxJQUFJLENBQUM7WUFDaEIsSUFBSSxjQUFjLEtBQUssSUFBSSxFQUFFLENBQUM7Z0JBQUMsb0JBQW9CLENBQUMsY0FBYyxDQUFDLENBQUM7Z0JBQUMsY0FBYyxHQUFHLElBQUksQ0FBQztZQUFDLENBQUM7WUFDN0YsSUFBSSxNQUFNLEVBQUUsQ0FBQztnQkFDVCxVQUFVLEdBQUcsSUFBSSxDQUFDLEtBQUssQ0FBQztnQkFDeEIsT0FBTyxHQUFHLElBQUksQ0FBQyxPQUFPLENBQUM7Z0JBQ3ZCLE9BQU8sR0FBRyxJQUFJLENBQUMsT0FBTyxDQUFDO1lBQzNCLENBQUM7aUJBQU0sQ0FBQztnQkFDSixNQUFNLEtBQUssR0FBRyxVQUFVLEVBQUUsQ0FBQztnQkFDM0IsSUFBSSxJQUFJLENBQUMsU0FBUyxDQUFDLElBQUEsc0JBQVMsRUFBQyxLQUFLLENBQUMsQ0FBQyxLQUFLLElBQUksQ0FBQyxTQUFTLENBQUMsSUFBQSxzQkFBUyxFQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsQ0FBQyxFQUFFLENBQUM7b0JBQUMsVUFBVSxDQUFDLE1BQU0sR0FBRyxDQUFDLENBQUM7Z0JBQUMsQ0FBQztnQkFDMUcsSUFBSSxnQkFBZ0IsSUFBSSxLQUFLLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxFQUFFLEtBQUssRUFBRSxFQUFFLENBQUMsQ0FBQyxPQUFPLENBQUMsS0FBSyxDQUFDLENBQUMsRUFBRSxDQUFDO29CQUFDLE9BQU8sR0FBRyxJQUFJLENBQUM7Z0JBQUMsQ0FBQztZQUMxRixDQUFDO1lBQ0QsSUFBSSxNQUFNLENBQUMsaUJBQWlCLENBQUMsSUFBSSxDQUFDLFNBQVMsQ0FBQyxFQUFFLENBQUM7Z0JBQUMsTUFBTSxDQUFDLHFCQUFxQixDQUFDLElBQUksQ0FBQyxTQUFTLENBQUMsQ0FBQztZQUFDLENBQUM7WUFDL0YsU0FBUyxDQUFDLEtBQUssRUFBRSxJQUFJLENBQUMsQ0FBQztRQUMzQixDQUFDLENBQUM7UUFFRixJQUFJLENBQUMsQ0FBQyxDQUFDLFlBQWEsQ0FBQyxPQUFPLEdBQUcsR0FBRyxFQUFFO1lBQ2hDLElBQUksT0FBTyxJQUFJLFNBQVMsSUFBSSxRQUFRLElBQUksT0FBTyxJQUFJLENBQUMsVUFBVSxFQUFFLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDM0UsTUFBTSxRQUFRLEdBQUcsVUFBVSxFQUFFLENBQUM7WUFDOUIsVUFBVSxHQUFHLEVBQUUsQ0FBQztZQUNoQixNQUFNLElBQUksR0FBRyxVQUFVLEVBQUUsQ0FBQztZQUMxQixJQUFJLElBQUksQ0FBQyxTQUFTLENBQUMsSUFBQSxzQkFBUyxFQUFDLFFBQVEsQ0FBQyxDQUFDLEtBQUssSUFBSSxDQUFDLFNBQVMsQ0FBQyxJQUFBLHNCQUFTLEVBQUMsSUFBSSxDQUFDLENBQUMsRUFBRSxDQUFDO2dCQUFDLFVBQVUsQ0FBQyxNQUFNLEdBQUcsQ0FBQyxDQUFDO1lBQUMsQ0FBQztZQUN2RyxPQUFPLEdBQUcsSUFBQSw4QkFBaUIsRUFBQyxRQUFRLEVBQUUsSUFBSSxFQUFFLE9BQU8sQ0FBQyxDQUFDO1lBQ3JELGdCQUFnQixHQUFHLGVBQWUsR0FBRyxJQUFJLENBQUM7WUFDMUMsSUFBSSxnQkFBZ0IsSUFBSSxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxFQUFFLEtBQUssRUFBRSxFQUFFLENBQUMsQ0FBQyxPQUFPLENBQUMsS0FBSyxDQUFDLENBQUMsRUFBRSxDQUFDO2dCQUFDLE9BQU8sR0FBRyxJQUFJLENBQUM7WUFBQyxDQUFDO1lBQ3JGLFNBQVMsQ0FBQyxJQUFJLEVBQUUsSUFBSSxDQUFDLENBQUM7UUFDMUIsQ0FBQyxDQUFDO1FBRUYsTUFBTSxDQUFDLGdCQUFnQixDQUFDLGFBQWEsRUFBRSxLQUFLLENBQUMsRUFBRTtZQUMzQyxJQUFJLEtBQUssQ0FBQyxNQUFNLEtBQUssQ0FBQyxFQUFFLENBQUM7Z0JBQ3JCLEtBQUssQ0FBQyxjQUFjLEVBQUUsQ0FBQztnQkFDdkIsS0FBSyxDQUFDLGVBQWUsRUFBRSxDQUFDO2dCQUN4QixJQUFJLE9BQU8sSUFBSSxTQUFTLElBQUksUUFBUSxJQUFJLE9BQU8sSUFBSSxDQUFDLFVBQVUsRUFBRSxDQUFDO29CQUFDLE9BQU87Z0JBQUMsQ0FBQztnQkFDM0UsT0FBTyxHQUFHLEVBQUUsU0FBUyxFQUFFLEtBQUssQ0FBQyxTQUFTLEVBQUUsTUFBTSxFQUFFLEtBQUssQ0FBQyxPQUFPLEVBQUUsTUFBTSxFQUFFLEtBQUssQ0FBQyxPQUFPLEVBQUUsSUFBSSxvQkFBTyxZQUFZLENBQUUsRUFBRSxDQUFDO2dCQUNsSCxlQUFlLEdBQUcsSUFBSSxDQUFDO2dCQUN2QixNQUFNLENBQUMsWUFBWSxDQUFDLGNBQWMsRUFBRSxNQUFNLENBQUMsQ0FBQztnQkFDNUMsTUFBTSxDQUFDLGlCQUFpQixDQUFDLEtBQUssQ0FBQyxTQUFTLENBQUMsQ0FBQztnQkFDMUMsTUFBTSxDQUFDLEtBQUssRUFBRSxDQUFDO2dCQUNmLFVBQVUsRUFBRSxDQUFDO2dCQUNiLG1CQUFtQixFQUFFLENBQUM7Z0JBQ3RCLE9BQU87WUFDWCxDQUFDO1lBQ0QsSUFBSSxLQUFLLENBQUMsTUFBTSxLQUFLLENBQUMsSUFBSSxPQUFPLElBQUksU0FBUyxJQUFJLFFBQVEsSUFBSSxPQUFPLElBQUksQ0FBQyxVQUFVLEVBQUUsQ0FBQztnQkFBQyxPQUFPO1lBQUMsQ0FBQztZQUNqRyxJQUFJLEtBQWtCLENBQUM7WUFDdkIsSUFBSSxDQUFDO2dCQUFDLEtBQUssR0FBRyxVQUFVLEVBQUUsQ0FBQztZQUFDLENBQUM7WUFBQyxXQUFNLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDL0MsTUFBTSxRQUFRLEdBQUcsV0FBVyxDQUFDLEtBQUssRUFBRSxLQUFLLENBQUMsQ0FBQztZQUMzQyxpQkFBaUIsR0FBRyxLQUFLLENBQUM7WUFDMUIsSUFBSSxDQUFDLENBQUEsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLEdBQUcsQ0FBQSxFQUFFLENBQUM7Z0JBQ2pCLGdCQUFnQixHQUFHLElBQUksQ0FBQztnQkFDeEIsVUFBVSxFQUFFLENBQUM7Z0JBQ2IsT0FBTztZQUNYLENBQUM7WUFDRCxLQUFLLENBQUMsY0FBYyxFQUFFLENBQUM7WUFDdkIsS0FBSyxDQUFDLGVBQWUsRUFBRSxDQUFDO1lBQ3hCLGdCQUFnQixHQUFHLGVBQWUsR0FBRyxRQUFRLENBQUMsR0FBRyxDQUFDO1lBQ2xELGNBQWMsR0FBRyxDQUFDLENBQUMsQ0FBQztZQUNwQixpQkFBaUIsR0FBRyxJQUFJLENBQUM7WUFDekIsUUFBUSxHQUFHO2dCQUNQLFFBQVEsRUFBRSxRQUFRLENBQUMsR0FBRyxFQUFFLFNBQVMsRUFBRSxLQUFLLENBQUMsU0FBUyxFQUFFLEtBQUs7Z0JBQ3pELE9BQU8sRUFBRSxPQUFPLENBQUMsR0FBRyxDQUFDLEtBQUssQ0FBQyxFQUFFLENBQUMsS0FBSyxDQUFDLENBQUMsbUJBQU0sS0FBSyxFQUFHLENBQUMsQ0FBQyxTQUFTLENBQUM7Z0JBQy9ELEtBQUssRUFBRSxVQUFVLEVBQUUsT0FBTzthQUM3QixDQUFDO1lBQ0YsTUFBTSxDQUFDLGlCQUFpQixDQUFDLEtBQUssQ0FBQyxTQUFTLENBQUMsQ0FBQztZQUMxQyxNQUFNLENBQUMsS0FBSyxFQUFFLENBQUM7WUFDZixVQUFVLEVBQUUsQ0FBQztZQUNiLG1CQUFtQixFQUFFLENBQUM7UUFDMUIsQ0FBQyxDQUFDLENBQUM7UUFDSCxNQUFNLENBQUMsZ0JBQWdCLENBQUMsYUFBYSxFQUFFLEtBQUssQ0FBQyxFQUFFO1lBQzNDLElBQUksT0FBTyxJQUFJLFNBQVMsSUFBSSxDQUFDLFVBQVUsRUFBRSxDQUFDO2dCQUFDLE9BQU87WUFBQyxDQUFDO1lBQ3BELElBQUksT0FBTyxFQUFFLENBQUM7Z0JBQ1YsSUFBSSxPQUFPLENBQUMsU0FBUyxLQUFLLEtBQUssQ0FBQyxTQUFTLEVBQUUsQ0FBQztvQkFBQyxPQUFPO2dCQUFDLENBQUM7Z0JBQ3RELEtBQUssQ0FBQyxjQUFjLEVBQUUsQ0FBQztnQkFDdkIsSUFBSSxDQUFDLENBQUMsS0FBSyxDQUFDLE9BQU8sR0FBRyxDQUFDLENBQUMsRUFBRSxDQUFDO29CQUFDLGlCQUFpQixFQUFFLENBQUM7b0JBQUMsT0FBTztnQkFBQyxDQUFDO2dCQUMxRCxpQkFBaUIsQ0FBQyxLQUFLLENBQUMsQ0FBQztnQkFDekIsT0FBTztZQUNYLENBQUM7WUFDRCxJQUFJLEtBQWtCLENBQUM7WUFDdkIsSUFBSSxDQUFDO2dCQUFDLEtBQUssR0FBRyxVQUFVLEVBQUUsQ0FBQztZQUFDLENBQUM7WUFBQyxXQUFNLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDL0MsTUFBTSxRQUFRLEdBQUcsV0FBVyxDQUFDLEtBQUssRUFBRSxLQUFLLENBQUMsQ0FBQztZQUMzQyxJQUFJLENBQUMsUUFBUSxFQUFFLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDMUIsSUFBSSxRQUFRLElBQUksUUFBUSxDQUFDLFNBQVMsS0FBSyxLQUFLLENBQUMsU0FBUyxFQUFFLENBQUM7Z0JBQ3JELEtBQUssQ0FBQyxjQUFjLEVBQUUsQ0FBQztnQkFDdkIsYUFBYSxDQUFDLFFBQVEsQ0FBQyxRQUFRLEVBQUUsUUFBUSxDQUFDLFFBQVEsQ0FBQyxJQUFJLEtBQUssUUFBUSxDQUFDLENBQUMsQ0FBQyxRQUFRLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUMsUUFBUSxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsQ0FBQztnQkFDNUcsSUFBSSxjQUFjLEtBQUssSUFBSSxFQUFFLENBQUM7b0JBQzFCLGNBQWMsR0FBRyxxQkFBcUIsQ0FBQyxHQUFHLEVBQUUsR0FBRyxjQUFjLEdBQUcsSUFBSSxDQUFDLENBQUMsU0FBUyxDQUFDLEtBQUssRUFBRSxJQUFJLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQyxDQUFDO2dCQUNyRyxDQUFDO1lBQ0wsQ0FBQztpQkFBTSxJQUFJLElBQUksQ0FBQyxTQUFTLENBQUMsZUFBZSxDQUFDLEtBQUssSUFBSSxDQUFDLFNBQVMsQ0FBQyxRQUFRLENBQUMsR0FBRyxDQUFDLEVBQUUsQ0FBQztnQkFDMUUsZUFBZSxHQUFHLFFBQVEsQ0FBQyxHQUFHLENBQUM7Z0JBQy9CLFVBQVUsRUFBRSxDQUFDO1lBQ2pCLENBQUM7UUFDTCxDQUFDLENBQUMsQ0FBQztRQUNILE1BQU0sQ0FBQyxnQkFBZ0IsQ0FBQyxXQUFXLEVBQUUsS0FBSyxDQUFDLEVBQUU7WUFDekMsSUFBSSxDQUFBLE9BQU8sYUFBUCxPQUFPLHVCQUFQLE9BQU8sQ0FBRSxTQUFTLE1BQUssS0FBSyxDQUFDLFNBQVMsRUFBRSxDQUFDO2dCQUN6QyxpQkFBaUIsQ0FBQyxLQUFLLENBQUMsQ0FBQztnQkFDekIsaUJBQWlCLEVBQUUsQ0FBQztnQkFDcEIsT0FBTztZQUNYLENBQUM7WUFDRCxJQUFJLENBQUMsUUFBUSxJQUFJLFFBQVEsQ0FBQyxTQUFTLEtBQUssS0FBSyxDQUFDLFNBQVMsRUFBRSxDQUFDO2dCQUFDLE9BQU87WUFBQyxDQUFDO1lBQ3BFLE1BQU0sUUFBUSxHQUFHLFdBQVcsQ0FBQyxLQUFLLEVBQUUsVUFBVSxFQUFFLENBQUMsQ0FBQztZQUNsRCxJQUFJLFFBQVEsRUFBRSxDQUFDO2dCQUFDLGFBQWEsQ0FBQyxRQUFRLENBQUMsUUFBUSxFQUFFLFFBQVEsQ0FBQyxRQUFRLENBQUMsSUFBSSxLQUFLLFFBQVEsQ0FBQyxDQUFDLENBQUMsUUFBUSxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsQ0FBQyxDQUFDLFFBQVEsQ0FBQyxLQUFLLENBQUMsQ0FBQyxDQUFDLENBQUM7WUFBQyxDQUFDO1lBQzlILGtCQUFrQixFQUFFLENBQUM7UUFDekIsQ0FBQyxDQUFDLENBQUM7UUFDSCxNQUFNLENBQUMsZ0JBQWdCLENBQUMsZUFBZSxFQUFFLEtBQUssQ0FBQyxFQUFFO1lBQzdDLElBQUksQ0FBQSxPQUFPLGFBQVAsT0FBTyx1QkFBUCxPQUFPLENBQUUsU0FBUyxNQUFLLEtBQUssQ0FBQyxTQUFTLEVBQUUsQ0FBQztnQkFBQyxpQkFBaUIsQ0FBQyxJQUFJLENBQUMsQ0FBQztZQUFDLENBQUM7WUFDeEUsSUFBSSxDQUFBLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxTQUFTLE1BQUssS0FBSyxDQUFDLFNBQVMsRUFBRSxDQUFDO2dCQUFDLGtCQUFrQixDQUFDLElBQUksQ0FBQyxDQUFDO1lBQUMsQ0FBQztRQUM5RSxDQUFDLENBQUMsQ0FBQztRQUNILE1BQU0sQ0FBQyxnQkFBZ0IsQ0FBQyxvQkFBb0IsRUFBRSxLQUFLLENBQUMsRUFBRTtZQUNsRCxJQUFJLENBQUEsT0FBTyxhQUFQLE9BQU8sdUJBQVAsT0FBTyxDQUFFLFNBQVMsTUFBSyxLQUFLLENBQUMsU0FBUyxFQUFFLENBQUM7Z0JBQUMsaUJBQWlCLEVBQUUsQ0FBQztZQUFDLENBQUM7WUFDcEUsSUFBSSxDQUFBLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxTQUFTLE1BQUssS0FBSyxDQUFDLFNBQVMsRUFBRSxDQUFDO2dCQUFDLGtCQUFrQixFQUFFLENBQUM7WUFBQyxDQUFDO1FBQzFFLENBQUMsQ0FBQyxDQUFDO1FBQ0gsTUFBTSxDQUFDLGdCQUFnQixDQUFDLFVBQVUsRUFBRSxLQUFLLENBQUMsRUFBRTtZQUN4QyxJQUFJLEtBQUssQ0FBQyxNQUFNLEtBQUssQ0FBQyxFQUFFLENBQUM7Z0JBQUMsS0FBSyxDQUFDLGNBQWMsRUFBRSxDQUFDO2dCQUFDLEtBQUssQ0FBQyxlQUFlLEVBQUUsQ0FBQztZQUFDLENBQUM7UUFDaEYsQ0FBQyxDQUFDLENBQUM7UUFDSCxNQUFNLENBQUMsZ0JBQWdCLENBQUMsY0FBYyxFQUFFLEdBQUcsRUFBRTtZQUN6QyxJQUFJLENBQUMsUUFBUSxJQUFJLENBQUMsT0FBTyxJQUFJLGVBQWUsRUFBRSxDQUFDO2dCQUFDLGVBQWUsR0FBRyxJQUFJLENBQUM7Z0JBQUMsVUFBVSxFQUFFLENBQUM7WUFBQyxDQUFDO1FBQzNGLENBQUMsQ0FBQyxDQUFDO1FBRUgsTUFBTSxhQUFhLEdBQUcsQ0FBQyxLQUFhLEVBQUUsTUFBYyxFQUFFLEVBQUU7WUFDcEQsSUFBQSxvQ0FBa0IsRUFBQyxLQUFLLEVBQUUsTUFBTSxDQUFDLENBQUM7WUFDbEMsWUFBWSxDQUFDLEtBQUssR0FBRyxLQUFLLENBQUM7WUFDM0IsWUFBWSxDQUFDLE1BQU0sR0FBRyxNQUFNLENBQUM7WUFDN0IsTUFBTSxPQUFPLEdBQUcsWUFBWSxDQUFDLFVBQVUsQ0FBQyxJQUFJLENBQUMsQ0FBQztZQUM5QyxJQUFJLENBQUMsT0FBTyxJQUFJLFlBQVksQ0FBQyxLQUFLLEtBQUssS0FBSyxJQUFJLFlBQVksQ0FBQyxNQUFNLEtBQUssTUFBTSxFQUFFLENBQUM7Z0JBQzdFLE1BQU0sSUFBSSxxQkFBYyxDQUFDLGNBQWMsQ0FBQyxDQUFDO1lBQzdDLENBQUM7WUFDRCxPQUFPLENBQUMsU0FBUyxDQUFDLENBQUMsRUFBRSxDQUFDLEVBQUUsS0FBSyxFQUFFLE1BQU0sQ0FBQyxDQUFDO1lBQ3ZDLE9BQU8sQ0FBQyxxQkFBcUIsR0FBRyxLQUFLLENBQUM7WUFDdEMsT0FBTyxPQUFPLENBQUM7UUFDbkIsQ0FBQyxDQUFDO1FBRUYsTUFBTSxTQUFTLEdBQUcsR0FBRyxFQUFFO1lBQ25CLE1BQU0sSUFBSSxHQUFHLFlBQVksQ0FBQyxTQUFTLENBQUMsV0FBVyxDQUFDLENBQUM7WUFDakQsSUFBSSxDQUFDLElBQUksQ0FBQyxVQUFVLENBQUMsd0JBQXdCLENBQUMsRUFBRSxDQUFDO2dCQUM3QyxNQUFNLElBQUkscUJBQWMsQ0FBQyxXQUFXLENBQUMsQ0FBQztZQUMxQyxDQUFDO1lBQ0QsT0FBTyxNQUFNLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsR0FBRyxDQUFDLENBQUMsQ0FBQyxDQUFDLEVBQUUsUUFBUSxDQUFDLENBQUM7UUFDckQsQ0FBQyxDQUFDO1FBRUYsTUFBTSxXQUFXLEdBQUcsQ0FBQyxNQUFjLEVBQUUsRUFBRSxDQUFDLElBQUksT0FBTyxDQUFtQixDQUFDLE9BQU8sRUFBRSxNQUFNLEVBQUUsRUFBRTtZQUN0RixNQUFNLEtBQUssR0FBRyxJQUFJLEtBQUssRUFBRSxDQUFDO1lBQzFCLEtBQUssQ0FBQyxNQUFNLEdBQUcsR0FBRyxFQUFFLENBQUMsT0FBTyxDQUFDLEtBQUssQ0FBQyxDQUFDO1lBQ3BDLEtBQUssQ0FBQyxPQUFPLEdBQUcsR0FBRyxFQUFFLENBQUMsTUFBTSxDQUFDLElBQUkscUJBQWMsQ0FBQyxjQUFjLENBQUMsQ0FBQyxDQUFDO1lBQ2pFLEtBQUssQ0FBQyxHQUFHLEdBQUcsTUFBTSxDQUFDO1FBQ3ZCLENBQUMsQ0FBQyxDQUFDO1FBRUgsSUFBSSxDQUFDLENBQUMsQ0FBQyxhQUFjLENBQUMsT0FBTyxHQUFHLEdBQUcsRUFBRTtZQUNqQyxJQUFJLE9BQU8sSUFBSSxTQUFTLElBQUksUUFBUSxJQUFJLE9BQU8sSUFBSSxDQUFDLFVBQVUsRUFBRSxDQUFDO2dCQUFDLE9BQU87WUFBQyxDQUFDO1lBQzNFLE1BQU0sWUFBWSxHQUFHLENBQUMsT0FBTyxDQUFDO1lBQzlCLGlCQUFpQixHQUFHLEtBQUssQ0FBQztZQUMxQixJQUFJLFlBQVksRUFBRSxDQUFDO2dCQUNmLElBQUksQ0FBQztvQkFBQyxpQkFBaUIsR0FBRyxVQUFVLEVBQUUsQ0FBQyxLQUFLLENBQUMsQ0FBQyxDQUFDLEVBQUUsS0FBSyxFQUFFLEVBQUUsQ0FBQyxPQUFPLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQztnQkFBQyxDQUFDO2dCQUM3RSxRQUFRLDhDQUE4QyxJQUFoRCxDQUFDLENBQUMsOENBQThDLENBQUMsQ0FBQztZQUM1RCxDQUFDO1lBQ0QsZ0JBQWdCLEdBQUcsSUFBSSxDQUFDO1lBQ3hCLE9BQU8sR0FBRyxZQUFZLENBQUM7WUFDdkIsU0FBUyxDQUFDLEtBQUssRUFBRSxJQUFJLENBQUMsQ0FBQztZQUN2QixNQUFNLENBQUMsS0FBSyxFQUFFLENBQUM7UUFDbkIsQ0FBQyxDQUFDO1FBQ0YsSUFBSSxDQUFDLENBQUMsQ0FBQyxjQUFlLENBQUMsT0FBTyxHQUFHLEdBQUcsRUFBRTtZQUNsQyxJQUFJLE9BQU8sSUFBSSxTQUFTLElBQUksUUFBUSxJQUFJLE9BQU8sRUFBRSxDQUFDO2dCQUFDLE9BQU87WUFBQyxDQUFDO1lBQzVELElBQUksT0FBTyxDQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsRUFBRSxDQUFDLEtBQUssQ0FBQyxFQUFFLENBQUM7Z0JBQUMsa0JBQWtCLEVBQUUsQ0FBQztZQUFDLENBQUM7WUFDM0QsZ0JBQWdCLEdBQUcsS0FBSyxDQUFDO1lBQ3pCLE9BQU8sR0FBRyxLQUFLLENBQUM7WUFDaEIsaUJBQWlCLEdBQUcsS0FBSyxDQUFDO1lBQzFCLE9BQU8sR0FBRyxFQUFFLENBQUM7WUFDYixjQUFjLEdBQUcsQ0FBQyxDQUFDLENBQUM7WUFDcEIsU0FBUyxDQUFDLElBQUksRUFBRSxJQUFJLENBQUMsQ0FBQztZQUN0QixNQUFNLENBQUMsS0FBSyxFQUFFLENBQUM7UUFDbkIsQ0FBQyxDQUFDO1FBQ0YsTUFBTSxDQUFDLGdCQUFnQixDQUFDLE9BQU8sRUFBRSxLQUFLLENBQUMsRUFBRTtZQUNyQyxJQUFJLEtBQUssQ0FBQyxNQUFNLEtBQUssQ0FBQyxJQUFJLE9BQU8sRUFBRSxDQUFDO2dCQUFDLE9BQU87WUFBQyxDQUFDO1lBQzlDLElBQUksaUJBQWlCLEVBQUUsQ0FBQztnQkFBQyxpQkFBaUIsR0FBRyxLQUFLLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDN0QsSUFBSSxDQUFDLE9BQU8sSUFBSSxPQUFPLElBQUksU0FBUyxJQUFJLENBQUMsVUFBVSxFQUFFLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDaEUsSUFBSSxDQUFDO2dCQUNELE1BQU0sS0FBSyxHQUFHLFVBQVUsRUFBRSxDQUFDO2dCQUMzQixNQUFNLE1BQU0sR0FBRyxJQUFBLCtCQUFrQixFQUFDLGNBQWMsRUFBRSxlQUFlLEVBQUUsS0FBSyxDQUFDLENBQUM7Z0JBQzFFLE1BQU0sTUFBTSxHQUFHLE1BQU0sQ0FBQyxxQkFBcUIsRUFBRSxDQUFDO2dCQUM5QyxJQUFJLENBQUMsTUFBTSxDQUFDLEtBQUssSUFBSSxDQUFDLE1BQU0sQ0FBQyxNQUFNLEVBQUUsQ0FBQztvQkFBQyxPQUFPO2dCQUFDLENBQUM7Z0JBQ2hELE1BQU0sS0FBSyxHQUFHLElBQUEsbUNBQW1CLEVBQUMsTUFBTSxDQUFDLEtBQUssRUFBRSxNQUFNLENBQUMsTUFBTSxFQUFFLE1BQU0sRUFDakUsQ0FBQyxLQUFLLENBQUMsT0FBTyxHQUFHLE1BQU0sQ0FBQyxJQUFJLENBQUMsR0FBRyxNQUFNLENBQUMsS0FBSyxHQUFHLE1BQU0sQ0FBQyxLQUFLLEVBQzNELENBQUMsS0FBSyxDQUFDLE9BQU8sR0FBRyxNQUFNLENBQUMsR0FBRyxDQUFDLEdBQUcsTUFBTSxDQUFDLE1BQU0sR0FBRyxNQUFNLENBQUMsTUFBTSxFQUFFLFlBQVksQ0FBQyxDQUFDO2dCQUNoRixNQUFNLEtBQUssR0FBRyxLQUFLLENBQUMsU0FBUyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsS0FBSyxDQUFDLENBQUMsSUFBSSxJQUFJLENBQUMsQ0FBQyxJQUFJLEtBQUssQ0FBQyxDQUFDLEdBQUcsSUFBSSxDQUFDLENBQUMsR0FBRyxJQUFJLENBQUMsS0FBSztvQkFDcEYsS0FBSyxDQUFDLENBQUMsSUFBSSxJQUFJLENBQUMsQ0FBQyxJQUFJLEtBQUssQ0FBQyxDQUFDLEdBQUcsSUFBSSxDQUFDLENBQUMsR0FBRyxJQUFJLENBQUMsTUFBTSxDQUFDLENBQUM7Z0JBQ3pELElBQUksS0FBSyxHQUFHLENBQUMsRUFBRSxDQUFDO29CQUFDLE9BQU87Z0JBQUMsQ0FBQztnQkFDMUIsTUFBTSxJQUFJLEdBQUcsS0FBSyxDQUFDLEtBQUssQ0FBQyxDQUFDO2dCQUMxQixNQUFNLElBQUksR0FBRztvQkFDVCxDQUFDLEVBQUUsSUFBSSxDQUFDLEdBQUcsQ0FBQyxDQUFDLEVBQUUsSUFBSSxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsS0FBSyxFQUFFLElBQUksQ0FBQyxLQUFLLENBQUMsS0FBSyxDQUFDLENBQUMsR0FBRyxJQUFJLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQztvQkFDbEUsQ0FBQyxFQUFFLElBQUksQ0FBQyxHQUFHLENBQUMsQ0FBQyxFQUFFLElBQUksQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLE1BQU0sRUFBRSxJQUFJLENBQUMsS0FBSyxDQUFDLEtBQUssQ0FBQyxDQUFDLEdBQUcsSUFBSSxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUM7aUJBQ3RFLENBQUM7Z0JBQ0YsTUFBTSxRQUFRLEdBQUcsT0FBTyxDQUFDLEtBQUssQ0FBQyxDQUFDO2dCQUNoQyxJQUFJLENBQUMsUUFBUSxJQUFJLFFBQVEsQ0FBQyxDQUFDLEtBQUssSUFBSSxDQUFDLENBQUMsSUFBSSxRQUFRLENBQUMsQ0FBQyxLQUFLLElBQUksQ0FBQyxDQUFDLEVBQUUsQ0FBQztvQkFDOUQsa0JBQWtCLEVBQUUsQ0FBQztvQkFDckIsT0FBTyxDQUFDLEtBQUssQ0FBQyxHQUFHLElBQUksQ0FBQztnQkFDMUIsQ0FBQztnQkFDRCxjQUFjLEdBQUcsS0FBSyxDQUFDO2dCQUN2QixJQUFJLENBQUMsaUJBQWlCLElBQUksS0FBSyxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsRUFBRSxLQUFLLEVBQUUsRUFBRSxDQUFDLE9BQU8sQ0FBQyxLQUFLLENBQUMsQ0FBQyxFQUFFLENBQUM7b0JBQUMsT0FBTyxHQUFHLEtBQUssQ0FBQztnQkFBQyxDQUFDO2dCQUN6RixNQUFNLENBQUMsS0FBSyxFQUFFLENBQUM7Z0JBQ2YsU0FBUyxDQUFDLEtBQUssRUFBRSxJQUFJLENBQUMsQ0FBQztZQUMzQixDQUFDO1lBQUMsT0FBTyxLQUFLLEVBQUUsQ0FBQztnQkFDYixTQUFTLENBQUMsR0FBRyxFQUFFLENBQUMsSUFBQSxtQkFBWSxFQUFDLEtBQUssQ0FBQyxFQUFFLElBQUksQ0FBQyxDQUFDO1lBQy9DLENBQUM7UUFDTCxDQUFDLENBQUMsQ0FBQztRQUNILE1BQU0sQ0FBQyxnQkFBZ0IsQ0FBQyxhQUFhLEVBQUUsS0FBSyxDQUFDLEVBQUU7O1lBQzNDLElBQUksQ0FBQyxnQkFBZ0IsSUFBSSxDQUFDLFVBQVUsRUFBRSxDQUFDO2dCQUFDLE9BQU87WUFBQyxDQUFDO1lBQ2pELEtBQUssQ0FBQyxjQUFjLEVBQUUsQ0FBQztZQUN2QixLQUFLLENBQUMsZUFBZSxFQUFFLENBQUM7WUFDeEIsSUFBSSxPQUFPLElBQUksU0FBUyxJQUFJLFFBQVEsSUFBSSxPQUFPLEVBQUUsQ0FBQztnQkFBQyxPQUFPO1lBQUMsQ0FBQztZQUM1RCxJQUFJLENBQUM7Z0JBQ0QsTUFBTSxLQUFLLEdBQUcsVUFBVSxFQUFFLENBQUM7Z0JBQzNCLE1BQU0sS0FBSyxHQUFHLE1BQUEsV0FBVyxDQUFDLEtBQUssRUFBRSxLQUFLLENBQUMsMENBQUUsS0FBSyxDQUFDO2dCQUMvQyxJQUFJLENBQUMsS0FBSyxFQUFFLENBQUM7b0JBQUMsT0FBTztnQkFBQyxDQUFDO2dCQUN2QixNQUFNLEtBQUssR0FBRyxLQUFLLENBQUMsU0FBUyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsS0FBSyxDQUFDLENBQUMsSUFBSSxJQUFJLENBQUMsQ0FBQyxJQUFJLEtBQUssQ0FBQyxDQUFDLEdBQUcsSUFBSSxDQUFDLENBQUMsR0FBRyxJQUFJLENBQUMsS0FBSztvQkFDcEYsS0FBSyxDQUFDLENBQUMsSUFBSSxJQUFJLENBQUMsQ0FBQyxJQUFJLEtBQUssQ0FBQyxDQUFDLEdBQUcsSUFBSSxDQUFDLENBQUMsR0FBRyxJQUFJLENBQUMsTUFBTSxDQUFDLENBQUM7Z0JBQ3pELElBQUksS0FBSyxHQUFHLENBQUMsSUFBSSxDQUFDLE9BQU8sQ0FBQyxLQUFLLENBQUMsRUFBRSxDQUFDO29CQUFDLE9BQU87Z0JBQUMsQ0FBQztnQkFDN0Msa0JBQWtCLEVBQUUsQ0FBQztnQkFDckIsT0FBTyxDQUFDLEtBQUssQ0FBQyxHQUFHLFNBQVMsQ0FBQztnQkFDM0IsY0FBYyxHQUFHLEtBQUssQ0FBQztnQkFDdkIsZ0JBQWdCLEdBQUcsZUFBZSxHQUFHLElBQUksQ0FBQztnQkFDMUMsT0FBTyxHQUFHLElBQUksQ0FBQztnQkFDZixNQUFNLENBQUMsS0FBSyxFQUFFLENBQUM7Z0JBQ2YsU0FBUyxDQUFDLEtBQUssRUFBRSxJQUFJLENBQUMsQ0FBQztZQUMzQixDQUFDO1lBQUMsT0FBTyxLQUFLLEVBQUUsQ0FBQztnQkFDYixTQUFTLENBQUMsR0FBRyxFQUFFLENBQUMsSUFBQSxtQkFBWSxFQUFDLEtBQUssQ0FBQyxFQUFFLElBQUksQ0FBQyxDQUFDO1lBQy9DLENBQUM7UUFDTCxDQUFDLENBQUMsQ0FBQztRQUNILE1BQU0sQ0FBQyxnQkFBZ0IsQ0FBQyxTQUFTLEVBQUUsS0FBSyxDQUFDLEVBQUU7WUFDdkMsSUFBSSxLQUFLLENBQUMsR0FBRyxLQUFLLFFBQVEsSUFBSSxPQUFPLEVBQUUsQ0FBQztnQkFDcEMsS0FBSyxDQUFDLGNBQWMsRUFBRSxDQUFDO2dCQUN2QixLQUFLLENBQUMsZUFBZSxFQUFFLENBQUM7Z0JBQ3hCLGlCQUFpQixDQUFDLElBQUksQ0FBQyxDQUFDO2dCQUN4QixPQUFPO1lBQ1gsQ0FBQztZQUNELElBQUksS0FBSyxDQUFDLEdBQUcsS0FBSyxRQUFRLElBQUksUUFBUSxFQUFFLENBQUM7Z0JBQ3JDLEtBQUssQ0FBQyxjQUFjLEVBQUUsQ0FBQztnQkFDdkIsa0JBQWtCLENBQUMsSUFBSSxDQUFDLENBQUM7Z0JBQ3pCLE9BQU87WUFDWCxDQUFDO1lBQ0QsSUFBSSxDQUFDLEtBQUssQ0FBQyxPQUFPLElBQUksS0FBSyxDQUFDLE9BQU8sQ0FBQyxJQUFJLENBQUMsS0FBSyxDQUFDLE1BQU0sSUFBSSxDQUFDLEtBQUssQ0FBQyxRQUFRLElBQUksS0FBSyxDQUFDLEdBQUcsQ0FBQyxXQUFXLEVBQUUsS0FBSyxHQUFHLEVBQUUsQ0FBQztnQkFDMUcsS0FBSyxDQUFDLGNBQWMsRUFBRSxDQUFDO2dCQUN2QixLQUFLLENBQUMsZUFBZSxFQUFFLENBQUM7Z0JBQ3hCLElBQUksQ0FBQyxPQUFPLElBQUksQ0FBQyxTQUFTLElBQUksQ0FBQyxRQUFRLElBQUksQ0FBQyxPQUFPLElBQUksVUFBVSxFQUFFLENBQUM7b0JBQUMsY0FBYyxFQUFFLENBQUM7Z0JBQUMsQ0FBQztnQkFDeEYsT0FBTztZQUNYLENBQUM7WUFDRCxJQUFJLE9BQU8sSUFBSSxTQUFTLElBQUksUUFBUSxJQUFJLE9BQU8sRUFBRSxDQUFDO2dCQUFDLE9BQU87WUFBQyxDQUFDO1lBQzVELElBQUksQ0FBQyxLQUFLLENBQUMsT0FBTyxJQUFJLENBQUMsS0FBSyxDQUFDLE9BQU8sSUFBSSxDQUFDLEdBQUcsRUFBRSxHQUFHLEVBQUUsR0FBRyxFQUFFLEdBQUcsQ0FBQyxDQUFDLFFBQVEsQ0FBQyxLQUFLLENBQUMsR0FBRyxDQUFDLEVBQUUsQ0FBQztnQkFDL0UsS0FBSyxDQUFDLGNBQWMsRUFBRSxDQUFDO2dCQUN2QixLQUFLLENBQUMsZUFBZSxFQUFFLENBQUM7Z0JBQ3hCLElBQUksS0FBSyxDQUFDLEdBQUcsS0FBSyxHQUFHLEVBQUUsQ0FBQztvQkFBQyxhQUFhLEVBQUUsQ0FBQztvQkFBQyxPQUFPO2dCQUFDLENBQUM7Z0JBQ25ELElBQUksQ0FBQyxVQUFVLEVBQUUsQ0FBQztvQkFBQyxPQUFPO2dCQUFDLENBQUM7Z0JBQzVCLElBQUksQ0FBQztvQkFDRCxNQUFNLEtBQUssR0FBRyxVQUFVLEVBQUUsQ0FBQztvQkFDM0IsWUFBWSxHQUFHLElBQUEsOEJBQWMsRUFBQyxNQUFNLENBQUMsS0FBSyxFQUFFLE1BQU0sQ0FBQyxNQUFNLEVBQ3JELElBQUEsK0JBQWtCLEVBQUMsY0FBYyxFQUFFLGVBQWUsRUFBRSxLQUFLLENBQUMsRUFBRSxZQUFZLEVBQ3hFLEtBQUssQ0FBQyxHQUFHLEtBQUssR0FBRyxDQUFDLENBQUMsQ0FBQyxDQUFDLEdBQUcsR0FBRyxDQUFDLENBQUMsQ0FBQyxHQUFHLEVBQUUsTUFBTSxDQUFDLEtBQUssR0FBRyxDQUFDLEVBQUUsTUFBTSxDQUFDLE1BQU0sR0FBRyxDQUFDLENBQUMsQ0FBQztvQkFDNUUsZUFBZSxHQUFHLElBQUksQ0FBQztvQkFDdkIsVUFBVSxFQUFFLENBQUM7Z0JBQ2pCLENBQUM7Z0JBQUMsUUFBUSx5REFBeUQsSUFBM0QsQ0FBQyxDQUFDLHlEQUF5RCxDQUFDLENBQUM7Z0JBQ3JFLE9BQU87WUFDWCxDQUFDO1lBQ0QsSUFBSSxLQUFLLENBQUMsR0FBRyxLQUFLLFFBQVEsSUFBSSxnQkFBZ0IsRUFBRSxDQUFDO2dCQUM3QyxnQkFBZ0IsR0FBRyxlQUFlLEdBQUcsSUFBSSxDQUFDO2dCQUMxQyxVQUFVLEVBQUUsQ0FBQztnQkFDYixPQUFPO1lBQ1gsQ0FBQztZQUNELElBQUksZ0JBQWdCLEVBQUUsQ0FBQztnQkFDbkIsTUFBTSxRQUFRLEdBQUcsZ0JBQWdCLENBQUMsSUFBSSxLQUFLLFFBQVEsQ0FBQztnQkFDcEQsTUFBTSxLQUFLLEdBQUcsS0FBSyxDQUFDLEdBQUcsS0FBSyxDQUFDLFFBQVEsQ0FBQyxDQUFDLENBQUMsV0FBVyxDQUFDLENBQUMsQ0FBQyxTQUFTLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQyxDQUFDO29CQUNqRSxDQUFDLENBQUMsS0FBSyxDQUFDLEdBQUcsS0FBSyxDQUFDLFFBQVEsQ0FBQyxDQUFDLENBQUMsWUFBWSxDQUFDLENBQUMsQ0FBQyxXQUFXLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUM7Z0JBQ3BFLElBQUksS0FBSyxFQUFFLENBQUM7b0JBQ1IsS0FBSyxDQUFDLGNBQWMsRUFBRSxDQUFDO29CQUN2QixNQUFNLEtBQUssR0FBRyxJQUFBLHNCQUFTLEVBQUMsVUFBVSxFQUFFLENBQUMsQ0FBQztvQkFDdEMsTUFBTSxLQUFLLEdBQUcsQ0FBQyxRQUFRLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQyxPQUFPLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQyxJQUFJLENBQUMsQ0FBQyxnQkFBZ0IsQ0FBQyxLQUFLLENBQUMsQ0FBQztvQkFDOUUsYUFBYSxDQUFDLGdCQUFnQixFQUFFLEtBQUssR0FBRyxLQUFLLEdBQUcsQ0FBQyxLQUFLLENBQUMsUUFBUSxDQUFDLENBQUMsQ0FBQyxFQUFFLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUM7b0JBQzNFLElBQUksZ0JBQWdCLElBQUksVUFBVSxFQUFFLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxFQUFFLEtBQUssRUFBRSxFQUFFLENBQUMsQ0FBQyxPQUFPLENBQUMsS0FBSyxDQUFDLENBQUMsRUFBRSxDQUFDO3dCQUFDLE9BQU8sR0FBRyxJQUFJLENBQUM7b0JBQUMsQ0FBQztvQkFDN0YsU0FBUyxDQUFDLEtBQUssRUFBRSxJQUFJLENBQUMsQ0FBQztnQkFDM0IsQ0FBQztnQkFDRCxPQUFPO1lBQ1gsQ0FBQztZQUNELElBQUksT0FBTyxJQUFJLFNBQVMsSUFBSSxDQUFDLGdCQUFnQixJQUFJLENBQUMsT0FBTyxDQUFDLGNBQWMsQ0FBQyxFQUFFLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDdEYsTUFBTSxLQUFLLEdBQUcsRUFBRSxTQUFTLEVBQUUsQ0FBQyxDQUFDLENBQUMsRUFBRSxDQUFDLENBQUMsRUFBRSxVQUFVLEVBQUUsQ0FBQyxDQUFDLEVBQUUsQ0FBQyxDQUFDLEVBQUUsT0FBTyxFQUFFLENBQUMsQ0FBQyxFQUFFLENBQUMsQ0FBQyxDQUFDLEVBQUUsU0FBUyxFQUFFLENBQUMsQ0FBQyxFQUFFLENBQUMsQ0FBQyxFQUFFLENBQUMsS0FBSyxDQUFDLEdBQUcsQ0FBQyxDQUFDO1lBQ3pHLElBQUksQ0FBQyxLQUFLLEVBQUUsQ0FBQztnQkFBQyxPQUFPO1lBQUMsQ0FBQztZQUN2QixLQUFLLENBQUMsY0FBYyxFQUFFLENBQUM7WUFDdkIsTUFBTSxJQUFJLEdBQUcsVUFBVSxFQUFFLENBQUMsY0FBYyxDQUFDLENBQUM7WUFDMUMsTUFBTSxLQUFLLEdBQUcsT0FBTyxDQUFDLGNBQWMsQ0FBRSxDQUFDO1lBQ3ZDLE1BQU0sSUFBSSxHQUFHLEtBQUssQ0FBQyxRQUFRLENBQUMsQ0FBQyxDQUFDLEVBQUUsQ0FBQyxDQUFDLENBQUMsQ0FBQyxDQUFDO1lBQ3JDLE1BQU0sSUFBSSxHQUFHO2dCQUNULENBQUMsRUFBRSxJQUFJLENBQUMsR0FBRyxDQUFDLENBQUMsRUFBRSxJQUFJLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxLQUFLLEVBQUUsS0FBSyxDQUFDLENBQUMsR0FBRyxLQUFLLENBQUMsQ0FBQyxDQUFDLEdBQUcsSUFBSSxDQUFDLENBQUM7Z0JBQy9ELENBQUMsRUFBRSxJQUFJLENBQUMsR0FBRyxDQUFDLENBQUMsRUFBRSxJQUFJLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxNQUFNLEVBQUUsS0FBSyxDQUFDLENBQUMsR0FBRyxLQUFLLENBQUMsQ0FBQyxDQUFDLEdBQUcsSUFBSSxDQUFDLENBQUM7YUFDbkUsQ0FBQztZQUNGLElBQUksSUFBSSxDQUFDLENBQUMsS0FBSyxLQUFLLENBQUMsQ0FBQyxJQUFJLElBQUksQ0FBQyxDQUFDLEtBQUssS0FBSyxDQUFDLENBQUMsRUFBRSxDQUFDO2dCQUFDLE9BQU87WUFBQyxDQUFDO1lBQ3pELGtCQUFrQixFQUFFLENBQUM7WUFDckIsT0FBTyxDQUFDLGNBQWMsQ0FBQyxHQUFHLElBQUksQ0FBQztZQUMvQixTQUFTLENBQUMsS0FBSyxFQUFFLElBQUksQ0FBQyxDQUFDO1FBQzNCLENBQUMsQ0FBQyxDQUFDO1FBQ0gsSUFBSSxDQUFDLENBQUMsQ0FBQyxVQUFXLENBQUMsZ0JBQWdCLENBQUMsUUFBUSxFQUFFLEdBQUcsRUFBRSxDQUFDLFNBQVMsQ0FBQyxLQUFLLEVBQUUsSUFBSSxDQUFDLENBQUMsQ0FBQztRQUM1RSxJQUFJLENBQUMsQ0FBQyxDQUFDLFdBQVksQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsR0FBRyxFQUFFLENBQUMsU0FBUyxDQUFDLEtBQUssRUFBRSxJQUFJLENBQUMsQ0FBQyxDQUFDO1FBRTVFLE1BQU0sWUFBWSxHQUFHLEtBQUssRUFBRSxLQUFjLEVBQUUsRUFBRTtZQUMxQyxJQUFJLFNBQVMsRUFBRSxDQUFDO2dCQUNaLFNBQVMsQ0FBQyxHQUFHLEVBQUUsQ0FBQyxJQUFBLFFBQUMsRUFBQyxhQUFhLENBQUMsQ0FBQyxDQUFDO2dCQUNsQyxPQUFPO1lBQ1gsQ0FBQztZQUNELElBQUksT0FBTyxFQUFFLENBQUM7Z0JBQ1YsU0FBUyxDQUFDLEdBQUcsRUFBRSxDQUFDLElBQUEsUUFBQyxFQUFDLHFCQUFxQixDQUFDLENBQUMsQ0FBQztnQkFDMUMsT0FBTztZQUNYLENBQUM7WUFDRCxJQUFJLENBQUMsVUFBVSxFQUFFLENBQUM7Z0JBQ2QsU0FBUyxDQUFDLEdBQUcsRUFBRSxDQUFDLElBQUEsUUFBQyxFQUFDLG1CQUFtQixDQUFDLEVBQUUsSUFBSSxDQUFDLENBQUM7Z0JBQzlDLE9BQU87WUFDWCxDQUFDO1lBQ0QsU0FBUyxHQUFHLElBQUksQ0FBQztZQUNqQixtQkFBbUIsRUFBRSxDQUFDO1lBQ3RCLElBQUksQ0FBQztnQkFDRCxNQUFNLEtBQUssR0FBRyxVQUFVLEVBQUUsQ0FBQztnQkFDM0IsTUFBTSxLQUFLLEdBQUcsVUFBVSxDQUFDO2dCQUN6QixNQUFNLFNBQVMsR0FBRyxRQUFRLENBQUM7Z0JBQzNCLE1BQU0sSUFBSSxHQUFHLFFBQVEsQ0FBQztnQkFDdEIsTUFBTSxNQUFNLEdBQUcsSUFBQSwrQkFBa0IsRUFBQyxjQUFjLEVBQUUsZUFBZSxFQUFFLEtBQUssQ0FBQyxDQUFDO2dCQUMxRSxNQUFNLFNBQVMsR0FBRyxhQUFhLENBQUMsS0FBSyxDQUFDLENBQUM7Z0JBQ3ZDLElBQUksU0FBUyxJQUFJLENBQUMsS0FBSyxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsRUFBRSxLQUFLLEVBQUUsRUFBRSxDQUFDLE9BQU8sQ0FBQyxLQUFLLENBQUMsQ0FBQyxFQUFFLENBQUM7b0JBQzFELE1BQU0sSUFBSSxxQkFBYyxDQUFDLHVCQUF1QixDQUFDLENBQUM7Z0JBQ3RELENBQUM7Z0JBQ0QsTUFBTSxNQUFNLEdBQUcsQ0FBQSxTQUFTLGFBQVQsU0FBUyx1QkFBVCxTQUFTLENBQUUsTUFBTSxLQUFJLEtBQUssQ0FBQztnQkFDMUMsTUFBTSxXQUFXLEdBQUcsQ0FBQyxLQUFhLEVBQUUsTUFBYyxFQUFFLEVBQUU7b0JBQ2xELE1BQU0sT0FBTyxHQUFHLGFBQWEsQ0FBQyxLQUFLLEVBQUUsTUFBTSxDQUFDLENBQUM7b0JBQzdDLEtBQUssTUFBTSxLQUFLLElBQUksTUFBTSxFQUFFLENBQUM7d0JBQ3pCLElBQUEsK0JBQWUsRUFBQyxPQUFPLEVBQUUsS0FBSyxFQUFFLEtBQUssRUFBRSxLQUFLLENBQUMsQ0FBQyxFQUFFLEtBQUssQ0FBQyxDQUFDLENBQUMsQ0FBQztvQkFDN0QsQ0FBQztvQkFDRCxPQUFPLFNBQVMsRUFBRSxDQUFDO2dCQUN2QixDQUFDLENBQUM7Z0JBQ0YsSUFBSSxLQUFtQixDQUFDO2dCQUN4QixTQUFTLENBQUMsR0FBRyxFQUFFLENBQUMsSUFBQSxRQUFDLEVBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQyxrQkFBa0IsQ0FBQyxDQUFDLENBQUMsZ0JBQWdCLENBQUMsQ0FBQyxDQUFDO2dCQUNsRSxJQUFJLEtBQUssRUFBRSxDQUFDO29CQUNSLE1BQU0sT0FBTyxHQUFHLEdBQUcsSUFBSSxjQUFjLENBQUM7b0JBQ3RDLElBQUksU0FBUyxFQUFFLENBQUM7d0JBQ1osTUFBTSxJQUFBLG9CQUFTLEVBQUMsSUFBQSxXQUFJLEVBQUMsU0FBUyxFQUFFLE9BQU8sQ0FBQyxFQUFFLFdBQVcsQ0FBQyxTQUFTLENBQUMsWUFBWSxFQUFFLFNBQVMsQ0FBQyxhQUFhLENBQUMsQ0FBQyxDQUFDO29CQUM1RyxDQUFDO3lCQUFNLENBQUM7d0JBQ0osTUFBTSxPQUFPLEdBQUcsYUFBYSxDQUFDLE1BQU0sQ0FBQyxLQUFLLEVBQUUsTUFBTSxDQUFDLE1BQU0sQ0FBQyxDQUFDO3dCQUMzRCxPQUFPLENBQUMsU0FBUyxDQUFDLEtBQUssRUFBRSxNQUFNLENBQUMsT0FBTyxFQUFFLE1BQU0sQ0FBQyxPQUFPLENBQUMsQ0FBQzt3QkFDekQsTUFBTSxJQUFBLG9CQUFTLEVBQUMsSUFBQSxXQUFJLEVBQUMsU0FBUyxFQUFFLE9BQU8sQ0FBQyxFQUFFLFNBQVMsRUFBRSxDQUFDLENBQUM7b0JBQzNELENBQUM7b0JBQ0QsTUFBTSxTQUFTLEdBQUcsSUFBQSxXQUFJLEVBQUMsU0FBUyxFQUFFLEdBQUcsSUFBSSxRQUFRLENBQUMsQ0FBQztvQkFDbkQsTUFBTSxJQUFBLG9CQUFTLEVBQUMsU0FBUyxFQUNyQixJQUFBLG1CQUFXLEVBQUMsSUFBSSxFQUFFLE9BQU8sRUFBRSxDQUFBLFNBQVMsYUFBVCxTQUFTLHVCQUFULFNBQVMsQ0FBRSxZQUFZLEtBQUksTUFBTSxDQUFDLEtBQUssRUFDOUQsQ0FBQSxTQUFTLGFBQVQsU0FBUyx1QkFBVCxTQUFTLENBQUUsYUFBYSxLQUFJLE1BQU0sQ0FBQyxNQUFNLEVBQUUsQ0FBQSxTQUFTLGFBQVQsU0FBUyx1QkFBVCxTQUFTLENBQUUsTUFBTSxLQUFJLE1BQU0sQ0FBQyxLQUFLLENBQUMsQ0FBQyxDQUFDO29CQUN2RixLQUFLLEdBQUcsR0FBRyxFQUFFLENBQUMsSUFBQSxRQUFDLEVBQUMsZ0JBQWdCLEVBQUUsRUFBRSxJQUFJLEVBQUUsU0FBUyxFQUFFLEtBQUssRUFBRSxLQUFLLENBQUMsTUFBTSxFQUFFLE9BQU87d0JBQzdFLEtBQUssRUFBRSxDQUFBLFNBQVMsYUFBVCxTQUFTLHVCQUFULFNBQVMsQ0FBRSxZQUFZLEtBQUksTUFBTSxDQUFDLEtBQUssRUFBRSxNQUFNLEVBQUUsQ0FBQSxTQUFTLGFBQVQsU0FBUyx1QkFBVCxTQUFTLENBQUUsYUFBYSxLQUFJLE1BQU0sQ0FBQyxNQUFNO3dCQUNqRyxTQUFTLEVBQUUsU0FBUyxDQUFDLENBQUMsQ0FBQyxJQUFBLFFBQUMsRUFBQyxxQkFBcUIsRUFBRSxFQUFFLEtBQUssRUFBRSxTQUFTLENBQUMsVUFBVSxFQUFFLE1BQU0sRUFBRSxTQUFTLENBQUMsV0FBVyxFQUFFLENBQUMsQ0FBQyxDQUFDLENBQUMsRUFBRSxFQUFFLENBQUMsQ0FBQztnQkFDaEksQ0FBQztxQkFBTSxDQUFDO29CQUNKLEtBQUssTUFBTSxLQUFLLElBQUksTUFBTSxFQUFFLENBQUM7d0JBQ3pCLE1BQU0sT0FBTyxHQUFHLGFBQWEsQ0FBQyxLQUFLLENBQUMsS0FBSyxFQUFFLEtBQUssQ0FBQyxNQUFNLENBQUMsQ0FBQzt3QkFDekQsSUFBQSwrQkFBZSxFQUFDLE9BQU8sRUFBRSxLQUFLLEVBQUUsS0FBSyxFQUFFLENBQUMsRUFBRSxDQUFDLENBQUMsQ0FBQzt3QkFDN0MsTUFBTSxJQUFBLG9CQUFTLEVBQUMsSUFBQSxXQUFJLEVBQUMsU0FBUyxFQUFFLEdBQUcsSUFBSSxJQUFJLEtBQUssQ0FBQyxHQUFHLElBQUksS0FBSyxDQUFDLEdBQUcsTUFBTSxDQUFDLEVBQUUsU0FBUyxFQUFFLENBQUMsQ0FBQztvQkFDM0YsQ0FBQztvQkFDRCxLQUFLLEdBQUcsR0FBRyxFQUFFLENBQUMsSUFBQSxRQUFDLEVBQUMsaUJBQWlCLEVBQUUsRUFBRSxLQUFLLEVBQUUsS0FBSyxDQUFDLE1BQU0sRUFBRSxTQUFTLEVBQUUsT0FBTyxFQUFFLEdBQUcsSUFBSSxVQUFVO3dCQUMzRixJQUFJLEVBQUUsS0FBSyxDQUFDLE1BQU0sR0FBRyxDQUFDLENBQUMsQ0FBQyxDQUFDLElBQUEsUUFBQyxFQUFDLGVBQWUsQ0FBQyxDQUFDLENBQUMsQ0FBQyxFQUFFO3dCQUNoRCxTQUFTLEVBQUUsU0FBUyxDQUFDLENBQUMsQ0FBQyxJQUFBLFFBQUMsRUFBQyxvQkFBb0IsRUFBRSxFQUFFLEtBQUssRUFBRSxTQUFTLENBQUMsVUFBVSxFQUFFLE1BQU0sRUFBRSxTQUFTLENBQUMsV0FBVyxFQUFFLENBQUMsQ0FBQyxDQUFDLENBQUMsRUFBRSxFQUFFLENBQUMsQ0FBQztnQkFDL0gsQ0FBQztnQkFDRCxTQUFTLENBQUMsR0FBRyxFQUFFLENBQUMsR0FBRyxLQUFLLEVBQUUsTUFBTSxJQUFBLFFBQUMsRUFBQyxtQkFBbUIsQ0FBQyxFQUFFLENBQUMsQ0FBQztnQkFDMUQsSUFBSSxDQUFDO29CQUNELE1BQU0sU0FBUyxHQUFHLE1BQU0sY0FBYyxDQUFDLFNBQVMsQ0FBQyxDQUFDO29CQUNsRCxTQUFTLENBQUMsR0FBRyxFQUFFLENBQUMsR0FBRyxLQUFLLEVBQUUsTUFBTSxJQUFBLFFBQUMsRUFBQyxTQUFTLENBQUMsQ0FBQyxDQUFDLGtCQUFrQixDQUFDLENBQUMsQ0FBQyxpQkFBaUIsQ0FBQyxFQUFFLENBQUMsQ0FBQztnQkFDN0YsQ0FBQztnQkFBQyxPQUFPLEtBQUssRUFBRSxDQUFDO29CQUNiLFNBQVMsQ0FBQyxHQUFHLEVBQUUsQ0FBQyxHQUFHLEtBQUssRUFBRSxNQUFNLElBQUEsUUFBQyxFQUFDLHVCQUF1QixFQUFFLEVBQUUsS0FBSyxFQUFFLElBQUEsbUJBQVksRUFBQyxLQUFLLENBQUMsRUFBRSxDQUFDLEVBQUUsRUFBRSxJQUFJLENBQUMsQ0FBQztnQkFDeEcsQ0FBQztZQUNMLENBQUM7WUFBQyxPQUFPLEtBQUssRUFBRSxDQUFDO2dCQUNiLFNBQVMsQ0FBQyxHQUFHLEVBQUUsQ0FBQyxJQUFBLG1CQUFZLEVBQUMsS0FBSyxDQUFDLEVBQUUsSUFBSSxDQUFDLENBQUM7WUFDL0MsQ0FBQztvQkFBUyxDQUFDO2dCQUNQLFNBQVMsR0FBRyxLQUFLLENBQUM7Z0JBQ2xCLG1CQUFtQixFQUFFLENBQUM7WUFDMUIsQ0FBQztRQUNMLENBQUMsQ0FBQztRQUVGLElBQUksQ0FBQyxDQUFDLENBQUMsUUFBUyxDQUFDLE9BQU8sR0FBRyxHQUFHLEVBQUUsQ0FBQyxZQUFZLENBQUMsS0FBSyxDQUFDLENBQUM7UUFDckQsSUFBSSxDQUFDLENBQUMsQ0FBQyxRQUFTLENBQUMsT0FBTyxHQUFHLEdBQUcsRUFBRSxDQUFDLFlBQVksQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUVwRCxNQUFNLGdCQUFnQixHQUFHLEtBQUssRUFBRSxJQUFzQixFQUFFLElBQVcsRUFBRSxFQUFFOztZQUNuRSxJQUFJLFNBQVMsRUFBRSxDQUFDO2dCQUNaLFNBQVMsQ0FBQyxHQUFHLEVBQUUsQ0FBQyxJQUFBLFFBQUMsRUFBQyxjQUFjLENBQUMsQ0FBQyxDQUFDO2dCQUNuQyxPQUFPO1lBQ1gsQ0FBQztZQUNELGtCQUFrQixDQUFDLElBQUksQ0FBQyxDQUFDO1lBQ3pCLGlCQUFpQixDQUFDLElBQUksQ0FBQyxDQUFDO1lBQ3hCLE1BQU0sYUFBYSxHQUFHLEVBQUUsTUFBTSxDQUFDO1lBQy9CLE9BQU8sR0FBRyxJQUFJLENBQUM7WUFDZixtQkFBbUIsRUFBRSxDQUFDO1lBQ3RCLE1BQU0sQ0FBQyxLQUFLLEVBQUUsQ0FBQztZQUNmLGdCQUFnQixFQUFFLENBQUM7WUFDbkIsU0FBUyxDQUFDLEdBQUcsRUFBRSxDQUFDLElBQUEsUUFBQyxFQUFDLGVBQWUsQ0FBQyxDQUFDLENBQUM7WUFDcEMsSUFBSSxDQUFDO2dCQUNELElBQUksU0FBaUIsQ0FBQztnQkFDdEIsSUFBSSxJQUFJLEVBQUUsQ0FBQztvQkFDUCxTQUFTLEdBQUksSUFBaUMsQ0FBQyxJQUFJLElBQUksRUFBRSxDQUFDO29CQUMxRCxJQUFJLENBQUMsU0FBUyxFQUFFLENBQUM7d0JBQ2IsU0FBUyxHQUFHLENBQUEsTUFBQSxPQUFPLENBQUMsVUFBVSxDQUFDLENBQUMsUUFBUSwwQ0FBRSxjQUFjLENBQUMsSUFBSSxDQUFDLEtBQUksRUFBRSxDQUFDO29CQUN6RSxDQUFDO29CQUNELElBQUksQ0FBQyxJQUFBLHdCQUFXLEVBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsU0FBUyxFQUFFLENBQUM7d0JBQ3hDLE1BQU0sSUFBSSxxQkFBYyxDQUFDLGtCQUFrQixDQUFDLENBQUM7b0JBQ2pELENBQUM7Z0JBQ0wsQ0FBQztxQkFBTSxDQUFDO29CQUNKLFNBQVMsR0FBRyxNQUFNLElBQUEsNkJBQWdCLEVBQUMsSUFBSSxFQUFFLEtBQUssQ0FBQyxFQUFFLENBQUMsTUFBTSxDQUFDLE9BQU8sQ0FBQyxPQUFPLENBQUMsVUFBVSxFQUFFLFlBQVksRUFBRSxLQUFLLENBQUMsQ0FBQyxDQUFDO2dCQUMvRyxDQUFDO2dCQUNELE1BQU0sTUFBTSxHQUFHLE1BQU0sSUFBQSxtQkFBUSxFQUFDLFNBQVMsQ0FBQyxDQUFDO2dCQUN6QyxNQUFNLElBQUksR0FBRyxJQUFBLGNBQU8sRUFBQyxTQUFTLENBQUMsQ0FBQyxXQUFXLEVBQUUsS0FBSyxNQUFNLENBQUMsQ0FBQyxDQUFDLFdBQVcsQ0FBQyxDQUFDLENBQUMsWUFBWSxDQUFDO2dCQUN0RixJQUFJLGFBQWEsS0FBSyxNQUFNLEVBQUUsQ0FBQztvQkFDM0IsT0FBTztnQkFDWCxDQUFDO2dCQUNELE1BQU0sS0FBSyxHQUFHLE1BQU0sV0FBVyxDQUFDLFFBQVEsSUFBSSxXQUFXLE1BQU0sQ0FBQyxRQUFRLENBQUMsUUFBUSxDQUFDLEVBQUUsQ0FBQyxDQUFDO2dCQUNwRixJQUFJLGFBQWEsS0FBSyxNQUFNLEVBQUUsQ0FBQztvQkFDM0IsT0FBTztnQkFDWCxDQUFDO2dCQUNELFVBQVUsR0FBRyxLQUFLLENBQUM7Z0JBQ25CLFlBQVksR0FBRyxFQUFFLElBQUksRUFBRSxDQUFDLEVBQUUsT0FBTyxFQUFFLENBQUMsRUFBRSxPQUFPLEVBQUUsQ0FBQyxFQUFFLENBQUM7Z0JBQ25ELFlBQVksR0FBRyxJQUFJLENBQUM7Z0JBQ3BCLFVBQVUsR0FBRyxFQUFFLENBQUM7Z0JBQ2hCLGNBQWMsR0FBRyxLQUFLLENBQUMsWUFBWSxDQUFDO2dCQUNwQyxlQUFlLEdBQUcsS0FBSyxDQUFDLGFBQWEsQ0FBQztnQkFDdEMsUUFBUSxHQUFHLElBQUEsY0FBTyxFQUFDLFNBQVMsQ0FBQyxDQUFDO2dCQUM5QixRQUFRLEdBQUcsSUFBQSxlQUFRLEVBQUMsU0FBUyxFQUFFLElBQUEsY0FBTyxFQUFDLFNBQVMsQ0FBQyxDQUFDLENBQUM7Z0JBQ25ELGVBQWUsR0FBRyxJQUFBLGVBQVEsRUFBQyxTQUFTLENBQUMsQ0FBQztnQkFDdEMsVUFBVSxDQUFDLE1BQU0sR0FBRyxDQUFDLENBQUM7Z0JBQ3RCLE9BQU8sR0FBRyxFQUFFLENBQUM7Z0JBQ2IsZ0JBQWdCLEdBQUcsS0FBSyxDQUFDO2dCQUN6QixPQUFPLEdBQUcsS0FBSyxDQUFDO2dCQUNoQixpQkFBaUIsR0FBRyxLQUFLLENBQUM7Z0JBQzFCLGNBQWMsR0FBRyxDQUFDLENBQUMsQ0FBQztnQkFDcEIsZUFBZSxHQUFHLEVBQUUsQ0FBQztnQkFDckIsVUFBVSxHQUFHLEVBQUUsQ0FBQztnQkFDaEIsZ0JBQWdCLEdBQUcsZUFBZSxHQUFHLElBQUksQ0FBQztnQkFDMUMsU0FBUyxDQUFDLElBQUksRUFBRSxJQUFJLENBQUMsQ0FBQztZQUMxQixDQUFDO1lBQUMsT0FBTyxLQUFLLEVBQUUsQ0FBQztnQkFDYixJQUFJLGFBQWEsS0FBSyxNQUFNLEVBQUUsQ0FBQztvQkFDM0IsU0FBUyxDQUFDLEdBQUcsRUFBRSxDQUFDLElBQUEsbUJBQVksRUFBQyxLQUFLLENBQUMsRUFBRSxJQUFJLENBQUMsQ0FBQztnQkFDL0MsQ0FBQztZQUNMLENBQUM7b0JBQVMsQ0FBQztnQkFDUCxJQUFJLGFBQWEsS0FBSyxNQUFNLEVBQUUsQ0FBQztvQkFDM0IsT0FBTyxHQUFHLEtBQUssQ0FBQztvQkFDaEIsbUJBQW1CLEVBQUUsQ0FBQztvQkFDdEIsZ0JBQWdCLEVBQUUsQ0FBQztnQkFDdkIsQ0FBQztZQUNMLENBQUM7UUFDTCxDQUFDLENBQUM7UUFDRixZQUFZLENBQUMsR0FBRyxDQUFDLElBQUksRUFBRSxnQkFBZ0IsQ0FBQyxDQUFDO1FBRXpDLElBQUcsSUFBSSxDQUFDLENBQUMsQ0FBQyxVQUFVLEVBQUMsQ0FBQztZQUNsQixJQUFJLFVBQVUsR0FBRyxJQUFJLENBQUMsQ0FBQyxDQUFDLFVBQVUsQ0FBQztZQUNuQyxVQUFVLENBQUMsV0FBVyxHQUFHLENBQUMsQ0FBQyxFQUFFLEVBQUU7Z0JBQzNCLENBQUMsQ0FBQyxjQUFjLEVBQUUsQ0FBQztnQkFDbkIsQ0FBQyxDQUFDLGVBQWUsRUFBRSxDQUFDO1lBRXhCLENBQUMsQ0FBQztZQUNGLFVBQVUsQ0FBQyxVQUFVLEdBQUcsQ0FBQyxDQUFDLEVBQUUsRUFBRTtnQkFDMUIsQ0FBQyxDQUFDLGNBQWMsRUFBRSxDQUFDO2dCQUNuQixDQUFDLENBQUMsZUFBZSxFQUFFLENBQUM7WUFDeEIsQ0FBQyxDQUFDO1lBQ0YsVUFBVSxDQUFDLFdBQVcsR0FBRyxDQUFDLENBQUMsRUFBRSxFQUFFO1lBRS9CLENBQUMsQ0FBQztZQUNGLFVBQVUsQ0FBQyxNQUFNLEdBQUcsS0FBSyxFQUFFLENBQUMsRUFBRSxFQUFFOztnQkFDNUIsQ0FBQyxDQUFDLGNBQWMsRUFBRSxDQUFDO2dCQUNuQixDQUFDLENBQUMsZUFBZSxFQUFFLENBQUM7Z0JBQ3BCLE1BQU0sSUFBSSxHQUFHLE1BQUEsQ0FBQyxDQUFDLFlBQVksMENBQUUsS0FBSyxDQUFDLENBQUMsQ0FBQyxDQUFDO2dCQUN0QyxNQUFNLElBQUksR0FBRyxlQUFlLEVBQUUsQ0FBQztnQkFDL0IsTUFBTSxnQkFBZ0IsQ0FBQyxJQUFJLEVBQUUsSUFBSSxDQUFDLENBQUM7WUFDdkMsQ0FBQyxDQUFDO1FBQ04sQ0FBQztRQUdELEtBQUssTUFBTSxHQUFHLElBQUksQ0FBQyxLQUFLLEVBQUUsUUFBUSxFQUFFLFNBQVMsRUFBRSxZQUFZLEVBQUUsVUFBVSxFQUFFLFdBQVcsQ0FBVSxFQUFFLENBQUM7WUFDN0YsSUFBSSxDQUFDLENBQUMsQ0FBQyxHQUFHLENBQUUsQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsR0FBRyxFQUFFLENBQUMsU0FBUyxDQUFDLElBQUksRUFBRSxJQUFJLENBQUMsQ0FBQyxDQUFDO1FBQ3hFLENBQUM7UUFDRCxJQUFJLENBQUMsQ0FBQyxDQUFDLGNBQWUsQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsR0FBRyxFQUFFLENBQUMsU0FBUyxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUM7UUFDeEUsSUFBSSxDQUFDLENBQUMsQ0FBQyxhQUFjLENBQUMsZ0JBQWdCLENBQUMsUUFBUSxFQUFFLEdBQUcsRUFBRSxDQUFDLFNBQVMsQ0FBQyxLQUFLLEVBQUUsSUFBSSxDQUFDLENBQUMsQ0FBQztRQUMvRSxJQUFJLENBQUMsQ0FBQyxDQUFDLFdBQVksQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsR0FBRyxFQUFFO1lBQy9DLElBQUksQ0FBQztnQkFDRCxNQUFNLENBQUMsTUFBTSxDQUFDLE1BQU0sQ0FBRSxJQUFJLENBQUMsQ0FBQyxDQUFDLFdBQWlDLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQztnQkFDdkUsYUFBYSxHQUFHLElBQUksQ0FBQztZQUN6QixDQUFDO1lBQUMsT0FBTyxLQUFLLEVBQUUsQ0FBQztnQkFDYixNQUFNLENBQUMsS0FBSyxFQUFFLENBQUM7Z0JBQ2YsYUFBYSxHQUFHLEtBQUssQ0FBQztZQUMxQixDQUFDO1lBQ0QsY0FBYyxFQUFFLENBQUM7UUFDckIsQ0FBQyxDQUFDLENBQUM7UUFDSCxVQUFVLENBQUMsT0FBTyxHQUFHLEdBQUcsRUFBRTtZQUN0QixJQUFJLFVBQVUsQ0FBQyxRQUFRLEVBQUUsQ0FBQztnQkFDdEIsT0FBTztZQUNYLENBQUM7WUFDRCxJQUFJLE1BQU0sQ0FBQyxTQUFTLEVBQUUsQ0FBQztnQkFDbkIsTUFBTSxDQUFDLEtBQUssRUFBRSxDQUFDO1lBQ25CLENBQUM7aUJBQU0sQ0FBQztnQkFDSixNQUFNLENBQUMsSUFBSSxFQUFFLENBQUM7WUFDbEIsQ0FBQztZQUNELGdCQUFnQixFQUFFLENBQUM7UUFDdkIsQ0FBQyxDQUFDO1FBQ0YsTUFBTSxlQUFlLEdBQUcsR0FBRyxFQUFFO1lBQ3pCLEtBQUssTUFBTSxHQUFHLElBQUksQ0FBQyxVQUFVLEVBQUUsUUFBUSxFQUFFLFlBQVksRUFBRSxlQUFlLENBQVUsRUFBRSxDQUFDO2dCQUMvRSxNQUFNLElBQUksR0FBRyxJQUFJLENBQUMsQ0FBQyxDQUFDLEdBQUcsQ0FBRSxDQUFDO2dCQUMxQixJQUFJLENBQUMsSUFBSSxHQUFHLElBQUEsa0JBQVcsR0FBRSxLQUFLLElBQUksQ0FBQyxDQUFDLENBQUMsT0FBTyxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUM7Z0JBQ3BELElBQUEsdUJBQWdCLEVBQUMsSUFBSSxDQUFDLENBQUM7WUFDM0IsQ0FBQztZQUNELGdCQUFnQixFQUFFLENBQUM7WUFDbkIsU0FBUyxFQUFFLENBQUM7WUFDWixhQUFhLEVBQUUsQ0FBQztRQUNwQixDQUFDLENBQUM7UUFDRixjQUFjLENBQUMsZ0JBQWdCLENBQUMsUUFBUSxFQUFFLEdBQUcsRUFBRTtZQUMzQyxJQUFBLDRCQUFxQixFQUFDLGNBQWMsQ0FBQyxLQUFLLENBQUMsQ0FBQztZQUM1QyxJQUFJLENBQUM7Z0JBQUMsYUFBYSxhQUFiLGFBQWEsdUJBQWIsYUFBYSxDQUFFLE9BQU8sQ0FBQyx5QkFBa0IsRUFBRSxJQUFBLDRCQUFxQixHQUFFLENBQUMsQ0FBQztZQUFDLENBQUM7WUFDNUUsUUFBUSx3RUFBd0UsSUFBMUUsQ0FBQyxDQUFDLHdFQUF3RSxDQUFDLENBQUM7WUFDbEYsZUFBZSxFQUFFLENBQUM7UUFDdEIsQ0FBQyxDQUFDLENBQUM7UUFDSCxvQkFBb0IsQ0FBQyxHQUFHLENBQUMsSUFBSSxFQUFFLGVBQWUsQ0FBQyxDQUFDO1FBQ2hELGVBQWUsRUFBRSxDQUFDO1FBQ2xCLG1CQUFtQixFQUFFLENBQUM7UUFDdEIsTUFBTSxNQUFNLEdBQUcsR0FBRyxFQUFFLENBQUMsU0FBUyxFQUFFLENBQUM7UUFDakMsTUFBTSxRQUFRLEdBQUcsSUFBSSxjQUFjLENBQUMsTUFBTSxDQUFDLENBQUM7UUFDNUMsUUFBUSxDQUFDLE9BQU8sQ0FBQyxJQUFJLENBQUMsQ0FBQyxDQUFDLFVBQVcsQ0FBQyxDQUFDO1FBQ3JDLFFBQVEsQ0FBQyxPQUFPLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxXQUFZLENBQUMsQ0FBQztRQUN0QyxRQUFRLENBQUMsT0FBTyxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsWUFBYSxDQUFDLENBQUM7UUFDdkMsTUFBTSxDQUFDLGdCQUFnQixDQUFDLFFBQVEsRUFBRSxNQUFNLENBQUMsQ0FBQztRQUMxQyxhQUFhLENBQUMsR0FBRyxDQUFDLElBQUksRUFBRSxHQUFHLEVBQUU7WUFDekIsZUFBZSxFQUFFLENBQUM7WUFDbEIsTUFBTSxDQUFDLEtBQUssRUFBRSxDQUFDO1lBQ2YsSUFBSSxjQUFjLEtBQUssSUFBSSxFQUFFLENBQUM7Z0JBQUMsb0JBQW9CLENBQUMsY0FBYyxDQUFDLENBQUM7Z0JBQUMsY0FBYyxHQUFHLElBQUksQ0FBQztZQUFDLENBQUM7WUFDN0YsTUFBTSxJQUFJLEdBQUcsUUFBUSxDQUFDO1lBQ3RCLFFBQVEsR0FBRyxJQUFJLENBQUM7WUFDaEIsSUFBSSxJQUFJLElBQUksTUFBTSxDQUFDLGlCQUFpQixDQUFDLElBQUksQ0FBQyxTQUFTLENBQUMsRUFBRSxDQUFDO2dCQUFDLE1BQU0sQ0FBQyxxQkFBcUIsQ0FBQyxJQUFJLENBQUMsU0FBUyxDQUFDLENBQUM7WUFBQyxDQUFDO1lBQ3ZHLE1BQU0sR0FBRyxHQUFHLE9BQU8sQ0FBQztZQUNwQixPQUFPLEdBQUcsSUFBSSxDQUFDO1lBQ2YsTUFBTSxDQUFDLFlBQVksQ0FBQyxjQUFjLEVBQUUsT0FBTyxDQUFDLENBQUM7WUFDN0MsSUFBSSxHQUFHLElBQUksTUFBTSxDQUFDLGlCQUFpQixDQUFDLEdBQUcsQ0FBQyxTQUFTLENBQUMsRUFBRSxDQUFDO2dCQUFDLE1BQU0sQ0FBQyxxQkFBcUIsQ0FBQyxHQUFHLENBQUMsU0FBUyxDQUFDLENBQUM7WUFBQyxDQUFDO1lBQ3BHLFFBQVEsQ0FBQyxVQUFVLEVBQUUsQ0FBQztZQUN0QixNQUFNLENBQUMsbUJBQW1CLENBQUMsUUFBUSxFQUFFLE1BQU0sQ0FBQyxDQUFDO1lBQzdDLE1BQU0sRUFBRSxDQUFDO1FBQ2IsQ0FBQyxDQUFDLENBQUM7SUFDUCxDQUFDO0lBQ0QsV0FBVzs7UUFDUCxPQUFPLE1BQUEsZ0JBQWdCLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQywyQ0FBSSxDQUFDO0lBQzFDLENBQUM7SUFDRCxLQUFLOztRQUNELFlBQVksQ0FBQyxNQUFNLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDMUIsTUFBQSxhQUFhLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQywyQ0FBSSxDQUFDO1FBQzVCLGFBQWEsQ0FBQyxNQUFNLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDM0IsZ0JBQWdCLENBQUMsTUFBTSxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQzlCLG9CQUFvQixDQUFDLE1BQU0sQ0FBQyxJQUFJLENBQUMsQ0FBQztJQUN0QyxDQUFDO0NBQ0osQ0FBQyxDQUFDIiwic291cmNlc0NvbnRlbnQiOlsiaW1wb3J0IHsgcmVhZEZpbGUsIHJlYWRGaWxlU3luYywgd3JpdGVGaWxlIH0gZnJvbSAnZnMtZXh0cmEnO1xuaW1wb3J0IHsgYmFzZW5hbWUsIGRpcm5hbWUsIGV4dG5hbWUsIGlzQWJzb2x1dGUsIGpvaW4sIHJlbGF0aXZlIH0gZnJvbSAncGF0aCc7XG5pbXBvcnQgeyBEcmFnSW5mbywgaXNJbWFnZVBhdGgsIHJlc29sdmVJbWFnZVBhdGggfSBmcm9tICcuL2RyYWctaW1hZ2UnO1xuaW1wb3J0IHsgY29tcHV0ZVNsaWNlcywgY29tcHV0ZUF0bGFzTGF5b3V0LCBncmlkTGluZXMsIG1vdmVHcmlkQm91bmRhcnksIGhpdEdyaWRCb3VuZGFyeSwgcmViYXNlU2xpY2VQb2ludHMsXG4gICAgQ3JvcE1hcmdpbiwgR3JpZExpbmVzLCBHcmlkQm91bmRhcnksIFNsaWNlUmVjdCB9IGZyb20gJy4vc2xpY2UtZ3JpZCc7XG5pbXBvcnQgeyBjcmVhdGVQbGlzdCB9IGZyb20gJy4vYXRsYXMnO1xuaW1wb3J0IHsgZHJhd092ZXJ2aWV3LCBkcmF3T3ZlcmxhcCwgZHJhd0ZyYW1lLCBkcmF3U2xpY2VQaXhlbHMsIG92ZXJ2aWV3U291cmNlUG9pbnQsXG4gICAgb3ZlcnZpZXdUcmFuc2Zvcm0sIHpvb21PdmVydmlld0F0LCBwYW5PdmVydmlld0J5LCBPdmVydmlld1ZpZXcgfSBmcm9tICcuL3NsaWNlLXByZXZpZXcnO1xuaW1wb3J0IHsgRnJhbWVQbGF5ZXIsIG9yZGVyU2xpY2VzIH0gZnJvbSAnLi9zbGljZS1wbGF5YmFjayc7XG5pbXBvcnQgeyBjb21wdXRlQWxpZ25tZW50LCBmaW5kQ29udGVudEJvdW5kcywgdmFsaWRhdGVDYW52YXNTaXplLCBGcmFtZUFuY2hvciwgUmVuZGVyU2xpY2UsIENvbnRlbnRCb3VuZHMgfSBmcm9tICcuL3NsaWNlLWFsaWdubWVudCc7XG5pbXBvcnQgeyB0LCBMb2NhbGl6ZWRFcnJvciwgZXJyb3JNZXNzYWdlLCB0cmFuc2xhdGVFbGVtZW50LCBnZXRMYW5ndWFnZSwgZ2V0TGFuZ3VhZ2VQcmVmZXJlbmNlLCBzZXRMYW5ndWFnZVByZWZlcmVuY2UsIGxhbmd1YWdlU3RvcmFnZUtleSB9IGZyb20gJy4vaTE4bic7XG5pbXBvcnQgeyBwYW5lbE9wdGlvbk5hbWVzLCBsb2FkUGFuZWxPcHRpb25zLCBzYXZlUGFuZWxPcHRpb25zLCBzYW5pdGl6ZVBhbmVsT3B0aW9ucyB9IGZyb20gJy4vc2V0dGluZ3MnO1xuXG5jb25zdCBpbWFnZUxvYWRlcnMgPSBuZXcgV2Vha01hcDxvYmplY3QsIChpbmZvPzogRHJhZ0luZm8gfCBudWxsLCBmaWxlPzogRmlsZSkgPT4gUHJvbWlzZTx2b2lkPj4oKTtcbmNvbnN0IHBhbmVsQ2xlYW51cHMgPSBuZXcgV2Vha01hcDxvYmplY3QsICgpID0+IHZvaWQ+KCk7XG5jb25zdCBwYW5lbENsb3NlR3VhcmRzID0gbmV3IFdlYWtNYXA8b2JqZWN0LCAoKSA9PiBib29sZWFuPigpO1xuY29uc3QgcGFuZWxMYW5ndWFnZVJlZnJlc2ggPSBuZXcgV2Vha01hcDxvYmplY3QsICgpID0+IHZvaWQ+KCk7XG5cbmZ1bmN0aW9uIGN1cnJlbnREcmFnSW5mbygpOiBEcmFnSW5mbyB8IG51bGwge1xuICAgIGNvbnN0IGFyZWEgPSAoRWRpdG9yLlVJIGFzIHR5cGVvZiBFZGl0b3IuVUkgJiB7IERyYWdBcmVhPzogeyBjdXJyZW50RHJhZ0luZm8/OiBEcmFnSW5mbyB9IH0pLkRyYWdBcmVhO1xuICAgIHJldHVybiBhcmVhPy5jdXJyZW50RHJhZ0luZm8gPyBKU09OLnBhcnNlKEpTT04uc3RyaW5naWZ5KGFyZWEuY3VycmVudERyYWdJbmZvKSkgOiBudWxsO1xufVxuLyoqXG4gKiBAemgg5aaC5p6c5biM5pyb5YW85a65IDMuMyDkuYvliY3nmoTniYjmnKzlj6/ku6Xkvb/nlKjkuIvmlrnnmoTku6PnoIFcbiAqIEBlbiBZb3UgY2FuIGFkZCB0aGUgY29kZSBiZWxvdyBpZiB5b3Ugd2FudCBjb21wYXRpYmlsaXR5IHdpdGggdmVyc2lvbnMgcHJpb3IgdG8gMy4zXG4gKi9cbi8vIEVkaXRvci5QYW5lbC5kZWZpbmUgPSBFZGl0b3IuUGFuZWwuZGVmaW5lIHx8IGZ1bmN0aW9uKG9wdGlvbnM6IGFueSkgeyByZXR1cm4gb3B0aW9ucyB9XG5tb2R1bGUuZXhwb3J0cyA9IEVkaXRvci5QYW5lbC5kZWZpbmUoe1xuICAgIGxpc3RlbmVyczoge1xuICAgICAgICBzaG93KCkgeyBjb25zb2xlLmxvZygnc2hvdycpOyBwYW5lbExhbmd1YWdlUmVmcmVzaC5nZXQodGhpcyk/LigpOyB9LFxuICAgICAgICBoaWRlKCkgeyBjb25zb2xlLmxvZygnaGlkZScpOyB9LFxuICAgIH0sXG4gICAgdGVtcGxhdGU6IHJlYWRGaWxlU3luYyhqb2luKF9fZGlybmFtZSwgJy4uLy4uLy4uL3N0YXRpYy90ZW1wbGF0ZS9kZWZhdWx0L2luZGV4Lmh0bWwnKSwgJ3V0Zi04JyksXG4gICAgc3R5bGU6IHJlYWRGaWxlU3luYyhqb2luKF9fZGlybmFtZSwgJy4uLy4uLy4uL3N0YXRpYy9zdHlsZS9kZWZhdWx0L2luZGV4LmNzcycpLCAndXRmLTgnKSxcbiAgICAkOiB7XG4gICAgICAgIGNvbnRyb2xzOiAnI2NvbnRyb2xzJyxcbiAgICAgICAgbGFuZ3VhZ2U6ICcjbGFuZ3VhZ2UnLFxuICAgICAgICBwcmV2aWV3UGFuZWxzOiAnI3ByZXZpZXdQYW5lbHMnLFxuICAgICAgICBzbGljZUJ0bjogJyNzbGljZUJ0bicsXG4gICAgICAgIHBsaXN0QnRuOiAnI3BsaXN0QnRuJyxcbiAgICAgICAgcHJldmlld0ltZzogJyNwcmV2aWV3SW1nJyxcbiAgICAgICAgY2FudmFzOiAnI2NhbnZhcycsXG4gICAgICAgIHpvb21WYWx1ZTogJyN6b29tVmFsdWUnLFxuICAgICAgICByZXNldFpvb21CdG46ICcjcmVzZXRab29tQnRuJyxcbiAgICAgICAgcm93OiAnI3JvdycsXG4gICAgICAgIGNvbHVtbjogJyNjb2x1bW4nLFxuICAgICAgICByZXNldEdyaWRCdG46ICcjcmVzZXRHcmlkQnRuJyxcbiAgICAgICAgZ3JpZEluZm86ICcjZ3JpZEluZm8nLFxuICAgICAgICBjcm9wVG9wOiAnI2Nyb3BUb3AnLFxuICAgICAgICBjcm9wQm90dG9tOiAnI2Nyb3BCb3R0b20nLFxuICAgICAgICBjcm9wTGVmdDogJyNjcm9wTGVmdCcsXG4gICAgICAgIGNyb3BSaWdodDogJyNjcm9wUmlnaHQnLFxuICAgICAgICBzdGF0dXM6ICcjc3RhdHVzJyxcbiAgICAgICAgb3ZlcmxhcEFyZWE6ICcjb3ZlcmxhcEFyZWEnLFxuICAgICAgICBvdmVybGFwQ2FudmFzOiAnI292ZXJsYXBDYW52YXMnLFxuICAgICAgICBvdmVybGFwSW5mbzogJyNvdmVybGFwSW5mbycsXG4gICAgICAgIG92ZXJsYXBPcGFjaXR5OiAnI292ZXJsYXBPcGFjaXR5JyxcbiAgICAgICAgb3BhY2l0eVZhbHVlOiAnI29wYWNpdHlWYWx1ZScsXG4gICAgICAgIHBsYXliYWNrQXJlYTogJyNwbGF5YmFja0FyZWEnLFxuICAgICAgICBwbGF5YmFja0NhbnZhczogJyNwbGF5YmFja0NhbnZhcycsXG4gICAgICAgIHBsYXliYWNrSW5mbzogJyNwbGF5YmFja0luZm8nLFxuICAgICAgICBwbGF5YmFja0ZwczogJyNwbGF5YmFja0ZwcycsXG4gICAgICAgIHBsYXliYWNrT3JkZXI6ICcjcGxheWJhY2tPcmRlcicsXG4gICAgICAgIHBsYXlCdG46ICcjcGxheUJ0bicsXG4gICAgICAgIHBpY2tDZW50ZXJCdG46ICcjcGlja0NlbnRlckJ0bicsXG4gICAgICAgIHJlc2V0Q2VudGVyQnRuOiAnI3Jlc2V0Q2VudGVyQnRuJyxcbiAgICAgICAgcG93ZXJPZlR3bzogJyNwb3dlck9mVHdvJyxcbiAgICAgICAgZWRnZVBhZGRpbmc6ICcjZWRnZVBhZGRpbmcnLFxuICAgICAgICBhbGlnbm1lbnRJbmZvOiAnI2FsaWdubWVudEluZm8nLFxuICAgIH0sXG4gICAgbWV0aG9kczoge1xuICAgICAgICBhc3luYyBkcm9wQXNzZXQoLi4uYXJnczogYW55W10pIHtcbiAgICAgICAgICAgIC8vIOa2iOaBr+WPguaVsOWPr+iDveebtOaOpeaYryBEcmFnSW5mb++8jOS5n+WPr+iDveW4piBldmVudCDliY3nvIBcbiAgICAgICAgICAgIGNvbnN0IGxvYWRlciA9IGltYWdlTG9hZGVycy5nZXQodGhpcyk7XG4gICAgICAgICAgICBpZiAoIWxvYWRlcikge1xuICAgICAgICAgICAgICAgIGNvbnNvbGUud2FybignZHJvcEFzc2V0OiBwYW5lbCBsb2FkZXIgbm90IHJlYWR5Jyk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgY29uc3QgaW5mbyA9IGFyZ3MuZmluZChhcmcgPT4gYXJnICYmIHR5cGVvZiBhcmcgPT09ICdvYmplY3QnICYmIHR5cGVvZiBhcmcudmFsdWUgPT09ICdzdHJpbmcnKSB8fCBjdXJyZW50RHJhZ0luZm8oKTtcbiAgICAgICAgICAgIGF3YWl0IGxvYWRlcihpbmZvKTtcbiAgICAgICAgfSxcbiAgICB9LFxuICAgIHJlYWR5KCkge1xuICAgICAgICBsZXQgb3B0aW9uU3RvcmFnZTogU3RvcmFnZSB8IHVuZGVmaW5lZDtcbiAgICAgICAgdHJ5IHsgb3B0aW9uU3RvcmFnZSA9IGxvY2FsU3RvcmFnZTsgfSBjYXRjaCB7IC8qIFRoZSBwYW5lbCBhbHNvIHdvcmtzIHdpdGggYnJvd3NlciBzdG9yYWdlIGRpc2FibGVkLiAqLyB9XG4gICAgICAgIGNvbnN0IG9wdGlvbnNQcm9qZWN0ID0gRWRpdG9yLlByb2plY3QucGF0aDtcbiAgICAgICAgbGV0IHNhdmVkT3B0aW9ucyA9IGxvYWRQYW5lbE9wdGlvbnMob3B0aW9uU3RvcmFnZSwgb3B0aW9uc1Byb2plY3QpO1xuICAgICAgICBmb3IgKGNvbnN0IG5hbWUgb2YgcGFuZWxPcHRpb25OYW1lcykge1xuICAgICAgICAgICAgY29uc3QgY29udHJvbCA9IHRoaXMuJFtuYW1lXSEgYXMgSFRNTElucHV0RWxlbWVudCB8IEhUTUxTZWxlY3RFbGVtZW50O1xuICAgICAgICAgICAgaWYgKG5hbWUgPT09ICdwb3dlck9mVHdvJykgeyAoY29udHJvbCBhcyBIVE1MSW5wdXRFbGVtZW50KS5jaGVja2VkID0gc2F2ZWRPcHRpb25zLnBvd2VyT2ZUd287IH1cbiAgICAgICAgICAgIGVsc2UgeyBjb250cm9sLnZhbHVlID0gU3RyaW5nKHNhdmVkT3B0aW9uc1tuYW1lXSk7IH1cbiAgICAgICAgfVxuICAgICAgICB0aGlzLiQub3BhY2l0eVZhbHVlIS50ZXh0Q29udGVudCA9IGAke01hdGgucm91bmQoc2F2ZWRPcHRpb25zLm92ZXJsYXBPcGFjaXR5ICogMTAwKX0lYDtcbiAgICAgICAgY29uc3QgcmVtZW1iZXJPcHRpb25zID0gKCkgPT4ge1xuICAgICAgICAgICAgY29uc3QgdmFsdWVzOiBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPiA9IHt9O1xuICAgICAgICAgICAgZm9yIChjb25zdCBuYW1lIG9mIHBhbmVsT3B0aW9uTmFtZXMpIHtcbiAgICAgICAgICAgICAgICBjb25zdCBjb250cm9sID0gdGhpcy4kW25hbWVdISBhcyBIVE1MSW5wdXRFbGVtZW50IHwgSFRNTFNlbGVjdEVsZW1lbnQ7XG4gICAgICAgICAgICAgICAgdmFsdWVzW25hbWVdID0gbmFtZSA9PT0gJ3Bvd2VyT2ZUd28nID8gKGNvbnRyb2wgYXMgSFRNTElucHV0RWxlbWVudCkuY2hlY2tlZFxuICAgICAgICAgICAgICAgICAgICA6IG5hbWUgPT09ICdwbGF5YmFja09yZGVyJyA/IGNvbnRyb2wudmFsdWVcbiAgICAgICAgICAgICAgICAgICAgOiBjb250cm9sLnZhbHVlLnRyaW0oKSA9PT0gJycgPyB1bmRlZmluZWQgOiBOdW1iZXIoY29udHJvbC52YWx1ZSk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBzYXZlZE9wdGlvbnMgPSBzYW5pdGl6ZVBhbmVsT3B0aW9ucyh2YWx1ZXMsIHNhdmVkT3B0aW9ucyk7XG4gICAgICAgICAgICBzYXZlUGFuZWxPcHRpb25zKG9wdGlvblN0b3JhZ2UsIG9wdGlvbnNQcm9qZWN0LCBzYXZlZE9wdGlvbnMpO1xuICAgICAgICB9O1xuICAgICAgICBmb3IgKGNvbnN0IG5hbWUgb2YgcGFuZWxPcHRpb25OYW1lcykge1xuICAgICAgICAgICAgdGhpcy4kW25hbWVdIS5hZGRFdmVudExpc3RlbmVyKCdpbnB1dCcsIHJlbWVtYmVyT3B0aW9ucyk7XG4gICAgICAgICAgICB0aGlzLiRbbmFtZV0hLmFkZEV2ZW50TGlzdGVuZXIoJ2NoYW5nZScsIHJlbWVtYmVyT3B0aW9ucyk7XG4gICAgICAgIH1cbiAgICAgICAgdHJ5IHsgc2V0TGFuZ3VhZ2VQcmVmZXJlbmNlKG9wdGlvblN0b3JhZ2U/LmdldEl0ZW0obGFuZ3VhZ2VTdG9yYWdlS2V5KSB8fCAnYXV0bycpOyB9XG4gICAgICAgIGNhdGNoIHsgc2V0TGFuZ3VhZ2VQcmVmZXJlbmNlKCdhdXRvJyk7IH1cbiAgICAgICAgY29uc3QgbGFuZ3VhZ2VTZWxlY3QgPSB0aGlzLiQubGFuZ3VhZ2UhIGFzIEhUTUxTZWxlY3RFbGVtZW50O1xuICAgICAgICBsYW5ndWFnZVNlbGVjdC52YWx1ZSA9IGdldExhbmd1YWdlUHJlZmVyZW5jZSgpO1xuICAgICAgICBsZXQgZmlsZVBhdGggPSAnJztcbiAgICAgICAgbGV0IGZpbGVOYW1lID0gJyc7XG4gICAgICAgIGxldCB0ZXh0dXJlRmlsZU5hbWUgPSAnJztcbiAgICAgICAgbGV0IGltZ05hdGl2ZVdpZHRoID0gMDtcbiAgICAgICAgbGV0IGltZ05hdGl2ZUhlaWdodCA9IDA7XG4gICAgICAgIGxldCBpbWdFbGVtZW50OiBIVE1MSW1hZ2VFbGVtZW50O1xuICAgICAgICBsZXQgYW5jaG9yczogKEZyYW1lQW5jaG9yIHwgdW5kZWZpbmVkKVtdID0gW107XG4gICAgICAgIGxldCBhbGlnbm1lbnRFbmFibGVkID0gZmFsc2U7XG4gICAgICAgIGxldCBwaWNraW5nID0gZmFsc2U7XG4gICAgICAgIGxldCBjb250aW51b3VzUGlja2luZyA9IGZhbHNlO1xuICAgICAgICBsZXQgc2VsZWN0ZWRBbmNob3IgPSAtMTtcbiAgICAgICAgY29uc3QgYW5jaG9yVW5kbzoge1xuICAgICAgICAgICAgYW5jaG9yczogKEZyYW1lQW5jaG9yIHwgdW5kZWZpbmVkKVtdO1xuICAgICAgICAgICAgYWxpZ25tZW50RW5hYmxlZDogYm9vbGVhbjsgcGlja2luZzogYm9vbGVhbjsgY29udGludW91c1BpY2tpbmc6IGJvb2xlYW47IHNlbGVjdGVkQW5jaG9yOiBudW1iZXI7XG4gICAgICAgIH1bXSA9IFtdO1xuICAgICAgICBjb25zdCByZW1lbWJlckFuY2hvckVkaXQgPSAoKSA9PiB7XG4gICAgICAgICAgICBhbmNob3JVbmRvLnB1c2goe1xuICAgICAgICAgICAgICAgIGFuY2hvcnM6IGFuY2hvcnMubWFwKHBvaW50ID0+IHBvaW50ID8geyAuLi5wb2ludCB9IDogdW5kZWZpbmVkKSxcbiAgICAgICAgICAgICAgICBhbGlnbm1lbnRFbmFibGVkLCBwaWNraW5nLCBjb250aW51b3VzUGlja2luZywgc2VsZWN0ZWRBbmNob3IsXG4gICAgICAgICAgICB9KTtcbiAgICAgICAgICAgIGlmIChhbmNob3JVbmRvLmxlbmd0aCA+IDEwMCkgeyBhbmNob3JVbmRvLnNoaWZ0KCk7IH1cbiAgICAgICAgfTtcbiAgICAgICAgbGV0IGdyaWRTZXR0aW5nc0tleSA9ICcnO1xuICAgICAgICBsZXQgY3VzdG9tR3JpZDogUGFydGlhbDxHcmlkTGluZXM+ID0ge307XG4gICAgICAgIGxldCBzZWxlY3RlZEJvdW5kYXJ5OiBHcmlkQm91bmRhcnkgfCBudWxsID0gbnVsbDtcbiAgICAgICAgbGV0IGhvdmVyZWRCb3VuZGFyeTogR3JpZEJvdW5kYXJ5IHwgbnVsbCA9IG51bGw7XG4gICAgICAgIGxldCBzdXBwcmVzc0dyaWRDbGljayA9IGZhbHNlO1xuICAgICAgICBsZXQgZ3JpZERyYXdIYW5kbGU6IG51bWJlciB8IG51bGwgPSBudWxsO1xuICAgICAgICBsZXQgZHJhZ2dpbmc6IHtcbiAgICAgICAgICAgIGJvdW5kYXJ5OiBHcmlkQm91bmRhcnk7IHBvaW50ZXJJZDogbnVtYmVyOyByZWN0czogU2xpY2VSZWN0W107XG4gICAgICAgICAgICBhbmNob3JzOiAoRnJhbWVBbmNob3IgfCB1bmRlZmluZWQpW107IGxpbmVzOiBQYXJ0aWFsPEdyaWRMaW5lcz47IHBpY2tpbmc6IGJvb2xlYW47XG4gICAgICAgIH0gfCBudWxsID0gbnVsbDtcbiAgICAgICAgbGV0IHNvdXJjZVBpeGVsczogVWludDhDbGFtcGVkQXJyYXkgfCBudWxsID0gbnVsbDtcbiAgICAgICAgbGV0IGNvbnRlbnRLZXkgPSAnJztcbiAgICAgICAgbGV0IGNvbnRlbnRCb3VuZHM6IChDb250ZW50Qm91bmRzIHwgbnVsbClbXSA9IFtdO1xuICAgICAgICBsZXQgb3ZlcnZpZXdWaWV3OiBPdmVydmlld1ZpZXcgPSB7IHpvb206IDEsIG9mZnNldFg6IDAsIG9mZnNldFk6IDAgfTtcbiAgICAgICAgbGV0IHBhbm5pbmc6IHsgcG9pbnRlcklkOiBudW1iZXI7IHN0YXJ0WDogbnVtYmVyOyBzdGFydFk6IG51bWJlcjsgdmlldzogT3ZlcnZpZXdWaWV3IH0gfCBudWxsID0gbnVsbDtcbiAgICAgICAgY29uc3QgY2FudmFzID0gdGhpcy4kLmNhbnZhcyEgYXMgSFRNTENhbnZhc0VsZW1lbnQ7XG4gICAgICAgIGNvbnN0IG92ZXJsYXBDYW52YXMgPSB0aGlzLiQub3ZlcmxhcENhbnZhcyEgYXMgSFRNTENhbnZhc0VsZW1lbnQ7XG4gICAgICAgIGNvbnN0IHBsYXliYWNrQ2FudmFzID0gdGhpcy4kLnBsYXliYWNrQ2FudmFzISBhcyBIVE1MQ2FudmFzRWxlbWVudDtcbiAgICAgICAgY29uc3QgZXhwb3J0Q2FudmFzID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnY2FudmFzJyk7XG4gICAgICAgIGxldCBsb2FkSWQgPSAwO1xuICAgICAgICBsZXQgbG9hZGluZyA9IGZhbHNlO1xuICAgICAgICBsZXQgZXhwb3J0aW5nID0gZmFsc2U7XG4gICAgICAgIGxldCBwbGF5YmFja1JlY3RzOiBSZW5kZXJTbGljZVtdID0gW107XG4gICAgICAgIGxldCBwbGF5YmFja0Vycm9yOiB1bmtub3duID0gbnVsbDtcbiAgICAgICAgY29uc3QgcGxheUJ1dHRvbiA9IHRoaXMuJC5wbGF5QnRuISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfTtcbiAgICAgICAgY29uc3QgdXBkYXRlUGxheUJ1dHRvbiA9ICgpID0+IHtcbiAgICAgICAgICAgIHBsYXlCdXR0b24uZGlzYWJsZWQgPSBsb2FkaW5nIHx8IHBsYXliYWNrUmVjdHMubGVuZ3RoID09PSAwIHx8ICEhcGxheWJhY2tFcnJvcjtcbiAgICAgICAgICAgIHBsYXlCdXR0b24udGV4dENvbnRlbnQgPSB0KHBsYXllci5pc1BsYXlpbmcgPyAncGF1c2UnIDogJ3BsYXknKTtcbiAgICAgICAgICAgIHBsYXlCdXR0b24uc2V0QXR0cmlidXRlKCdhcmlhLXByZXNzZWQnLCBTdHJpbmcocGxheWVyLmlzUGxheWluZykpO1xuICAgICAgICB9O1xuICAgICAgICBjb25zdCByZW5kZXJQbGF5YmFjayA9ICgpID0+IHtcbiAgICAgICAgICAgIGlmIChpbWdFbGVtZW50KSB7XG4gICAgICAgICAgICAgICAgdGhpcy4kLnBsYXliYWNrSW5mbyEudGV4dENvbnRlbnQgPSBkcmF3RnJhbWUocGxheWJhY2tDYW52YXMsIHRoaXMuJC5wbGF5YmFja0FyZWEhLFxuICAgICAgICAgICAgICAgICAgICBpbWdFbGVtZW50LCBwbGF5YmFja1JlY3RzLCBwbGF5ZXIuaW5kZXgpO1xuICAgICAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICAgICAgICB0aGlzLiQucGxheWJhY2tJbmZvIS50ZXh0Q29udGVudCA9IHQoJ3BsYXliYWNrX2VtcHR5Jyk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAocGxheWJhY2tFcnJvcikge1xuICAgICAgICAgICAgICAgIHRoaXMuJC5wbGF5YmFja0luZm8hLnRleHRDb250ZW50ID0gZXJyb3JNZXNzYWdlKHBsYXliYWNrRXJyb3IpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgdGhpcy4kLnBsYXliYWNrSW5mbyEuc2V0QXR0cmlidXRlKCdkYXRhLWVycm9yJywgU3RyaW5nKCEhcGxheWJhY2tFcnJvcikpO1xuICAgICAgICAgICAgdXBkYXRlUGxheUJ1dHRvbigpO1xuICAgICAgICB9O1xuICAgICAgICBjb25zdCBwbGF5ZXIgPSBuZXcgRnJhbWVQbGF5ZXIocmVuZGVyUGxheWJhY2ssIHtcbiAgICAgICAgICAgIG5vdzogKCkgPT4gcGVyZm9ybWFuY2Uubm93KCksXG4gICAgICAgICAgICByZXF1ZXN0OiBjYWxsYmFjayA9PiByZXF1ZXN0QW5pbWF0aW9uRnJhbWUoY2FsbGJhY2spLFxuICAgICAgICAgICAgY2FuY2VsOiBpZCA9PiBjYW5jZWxBbmltYXRpb25GcmFtZShpZCksXG4gICAgICAgIH0pO1xuICAgICAgICBwbGF5ZXIuc2V0RnBzKHNhdmVkT3B0aW9ucy5wbGF5YmFja0Zwcyk7XG5cbiAgICAgICAgY29uc3QgcmVhZENyb3AgPSAoKTogQ3JvcE1hcmdpbiA9PiB7XG4gICAgICAgICAgICBjb25zdCBwYXJzZSA9IChlbGVtZW50PzogSFRNTElucHV0RWxlbWVudCkgPT4ge1xuICAgICAgICAgICAgICAgIGNvbnN0IHZhbHVlID0gTnVtYmVyKGVsZW1lbnQ/LnZhbHVlKTtcbiAgICAgICAgICAgICAgICByZXR1cm4gTnVtYmVyLmlzRmluaXRlKHZhbHVlKSA/IHZhbHVlIDogMDtcbiAgICAgICAgICAgIH07XG4gICAgICAgICAgICByZXR1cm4ge1xuICAgICAgICAgICAgICAgIHRvcDogcGFyc2UodGhpcy4kLmNyb3BUb3AgYXMgSFRNTElucHV0RWxlbWVudCB8IHVuZGVmaW5lZCksXG4gICAgICAgICAgICAgICAgYm90dG9tOiBwYXJzZSh0aGlzLiQuY3JvcEJvdHRvbSBhcyBIVE1MSW5wdXRFbGVtZW50IHwgdW5kZWZpbmVkKSxcbiAgICAgICAgICAgICAgICBsZWZ0OiBwYXJzZSh0aGlzLiQuY3JvcExlZnQgYXMgSFRNTElucHV0RWxlbWVudCB8IHVuZGVmaW5lZCksXG4gICAgICAgICAgICAgICAgcmlnaHQ6IHBhcnNlKHRoaXMuJC5jcm9wUmlnaHQgYXMgSFRNTElucHV0RWxlbWVudCB8IHVuZGVmaW5lZCksXG4gICAgICAgICAgICB9O1xuICAgICAgICB9O1xuXG4gICAgICAgIGxldCBzdGF0dXNNZXNzYWdlID0gKCkgPT4gdCgnc3RhdHVzX2VtcHR5Jyk7XG4gICAgICAgIGNvbnN0IHJlZnJlc2hTdGF0dXMgPSAoKSA9PiB7XG4gICAgICAgICAgICBjb25zdCBtZXNzYWdlID0gc3RhdHVzTWVzc2FnZSgpO1xuICAgICAgICAgICAgdGhpcy4kLnN0YXR1cyEudGV4dENvbnRlbnQgPSBtZXNzYWdlO1xuICAgICAgICAgICAgdGhpcy4kLnN0YXR1cyEudGl0bGUgPSBtZXNzYWdlO1xuICAgICAgICB9O1xuICAgICAgICBjb25zdCBzZXRTdGF0dXMgPSAobWVzc2FnZTogKCkgPT4gc3RyaW5nLCBlcnJvciA9IGZhbHNlKSA9PiB7XG4gICAgICAgICAgICBzdGF0dXNNZXNzYWdlID0gbWVzc2FnZTtcbiAgICAgICAgICAgIHRoaXMuJC5zdGF0dXMhLnNldEF0dHJpYnV0ZSgnZGF0YS1lcnJvcicsIFN0cmluZyhlcnJvcikpO1xuICAgICAgICAgICAgcmVmcmVzaFN0YXR1cygpO1xuICAgICAgICB9O1xuICAgICAgICBjb25zdCB1cGRhdGVPdmVydmlld0NvbnRyb2xzID0gKCkgPT4ge1xuICAgICAgICAgICAgdGhpcy4kLnpvb21WYWx1ZSEudGV4dENvbnRlbnQgPSBgJHtNYXRoLnJvdW5kKG92ZXJ2aWV3Vmlldy56b29tICogMTAwKX0lYDtcbiAgICAgICAgICAgICh0aGlzLiQucmVzZXRab29tQnRuISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfSkuZGlzYWJsZWQgPSAhaW1nRWxlbWVudCB8fCBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhIWRyYWdnaW5nIHx8ICEhcGFubmluZyB8fFxuICAgICAgICAgICAgICAgIG92ZXJ2aWV3Vmlldy56b29tID09PSAxICYmIG92ZXJ2aWV3Vmlldy5vZmZzZXRYID09PSAwICYmIG92ZXJ2aWV3Vmlldy5vZmZzZXRZID09PSAwO1xuICAgICAgICB9O1xuICAgICAgICBjb25zdCB1cGRhdGVFeHBvcnRCdXR0b25zID0gKCkgPT4ge1xuICAgICAgICAgICAgbGV0IHZhbGlkID0gZmFsc2U7XG4gICAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgICAgIGNvbnN0IHJlY3RzID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgICAgIHZhbGlkID0gIWFsaWdubWVudEVuYWJsZWQgfHwgcmVjdHMuZXZlcnkoKF8sIGluZGV4KSA9PiBhbmNob3JzW2luZGV4XSk7XG4gICAgICAgICAgICAgICAgaWYgKHZhbGlkICYmIGFsaWdubWVudEVuYWJsZWQpIHtcbiAgICAgICAgICAgICAgICAgICAgcmVhZEFsaWdubWVudChyZWN0cyk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSBjYXRjaCB7IHZhbGlkID0gZmFsc2U7IC8qIEludmFsaWQgc2V0dGluZ3MgYXJlIGV4cGxhaW5lZCBieSBkcmF3SW1hZ2UuICovIH1cbiAgICAgICAgICAgIGZvciAoY29uc3Qga2V5IG9mIFsnc2xpY2VCdG4nLCAncGxpc3RCdG4nXSBhcyBjb25zdCkge1xuICAgICAgICAgICAgICAgICh0aGlzLiRba2V5XSEgYXMgSFRNTEVsZW1lbnQgJiB7IGRpc2FibGVkOiBib29sZWFuIH0pLmRpc2FibGVkID0gbG9hZGluZyB8fCBleHBvcnRpbmcgfHwgISFkcmFnZ2luZyB8fCAhIXBhbm5pbmcgfHwgIWltZ0VsZW1lbnQgfHwgIXZhbGlkO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgZm9yIChjb25zdCBrZXkgb2YgWydyb3cnLCAnY29sdW1uJywgJ2Nyb3BUb3AnLCAnY3JvcEJvdHRvbScsICdjcm9wTGVmdCcsICdjcm9wUmlnaHQnLCAncG93ZXJPZlR3bycsICdlZGdlUGFkZGluZyddIGFzIGNvbnN0KSB7XG4gICAgICAgICAgICAgICAgKHRoaXMuJFtrZXldISBhcyBIVE1MSW5wdXRFbGVtZW50KS5kaXNhYmxlZCA9IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmcgfHwgISFwYW5uaW5nO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgbGFuZ3VhZ2VTZWxlY3QuZGlzYWJsZWQgPSBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhIWRyYWdnaW5nIHx8ICEhcGFubmluZztcbiAgICAgICAgICAgICh0aGlzLiQucGlja0NlbnRlckJ0biEgYXMgSFRNTEVsZW1lbnQgJiB7IGRpc2FibGVkOiBib29sZWFuIH0pLmRpc2FibGVkID0gbG9hZGluZyB8fCBleHBvcnRpbmcgfHwgISFkcmFnZ2luZyB8fCAhIXBhbm5pbmcgfHwgIWltZ0VsZW1lbnQ7XG4gICAgICAgICAgICAodGhpcy4kLnJlc2V0Q2VudGVyQnRuISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfSkuZGlzYWJsZWQgPSBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhIWRyYWdnaW5nIHx8ICEhcGFubmluZyB8fCAhYWxpZ25tZW50RW5hYmxlZDtcbiAgICAgICAgICAgICh0aGlzLiQucmVzZXRHcmlkQnRuISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfSkuZGlzYWJsZWQgPSBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhIWRyYWdnaW5nIHx8ICEhcGFubmluZyB8fCAhaW1nRWxlbWVudCB8fFxuICAgICAgICAgICAgICAgICghY3VzdG9tR3JpZC5jb2x1bW5zICYmICFjdXN0b21HcmlkLnJvd3MpO1xuICAgICAgICAgICAgdXBkYXRlT3ZlcnZpZXdDb250cm9scygpO1xuICAgICAgICB9O1xuICAgICAgICBjb25zdCByZWZyZXNoT3V0cHV0cyA9IGFzeW5jIChkaXJlY3Rvcnk6IHN0cmluZykgPT4ge1xuICAgICAgICAgICAgY29uc3QgYXNzZXRQYXRoID0gcmVsYXRpdmUoam9pbihFZGl0b3IuUHJvamVjdC5wYXRoLCAnYXNzZXRzJyksIGRpcmVjdG9yeSk7XG4gICAgICAgICAgICBpZiAoaXNBYnNvbHV0ZShhc3NldFBhdGgpIHx8IGFzc2V0UGF0aCA9PT0gJy4uJyB8fCBhc3NldFBhdGguc3RhcnRzV2l0aCgnLi4vJykgfHwgYXNzZXRQYXRoLnN0YXJ0c1dpdGgoJy4uXFxcXCcpKSB7XG4gICAgICAgICAgICAgICAgcmV0dXJuIGZhbHNlO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgY29uc3QgdXJsID0gYGRiOi8vYXNzZXRzJHthc3NldFBhdGggPyBgLyR7YXNzZXRQYXRoLnJlcGxhY2UoL1xcXFwvZywgJy8nKX1gIDogJyd9YDtcbiAgICAgICAgICAgIGNvbnN0IHJlZnJlc2hlZCA9IGF3YWl0IEVkaXRvci5NZXNzYWdlLnJlcXVlc3QoJ2Fzc2V0LWRiJywgJ3JlZnJlc2gtYXNzZXQnLCB1cmwpO1xuICAgICAgICAgICAgaWYgKCFyZWZyZXNoZWQpIHtcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgTG9jYWxpemVkRXJyb3IoJ2Vycm9yX3JlZnJlc2gnKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJldHVybiB0cnVlO1xuICAgICAgICB9O1xuICAgICAgICBwYW5lbENsb3NlR3VhcmRzLnNldCh0aGlzLCAoKSA9PiB7XG4gICAgICAgICAgICBpZiAoZXhwb3J0aW5nKSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKCgpID0+IHQoJ2V4cG9ydF9jbG9zZV93YWl0JykpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgcmV0dXJuICFleHBvcnRpbmc7XG4gICAgICAgIH0pO1xuXG4gICAgICAgIGNvbnN0IHJlYWRTbGljZXMgPSAoKSA9PiB7XG4gICAgICAgICAgICBjb25zdCByb3dzID0gTnVtYmVyKCh0aGlzLiQucm93ISBhcyBIVE1MSW5wdXRFbGVtZW50KS52YWx1ZSk7XG4gICAgICAgICAgICBjb25zdCBjb2x1bW5zID0gTnVtYmVyKCh0aGlzLiQuY29sdW1uISBhcyBIVE1MSW5wdXRFbGVtZW50KS52YWx1ZSk7XG4gICAgICAgICAgICBjb25zdCBjcm9wID0gcmVhZENyb3AoKTtcbiAgICAgICAgICAgIGNvbnN0IGtleSA9IEpTT04uc3RyaW5naWZ5KFtpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByb3dzLCBjb2x1bW5zLCBjcm9wXSk7XG4gICAgICAgICAgICBjb25zdCBzYW1lU2V0dGluZ3MgPSBrZXkgPT09IGdyaWRTZXR0aW5nc0tleTtcbiAgICAgICAgICAgIGNvbnN0IHJlY3RzID0gY29tcHV0ZVNsaWNlcyhpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByb3dzLCBjb2x1bW5zLCBjcm9wLCBzYW1lU2V0dGluZ3MgPyBjdXN0b21HcmlkIDoge30pO1xuICAgICAgICAgICAgaWYgKCFzYW1lU2V0dGluZ3MpIHtcbiAgICAgICAgICAgICAgICBpZiAoZ3JpZFNldHRpbmdzS2V5KSB7XG4gICAgICAgICAgICAgICAgICAgIGFuY2hvclVuZG8ubGVuZ3RoID0gMDtcbiAgICAgICAgICAgICAgICAgICAgYW5jaG9ycyA9IFtdO1xuICAgICAgICAgICAgICAgICAgICBzZWxlY3RlZEFuY2hvciA9IC0xO1xuICAgICAgICAgICAgICAgICAgICBwaWNraW5nID0gYWxpZ25tZW50RW5hYmxlZDtcbiAgICAgICAgICAgICAgICAgICAgY29udGludW91c1BpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgY3VzdG9tR3JpZCA9IHt9O1xuICAgICAgICAgICAgICAgIHNlbGVjdGVkQm91bmRhcnkgPSBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgICAgIGdyaWRTZXR0aW5nc0tleSA9IGtleTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJldHVybiByZWN0cztcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCBpbWFnZVN0YXR1cyA9ICgpID0+IHQoJ2ltYWdlX3N0YXR1cycsIHsgZmlsZTogdGV4dHVyZUZpbGVOYW1lLCB3aWR0aDogaW1nTmF0aXZlV2lkdGgsIGhlaWdodDogaW1nTmF0aXZlSGVpZ2h0IH0pO1xuXG4gICAgICAgIGNvbnN0IHJlYWRBbGlnbm1lbnQgPSAocmVjdHM6IFJlbmRlclNsaWNlW10pID0+IHtcbiAgICAgICAgICAgIGlmICghYWxpZ25tZW50RW5hYmxlZCkgeyByZXR1cm4gbnVsbDsgfVxuICAgICAgICAgICAgaWYgKCFzb3VyY2VQaXhlbHMpIHtcbiAgICAgICAgICAgICAgICB2YWxpZGF0ZUNhbnZhc1NpemUoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCk7XG4gICAgICAgICAgICAgICAgY29uc3QgYW5hbHlzaXNDYW52YXMgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdjYW52YXMnKTtcbiAgICAgICAgICAgICAgICBhbmFseXNpc0NhbnZhcy53aWR0aCA9IGltZ05hdGl2ZVdpZHRoO1xuICAgICAgICAgICAgICAgIGFuYWx5c2lzQ2FudmFzLmhlaWdodCA9IGltZ05hdGl2ZUhlaWdodDtcbiAgICAgICAgICAgICAgICBjb25zdCBjb250ZXh0ID0gYW5hbHlzaXNDYW52YXMuZ2V0Q29udGV4dCgnMmQnLCB7IHdpbGxSZWFkRnJlcXVlbnRseTogdHJ1ZSB9KTtcbiAgICAgICAgICAgICAgICBpZiAoIWNvbnRleHQpIHsgdGhyb3cgbmV3IExvY2FsaXplZEVycm9yKCdlcnJvcl9waXhlbHMnKTsgfVxuICAgICAgICAgICAgICAgIGNvbnRleHQuZHJhd0ltYWdlKGltZ0VsZW1lbnQsIDAsIDApO1xuICAgICAgICAgICAgICAgIHNvdXJjZVBpeGVscyA9IGNvbnRleHQuZ2V0SW1hZ2VEYXRhKDAsIDAsIGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQpLmRhdGE7XG4gICAgICAgICAgICAgICAgYW5hbHlzaXNDYW52YXMud2lkdGggPSBhbmFseXNpc0NhbnZhcy5oZWlnaHQgPSAxO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgY29uc3Qga2V5ID0gSlNPTi5zdHJpbmdpZnkocmVjdHMpO1xuICAgICAgICAgICAgaWYgKGNvbnRlbnRLZXkgIT09IGtleSkge1xuICAgICAgICAgICAgICAgIGNvbnRlbnRCb3VuZHMgPSBmaW5kQ29udGVudEJvdW5kcyhpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCBzb3VyY2VQaXhlbHMsIHJlY3RzKTtcbiAgICAgICAgICAgICAgICBjb250ZW50S2V5ID0ga2V5O1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgcmV0dXJuIGNvbXB1dGVBbGlnbm1lbnQocmVjdHMsIGFuY2hvcnMsICh0aGlzLiQucG93ZXJPZlR3byEgYXMgSFRNTElucHV0RWxlbWVudCkuY2hlY2tlZCxcbiAgICAgICAgICAgICAgICBOdW1iZXIoKHRoaXMuJC5lZGdlUGFkZGluZyEgYXMgSFRNTElucHV0RWxlbWVudCkudmFsdWUpLCBjb250ZW50Qm91bmRzKTtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCB1cGRhdGVBbGlnbm1lbnRJbmZvID0gKHJlY3RzOiBSZW5kZXJTbGljZVtdLCBsYXlvdXQgPSByZWFkQWxpZ25tZW50KHJlY3RzKSkgPT4ge1xuICAgICAgICAgICAgY29uc3QgY291bnQgPSByZWN0cy5maWx0ZXIoKF8sIGluZGV4KSA9PiBhbmNob3JzW2luZGV4XSkubGVuZ3RoO1xuICAgICAgICAgICAgdGhpcy4kLnBpY2tDZW50ZXJCdG4hLnRleHRDb250ZW50ID0gdChwaWNraW5nID8gJ2ZpbmlzaF9waWNraW5nJyA6IGFsaWdubWVudEVuYWJsZWQgPyAnYWRqdXN0X3BvaW50cycgOiAncGlja19wb2ludHMnKTtcbiAgICAgICAgICAgIHRoaXMuJC5waWNrQ2VudGVyQnRuIS5zZXRBdHRyaWJ1dGUoJ2FyaWEtcHJlc3NlZCcsIFN0cmluZyhwaWNraW5nKSk7XG4gICAgICAgICAgICB0aGlzLiQucHJldmlld0ltZyEuc2V0QXR0cmlidXRlKCdkYXRhLXBpY2tpbmcnLCBTdHJpbmcocGlja2luZykpO1xuICAgICAgICAgICAgY29uc3QgbmV4dCA9IHJlY3RzLmZpbmQoKF8sIGluZGV4KSA9PiAhYW5jaG9yc1tpbmRleF0pO1xuICAgICAgICAgICAgY29uc3Qgc2VsZWN0ZWQgPSByZWN0c1tzZWxlY3RlZEFuY2hvcl07XG4gICAgICAgICAgICBjb25zdCBwb2ludCA9IGFuY2hvcnNbc2VsZWN0ZWRBbmNob3JdO1xuICAgICAgICAgICAgY29uc3Qgc2VsZWN0aW9uID0gc2VsZWN0ZWQgJiYgcG9pbnQgPyB0KCdhbGlnbm1lbnRfc2VsZWN0ZWQnLCB7IHJvdzogc2VsZWN0ZWQucm93ICsgMSwgY29sdW1uOiBzZWxlY3RlZC5jb2wgKyAxLFxuICAgICAgICAgICAgICAgIHg6IHBvaW50LngsIHk6IHBvaW50LnkgfSkgOiAnJztcbiAgICAgICAgICAgIGNvbnN0IGNvbXBsZXRlZCA9IHQocGlja2luZyAmJiBjb250aW51b3VzUGlja2luZyA/ICdhbGlnbm1lbnRfY29udGludW91cycgOiAnYWxpZ25tZW50X2NvbXBsZXRlJyk7XG4gICAgICAgICAgICB0aGlzLiQuYWxpZ25tZW50SW5mbyEudGV4dENvbnRlbnQgPSBsYXlvdXRcbiAgICAgICAgICAgICAgICA/IHQoJ2FsaWdubWVudF9pbmZvJywgeyBjb3VudCwgdG90YWw6IHJlY3RzLmxlbmd0aCxcbiAgICAgICAgICAgICAgICAgICAgcHJvZ3Jlc3M6IG5leHQgPyB0KCdhbGlnbm1lbnRfbmV4dCcsIHsgcm93OiBuZXh0LnJvdyArIDEsIGNvbHVtbjogbmV4dC5jb2wgKyAxIH0pIDogY29tcGxldGVkLFxuICAgICAgICAgICAgICAgICAgICBjb250ZW50V2lkdGg6IGxheW91dC5jb250ZW50V2lkdGgsIGNvbnRlbnRIZWlnaHQ6IGxheW91dC5jb250ZW50SGVpZ2h0LFxuICAgICAgICAgICAgICAgICAgICBmcmFtZVdpZHRoOiBsYXlvdXQuZnJhbWVXaWR0aCwgZnJhbWVIZWlnaHQ6IGxheW91dC5mcmFtZUhlaWdodCwgLi4ubGF5b3V0LnBhZGRpbmcsXG4gICAgICAgICAgICAgICAgICAgIHg6IGxheW91dC5hbmNob3IueCwgeTogbGF5b3V0LmFuY2hvci55LCB0ZXh0dXJlV2lkdGg6IGxheW91dC50ZXh0dXJlV2lkdGgsIHRleHR1cmVIZWlnaHQ6IGxheW91dC50ZXh0dXJlSGVpZ2h0LCBzZWxlY3Rpb24gfSlcbiAgICAgICAgICAgICAgICA6IHQoJ2FsaWdubWVudF9oZWxwX2RldGFpbGVkJyk7XG4gICAgICAgICAgICB0aGlzLiQuYWxpZ25tZW50SW5mbyEuc2V0QXR0cmlidXRlKCdkYXRhLWVycm9yJywgJ2ZhbHNlJyk7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgdXBkYXRlR3JpZEluZm8gPSAocmVjdHM6IFNsaWNlUmVjdFtdKSA9PiB7XG4gICAgICAgICAgICBjb25zdCB3aWR0aHMgPSByZWN0cy5maWx0ZXIocmVjdCA9PiByZWN0LnJvdyA9PT0gMCkubWFwKHJlY3QgPT4gcmVjdC53aWR0aCk7XG4gICAgICAgICAgICBjb25zdCBoZWlnaHRzID0gcmVjdHMuZmlsdGVyKHJlY3QgPT4gcmVjdC5jb2wgPT09IDApLm1hcChyZWN0ID0+IHJlY3QuaGVpZ2h0KTtcbiAgICAgICAgICAgIGNvbnN0IHN1bW1hcml6ZSA9ICh2YWx1ZXM6IG51bWJlcltdKSA9PiB2YWx1ZXMuc2xpY2UoMCwgMTIpLmpvaW4oJyAvICcpICsgKHZhbHVlcy5sZW5ndGggPiAxMiA/ICcgLyDigKYnIDogJycpO1xuICAgICAgICAgICAgY29uc3QgYWN0aXZlID0gZHJhZ2dpbmc/LmJvdW5kYXJ5IHx8IGhvdmVyZWRCb3VuZGFyeSB8fCBzZWxlY3RlZEJvdW5kYXJ5O1xuICAgICAgICAgICAgY29uc3QgY29vcmRpbmF0ZSA9IGFjdGl2ZSA/IChhY3RpdmUuYXhpcyA9PT0gJ2NvbHVtbicgPyBncmlkTGluZXMocmVjdHMpLmNvbHVtbnMgOiBncmlkTGluZXMocmVjdHMpLnJvd3MpW2FjdGl2ZS5pbmRleF0gOiB1bmRlZmluZWQ7XG4gICAgICAgICAgICB0aGlzLiQuZ3JpZEluZm8hLnRleHRDb250ZW50ID0gdCgnZ3JpZF9pbmZvJywgeyB3aWR0aHM6IHN1bW1hcml6ZSh3aWR0aHMpLCBoZWlnaHRzOiBzdW1tYXJpemUoaGVpZ2h0cyksXG4gICAgICAgICAgICAgICAgZGV0YWlsOiBhY3RpdmUgJiYgY29vcmRpbmF0ZSAhPT0gdW5kZWZpbmVkXG4gICAgICAgICAgICAgICAgICAgID8gdChhY3RpdmUuYXhpcyA9PT0gJ2NvbHVtbicgPyAnZ3JpZF9jb2x1bW4nIDogJ2dyaWRfcm93JywgeyBpbmRleDogYWN0aXZlLmluZGV4ICsgMSwgY29vcmRpbmF0ZSB9KVxuICAgICAgICAgICAgICAgICAgICA6IHQoJ2dyaWRfZHJhZycpIH0pO1xuICAgICAgICAgICAgY2FudmFzLnNldEF0dHJpYnV0ZSgnZGF0YS1ncmlkLWF4aXMnLCAoZHJhZ2dpbmc/LmJvdW5kYXJ5IHx8IGhvdmVyZWRCb3VuZGFyeSk/LmF4aXMgfHwgJycpO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IGRyYXdJbWFnZSA9ICh1cGRhdGVTdGF0dXMgPSBmYWxzZSwgcmVzZXRQbGF5YmFjayA9IGZhbHNlKSA9PiB7XG4gICAgICAgICAgICBpZiAoIWltZ0VsZW1lbnQpIHtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgICAgIGNvbnN0IHJlY3RzID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgICAgIGNvbnN0IGxheW91dCA9IGNvbXB1dGVBdGxhc0xheW91dChpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByZWN0cyk7XG4gICAgICAgICAgICAgICAgY29uc3QgYWxpZ25tZW50ID0gcmVhZEFsaWdubWVudChyZWN0cyk7XG4gICAgICAgICAgICAgICAgY29uc3QgZnJhbWVzID0gYWxpZ25tZW50Py5mcmFtZXMgfHwgcmVjdHM7XG4gICAgICAgICAgICAgICAgZHJhd092ZXJ2aWV3KGNhbnZhcywgdGhpcy4kLnByZXZpZXdJbWchLCBpbWdFbGVtZW50LCByZWN0cywgbGF5b3V0LCBhbGlnbm1lbnRFbmFibGVkID8gYW5jaG9ycyA6IFtdLCBwaWNraW5nLFxuICAgICAgICAgICAgICAgICAgICBkcmFnZ2luZz8uYm91bmRhcnkgfHwgaG92ZXJlZEJvdW5kYXJ5IHx8IHNlbGVjdGVkQm91bmRhcnksIG92ZXJ2aWV3Vmlldyk7XG4gICAgICAgICAgICAgICAgdXBkYXRlR3JpZEluZm8ocmVjdHMpO1xuICAgICAgICAgICAgICAgIGNvbnN0IG9wYWNpdHkgPSBOdW1iZXIoKHRoaXMuJC5vdmVybGFwT3BhY2l0eSEgYXMgSFRNTElucHV0RWxlbWVudCkudmFsdWUpO1xuICAgICAgICAgICAgICAgIHRoaXMuJC5vcGFjaXR5VmFsdWUhLnRleHRDb250ZW50ID0gYCR7TWF0aC5yb3VuZChvcGFjaXR5ICogMTAwKX0lYDtcbiAgICAgICAgICAgICAgICB0aGlzLiQub3ZlcmxhcEluZm8hLnRleHRDb250ZW50ID0gZHJhd092ZXJsYXAob3ZlcmxhcENhbnZhcywgdGhpcy4kLm92ZXJsYXBBcmVhISwgaW1nRWxlbWVudCwgZnJhbWVzLCBvcGFjaXR5KTtcbiAgICAgICAgICAgICAgICBwbGF5YmFja1JlY3RzID0gb3JkZXJTbGljZXMoZnJhbWVzLFxuICAgICAgICAgICAgICAgICAgICAodGhpcy4kLnBsYXliYWNrT3JkZXIhIGFzIEhUTUxTZWxlY3RFbGVtZW50KS52YWx1ZSA9PT0gJ2NvbHVtbicgPyAnY29sdW1uJyA6ICdyb3cnKTtcbiAgICAgICAgICAgICAgICBpZiAocmVzZXRQbGF5YmFjaykge1xuICAgICAgICAgICAgICAgICAgICBwbGF5ZXIuc2V0RnJhbWVzKHBsYXliYWNrUmVjdHMubGVuZ3RoKTtcbiAgICAgICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgICAgICByZW5kZXJQbGF5YmFjaygpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICB1cGRhdGVBbGlnbm1lbnRJbmZvKHJlY3RzLCBhbGlnbm1lbnQpO1xuICAgICAgICAgICAgICAgIHVwZGF0ZUV4cG9ydEJ1dHRvbnMoKTtcbiAgICAgICAgICAgICAgICBpZiAodXBkYXRlU3RhdHVzKSB7XG4gICAgICAgICAgICAgICAgICAgIHNldFN0YXR1cygoKSA9PiBpbWFnZVN0YXR1cygpICsgKGxheW91dC5leHBhbmRlZCA/IHQoJ2V4cGFuZGVkX2ltYWdlJywgeyB3aWR0aDogbGF5b3V0LndpZHRoLCBoZWlnaHQ6IGxheW91dC5oZWlnaHQgfSkgOiAnJykpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICAgICAgY29uc3QgbWVzc2FnZSA9IGVycm9yTWVzc2FnZShlcnJvcik7XG4gICAgICAgICAgICAgICAgZHJhd092ZXJ2aWV3KGNhbnZhcywgdGhpcy4kLnByZXZpZXdJbWchLCBpbWdFbGVtZW50LCBbXSwgY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIFtdKSxcbiAgICAgICAgICAgICAgICAgICAgW10sIGZhbHNlLCBudWxsLCBvdmVydmlld1ZpZXcpO1xuICAgICAgICAgICAgICAgIGRyYXdPdmVybGFwKG92ZXJsYXBDYW52YXMsIHRoaXMuJC5vdmVybGFwQXJlYSEsIGltZ0VsZW1lbnQsIFtdLCAwLjM1KTtcbiAgICAgICAgICAgICAgICB0aGlzLiQub3ZlcmxhcEluZm8hLnRleHRDb250ZW50ID0gbWVzc2FnZTtcbiAgICAgICAgICAgICAgICBwbGF5YmFja1JlY3RzID0gW107XG4gICAgICAgICAgICAgICAgcGxheWVyLnNldEZyYW1lcygwKTtcbiAgICAgICAgICAgICAgICB0aGlzLiQucGxheWJhY2tJbmZvIS50ZXh0Q29udGVudCA9IG1lc3NhZ2U7XG4gICAgICAgICAgICAgICAgdGhpcy4kLmFsaWdubWVudEluZm8hLnRleHRDb250ZW50ID0gbWVzc2FnZTtcbiAgICAgICAgICAgICAgICB0aGlzLiQuYWxpZ25tZW50SW5mbyEuc2V0QXR0cmlidXRlKCdkYXRhLWVycm9yJywgJ3RydWUnKTtcbiAgICAgICAgICAgICAgICBmb3IgKGNvbnN0IGtleSBvZiBbJ3NsaWNlQnRuJywgJ3BsaXN0QnRuJ10gYXMgY29uc3QpIHtcbiAgICAgICAgICAgICAgICAgICAgKHRoaXMuJFtrZXldISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfSkuZGlzYWJsZWQgPSB0cnVlO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoKCkgPT4gZXJyb3JNZXNzYWdlKGVycm9yKSwgdHJ1ZSk7XG4gICAgICAgICAgICB9XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgdW5kb0FuY2hvckVkaXQgPSAoKSA9PiB7XG4gICAgICAgICAgICAvLyBWYWxpZGF0ZSB0aGUgY3VycmVudCBncmlkIGZpcnN0OyByZWFkU2xpY2VzIGNsZWFycyBoaXN0b3J5IHdoZW4gaXRzIGdlb21ldHJ5IGNoYW5nZXMuXG4gICAgICAgICAgICB0cnkgeyByZWFkU2xpY2VzKCk7IH0gY2F0Y2ggeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IHByZXZpb3VzID0gYW5jaG9yVW5kby5wb3AoKTtcbiAgICAgICAgICAgIGlmICghcHJldmlvdXMpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBhbmNob3JzID0gcHJldmlvdXMuYW5jaG9ycztcbiAgICAgICAgICAgIGFsaWdubWVudEVuYWJsZWQgPSBwcmV2aW91cy5hbGlnbm1lbnRFbmFibGVkO1xuICAgICAgICAgICAgcGlja2luZyA9IHByZXZpb3VzLnBpY2tpbmc7XG4gICAgICAgICAgICBjb250aW51b3VzUGlja2luZyA9IHByZXZpb3VzLmNvbnRpbnVvdXNQaWNraW5nO1xuICAgICAgICAgICAgc2VsZWN0ZWRBbmNob3IgPSBwcmV2aW91cy5zZWxlY3RlZEFuY2hvcjtcbiAgICAgICAgICAgIHNlbGVjdGVkQm91bmRhcnkgPSBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgY2FudmFzLmZvY3VzKCk7XG4gICAgICAgICAgICBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IHJlZHJhd0dyaWQgPSAoKSA9PiB7XG4gICAgICAgICAgICBpZiAoIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBsZXQgcmVjdHM6IFNsaWNlUmVjdFtdO1xuICAgICAgICAgICAgdHJ5IHsgcmVjdHMgPSByZWFkU2xpY2VzKCk7IH0gY2F0Y2ggeyByZXR1cm47IH1cbiAgICAgICAgICAgIGRyYXdPdmVydmlldyhjYW52YXMsIHRoaXMuJC5wcmV2aWV3SW1nISwgaW1nRWxlbWVudCwgcmVjdHMsXG4gICAgICAgICAgICAgICAgY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJlY3RzKSwgYWxpZ25tZW50RW5hYmxlZCA/IGFuY2hvcnMgOiBbXSwgcGlja2luZyxcbiAgICAgICAgICAgICAgICBkcmFnZ2luZz8uYm91bmRhcnkgfHwgaG92ZXJlZEJvdW5kYXJ5IHx8IHNlbGVjdGVkQm91bmRhcnksIG92ZXJ2aWV3Vmlldyk7XG4gICAgICAgICAgICB1cGRhdGVHcmlkSW5mbyhyZWN0cyk7XG4gICAgICAgICAgICB1cGRhdGVPdmVydmlld0NvbnRyb2xzKCk7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgZ3JpZFBvaW50ZXIgPSAoZXZlbnQ6IHsgY2xpZW50WDogbnVtYmVyOyBjbGllbnRZOiBudW1iZXIgfSwgcmVjdHM6IFNsaWNlUmVjdFtdKSA9PiB7XG4gICAgICAgICAgICBjb25zdCBib3VuZHMgPSBjYW52YXMuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XG4gICAgICAgICAgICBpZiAoIWJvdW5kcy53aWR0aCB8fCAhYm91bmRzLmhlaWdodCkgeyByZXR1cm4gbnVsbDsgfVxuICAgICAgICAgICAgY29uc3QgbGF5b3V0ID0gY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJlY3RzKTtcbiAgICAgICAgICAgIGNvbnN0IHBvaW50ID0gb3ZlcnZpZXdTb3VyY2VQb2ludChjYW52YXMud2lkdGgsIGNhbnZhcy5oZWlnaHQsIGxheW91dCxcbiAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WCAtIGJvdW5kcy5sZWZ0KSAqIGNhbnZhcy53aWR0aCAvIGJvdW5kcy53aWR0aCxcbiAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WSAtIGJvdW5kcy50b3ApICogY2FudmFzLmhlaWdodCAvIGJvdW5kcy5oZWlnaHQsIG92ZXJ2aWV3Vmlldyk7XG4gICAgICAgICAgICBjb25zdCBzY2FsZSA9IG92ZXJ2aWV3VHJhbnNmb3JtKGNhbnZhcy53aWR0aCwgY2FudmFzLmhlaWdodCwgbGF5b3V0LCBvdmVydmlld1ZpZXcpLnNjYWxlO1xuICAgICAgICAgICAgY29uc3QgaGl0ID0gaGl0R3JpZEJvdW5kYXJ5KHJlY3RzLCBwb2ludC54LCBwb2ludC55LFxuICAgICAgICAgICAgICAgIDYgKiBjYW52YXMud2lkdGggLyBib3VuZHMud2lkdGggLyBzY2FsZSwgNiAqIGNhbnZhcy5oZWlnaHQgLyBib3VuZHMuaGVpZ2h0IC8gc2NhbGUpO1xuICAgICAgICAgICAgcmV0dXJuIHsgcG9pbnQsIGhpdCB9O1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IHJlc2V0T3ZlcnZpZXcgPSAoKSA9PiB7XG4gICAgICAgICAgICBpZiAoIWltZ0VsZW1lbnQgfHwgbG9hZGluZyB8fCBleHBvcnRpbmcgfHwgZHJhZ2dpbmcgfHwgcGFubmluZykgeyByZXR1cm47IH1cbiAgICAgICAgICAgIG92ZXJ2aWV3VmlldyA9IHsgem9vbTogMSwgb2Zmc2V0WDogMCwgb2Zmc2V0WTogMCB9O1xuICAgICAgICAgICAgaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgfTtcbiAgICAgICAgdGhpcy4kLnJlc2V0Wm9vbUJ0biEub25jbGljayA9IHJlc2V0T3ZlcnZpZXc7XG4gICAgICAgIHRoaXMuJC5wcmV2aWV3SW1nIS5hZGRFdmVudExpc3RlbmVyKCd3aGVlbCcsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmICghaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICBldmVudC5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZyB8fCBwYW5uaW5nIHx8ICFldmVudC5kZWx0YVkpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBsZXQgcmVjdHM6IFNsaWNlUmVjdFtdO1xuICAgICAgICAgICAgdHJ5IHsgcmVjdHMgPSByZWFkU2xpY2VzKCk7IH0gY2F0Y2ggeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IGJvdW5kcyA9IGNhbnZhcy5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcbiAgICAgICAgICAgIGlmICghYm91bmRzLndpZHRoIHx8ICFib3VuZHMuaGVpZ2h0KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgbGF5b3V0ID0gY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJlY3RzKTtcbiAgICAgICAgICAgIGNvbnN0IGRlbHRhID0gZXZlbnQuZGVsdGFZICogKGV2ZW50LmRlbHRhTW9kZSA9PT0gMSA/IDE2IDogZXZlbnQuZGVsdGFNb2RlID09PSAyID8gY2FudmFzLmhlaWdodCA6IDEpO1xuICAgICAgICAgICAgb3ZlcnZpZXdWaWV3ID0gem9vbU92ZXJ2aWV3QXQoY2FudmFzLndpZHRoLCBjYW52YXMuaGVpZ2h0LCBsYXlvdXQsIG92ZXJ2aWV3VmlldyxcbiAgICAgICAgICAgICAgICBNYXRoLmV4cChNYXRoLm1heCgtMSwgTWF0aC5taW4oMSwgLWRlbHRhICogMC4wMDIpKSksXG4gICAgICAgICAgICAgICAgKGV2ZW50LmNsaWVudFggLSBib3VuZHMubGVmdCkgKiBjYW52YXMud2lkdGggLyBib3VuZHMud2lkdGgsXG4gICAgICAgICAgICAgICAgKGV2ZW50LmNsaWVudFkgLSBib3VuZHMudG9wKSAqIGNhbnZhcy5oZWlnaHQgLyBib3VuZHMuaGVpZ2h0KTtcbiAgICAgICAgICAgIGhvdmVyZWRCb3VuZGFyeSA9IGdyaWRQb2ludGVyKGV2ZW50LCByZWN0cyk/LmhpdCB8fCBudWxsO1xuICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICB9LCB7IHBhc3NpdmU6IGZhbHNlIH0pO1xuXG4gICAgICAgIGNvbnN0IHVwZGF0ZU92ZXJ2aWV3UGFuID0gKGV2ZW50OiB7IGNsaWVudFg6IG51bWJlcjsgY2xpZW50WTogbnVtYmVyIH0pID0+IHtcbiAgICAgICAgICAgIGlmICghcGFubmluZykgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IGJvdW5kcyA9IGNhbnZhcy5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcbiAgICAgICAgICAgIG92ZXJ2aWV3VmlldyA9IHBhbk92ZXJ2aWV3QnkoYm91bmRzLndpZHRoLCBib3VuZHMuaGVpZ2h0LCBwYW5uaW5nLnZpZXcsXG4gICAgICAgICAgICAgICAgZXZlbnQuY2xpZW50WCAtIHBhbm5pbmcuc3RhcnRYLCBldmVudC5jbGllbnRZIC0gcGFubmluZy5zdGFydFkpO1xuICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICB9O1xuICAgICAgICBjb25zdCBmaW5pc2hPdmVydmlld1BhbiA9IChjYW5jZWwgPSBmYWxzZSkgPT4ge1xuICAgICAgICAgICAgaWYgKCFwYW5uaW5nKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgcGFuID0gcGFubmluZztcbiAgICAgICAgICAgIHBhbm5pbmcgPSBudWxsO1xuICAgICAgICAgICAgaWYgKGNhbmNlbCkgeyBvdmVydmlld1ZpZXcgPSBwYW4udmlldzsgfVxuICAgICAgICAgICAgY2FudmFzLnNldEF0dHJpYnV0ZSgnZGF0YS1wYW5uaW5nJywgJ2ZhbHNlJyk7XG4gICAgICAgICAgICBpZiAoY2FudmFzLmhhc1BvaW50ZXJDYXB0dXJlKHBhbi5wb2ludGVySWQpKSB7IGNhbnZhcy5yZWxlYXNlUG9pbnRlckNhcHR1cmUocGFuLnBvaW50ZXJJZCk7IH1cbiAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgICAgIHVwZGF0ZUV4cG9ydEJ1dHRvbnMoKTtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCBhcHBseUJvdW5kYXJ5ID0gKGJvdW5kYXJ5OiBHcmlkQm91bmRhcnksIHBvc2l0aW9uOiBudW1iZXIpID0+IHtcbiAgICAgICAgICAgIGNvbnN0IHByZXZpb3VzID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgY29uc3QgbmV4dExpbmVzID0gbW92ZUdyaWRCb3VuZGFyeShwcmV2aW91cywgYm91bmRhcnksIHBvc2l0aW9uKTtcbiAgICAgICAgICAgIGlmIChKU09OLnN0cmluZ2lmeShuZXh0TGluZXMpID09PSBKU09OLnN0cmluZ2lmeShncmlkTGluZXMocHJldmlvdXMpKSkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGlmICghZHJhZ2dpbmcpIHsgYW5jaG9yVW5kby5sZW5ndGggPSAwOyB9XG4gICAgICAgICAgICBjdXN0b21HcmlkID0gbmV4dExpbmVzO1xuICAgICAgICAgICAgY29uc3QgbmV4dCA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgIGFuY2hvcnMgPSByZWJhc2VTbGljZVBvaW50cyhkcmFnZ2luZz8ucmVjdHMgfHwgcHJldmlvdXMsIG5leHQsIGRyYWdnaW5nPy5hbmNob3JzIHx8IGFuY2hvcnMpO1xuICAgICAgICAgICAgaWYgKHNlbGVjdGVkQW5jaG9yID49IDAgJiYgIWFuY2hvcnNbc2VsZWN0ZWRBbmNob3JdKSB7IHNlbGVjdGVkQW5jaG9yID0gLTE7IH1cbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCBmaW5pc2hCb3VuZGFyeURyYWcgPSAoY2FuY2VsID0gZmFsc2UpID0+IHtcbiAgICAgICAgICAgIGlmICghZHJhZ2dpbmcpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBkcmFnID0gZHJhZ2dpbmc7XG4gICAgICAgICAgICBkcmFnZ2luZyA9IG51bGw7XG4gICAgICAgICAgICBpZiAoZ3JpZERyYXdIYW5kbGUgIT09IG51bGwpIHsgY2FuY2VsQW5pbWF0aW9uRnJhbWUoZ3JpZERyYXdIYW5kbGUpOyBncmlkRHJhd0hhbmRsZSA9IG51bGw7IH1cbiAgICAgICAgICAgIGlmIChjYW5jZWwpIHtcbiAgICAgICAgICAgICAgICBjdXN0b21HcmlkID0gZHJhZy5saW5lcztcbiAgICAgICAgICAgICAgICBhbmNob3JzID0gZHJhZy5hbmNob3JzO1xuICAgICAgICAgICAgICAgIHBpY2tpbmcgPSBkcmFnLnBpY2tpbmc7XG4gICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgIGNvbnN0IHJlY3RzID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgICAgIGlmIChKU09OLnN0cmluZ2lmeShncmlkTGluZXMocmVjdHMpKSAhPT0gSlNPTi5zdHJpbmdpZnkoZ3JpZExpbmVzKGRyYWcucmVjdHMpKSkgeyBhbmNob3JVbmRvLmxlbmd0aCA9IDA7IH1cbiAgICAgICAgICAgICAgICBpZiAoYWxpZ25tZW50RW5hYmxlZCAmJiByZWN0cy5zb21lKChfLCBpbmRleCkgPT4gIWFuY2hvcnNbaW5kZXhdKSkgeyBwaWNraW5nID0gdHJ1ZTsgfVxuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKGNhbnZhcy5oYXNQb2ludGVyQ2FwdHVyZShkcmFnLnBvaW50ZXJJZCkpIHsgY2FudmFzLnJlbGVhc2VQb2ludGVyQ2FwdHVyZShkcmFnLnBvaW50ZXJJZCk7IH1cbiAgICAgICAgICAgIGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSk7XG4gICAgICAgIH07XG5cbiAgICAgICAgdGhpcy4kLnJlc2V0R3JpZEJ0biEub25jbGljayA9ICgpID0+IHtcbiAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZyB8fCBwYW5uaW5nIHx8ICFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgcHJldmlvdXMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICBjdXN0b21HcmlkID0ge307XG4gICAgICAgICAgICBjb25zdCBuZXh0ID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgaWYgKEpTT04uc3RyaW5naWZ5KGdyaWRMaW5lcyhwcmV2aW91cykpICE9PSBKU09OLnN0cmluZ2lmeShncmlkTGluZXMobmV4dCkpKSB7IGFuY2hvclVuZG8ubGVuZ3RoID0gMDsgfVxuICAgICAgICAgICAgYW5jaG9ycyA9IHJlYmFzZVNsaWNlUG9pbnRzKHByZXZpb3VzLCBuZXh0LCBhbmNob3JzKTtcbiAgICAgICAgICAgIHNlbGVjdGVkQm91bmRhcnkgPSBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgaWYgKGFsaWdubWVudEVuYWJsZWQgJiYgbmV4dC5zb21lKChfLCBpbmRleCkgPT4gIWFuY2hvcnNbaW5kZXhdKSkgeyBwaWNraW5nID0gdHJ1ZTsgfVxuICAgICAgICAgICAgZHJhd0ltYWdlKHRydWUsIHRydWUpO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVyZG93bicsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChldmVudC5idXR0b24gPT09IDEpIHtcbiAgICAgICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgICAgIGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZyB8fCBwYW5uaW5nIHx8ICFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgICAgIHBhbm5pbmcgPSB7IHBvaW50ZXJJZDogZXZlbnQucG9pbnRlcklkLCBzdGFydFg6IGV2ZW50LmNsaWVudFgsIHN0YXJ0WTogZXZlbnQuY2xpZW50WSwgdmlldzogeyAuLi5vdmVydmlld1ZpZXcgfSB9O1xuICAgICAgICAgICAgICAgIGhvdmVyZWRCb3VuZGFyeSA9IG51bGw7XG4gICAgICAgICAgICAgICAgY2FudmFzLnNldEF0dHJpYnV0ZSgnZGF0YS1wYW5uaW5nJywgJ3RydWUnKTtcbiAgICAgICAgICAgICAgICBjYW52YXMuc2V0UG9pbnRlckNhcHR1cmUoZXZlbnQucG9pbnRlcklkKTtcbiAgICAgICAgICAgICAgICBjYW52YXMuZm9jdXMoKTtcbiAgICAgICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChldmVudC5idXR0b24gIT09IDAgfHwgbG9hZGluZyB8fCBleHBvcnRpbmcgfHwgZHJhZ2dpbmcgfHwgcGFubmluZyB8fCAhaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGxldCByZWN0czogU2xpY2VSZWN0W107XG4gICAgICAgICAgICB0cnkgeyByZWN0cyA9IHJlYWRTbGljZXMoKTsgfSBjYXRjaCB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgbG9jYXRpb24gPSBncmlkUG9pbnRlcihldmVudCwgcmVjdHMpO1xuICAgICAgICAgICAgc3VwcHJlc3NHcmlkQ2xpY2sgPSBmYWxzZTtcbiAgICAgICAgICAgIGlmICghbG9jYXRpb24/LmhpdCkge1xuICAgICAgICAgICAgICAgIHNlbGVjdGVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgZXZlbnQuc3RvcFByb3BhZ2F0aW9uKCk7XG4gICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gaG92ZXJlZEJvdW5kYXJ5ID0gbG9jYXRpb24uaGl0O1xuICAgICAgICAgICAgc2VsZWN0ZWRBbmNob3IgPSAtMTtcbiAgICAgICAgICAgIHN1cHByZXNzR3JpZENsaWNrID0gdHJ1ZTtcbiAgICAgICAgICAgIGRyYWdnaW5nID0ge1xuICAgICAgICAgICAgICAgIGJvdW5kYXJ5OiBsb2NhdGlvbi5oaXQsIHBvaW50ZXJJZDogZXZlbnQucG9pbnRlcklkLCByZWN0cyxcbiAgICAgICAgICAgICAgICBhbmNob3JzOiBhbmNob3JzLm1hcChwb2ludCA9PiBwb2ludCA/IHsgLi4ucG9pbnQgfSA6IHVuZGVmaW5lZCksXG4gICAgICAgICAgICAgICAgbGluZXM6IGN1c3RvbUdyaWQsIHBpY2tpbmcsXG4gICAgICAgICAgICB9O1xuICAgICAgICAgICAgY2FudmFzLnNldFBvaW50ZXJDYXB0dXJlKGV2ZW50LnBvaW50ZXJJZCk7XG4gICAgICAgICAgICBjYW52YXMuZm9jdXMoKTtcbiAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgICAgIHVwZGF0ZUV4cG9ydEJ1dHRvbnMoKTtcbiAgICAgICAgfSk7XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVybW92ZScsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGlmIChwYW5uaW5nKSB7XG4gICAgICAgICAgICAgICAgaWYgKHBhbm5pbmcucG9pbnRlcklkICE9PSBldmVudC5wb2ludGVySWQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBpZiAoIShldmVudC5idXR0b25zICYgNCkpIHsgZmluaXNoT3ZlcnZpZXdQYW4oKTsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgdXBkYXRlT3ZlcnZpZXdQYW4oZXZlbnQpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGxldCByZWN0czogU2xpY2VSZWN0W107XG4gICAgICAgICAgICB0cnkgeyByZWN0cyA9IHJlYWRTbGljZXMoKTsgfSBjYXRjaCB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgbG9jYXRpb24gPSBncmlkUG9pbnRlcihldmVudCwgcmVjdHMpO1xuICAgICAgICAgICAgaWYgKCFsb2NhdGlvbikgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGlmIChkcmFnZ2luZyAmJiBkcmFnZ2luZy5wb2ludGVySWQgPT09IGV2ZW50LnBvaW50ZXJJZCkge1xuICAgICAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgYXBwbHlCb3VuZGFyeShkcmFnZ2luZy5ib3VuZGFyeSwgZHJhZ2dpbmcuYm91bmRhcnkuYXhpcyA9PT0gJ2NvbHVtbicgPyBsb2NhdGlvbi5wb2ludC54IDogbG9jYXRpb24ucG9pbnQueSk7XG4gICAgICAgICAgICAgICAgaWYgKGdyaWREcmF3SGFuZGxlID09PSBudWxsKSB7XG4gICAgICAgICAgICAgICAgICAgIGdyaWREcmF3SGFuZGxlID0gcmVxdWVzdEFuaW1hdGlvbkZyYW1lKCgpID0+IHsgZ3JpZERyYXdIYW5kbGUgPSBudWxsOyBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpOyB9KTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICB9IGVsc2UgaWYgKEpTT04uc3RyaW5naWZ5KGhvdmVyZWRCb3VuZGFyeSkgIT09IEpTT04uc3RyaW5naWZ5KGxvY2F0aW9uLmhpdCkpIHtcbiAgICAgICAgICAgICAgICBob3ZlcmVkQm91bmRhcnkgPSBsb2NhdGlvbi5oaXQ7XG4gICAgICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICAgICAgfVxuICAgICAgICB9KTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJ1cCcsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChwYW5uaW5nPy5wb2ludGVySWQgPT09IGV2ZW50LnBvaW50ZXJJZCkge1xuICAgICAgICAgICAgICAgIHVwZGF0ZU92ZXJ2aWV3UGFuKGV2ZW50KTtcbiAgICAgICAgICAgICAgICBmaW5pc2hPdmVydmlld1BhbigpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmICghZHJhZ2dpbmcgfHwgZHJhZ2dpbmcucG9pbnRlcklkICE9PSBldmVudC5wb2ludGVySWQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBsb2NhdGlvbiA9IGdyaWRQb2ludGVyKGV2ZW50LCByZWFkU2xpY2VzKCkpO1xuICAgICAgICAgICAgaWYgKGxvY2F0aW9uKSB7IGFwcGx5Qm91bmRhcnkoZHJhZ2dpbmcuYm91bmRhcnksIGRyYWdnaW5nLmJvdW5kYXJ5LmF4aXMgPT09ICdjb2x1bW4nID8gbG9jYXRpb24ucG9pbnQueCA6IGxvY2F0aW9uLnBvaW50LnkpOyB9XG4gICAgICAgICAgICBmaW5pc2hCb3VuZGFyeURyYWcoKTtcbiAgICAgICAgfSk7XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVyY2FuY2VsJywgZXZlbnQgPT4ge1xuICAgICAgICAgICAgaWYgKHBhbm5pbmc/LnBvaW50ZXJJZCA9PT0gZXZlbnQucG9pbnRlcklkKSB7IGZpbmlzaE92ZXJ2aWV3UGFuKHRydWUpOyB9XG4gICAgICAgICAgICBpZiAoZHJhZ2dpbmc/LnBvaW50ZXJJZCA9PT0gZXZlbnQucG9pbnRlcklkKSB7IGZpbmlzaEJvdW5kYXJ5RHJhZyh0cnVlKTsgfVxuICAgICAgICB9KTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ2xvc3Rwb2ludGVyY2FwdHVyZScsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChwYW5uaW5nPy5wb2ludGVySWQgPT09IGV2ZW50LnBvaW50ZXJJZCkgeyBmaW5pc2hPdmVydmlld1BhbigpOyB9XG4gICAgICAgICAgICBpZiAoZHJhZ2dpbmc/LnBvaW50ZXJJZCA9PT0gZXZlbnQucG9pbnRlcklkKSB7IGZpbmlzaEJvdW5kYXJ5RHJhZygpOyB9XG4gICAgICAgIH0pO1xuICAgICAgICBjYW52YXMuYWRkRXZlbnRMaXN0ZW5lcignYXV4Y2xpY2snLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAoZXZlbnQuYnV0dG9uID09PSAxKSB7IGV2ZW50LnByZXZlbnREZWZhdWx0KCk7IGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpOyB9XG4gICAgICAgIH0pO1xuICAgICAgICBjYW52YXMuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcmxlYXZlJywgKCkgPT4ge1xuICAgICAgICAgICAgaWYgKCFkcmFnZ2luZyAmJiAhcGFubmluZyAmJiBob3ZlcmVkQm91bmRhcnkpIHsgaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDsgcmVkcmF3R3JpZCgpOyB9XG4gICAgICAgIH0pO1xuXG4gICAgICAgIGNvbnN0IGV4cG9ydENvbnRleHQgPSAod2lkdGg6IG51bWJlciwgaGVpZ2h0OiBudW1iZXIpID0+IHtcbiAgICAgICAgICAgIHZhbGlkYXRlQ2FudmFzU2l6ZSh3aWR0aCwgaGVpZ2h0KTtcbiAgICAgICAgICAgIGV4cG9ydENhbnZhcy53aWR0aCA9IHdpZHRoO1xuICAgICAgICAgICAgZXhwb3J0Q2FudmFzLmhlaWdodCA9IGhlaWdodDtcbiAgICAgICAgICAgIGNvbnN0IGNvbnRleHQgPSBleHBvcnRDYW52YXMuZ2V0Q29udGV4dCgnMmQnKTtcbiAgICAgICAgICAgIGlmICghY29udGV4dCB8fCBleHBvcnRDYW52YXMud2lkdGggIT09IHdpZHRoIHx8IGV4cG9ydENhbnZhcy5oZWlnaHQgIT09IGhlaWdodCkge1xuICAgICAgICAgICAgICAgIHRocm93IG5ldyBMb2NhbGl6ZWRFcnJvcignZXJyb3JfY2FudmFzJyk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBjb250ZXh0LmNsZWFyUmVjdCgwLCAwLCB3aWR0aCwgaGVpZ2h0KTtcbiAgICAgICAgICAgIGNvbnRleHQuaW1hZ2VTbW9vdGhpbmdFbmFibGVkID0gZmFsc2U7XG4gICAgICAgICAgICByZXR1cm4gY29udGV4dDtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCBwbmdCdWZmZXIgPSAoKSA9PiB7XG4gICAgICAgICAgICBjb25zdCBkYXRhID0gZXhwb3J0Q2FudmFzLnRvRGF0YVVSTCgnaW1hZ2UvcG5nJyk7XG4gICAgICAgICAgICBpZiAoIWRhdGEuc3RhcnRzV2l0aCgnZGF0YTppbWFnZS9wbmc7YmFzZTY0LCcpKSB7XG4gICAgICAgICAgICAgICAgdGhyb3cgbmV3IExvY2FsaXplZEVycm9yKCdlcnJvcl9wbmcnKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJldHVybiBCdWZmZXIuZnJvbShkYXRhLnNwbGl0KCcsJylbMV0sICdiYXNlNjQnKTtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCBkZWNvZGVJbWFnZSA9IChzb3VyY2U6IHN0cmluZykgPT4gbmV3IFByb21pc2U8SFRNTEltYWdlRWxlbWVudD4oKHJlc29sdmUsIHJlamVjdCkgPT4ge1xuICAgICAgICAgICAgY29uc3QgaW1hZ2UgPSBuZXcgSW1hZ2UoKTtcbiAgICAgICAgICAgIGltYWdlLm9ubG9hZCA9ICgpID0+IHJlc29sdmUoaW1hZ2UpO1xuICAgICAgICAgICAgaW1hZ2Uub25lcnJvciA9ICgpID0+IHJlamVjdChuZXcgTG9jYWxpemVkRXJyb3IoJ2Vycm9yX2RlY29kZScpKTtcbiAgICAgICAgICAgIGltYWdlLnNyYyA9IHNvdXJjZTtcbiAgICAgICAgfSk7XG5cbiAgICAgICAgdGhpcy4kLnBpY2tDZW50ZXJCdG4hLm9uY2xpY2sgPSAoKSA9PiB7XG4gICAgICAgICAgICBpZiAobG9hZGluZyB8fCBleHBvcnRpbmcgfHwgZHJhZ2dpbmcgfHwgcGFubmluZyB8fCAhaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IGJlZ2luUGlja2luZyA9ICFwaWNraW5nO1xuICAgICAgICAgICAgY29udGludW91c1BpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgIGlmIChiZWdpblBpY2tpbmcpIHtcbiAgICAgICAgICAgICAgICB0cnkgeyBjb250aW51b3VzUGlja2luZyA9IHJlYWRTbGljZXMoKS5ldmVyeSgoXywgaW5kZXgpID0+IGFuY2hvcnNbaW5kZXhdKTsgfVxuICAgICAgICAgICAgICAgIGNhdGNoIHsgLyogZHJhd0ltYWdlIGtlZXBzIGdyaWQgdmFsaWRhdGlvbiB2aXNpYmxlLiAqLyB9XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBhbGlnbm1lbnRFbmFibGVkID0gdHJ1ZTtcbiAgICAgICAgICAgIHBpY2tpbmcgPSBiZWdpblBpY2tpbmc7XG4gICAgICAgICAgICBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpO1xuICAgICAgICAgICAgY2FudmFzLmZvY3VzKCk7XG4gICAgICAgIH07XG4gICAgICAgIHRoaXMuJC5yZXNldENlbnRlckJ0biEub25jbGljayA9ICgpID0+IHtcbiAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZyB8fCBwYW5uaW5nKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgaWYgKGFuY2hvcnMuc29tZShwb2ludCA9PiBwb2ludCkpIHsgcmVtZW1iZXJBbmNob3JFZGl0KCk7IH1cbiAgICAgICAgICAgIGFsaWdubWVudEVuYWJsZWQgPSBmYWxzZTtcbiAgICAgICAgICAgIHBpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgIGNvbnRpbnVvdXNQaWNraW5nID0gZmFsc2U7XG4gICAgICAgICAgICBhbmNob3JzID0gW107XG4gICAgICAgICAgICBzZWxlY3RlZEFuY2hvciA9IC0xO1xuICAgICAgICAgICAgZHJhd0ltYWdlKHRydWUsIHRydWUpO1xuICAgICAgICAgICAgY2FudmFzLmZvY3VzKCk7XG4gICAgICAgIH07XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChldmVudC5idXR0b24gIT09IDAgfHwgcGFubmluZykgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGlmIChzdXBwcmVzc0dyaWRDbGljaykgeyBzdXBwcmVzc0dyaWRDbGljayA9IGZhbHNlOyByZXR1cm47IH1cbiAgICAgICAgICAgIGlmICghcGlja2luZyB8fCBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgY29uc3QgcmVjdHMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICAgICAgY29uc3QgbGF5b3V0ID0gY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJlY3RzKTtcbiAgICAgICAgICAgICAgICBjb25zdCBib3VuZHMgPSBjYW52YXMuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XG4gICAgICAgICAgICAgICAgaWYgKCFib3VuZHMud2lkdGggfHwgIWJvdW5kcy5oZWlnaHQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgY29uc3QgcG9pbnQgPSBvdmVydmlld1NvdXJjZVBvaW50KGNhbnZhcy53aWR0aCwgY2FudmFzLmhlaWdodCwgbGF5b3V0LFxuICAgICAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WCAtIGJvdW5kcy5sZWZ0KSAqIGNhbnZhcy53aWR0aCAvIGJvdW5kcy53aWR0aCxcbiAgICAgICAgICAgICAgICAgICAgKGV2ZW50LmNsaWVudFkgLSBib3VuZHMudG9wKSAqIGNhbnZhcy5oZWlnaHQgLyBib3VuZHMuaGVpZ2h0LCBvdmVydmlld1ZpZXcpO1xuICAgICAgICAgICAgICAgIGNvbnN0IGluZGV4ID0gcmVjdHMuZmluZEluZGV4KHJlY3QgPT4gcG9pbnQueCA+PSByZWN0LnggJiYgcG9pbnQueCA8IHJlY3QueCArIHJlY3Qud2lkdGggJiZcbiAgICAgICAgICAgICAgICAgICAgcG9pbnQueSA+PSByZWN0LnkgJiYgcG9pbnQueSA8IHJlY3QueSArIHJlY3QuaGVpZ2h0KTtcbiAgICAgICAgICAgICAgICBpZiAoaW5kZXggPCAwKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgICAgIGNvbnN0IHJlY3QgPSByZWN0c1tpbmRleF07XG4gICAgICAgICAgICAgICAgY29uc3QgbmV4dCA9IHtcbiAgICAgICAgICAgICAgICAgICAgeDogTWF0aC5tYXgoMCwgTWF0aC5taW4ocmVjdC53aWR0aCwgTWF0aC5yb3VuZChwb2ludC54IC0gcmVjdC54KSkpLFxuICAgICAgICAgICAgICAgICAgICB5OiBNYXRoLm1heCgwLCBNYXRoLm1pbihyZWN0LmhlaWdodCwgTWF0aC5yb3VuZChwb2ludC55IC0gcmVjdC55KSkpLFxuICAgICAgICAgICAgICAgIH07XG4gICAgICAgICAgICAgICAgY29uc3QgcHJldmlvdXMgPSBhbmNob3JzW2luZGV4XTtcbiAgICAgICAgICAgICAgICBpZiAoIXByZXZpb3VzIHx8IHByZXZpb3VzLnggIT09IG5leHQueCB8fCBwcmV2aW91cy55ICE9PSBuZXh0LnkpIHtcbiAgICAgICAgICAgICAgICAgICAgcmVtZW1iZXJBbmNob3JFZGl0KCk7XG4gICAgICAgICAgICAgICAgICAgIGFuY2hvcnNbaW5kZXhdID0gbmV4dDtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgc2VsZWN0ZWRBbmNob3IgPSBpbmRleDtcbiAgICAgICAgICAgICAgICBpZiAoIWNvbnRpbnVvdXNQaWNraW5nICYmIHJlY3RzLmV2ZXJ5KChfLCBmcmFtZSkgPT4gYW5jaG9yc1tmcmFtZV0pKSB7IHBpY2tpbmcgPSBmYWxzZTsgfVxuICAgICAgICAgICAgICAgIGNhbnZhcy5mb2N1cygpO1xuICAgICAgICAgICAgICAgIGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSk7XG4gICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cygoKSA9PiBlcnJvck1lc3NhZ2UoZXJyb3IpLCB0cnVlKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgfSk7XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdjb250ZXh0bWVudScsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmICghYWxpZ25tZW50RW5hYmxlZCB8fCAhaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICBldmVudC5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZyB8fCBwYW5uaW5nKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBjb25zdCByZWN0cyA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgICAgICBjb25zdCBwb2ludCA9IGdyaWRQb2ludGVyKGV2ZW50LCByZWN0cyk/LnBvaW50O1xuICAgICAgICAgICAgICAgIGlmICghcG9pbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgY29uc3QgaW5kZXggPSByZWN0cy5maW5kSW5kZXgocmVjdCA9PiBwb2ludC54ID49IHJlY3QueCAmJiBwb2ludC54IDwgcmVjdC54ICsgcmVjdC53aWR0aCAmJlxuICAgICAgICAgICAgICAgICAgICBwb2ludC55ID49IHJlY3QueSAmJiBwb2ludC55IDwgcmVjdC55ICsgcmVjdC5oZWlnaHQpO1xuICAgICAgICAgICAgICAgIGlmIChpbmRleCA8IDAgfHwgIWFuY2hvcnNbaW5kZXhdKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgICAgIHJlbWVtYmVyQW5jaG9yRWRpdCgpO1xuICAgICAgICAgICAgICAgIGFuY2hvcnNbaW5kZXhdID0gdW5kZWZpbmVkO1xuICAgICAgICAgICAgICAgIHNlbGVjdGVkQW5jaG9yID0gaW5kZXg7XG4gICAgICAgICAgICAgICAgc2VsZWN0ZWRCb3VuZGFyeSA9IGhvdmVyZWRCb3VuZGFyeSA9IG51bGw7XG4gICAgICAgICAgICAgICAgcGlja2luZyA9IHRydWU7XG4gICAgICAgICAgICAgICAgY2FudmFzLmZvY3VzKCk7XG4gICAgICAgICAgICAgICAgZHJhd0ltYWdlKGZhbHNlLCB0cnVlKTtcbiAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKCgpID0+IGVycm9yTWVzc2FnZShlcnJvciksIHRydWUpO1xuICAgICAgICAgICAgfVxuICAgICAgICB9KTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ2tleWRvd24nLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAoZXZlbnQua2V5ID09PSAnRXNjYXBlJyAmJiBwYW5uaW5nKSB7XG4gICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBldmVudC5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBmaW5pc2hPdmVydmlld1Bhbih0cnVlKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAoZXZlbnQua2V5ID09PSAnRXNjYXBlJyAmJiBkcmFnZ2luZykge1xuICAgICAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZmluaXNoQm91bmRhcnlEcmFnKHRydWUpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmICgoZXZlbnQuY3RybEtleSB8fCBldmVudC5tZXRhS2V5KSAmJiAhZXZlbnQuYWx0S2V5ICYmICFldmVudC5zaGlmdEtleSAmJiBldmVudC5rZXkudG9Mb3dlckNhc2UoKSA9PT0gJ3onKSB7XG4gICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBldmVudC5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBpZiAoIWxvYWRpbmcgJiYgIWV4cG9ydGluZyAmJiAhZHJhZ2dpbmcgJiYgIXBhbm5pbmcgJiYgaW1nRWxlbWVudCkgeyB1bmRvQW5jaG9yRWRpdCgpOyB9XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8IHBhbm5pbmcpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBpZiAoIWV2ZW50LmN0cmxLZXkgJiYgIWV2ZW50Lm1ldGFLZXkgJiYgWycrJywgJz0nLCAnLScsICcwJ10uaW5jbHVkZXMoZXZlbnQua2V5KSkge1xuICAgICAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZXZlbnQuc3RvcFByb3BhZ2F0aW9uKCk7XG4gICAgICAgICAgICAgICAgaWYgKGV2ZW50LmtleSA9PT0gJzAnKSB7IHJlc2V0T3ZlcnZpZXcoKTsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgaWYgKCFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IHJlY3RzID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgICAgICAgICBvdmVydmlld1ZpZXcgPSB6b29tT3ZlcnZpZXdBdChjYW52YXMud2lkdGgsIGNhbnZhcy5oZWlnaHQsXG4gICAgICAgICAgICAgICAgICAgICAgICBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcmVjdHMpLCBvdmVydmlld1ZpZXcsXG4gICAgICAgICAgICAgICAgICAgICAgICBldmVudC5rZXkgPT09ICctJyA/IDEgLyAxLjIgOiAxLjIsIGNhbnZhcy53aWR0aCAvIDIsIGNhbnZhcy5oZWlnaHQgLyAyKTtcbiAgICAgICAgICAgICAgICAgICAgaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICAgICAgICAgIH0gY2F0Y2ggeyAvKiBHcmlkIHZhbGlkYXRpb24gcmVtYWlucyB2aXNpYmxlIGluIHRoZSBzdGF0dXMgYXJlYS4gKi8gfVxuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChldmVudC5rZXkgPT09ICdFc2NhcGUnICYmIHNlbGVjdGVkQm91bmRhcnkpIHtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKHNlbGVjdGVkQm91bmRhcnkpIHtcbiAgICAgICAgICAgICAgICBjb25zdCB2ZXJ0aWNhbCA9IHNlbGVjdGVkQm91bmRhcnkuYXhpcyA9PT0gJ2NvbHVtbic7XG4gICAgICAgICAgICAgICAgY29uc3QgZGVsdGEgPSBldmVudC5rZXkgPT09ICh2ZXJ0aWNhbCA/ICdBcnJvd0xlZnQnIDogJ0Fycm93VXAnKSA/IC0xXG4gICAgICAgICAgICAgICAgICAgIDogZXZlbnQua2V5ID09PSAodmVydGljYWwgPyAnQXJyb3dSaWdodCcgOiAnQXJyb3dEb3duJykgPyAxIDogMDtcbiAgICAgICAgICAgICAgICBpZiAoZGVsdGEpIHtcbiAgICAgICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgbGluZXMgPSBncmlkTGluZXMocmVhZFNsaWNlcygpKTtcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgdmFsdWUgPSAodmVydGljYWwgPyBsaW5lcy5jb2x1bW5zIDogbGluZXMucm93cylbc2VsZWN0ZWRCb3VuZGFyeS5pbmRleF07XG4gICAgICAgICAgICAgICAgICAgIGFwcGx5Qm91bmRhcnkoc2VsZWN0ZWRCb3VuZGFyeSwgdmFsdWUgKyBkZWx0YSAqIChldmVudC5zaGlmdEtleSA/IDEwIDogMSkpO1xuICAgICAgICAgICAgICAgICAgICBpZiAoYWxpZ25tZW50RW5hYmxlZCAmJiByZWFkU2xpY2VzKCkuc29tZSgoXywgaW5kZXgpID0+ICFhbmNob3JzW2luZGV4XSkpIHsgcGlja2luZyA9IHRydWU7IH1cbiAgICAgICAgICAgICAgICAgICAgZHJhd0ltYWdlKGZhbHNlLCB0cnVlKTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICFhbGlnbm1lbnRFbmFibGVkIHx8ICFhbmNob3JzW3NlbGVjdGVkQW5jaG9yXSkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IGRlbHRhID0geyBBcnJvd0xlZnQ6IFstMSwgMF0sIEFycm93UmlnaHQ6IFsxLCAwXSwgQXJyb3dVcDogWzAsIC0xXSwgQXJyb3dEb3duOiBbMCwgMV0gfVtldmVudC5rZXldO1xuICAgICAgICAgICAgaWYgKCFkZWx0YSkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICBjb25zdCByZWN0ID0gcmVhZFNsaWNlcygpW3NlbGVjdGVkQW5jaG9yXTtcbiAgICAgICAgICAgIGNvbnN0IHBvaW50ID0gYW5jaG9yc1tzZWxlY3RlZEFuY2hvcl0hO1xuICAgICAgICAgICAgY29uc3Qgc3RlcCA9IGV2ZW50LnNoaWZ0S2V5ID8gMTAgOiAxO1xuICAgICAgICAgICAgY29uc3QgbmV4dCA9IHtcbiAgICAgICAgICAgICAgICB4OiBNYXRoLm1heCgwLCBNYXRoLm1pbihyZWN0LndpZHRoLCBwb2ludC54ICsgZGVsdGFbMF0gKiBzdGVwKSksXG4gICAgICAgICAgICAgICAgeTogTWF0aC5tYXgoMCwgTWF0aC5taW4ocmVjdC5oZWlnaHQsIHBvaW50LnkgKyBkZWx0YVsxXSAqIHN0ZXApKSxcbiAgICAgICAgICAgIH07XG4gICAgICAgICAgICBpZiAobmV4dC54ID09PSBwb2ludC54ICYmIG5leHQueSA9PT0gcG9pbnQueSkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIHJlbWVtYmVyQW5jaG9yRWRpdCgpO1xuICAgICAgICAgICAgYW5jaG9yc1tzZWxlY3RlZEFuY2hvcl0gPSBuZXh0O1xuICAgICAgICAgICAgZHJhd0ltYWdlKGZhbHNlLCB0cnVlKTtcbiAgICAgICAgfSk7XG4gICAgICAgIHRoaXMuJC5wb3dlck9mVHdvIS5hZGRFdmVudExpc3RlbmVyKCdjaGFuZ2UnLCAoKSA9PiBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpKTtcbiAgICAgICAgdGhpcy4kLmVkZ2VQYWRkaW5nIS5hZGRFdmVudExpc3RlbmVyKCdpbnB1dCcsICgpID0+IGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSkpO1xuXG4gICAgICAgIGNvbnN0IGV4cG9ydEltYWdlcyA9IGFzeW5jIChhdGxhczogYm9vbGVhbikgPT4ge1xuICAgICAgICAgICAgaWYgKGV4cG9ydGluZykge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cygoKSA9PiB0KCdleHBvcnRfd2FpdCcpKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAobG9hZGluZykge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cygoKSA9PiB0KCdleHBvcnRfbG9hZGluZ193YWl0JykpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmICghaW1nRWxlbWVudCkge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cygoKSA9PiB0KCdleHBvcnRfbmVlZF9pbWFnZScpLCB0cnVlKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBleHBvcnRpbmcgPSB0cnVlO1xuICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBjb25zdCByZWN0cyA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgICAgICBjb25zdCBpbWFnZSA9IGltZ0VsZW1lbnQ7XG4gICAgICAgICAgICAgICAgY29uc3QgZGlyZWN0b3J5ID0gZmlsZVBhdGg7XG4gICAgICAgICAgICAgICAgY29uc3QgbmFtZSA9IGZpbGVOYW1lO1xuICAgICAgICAgICAgICAgIGNvbnN0IGxheW91dCA9IGNvbXB1dGVBdGxhc0xheW91dChpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByZWN0cyk7XG4gICAgICAgICAgICAgICAgY29uc3QgYWxpZ25tZW50ID0gcmVhZEFsaWdubWVudChyZWN0cyk7XG4gICAgICAgICAgICAgICAgaWYgKGFsaWdubWVudCAmJiAhcmVjdHMuZXZlcnkoKF8sIGluZGV4KSA9PiBhbmNob3JzW2luZGV4XSkpIHtcbiAgICAgICAgICAgICAgICAgICAgdGhyb3cgbmV3IExvY2FsaXplZEVycm9yKCdlcnJvcl9wb2ludHNfcmVxdWlyZWQnKTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgY29uc3QgZnJhbWVzID0gYWxpZ25tZW50Py5mcmFtZXMgfHwgcmVjdHM7XG4gICAgICAgICAgICAgICAgY29uc3QgcmVuZGVyU2hlZXQgPSAod2lkdGg6IG51bWJlciwgaGVpZ2h0OiBudW1iZXIpID0+IHtcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgY29udGV4dCA9IGV4cG9ydENvbnRleHQod2lkdGgsIGhlaWdodCk7XG4gICAgICAgICAgICAgICAgICAgIGZvciAoY29uc3QgZnJhbWUgb2YgZnJhbWVzKSB7XG4gICAgICAgICAgICAgICAgICAgICAgICBkcmF3U2xpY2VQaXhlbHMoY29udGV4dCwgaW1hZ2UsIGZyYW1lLCBmcmFtZS54LCBmcmFtZS55KTtcbiAgICAgICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgICAgICByZXR1cm4gcG5nQnVmZmVyKCk7XG4gICAgICAgICAgICAgICAgfTtcbiAgICAgICAgICAgICAgICBsZXQgc2F2ZWQ6ICgpID0+IHN0cmluZztcbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoKCkgPT4gdChhdGxhcyA/ICdnZW5lcmF0aW5nX2F0bGFzJyA6ICdzbGljaW5nX2ltYWdlcycpKTtcbiAgICAgICAgICAgICAgICBpZiAoYXRsYXMpIHtcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgdGV4dHVyZSA9IGAke25hbWV9X2FsaWduZWQucG5nYDtcbiAgICAgICAgICAgICAgICAgICAgaWYgKGFsaWdubWVudCkge1xuICAgICAgICAgICAgICAgICAgICAgICAgYXdhaXQgd3JpdGVGaWxlKGpvaW4oZGlyZWN0b3J5LCB0ZXh0dXJlKSwgcmVuZGVyU2hlZXQoYWxpZ25tZW50LnRleHR1cmVXaWR0aCwgYWxpZ25tZW50LnRleHR1cmVIZWlnaHQpKTtcbiAgICAgICAgICAgICAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnN0IGNvbnRleHQgPSBleHBvcnRDb250ZXh0KGxheW91dC53aWR0aCwgbGF5b3V0LmhlaWdodCk7XG4gICAgICAgICAgICAgICAgICAgICAgICBjb250ZXh0LmRyYXdJbWFnZShpbWFnZSwgbGF5b3V0Lm9mZnNldFgsIGxheW91dC5vZmZzZXRZKTtcbiAgICAgICAgICAgICAgICAgICAgICAgIGF3YWl0IHdyaXRlRmlsZShqb2luKGRpcmVjdG9yeSwgdGV4dHVyZSksIHBuZ0J1ZmZlcigpKTtcbiAgICAgICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgICAgICBjb25zdCBhdGxhc1BhdGggPSBqb2luKGRpcmVjdG9yeSwgYCR7bmFtZX0ucGxpc3RgKTtcbiAgICAgICAgICAgICAgICAgICAgYXdhaXQgd3JpdGVGaWxlKGF0bGFzUGF0aCxcbiAgICAgICAgICAgICAgICAgICAgICAgIGNyZWF0ZVBsaXN0KG5hbWUsIHRleHR1cmUsIGFsaWdubWVudD8udGV4dHVyZVdpZHRoIHx8IGxheW91dC53aWR0aCxcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBhbGlnbm1lbnQ/LnRleHR1cmVIZWlnaHQgfHwgbGF5b3V0LmhlaWdodCwgYWxpZ25tZW50Py5mcmFtZXMgfHwgbGF5b3V0LnJlY3RzKSk7XG4gICAgICAgICAgICAgICAgICAgIHNhdmVkID0gKCkgPT4gdCgnZXhwb3J0ZWRfYXRsYXMnLCB7IHBhdGg6IGF0bGFzUGF0aCwgY291bnQ6IHJlY3RzLmxlbmd0aCwgdGV4dHVyZSxcbiAgICAgICAgICAgICAgICAgICAgICAgIHdpZHRoOiBhbGlnbm1lbnQ/LnRleHR1cmVXaWR0aCB8fCBsYXlvdXQud2lkdGgsIGhlaWdodDogYWxpZ25tZW50Py50ZXh0dXJlSGVpZ2h0IHx8IGxheW91dC5oZWlnaHQsXG4gICAgICAgICAgICAgICAgICAgICAgICBmcmFtZVNpemU6IGFsaWdubWVudCA/IHQoJ2V4cG9ydGVkX2ZyYW1lX3NpemUnLCB7IHdpZHRoOiBhbGlnbm1lbnQuZnJhbWVXaWR0aCwgaGVpZ2h0OiBhbGlnbm1lbnQuZnJhbWVIZWlnaHQgfSkgOiAnJyB9KTtcbiAgICAgICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgICAgICBmb3IgKGNvbnN0IGZyYW1lIG9mIGZyYW1lcykge1xuICAgICAgICAgICAgICAgICAgICAgICAgY29uc3QgY29udGV4dCA9IGV4cG9ydENvbnRleHQoZnJhbWUud2lkdGgsIGZyYW1lLmhlaWdodCk7XG4gICAgICAgICAgICAgICAgICAgICAgICBkcmF3U2xpY2VQaXhlbHMoY29udGV4dCwgaW1hZ2UsIGZyYW1lLCAwLCAwKTtcbiAgICAgICAgICAgICAgICAgICAgICAgIGF3YWl0IHdyaXRlRmlsZShqb2luKGRpcmVjdG9yeSwgYCR7bmFtZX1fJHtmcmFtZS5yb3d9XyR7ZnJhbWUuY29sfS5wbmdgKSwgcG5nQnVmZmVyKCkpO1xuICAgICAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgICAgIHNhdmVkID0gKCkgPT4gdCgnZXhwb3J0ZWRfc2xpY2VzJywgeyBjb3VudDogcmVjdHMubGVuZ3RoLCBkaXJlY3RvcnksIGV4YW1wbGU6IGAke25hbWV9XzBfMC5wbmdgLFxuICAgICAgICAgICAgICAgICAgICAgICAgbW9yZTogcmVjdHMubGVuZ3RoID4gMSA/IHQoJ2V4cG9ydGVkX21vcmUnKSA6ICcnLFxuICAgICAgICAgICAgICAgICAgICAgICAgYWxpZ25tZW50OiBhbGlnbm1lbnQgPyB0KCdleHBvcnRlZF9hbGlnbm1lbnQnLCB7IHdpZHRoOiBhbGlnbm1lbnQuZnJhbWVXaWR0aCwgaGVpZ2h0OiBhbGlnbm1lbnQuZnJhbWVIZWlnaHQgfSkgOiAnJyB9KTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKCgpID0+IGAke3NhdmVkKCl9IMK3ICR7dCgncmVmcmVzaGluZ19hc3NldHMnKX1gKTtcbiAgICAgICAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgICAgICAgICBjb25zdCByZWZyZXNoZWQgPSBhd2FpdCByZWZyZXNoT3V0cHV0cyhkaXJlY3RvcnkpO1xuICAgICAgICAgICAgICAgICAgICBzZXRTdGF0dXMoKCkgPT4gYCR7c2F2ZWQoKX0gwrcgJHt0KHJlZnJlc2hlZCA/ICdhc3NldHNfcmVmcmVzaGVkJyA6ICdhc3NldHNfZXh0ZXJuYWwnKX1gKTtcbiAgICAgICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICAgICAgICAgICAgICBzZXRTdGF0dXMoKCkgPT4gYCR7c2F2ZWQoKX0gwrcgJHt0KCdhc3NldHNfcmVmcmVzaF9mYWlsZWQnLCB7IGVycm9yOiBlcnJvck1lc3NhZ2UoZXJyb3IpIH0pfWAsIHRydWUpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKCgpID0+IGVycm9yTWVzc2FnZShlcnJvciksIHRydWUpO1xuICAgICAgICAgICAgfSBmaW5hbGx5IHtcbiAgICAgICAgICAgICAgICBleHBvcnRpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICB1cGRhdGVFeHBvcnRCdXR0b25zKCk7XG4gICAgICAgICAgICB9XG4gICAgICAgIH07XG5cbiAgICAgICAgdGhpcy4kLnNsaWNlQnRuIS5vbmNsaWNrID0gKCkgPT4gZXhwb3J0SW1hZ2VzKGZhbHNlKTtcbiAgICAgICAgdGhpcy4kLnBsaXN0QnRuIS5vbmNsaWNrID0gKCkgPT4gZXhwb3J0SW1hZ2VzKHRydWUpO1xuXG4gICAgICAgIGNvbnN0IGxvYWREcm9wcGVkSW1hZ2UgPSBhc3luYyAoaW5mbz86IERyYWdJbmZvIHwgbnVsbCwgZmlsZT86IEZpbGUpID0+IHtcbiAgICAgICAgICAgIGlmIChleHBvcnRpbmcpIHtcbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoKCkgPT4gdCgncmVwbGFjZV93YWl0JykpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGZpbmlzaEJvdW5kYXJ5RHJhZyh0cnVlKTtcbiAgICAgICAgICAgIGZpbmlzaE92ZXJ2aWV3UGFuKHRydWUpO1xuICAgICAgICAgICAgY29uc3QgY3VycmVudExvYWRJZCA9ICsrbG9hZElkO1xuICAgICAgICAgICAgbG9hZGluZyA9IHRydWU7XG4gICAgICAgICAgICB1cGRhdGVFeHBvcnRCdXR0b25zKCk7XG4gICAgICAgICAgICBwbGF5ZXIucGF1c2UoKTtcbiAgICAgICAgICAgIHVwZGF0ZVBsYXlCdXR0b24oKTtcbiAgICAgICAgICAgIHNldFN0YXR1cygoKSA9PiB0KCdsb2FkaW5nX2ltYWdlJykpO1xuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBsZXQgaW1hZ2VQYXRoOiBzdHJpbmc7XG4gICAgICAgICAgICAgICAgaWYgKGZpbGUpIHtcbiAgICAgICAgICAgICAgICAgICAgaW1hZ2VQYXRoID0gKGZpbGUgYXMgRmlsZSAmIHsgcGF0aD86IHN0cmluZyB9KS5wYXRoIHx8ICcnO1xuICAgICAgICAgICAgICAgICAgICBpZiAoIWltYWdlUGF0aCkge1xuICAgICAgICAgICAgICAgICAgICAgICAgaW1hZ2VQYXRoID0gcmVxdWlyZSgnZWxlY3Ryb24nKS53ZWJVdGlscz8uZ2V0UGF0aEZvckZpbGUoZmlsZSkgfHwgJyc7XG4gICAgICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICAgICAgaWYgKCFpc0ltYWdlUGF0aChmaWxlLm5hbWUpIHx8ICFpbWFnZVBhdGgpIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBMb2NhbGl6ZWRFcnJvcignZXJyb3JfZGlza19pbWFnZScpO1xuICAgICAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICAgICAgICAgICAgaW1hZ2VQYXRoID0gYXdhaXQgcmVzb2x2ZUltYWdlUGF0aChpbmZvLCB2YWx1ZSA9PiBFZGl0b3IuTWVzc2FnZS5yZXF1ZXN0KCdhc3NldC1kYicsICdxdWVyeS1wYXRoJywgdmFsdWUpKTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgY29uc3QgYnVmZmVyID0gYXdhaXQgcmVhZEZpbGUoaW1hZ2VQYXRoKTtcbiAgICAgICAgICAgICAgICBjb25zdCBtaW1lID0gZXh0bmFtZShpbWFnZVBhdGgpLnRvTG93ZXJDYXNlKCkgPT09ICcucG5nJyA/ICdpbWFnZS9wbmcnIDogJ2ltYWdlL2pwZWcnO1xuICAgICAgICAgICAgICAgIGlmIChjdXJyZW50TG9hZElkICE9PSBsb2FkSWQpIHtcbiAgICAgICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBjb25zdCBpbWFnZSA9IGF3YWl0IGRlY29kZUltYWdlKGBkYXRhOiR7bWltZX07YmFzZTY0LCR7YnVmZmVyLnRvU3RyaW5nKCdiYXNlNjQnKX1gKTtcbiAgICAgICAgICAgICAgICBpZiAoY3VycmVudExvYWRJZCAhPT0gbG9hZElkKSB7XG4gICAgICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgaW1nRWxlbWVudCA9IGltYWdlO1xuICAgICAgICAgICAgICAgIG92ZXJ2aWV3VmlldyA9IHsgem9vbTogMSwgb2Zmc2V0WDogMCwgb2Zmc2V0WTogMCB9O1xuICAgICAgICAgICAgICAgIHNvdXJjZVBpeGVscyA9IG51bGw7XG4gICAgICAgICAgICAgICAgY29udGVudEtleSA9ICcnO1xuICAgICAgICAgICAgICAgIGltZ05hdGl2ZVdpZHRoID0gaW1hZ2UubmF0dXJhbFdpZHRoO1xuICAgICAgICAgICAgICAgIGltZ05hdGl2ZUhlaWdodCA9IGltYWdlLm5hdHVyYWxIZWlnaHQ7XG4gICAgICAgICAgICAgICAgZmlsZVBhdGggPSBkaXJuYW1lKGltYWdlUGF0aCk7XG4gICAgICAgICAgICAgICAgZmlsZU5hbWUgPSBiYXNlbmFtZShpbWFnZVBhdGgsIGV4dG5hbWUoaW1hZ2VQYXRoKSk7XG4gICAgICAgICAgICAgICAgdGV4dHVyZUZpbGVOYW1lID0gYmFzZW5hbWUoaW1hZ2VQYXRoKTtcbiAgICAgICAgICAgICAgICBhbmNob3JVbmRvLmxlbmd0aCA9IDA7XG4gICAgICAgICAgICAgICAgYW5jaG9ycyA9IFtdO1xuICAgICAgICAgICAgICAgIGFsaWdubWVudEVuYWJsZWQgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICBwaWNraW5nID0gZmFsc2U7XG4gICAgICAgICAgICAgICAgY29udGludW91c1BpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEFuY2hvciA9IC0xO1xuICAgICAgICAgICAgICAgIGdyaWRTZXR0aW5nc0tleSA9ICcnO1xuICAgICAgICAgICAgICAgIGN1c3RvbUdyaWQgPSB7fTtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgICAgICBkcmF3SW1hZ2UodHJ1ZSwgdHJ1ZSk7XG4gICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICAgICAgICAgIGlmIChjdXJyZW50TG9hZElkID09PSBsb2FkSWQpIHtcbiAgICAgICAgICAgICAgICAgICAgc2V0U3RhdHVzKCgpID0+IGVycm9yTWVzc2FnZShlcnJvciksIHRydWUpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH0gZmluYWxseSB7XG4gICAgICAgICAgICAgICAgaWYgKGN1cnJlbnRMb2FkSWQgPT09IGxvYWRJZCkge1xuICAgICAgICAgICAgICAgICAgICBsb2FkaW5nID0gZmFsc2U7XG4gICAgICAgICAgICAgICAgICAgIHVwZGF0ZUV4cG9ydEJ1dHRvbnMoKTtcbiAgICAgICAgICAgICAgICAgICAgdXBkYXRlUGxheUJ1dHRvbigpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH1cbiAgICAgICAgfTtcbiAgICAgICAgaW1hZ2VMb2FkZXJzLnNldCh0aGlzLCBsb2FkRHJvcHBlZEltYWdlKTtcblxuICAgICAgICBpZih0aGlzLiQucHJldmlld0ltZyl7XG4gICAgICAgICAgICBsZXQgcHJldmlld0ltZyA9IHRoaXMuJC5wcmV2aWV3SW1nO1xuICAgICAgICAgICAgcHJldmlld0ltZy5vbmRyYWdlbnRlciA9IChlKSA9PiB7XG4gICAgICAgICAgICAgICAgZS5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgICAgIGUuc3RvcFByb3BhZ2F0aW9uKCk7XG4gICAgICAgICAgICAgICAgXG4gICAgICAgICAgICB9O1xuICAgICAgICAgICAgcHJldmlld0ltZy5vbmRyYWdvdmVyID0gKGUpID0+IHtcbiAgICAgICAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZS5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgIH07XG4gICAgICAgICAgICBwcmV2aWV3SW1nLm9uZHJhZ2xlYXZlID0gKGUpID0+IHtcbiAgICAgICAgICAgICAgICBcbiAgICAgICAgICAgIH07XG4gICAgICAgICAgICBwcmV2aWV3SW1nLm9uZHJvcCA9IGFzeW5jIChlKSA9PiB7XG4gICAgICAgICAgICAgICAgZS5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgICAgIGUuc3RvcFByb3BhZ2F0aW9uKCk7XG4gICAgICAgICAgICAgICAgY29uc3QgZmlsZSA9IGUuZGF0YVRyYW5zZmVyPy5maWxlc1swXTtcbiAgICAgICAgICAgICAgICBjb25zdCBpbmZvID0gY3VycmVudERyYWdJbmZvKCk7XG4gICAgICAgICAgICAgICAgYXdhaXQgbG9hZERyb3BwZWRJbWFnZShpbmZvLCBmaWxlKTtcbiAgICAgICAgICAgIH07XG4gICAgICAgIH1cblxuXG4gICAgICAgIGZvciAoY29uc3Qga2V5IG9mIFsncm93JywgJ2NvbHVtbicsICdjcm9wVG9wJywgJ2Nyb3BCb3R0b20nLCAnY3JvcExlZnQnLCAnY3JvcFJpZ2h0J10gYXMgY29uc3QpIHtcbiAgICAgICAgICAgIHRoaXMuJFtrZXldIS5hZGRFdmVudExpc3RlbmVyKCdpbnB1dCcsICgpID0+IGRyYXdJbWFnZSh0cnVlLCB0cnVlKSk7XG4gICAgICAgIH1cbiAgICAgICAgdGhpcy4kLm92ZXJsYXBPcGFjaXR5IS5hZGRFdmVudExpc3RlbmVyKCdpbnB1dCcsICgpID0+IGRyYXdJbWFnZSh0cnVlKSk7XG4gICAgICAgIHRoaXMuJC5wbGF5YmFja09yZGVyIS5hZGRFdmVudExpc3RlbmVyKCdjaGFuZ2UnLCAoKSA9PiBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpKTtcbiAgICAgICAgdGhpcy4kLnBsYXliYWNrRnBzIS5hZGRFdmVudExpc3RlbmVyKCdpbnB1dCcsICgpID0+IHtcbiAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgcGxheWVyLnNldEZwcyhOdW1iZXIoKHRoaXMuJC5wbGF5YmFja0ZwcyEgYXMgSFRNTElucHV0RWxlbWVudCkudmFsdWUpKTtcbiAgICAgICAgICAgICAgICBwbGF5YmFja0Vycm9yID0gbnVsbDtcbiAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICAgICAgcGxheWVyLnBhdXNlKCk7XG4gICAgICAgICAgICAgICAgcGxheWJhY2tFcnJvciA9IGVycm9yO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgcmVuZGVyUGxheWJhY2soKTtcbiAgICAgICAgfSk7XG4gICAgICAgIHBsYXlCdXR0b24ub25jbGljayA9ICgpID0+IHtcbiAgICAgICAgICAgIGlmIChwbGF5QnV0dG9uLmRpc2FibGVkKSB7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKHBsYXllci5pc1BsYXlpbmcpIHtcbiAgICAgICAgICAgICAgICBwbGF5ZXIucGF1c2UoKTtcbiAgICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAgICAgcGxheWVyLnBsYXkoKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHVwZGF0ZVBsYXlCdXR0b24oKTtcbiAgICAgICAgfTtcbiAgICAgICAgY29uc3QgcmVmcmVzaExhbmd1YWdlID0gKCkgPT4ge1xuICAgICAgICAgICAgZm9yIChjb25zdCBrZXkgb2YgWydjb250cm9scycsICdzdGF0dXMnLCAncHJldmlld0ltZycsICdwcmV2aWV3UGFuZWxzJ10gYXMgY29uc3QpIHtcbiAgICAgICAgICAgICAgICBjb25zdCByb290ID0gdGhpcy4kW2tleV0hO1xuICAgICAgICAgICAgICAgIHJvb3QubGFuZyA9IGdldExhbmd1YWdlKCkgPT09ICd6aCcgPyAnemgtQ04nIDogJ2VuJztcbiAgICAgICAgICAgICAgICB0cmFuc2xhdGVFbGVtZW50KHJvb3QpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgdXBkYXRlUGxheUJ1dHRvbigpO1xuICAgICAgICAgICAgZHJhd0ltYWdlKCk7XG4gICAgICAgICAgICByZWZyZXNoU3RhdHVzKCk7XG4gICAgICAgIH07XG4gICAgICAgIGxhbmd1YWdlU2VsZWN0LmFkZEV2ZW50TGlzdGVuZXIoJ2NoYW5nZScsICgpID0+IHtcbiAgICAgICAgICAgIHNldExhbmd1YWdlUHJlZmVyZW5jZShsYW5ndWFnZVNlbGVjdC52YWx1ZSk7XG4gICAgICAgICAgICB0cnkgeyBvcHRpb25TdG9yYWdlPy5zZXRJdGVtKGxhbmd1YWdlU3RvcmFnZUtleSwgZ2V0TGFuZ3VhZ2VQcmVmZXJlbmNlKCkpOyB9XG4gICAgICAgICAgICBjYXRjaCB7IC8qIExhbmd1YWdlIHN3aXRjaGluZyBhbHNvIHdvcmtzIHdoZW4gYnJvd3NlciBzdG9yYWdlIGlzIHVuYXZhaWxhYmxlLiAqLyB9XG4gICAgICAgICAgICByZWZyZXNoTGFuZ3VhZ2UoKTtcbiAgICAgICAgfSk7XG4gICAgICAgIHBhbmVsTGFuZ3VhZ2VSZWZyZXNoLnNldCh0aGlzLCByZWZyZXNoTGFuZ3VhZ2UpO1xuICAgICAgICByZWZyZXNoTGFuZ3VhZ2UoKTtcbiAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICBjb25zdCByZXNpemUgPSAoKSA9PiBkcmF3SW1hZ2UoKTtcbiAgICAgICAgY29uc3Qgb2JzZXJ2ZXIgPSBuZXcgUmVzaXplT2JzZXJ2ZXIocmVzaXplKTtcbiAgICAgICAgb2JzZXJ2ZXIub2JzZXJ2ZSh0aGlzLiQucHJldmlld0ltZyEpO1xuICAgICAgICBvYnNlcnZlci5vYnNlcnZlKHRoaXMuJC5vdmVybGFwQXJlYSEpO1xuICAgICAgICBvYnNlcnZlci5vYnNlcnZlKHRoaXMuJC5wbGF5YmFja0FyZWEhKTtcbiAgICAgICAgd2luZG93LmFkZEV2ZW50TGlzdGVuZXIoJ3Jlc2l6ZScsIHJlc2l6ZSk7XG4gICAgICAgIHBhbmVsQ2xlYW51cHMuc2V0KHRoaXMsICgpID0+IHtcbiAgICAgICAgICAgIHJlbWVtYmVyT3B0aW9ucygpO1xuICAgICAgICAgICAgcGxheWVyLnBhdXNlKCk7XG4gICAgICAgICAgICBpZiAoZ3JpZERyYXdIYW5kbGUgIT09IG51bGwpIHsgY2FuY2VsQW5pbWF0aW9uRnJhbWUoZ3JpZERyYXdIYW5kbGUpOyBncmlkRHJhd0hhbmRsZSA9IG51bGw7IH1cbiAgICAgICAgICAgIGNvbnN0IGRyYWcgPSBkcmFnZ2luZztcbiAgICAgICAgICAgIGRyYWdnaW5nID0gbnVsbDtcbiAgICAgICAgICAgIGlmIChkcmFnICYmIGNhbnZhcy5oYXNQb2ludGVyQ2FwdHVyZShkcmFnLnBvaW50ZXJJZCkpIHsgY2FudmFzLnJlbGVhc2VQb2ludGVyQ2FwdHVyZShkcmFnLnBvaW50ZXJJZCk7IH1cbiAgICAgICAgICAgIGNvbnN0IHBhbiA9IHBhbm5pbmc7XG4gICAgICAgICAgICBwYW5uaW5nID0gbnVsbDtcbiAgICAgICAgICAgIGNhbnZhcy5zZXRBdHRyaWJ1dGUoJ2RhdGEtcGFubmluZycsICdmYWxzZScpO1xuICAgICAgICAgICAgaWYgKHBhbiAmJiBjYW52YXMuaGFzUG9pbnRlckNhcHR1cmUocGFuLnBvaW50ZXJJZCkpIHsgY2FudmFzLnJlbGVhc2VQb2ludGVyQ2FwdHVyZShwYW4ucG9pbnRlcklkKTsgfVxuICAgICAgICAgICAgb2JzZXJ2ZXIuZGlzY29ubmVjdCgpO1xuICAgICAgICAgICAgd2luZG93LnJlbW92ZUV2ZW50TGlzdGVuZXIoJ3Jlc2l6ZScsIHJlc2l6ZSk7XG4gICAgICAgICAgICBsb2FkSWQrKztcbiAgICAgICAgfSk7XG4gICAgfSxcbiAgICBiZWZvcmVDbG9zZSgpIHtcbiAgICAgICAgcmV0dXJuIHBhbmVsQ2xvc2VHdWFyZHMuZ2V0KHRoaXMpPy4oKTtcbiAgICB9LFxuICAgIGNsb3NlKCkge1xuICAgICAgICBpbWFnZUxvYWRlcnMuZGVsZXRlKHRoaXMpO1xuICAgICAgICBwYW5lbENsZWFudXBzLmdldCh0aGlzKT8uKCk7XG4gICAgICAgIHBhbmVsQ2xlYW51cHMuZGVsZXRlKHRoaXMpO1xuICAgICAgICBwYW5lbENsb3NlR3VhcmRzLmRlbGV0ZSh0aGlzKTtcbiAgICAgICAgcGFuZWxMYW5ndWFnZVJlZnJlc2guZGVsZXRlKHRoaXMpO1xuICAgIH1cbn0pO1xuIl19