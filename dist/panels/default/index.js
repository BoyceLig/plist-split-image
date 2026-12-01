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
const imageLoaders = new WeakMap();
const panelCleanups = new WeakMap();
const panelCloseGuards = new WeakMap();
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
        show() { console.log('show'); },
        hide() { console.log('hide'); },
    },
    template: (0, fs_extra_1.readFileSync)((0, path_1.join)(__dirname, '../../../static/template/default/index.html'), 'utf-8'),
    style: (0, fs_extra_1.readFileSync)((0, path_1.join)(__dirname, '../../../static/style/default/index.css'), 'utf-8'),
    $: {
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
        let playbackError = '';
        const playButton = this.$.playBtn;
        const updatePlayButton = () => {
            playButton.disabled = loading || playbackRects.length === 0 || !!playbackError;
            playButton.textContent = player.isPlaying ? '暂停' : '播放';
            playButton.setAttribute('aria-pressed', String(player.isPlaying));
        };
        const renderPlayback = () => {
            if (imgElement) {
                this.$.playbackInfo.textContent = (0, slice_preview_1.drawFrame)(playbackCanvas, this.$.playbackArea, imgElement, playbackRects, player.index);
            }
            else {
                this.$.playbackInfo.textContent = '0 帧 · 拖入图片后播放';
            }
            if (playbackError) {
                this.$.playbackInfo.textContent = playbackError;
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
        const setStatus = (message, error = false) => {
            this.$.status.textContent = message;
            this.$.status.setAttribute('data-error', String(error));
            this.$.status.title = message;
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
                throw new Error('资源数据库未完成刷新。');
            }
            return true;
        };
        panelCloseGuards.set(this, () => {
            if (exporting) {
                setStatus('正在导出，请完成后再关闭面板。');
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
        const imageStatus = () => `${textureFileName} · ${imgNativeWidth} × ${imgNativeHeight} · 拖入新图片可替换`;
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
                    throw new Error('无法读取原图的透明像素信息。');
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
            this.$.pickCenterBtn.textContent = picking ? '结束点选' : alignmentEnabled ? '调整重合点' : '点选重合点';
            this.$.pickCenterBtn.setAttribute('aria-pressed', String(picking));
            this.$.previewImg.setAttribute('data-picking', String(picking));
            const next = rects.find((_, index) => !anchors[index]);
            const selected = rects[selectedAnchor];
            const point = anchors[selectedAnchor];
            const selection = selected && point ? ` · 第 ${selected.row + 1} 行第 ${selected.col + 1} 列选点 (${point.x}, ${point.y})，方向键可微调` : '';
            const completed = picking && continuousPicking ? '，正在持续调整；完成后点击“结束点选”' : '，可导出或重新点选修正';
            this.$.alignmentInfo.textContent = layout
                ? `已点 ${count} / ${rects.length} 帧${next ? `，请点第 ${next.row + 1} 行第 ${next.col + 1} 列；未点完不能导出` : completed} · 内容 ${layout.contentWidth} × ${layout.contentHeight} px · 每帧 ${layout.frameWidth} × ${layout.frameHeight} px · 实际留白 左${layout.padding.left} 右${layout.padding.right} 上${layout.padding.top} 下${layout.padding.bottom} px · 重合点 (${layout.anchor.x}, ${layout.anchor.y}) · 图集 ${layout.textureWidth} × ${layout.textureHeight} px${selection}`
                : '设置行列后点“点选重合点”，在每格的相同部位各点一次。按可见像素收紧边界，再添加边缘留白；改变行列或边距会清除选点。';
            this.$.alignmentInfo.setAttribute('data-error', 'false');
        };
        const updateGridInfo = (rects) => {
            var _a;
            const widths = rects.filter(rect => rect.row === 0).map(rect => rect.width);
            const heights = rects.filter(rect => rect.col === 0).map(rect => rect.height);
            const summarize = (values) => values.slice(0, 12).join(' / ') + (values.length > 12 ? ' / …' : '');
            const active = (dragging === null || dragging === void 0 ? void 0 : dragging.boundary) || hoveredBoundary || selectedBoundary;
            const coordinate = active ? (active.axis === 'column' ? (0, slice_grid_1.gridLines)(rects).columns : (0, slice_grid_1.gridLines)(rects).rows)[active.index] : undefined;
            this.$.gridInfo.textContent = `列宽 ${summarize(widths)} px · 行高 ${summarize(heights)} px${active && coordinate !== undefined
                ? ` · 第 ${active.index + 1} 条${active.axis === 'column' ? '竖' : '横'}线 ${active.axis === 'column' ? 'x' : 'y'}=${coordinate} px，方向键微调，Shift 加速`
                : ' · 拖动红色竖线调列宽、横线调行高；每格至少 1 px'}`;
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
                    setStatus(`${imageStatus()}${layout.expanded ? ` · 扩边底图 ${layout.width} × ${layout.height}` : ''}`);
                }
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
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
                setStatus(message, true);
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
                throw new Error('无法创建导出画布，请减小扩边尺寸。');
            }
            context.clearRect(0, 0, width, height);
            context.imageSmoothingEnabled = false;
            return context;
        };
        const pngBuffer = () => {
            const data = exportCanvas.toDataURL('image/png');
            if (!data.startsWith('data:image/png;base64,')) {
                throw new Error('PNG 编码失败，请减小扩边尺寸。');
            }
            return Buffer.from(data.split(',')[1], 'base64');
        };
        const decodeImage = (source) => new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error('图片解码失败，请确认文件没有损坏。'));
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
                setStatus(error instanceof Error ? error.message : String(error), true);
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
                setStatus(error instanceof Error ? error.message : String(error), true);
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
                setStatus('正在导出，请稍候。');
                return;
            }
            if (loading) {
                setStatus('图片正在加载，请稍候再导出。');
                return;
            }
            if (!imgElement) {
                setStatus('请先拖入一张图片。', true);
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
                    throw new Error('请先在每一格中点选重合点，再导出。');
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
                setStatus(atlas ? '正在生成图集…' : '正在切图…');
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
                    saved = `已生成图集：${atlasPath}（${rects.length} 帧），底图 ${texture}（${(alignment === null || alignment === void 0 ? void 0 : alignment.textureWidth) || layout.width} × ${(alignment === null || alignment === void 0 ? void 0 : alignment.textureHeight) || layout.height}）${alignment ? `，每帧 ${alignment.frameWidth} × ${alignment.frameHeight}` : ''}`;
                }
                else {
                    for (const frame of frames) {
                        const context = exportContext(frame.width, frame.height);
                        (0, slice_preview_1.drawSlicePixels)(context, image, frame, 0, 0);
                        await (0, fs_extra_1.writeFile)((0, path_1.join)(directory, `${name}_${frame.row}_${frame.col}.png`), pngBuffer());
                    }
                    saved = `已切出 ${rects.length} 张小图到：${directory}（${name}_0_0.png${rects.length > 1 ? ' 等' : ''}）${alignment ? `，每帧 ${alignment.frameWidth} × ${alignment.frameHeight}，重合点一致` : ''}`;
                }
                setStatus(`${saved} · 正在刷新资源管理器…`);
                try {
                    const refreshed = await refreshOutputs(directory);
                    setStatus(`${saved} · ${refreshed ? '资源管理器已刷新' : '图片位于项目 assets 目录外，请在文件管理器查看'}`);
                }
                catch (error) {
                    setStatus(`${saved} · 资源管理器刷新失败：${error instanceof Error ? error.message : String(error)}`, true);
                }
            }
            catch (error) {
                setStatus(error instanceof Error ? error.message : String(error), true);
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
                setStatus('正在导出，请稍候再替换图片。');
                return;
            }
            finishBoundaryDrag(true);
            finishOverviewPan(true);
            const currentLoadId = ++loadId;
            loading = true;
            updateExportButtons();
            player.pause();
            updatePlayButton();
            setStatus('正在读取图片…');
            try {
                let imagePath;
                if (file) {
                    imagePath = file.path || '';
                    if (!imagePath) {
                        imagePath = ((_a = require('electron').webUtils) === null || _a === void 0 ? void 0 : _a.getPathForFile(file)) || '';
                    }
                    if (!(0, drag_image_1.isImagePath)(file.name) || !imagePath) {
                        throw new Error('请拖入磁盘上的 PNG 或 JPG 图片文件。');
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
                    setStatus(error instanceof Error ? error.message : String(error), true);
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
                playbackError = '';
            }
            catch (error) {
                player.pause();
                playbackError = error instanceof Error ? error.message : String(error);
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
        updatePlayButton();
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
    }
});
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW5kZXguanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi8uLi9zb3VyY2UvcGFuZWxzL2RlZmF1bHQvaW5kZXgudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7QUFBQSx1Q0FBNkQ7QUFDN0QsK0JBQThFO0FBQzlFLDZDQUF1RTtBQUN2RSw2Q0FDeUU7QUFDekUsbUNBQXNDO0FBQ3RDLG1EQUM0RjtBQUM1RixxREFBNEQ7QUFDNUQsdURBQXFJO0FBRXJJLE1BQU0sWUFBWSxHQUFHLElBQUksT0FBTyxFQUFrRSxDQUFDO0FBQ25HLE1BQU0sYUFBYSxHQUFHLElBQUksT0FBTyxFQUFzQixDQUFDO0FBQ3hELE1BQU0sZ0JBQWdCLEdBQUcsSUFBSSxPQUFPLEVBQXlCLENBQUM7QUFFOUQsU0FBUyxlQUFlO0lBQ3BCLE1BQU0sSUFBSSxHQUFJLE1BQU0sQ0FBQyxFQUF1RSxDQUFDLFFBQVEsQ0FBQztJQUN0RyxPQUFPLENBQUEsSUFBSSxhQUFKLElBQUksdUJBQUosSUFBSSxDQUFFLGVBQWUsRUFBQyxDQUFDLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQyxJQUFJLENBQUMsU0FBUyxDQUFDLElBQUksQ0FBQyxlQUFlLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUM7QUFDM0YsQ0FBQztBQUNEOzs7R0FHRztBQUNILHlGQUF5RjtBQUN6RixNQUFNLENBQUMsT0FBTyxHQUFHLE1BQU0sQ0FBQyxLQUFLLENBQUMsTUFBTSxDQUFDO0lBQ2pDLFNBQVMsRUFBRTtRQUNQLElBQUksS0FBSyxPQUFPLENBQUMsR0FBRyxDQUFDLE1BQU0sQ0FBQyxDQUFDLENBQUMsQ0FBQztRQUMvQixJQUFJLEtBQUssT0FBTyxDQUFDLEdBQUcsQ0FBQyxNQUFNLENBQUMsQ0FBQyxDQUFDLENBQUM7S0FDbEM7SUFDRCxRQUFRLEVBQUUsSUFBQSx1QkFBWSxFQUFDLElBQUEsV0FBSSxFQUFDLFNBQVMsRUFBRSw2Q0FBNkMsQ0FBQyxFQUFFLE9BQU8sQ0FBQztJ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RUFBRSxFQUFFOztZQUMxQyxNQUFNLE1BQU0sR0FBRyxLQUFLLENBQUMsTUFBTSxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsSUFBSSxDQUFDLEdBQUcsS0FBSyxDQUFDLENBQUMsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxJQUFJLENBQUMsS0FBSyxDQUFDLENBQUM7WUFDNUUsTUFBTSxPQUFPLEdBQUcsS0FBSyxDQUFDLE1BQU0sQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLElBQUksQ0FBQyxHQUFHLEtBQUssQ0FBQyxDQUFDLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsSUFBSSxDQUFDLE1BQU0sQ0FBQyxDQUFDO1lBQzlFLE1BQU0sU0FBUyxHQUFHLENBQUMsTUFBZ0IsRUFBRSxFQUFFLENBQUMsTUFBTSxDQUFDLEtBQUssQ0FBQyxDQUFDLEVBQUUsRUFBRSxDQUFDLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQyxHQUFHLENBQUMsTUFBTSxDQUFDLE1BQU0sR0FBRyxFQUFFLENBQUMsQ0FBQyxDQUFDLE1BQU0sQ0FBQyxDQUFDLENBQUMsRUFBRSxDQUFDLENBQUM7WUFDN0csTUFBTSxNQUFNLEdBQUcsQ0FBQSxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsUUFBUSxLQUFJLGVBQWUsSUFBSSxnQkFBZ0IsQ0FBQztZQUN6RSxNQUFNLFVBQVUsR0FBRyxNQUFNLENBQUMsQ0FBQyxDQUFDLENBQUMsTUFBTSxDQUFDLElBQUksS0FBSyxRQUFRLENBQUMsQ0FBQyxDQUFDLElBQUEsc0JBQVMsRUFBQyxLQUFLLENBQUMsQ0FBQyxPQUFPLENBQUMsQ0FBQyxDQUFDLElBQUEsc0JBQVMsRUFBQyxLQUFLLENBQUMsQ0FBQyxJQUFJLENBQUMsQ0FBQyxNQUFNLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQyxDQUFDLFNBQVMsQ0FBQztZQUNwSSxJQUFJLENBQUMsQ0FBQyxDQUFDLFFBQVMsQ0FBQyxXQUFXLEdBQUcsTUFBTSxTQUFTLENBQUMsTUFBTSxDQUFDLFlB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LENBQUM7WUFDdEIsTUFBTSxDQUFDLG1CQUFtQixDQUFDLFFBQVEsRUFBRSxNQUFNLENBQUMsQ0FBQztZQUM3QyxNQUFNLEVBQUUsQ0FBQztRQUNiLENBQUMsQ0FBQyxDQUFDO0lBQ1AsQ0FBQztJQUNELFdBQVc7O1FBQ1AsT0FBTyxNQUFBLGdCQUFnQixDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsMkNBQUksQ0FBQztJQUMxQyxDQUFDO0lBQ0QsS0FBSzs7UUFDRCxZQUFZLENBQUMsTUFBTSxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQzFCLE1BQUEsYUFBYSxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsMkNBQUksQ0FBQztRQUM1QixhQUFhLENBQUMsTUFBTSxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQzNCLGdCQUFnQixDQUFDLE1BQU0sQ0FBQyxJQUFJLENBQUMsQ0FBQztJQUNsQyxDQUFDO0NBQ0osQ0FBQyxDQUFDIiwic291cmNlc0NvbnRlbnQiOlsiaW1wb3J0IHsgcmVhZEZpbGUsIHJlYWRGaWxlU3luYywgd3JpdGVGaWxlIH0gZnJvbSAnZnMtZXh0cmEnO1xuaW1wb3J0IHsgYmFzZW5hbWUsIGRpcm5hbWUsIGV4dG5hbWUsIGlzQWJzb2x1dGUsIGpvaW4sIHJlbGF0aXZlIH0gZnJvbSAncGF0aCc7XG5pbXBvcnQgeyBEcmFnSW5mbywgaXNJbWFnZVBhdGgsIHJlc29sdmVJbWFnZVBhdGggfSBmcm9tICcuL2RyYWctaW1hZ2UnO1xuaW1wb3J0IHsgY29tcHV0ZVNsaWNlcywgY29tcHV0ZUF0bGFzTGF5b3V0LCBncmlkTGluZXMsIG1vdmVHcmlkQm91bmRhcnksIGhpdEdyaWRCb3VuZGFyeSwgcmViYXNlU2xpY2VQb2ludHMsXG4gICAgQ3JvcE1hcmdpbiwgR3JpZExpbmVzLCBHcmlkQm91bmRhcnksIFNsaWNlUmVjdCB9IGZyb20gJy4vc2xpY2UtZ3JpZCc7XG5pbXBvcnQgeyBjcmVhdGVQbGlzdCB9IGZyb20gJy4vYXRsYXMnO1xuaW1wb3J0IHsgZHJhd092ZXJ2aWV3LCBkcmF3T3ZlcmxhcCwgZHJhd0ZyYW1lLCBkcmF3U2xpY2VQaXhlbHMsIG92ZXJ2aWV3U291cmNlUG9pbnQsXG4gICAgb3ZlcnZpZXdUcmFuc2Zvcm0sIHpvb21PdmVydmlld0F0LCBwYW5PdmVydmlld0J5LCBPdmVydmlld1ZpZXcgfSBmcm9tICcuL3NsaWNlLXByZXZpZXcnO1xuaW1wb3J0IHsgRnJhbWVQbGF5ZXIsIG9yZGVyU2xpY2VzIH0gZnJvbSAnLi9zbGljZS1wbGF5YmFjayc7XG5pbXBvcnQgeyBjb21wdXRlQWxpZ25tZW50LCBmaW5kQ29udGVudEJvdW5kcywgdmFsaWRhdGVDYW52YXNTaXplLCBGcmFtZUFuY2hvciwgUmVuZGVyU2xpY2UsIENvbnRlbnRCb3VuZHMgfSBmcm9tICcuL3NsaWNlLWFsaWdubWVudCc7XG5cbmNvbnN0IGltYWdlTG9hZGVycyA9IG5ldyBXZWFrTWFwPG9iamVjdCwgKGluZm8/OiBEcmFnSW5mbyB8IG51bGwsIGZpbGU/OiBGaWxlKSA9PiBQcm9taXNlPHZvaWQ+PigpO1xuY29uc3QgcGFuZWxDbGVhbnVwcyA9IG5ldyBXZWFrTWFwPG9iamVjdCwgKCkgPT4gdm9pZD4oKTtcbmNvbnN0IHBhbmVsQ2xvc2VHdWFyZHMgPSBuZXcgV2Vha01hcDxvYmplY3QsICgpID0+IGJvb2xlYW4+KCk7XG5cbmZ1bmN0aW9uIGN1cnJlbnREcmFnSW5mbygpOiBEcmFnSW5mbyB8IG51bGwge1xuICAgIGNvbnN0IGFyZWEgPSAoRWRpdG9yLlVJIGFzIHR5cGVvZiBFZGl0b3IuVUkgJiB7IERyYWdBcmVhPzogeyBjdXJyZW50RHJhZ0luZm8/OiBEcmFnSW5mbyB9IH0pLkRyYWdBcmVhO1xuICAgIHJldHVybiBhcmVhPy5jdXJyZW50RHJhZ0luZm8gPyBKU09OLnBhcnNlKEpTT04uc3RyaW5naWZ5KGFyZWEuY3VycmVudERyYWdJbmZvKSkgOiBudWxsO1xufVxuLyoqXG4gKiBAemgg5aaC5p6c5biM5pyb5YW85a65IDMuMyDkuYvliY3nmoTniYjmnKzlj6/ku6Xkvb/nlKjkuIvmlrnnmoTku6PnoIFcbiAqIEBlbiBZb3UgY2FuIGFkZCB0aGUgY29kZSBiZWxvdyBpZiB5b3Ugd2FudCBjb21wYXRpYmlsaXR5IHdpdGggdmVyc2lvbnMgcHJpb3IgdG8gMy4zXG4gKi9cbi8vIEVkaXRvci5QYW5lbC5kZWZpbmUgPSBFZGl0b3IuUGFuZWwuZGVmaW5lIHx8IGZ1bmN0aW9uKG9wdGlvbnM6IGFueSkgeyByZXR1cm4gb3B0aW9ucyB9XG5tb2R1bGUuZXhwb3J0cyA9IEVkaXRvci5QYW5lbC5kZWZpbmUoe1xuICAgIGxpc3RlbmVyczoge1xuICAgICAgICBzaG93KCkgeyBjb25zb2xlLmxvZygnc2hvdycpOyB9LFxuICAgICAgICBoaWRlKCkgeyBjb25zb2xlLmxvZygnaGlkZScpOyB9LFxuICAgIH0sXG4gICAgdGVtcGxhdGU6IHJlYWRGaWxlU3luYyhqb2luKF9fZGlybmFtZSwgJy4uLy4uLy4uL3N0YXRpYy90ZW1wbGF0ZS9kZWZhdWx0L2luZGV4Lmh0bWwnKSwgJ3V0Zi04JyksXG4gICAgc3R5bGU6IHJlYWRGaWxlU3luYyhqb2luKF9fZGlybmFtZSwgJy4uLy4uLy4uL3N0YXRpYy9zdHlsZS9kZWZhdWx0L2luZGV4LmNzcycpLCAndXRmLTgnKSxcbiAgICAkOiB7XG4gICAgICAgIHNsaWNlQnRuOiAnI3NsaWNlQnRuJyxcbiAgICAgICAgcGxpc3RCdG46ICcjcGxpc3RCdG4nLFxuICAgICAgICBwcmV2aWV3SW1nOiAnI3ByZXZpZXdJbWcnLFxuICAgICAgICBjYW52YXM6ICcjY2FudmFzJyxcbiAgICAgICAgem9vbVZhbHVlOiAnI3pvb21WYWx1ZScsXG4gICAgICAgIHJlc2V0Wm9vbUJ0bjogJyNyZXNldFpvb21CdG4nLFxuICAgICAgICByb3c6ICcjcm93JyxcbiAgICAgICAgY29sdW1uOiAnI2NvbHVtbicsXG4gICAgICAgIHJlc2V0R3JpZEJ0bjogJyNyZXNldEdyaWRCdG4nLFxuICAgICAgICBncmlkSW5mbzogJyNncmlkSW5mbycsXG4gICAgICAgIGNyb3BUb3A6ICcjY3JvcFRvcCcsXG4gICAgICAgIGNyb3BCb3R0b206ICcjY3JvcEJvdHRvbScsXG4gICAgICAgIGNyb3BMZWZ0OiAnI2Nyb3BMZWZ0JyxcbiAgICAgICAgY3JvcFJpZ2h0OiAnI2Nyb3BSaWdodCcsXG4gICAgICAgIHN0YXR1czogJyNzdGF0dXMnLFxuICAgICAgICBvdmVybGFwQXJlYTogJyNvdmVybGFwQXJlYScsXG4gICAgICAgIG92ZXJsYXBDYW52YXM6ICcjb3ZlcmxhcENhbnZhcycsXG4gICAgICAgIG92ZXJsYXBJbmZvOiAnI292ZXJsYXBJbmZvJyxcbiAgICAgICAgb3ZlcmxhcE9wYWNpdHk6ICcjb3ZlcmxhcE9wYWNpdHknLFxuICAgICAgICBvcGFjaXR5VmFsdWU6ICcjb3BhY2l0eVZhbHVlJyxcbiAgICAgICAgcGxheWJhY2tBcmVhOiAnI3BsYXliYWNrQXJlYScsXG4gICAgICAgIHBsYXliYWNrQ2FudmFzOiAnI3BsYXliYWNrQ2FudmFzJyxcbiAgICAgICAgcGxheWJhY2tJbmZvOiAnI3BsYXliYWNrSW5mbycsXG4gICAgICAgIHBsYXliYWNrRnBzOiAnI3BsYXliYWNrRnBzJyxcbiAgICAgICAgcGxheWJhY2tPcmRlcjogJyNwbGF5YmFja09yZGVyJyxcbiAgICAgICAgcGxheUJ0bjogJyNwbGF5QnRuJyxcbiAgICAgICAgcGlja0NlbnRlckJ0bjogJyNwaWNrQ2VudGVyQnRuJyxcbiAgICAgICAgcmVzZXRDZW50ZXJCdG46ICcjcmVzZXRDZW50ZXJCdG4nLFxuICAgICAgICBwb3dlck9mVHdvOiAnI3Bvd2VyT2ZUd28nLFxuICAgICAgICBlZGdlUGFkZGluZzogJyNlZGdlUGFkZGluZycsXG4gICAgICAgIGFsaWdubWVudEluZm86ICcjYWxpZ25tZW50SW5mbycsXG4gICAgfSxcbiAgICBtZXRob2RzOiB7XG4gICAgICAgIGFzeW5jIGRyb3BBc3NldCguLi5hcmdzOiBhbnlbXSkge1xuICAgICAgICAgICAgLy8g5raI5oGv5Y+C5pWw5Y+v6IO955u05o6l5pivIERyYWdJbmZv77yM5Lmf5Y+v6IO95bimIGV2ZW50IOWJjee8gFxuICAgICAgICAgICAgY29uc3QgbG9hZGVyID0gaW1hZ2VMb2FkZXJzLmdldCh0aGlzKTtcbiAgICAgICAgICAgIGlmICghbG9hZGVyKSB7XG4gICAgICAgICAgICAgICAgY29uc29sZS53YXJuKCdkcm9wQXNzZXQ6IHBhbmVsIGxvYWRlciBub3QgcmVhZHknKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBjb25zdCBpbmZvID0gYXJncy5maW5kKGFyZyA9PiBhcmcgJiYgdHlwZW9mIGFyZyA9PT0gJ29iamVjdCcgJiYgdHlwZW9mIGFyZy52YWx1ZSA9PT0gJ3N0cmluZycpIHx8IGN1cnJlbnREcmFnSW5mbygpO1xuICAgICAgICAgICAgYXdhaXQgbG9hZGVyKGluZm8pO1xuICAgICAgICB9LFxuICAgIH0sXG4gICAgcmVhZHkoKSB7XG4gICAgICAgIGxldCBmaWxlUGF0aCA9ICcnO1xuICAgICAgICBsZXQgZmlsZU5hbWUgPSAnJztcbiAgICAgICAgbGV0IHRleHR1cmVGaWxlTmFtZSA9ICcnO1xuICAgICAgICBsZXQgaW1nTmF0aXZlV2lkdGggPSAwO1xuICAgICAgICBsZXQgaW1nTmF0aXZlSGVpZ2h0ID0gMDtcbiAgICAgICAgbGV0IGltZ0VsZW1lbnQ6IEhUTUxJbWFnZUVsZW1lbnQ7XG4gICAgICAgIGxldCBhbmNob3JzOiAoRnJhbWVBbmNob3IgfCB1bmRlZmluZWQpW10gPSBbXTtcbiAgICAgICAgbGV0IGFsaWdubWVudEVuYWJsZWQgPSBmYWxzZTtcbiAgICAgICAgbGV0IHBpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgbGV0IGNvbnRpbnVvdXNQaWNraW5nID0gZmFsc2U7XG4gICAgICAgIGxldCBzZWxlY3RlZEFuY2hvciA9IC0xO1xuICAgICAgICBjb25zdCBhbmNob3JVbmRvOiB7XG4gICAgICAgICAgICBhbmNob3JzOiAoRnJhbWVBbmNob3IgfCB1bmRlZmluZWQpW107XG4gICAgICAgICAgICBhbGlnbm1lbnRFbmFibGVkOiBib29sZWFuOyBwaWNraW5nOiBib29sZWFuOyBjb250aW51b3VzUGlja2luZzogYm9vbGVhbjsgc2VsZWN0ZWRBbmNob3I6IG51bWJlcjtcbiAgICAgICAgfVtdID0gW107XG4gICAgICAgIGNvbnN0IHJlbWVtYmVyQW5jaG9yRWRpdCA9ICgpID0+IHtcbiAgICAgICAgICAgIGFuY2hvclVuZG8ucHVzaCh7XG4gICAgICAgICAgICAgICAgYW5jaG9yczogYW5jaG9ycy5tYXAocG9pbnQgPT4gcG9pbnQgPyB7IC4uLnBvaW50IH0gOiB1bmRlZmluZWQpLFxuICAgICAgICAgICAgICAgIGFsaWdubWVudEVuYWJsZWQsIHBpY2tpbmcsIGNvbnRpbnVvdXNQaWNraW5nLCBzZWxlY3RlZEFuY2hvcixcbiAgICAgICAgICAgIH0pO1xuICAgICAgICAgICAgaWYgKGFuY2hvclVuZG8ubGVuZ3RoID4gMTAwKSB7IGFuY2hvclVuZG8uc2hpZnQoKTsgfVxuICAgICAgICB9O1xuICAgICAgICBsZXQgZ3JpZFNldHRpbmdzS2V5ID0gJyc7XG4gICAgICAgIGxldCBjdXN0b21HcmlkOiBQYXJ0aWFsPEdyaWRMaW5lcz4gPSB7fTtcbiAgICAgICAgbGV0IHNlbGVjdGVkQm91bmRhcnk6IEdyaWRCb3VuZGFyeSB8IG51bGwgPSBudWxsO1xuICAgICAgICBsZXQgaG92ZXJlZEJvdW5kYXJ5OiBHcmlkQm91bmRhcnkgfCBudWxsID0gbnVsbDtcbiAgICAgICAgbGV0IHN1cHByZXNzR3JpZENsaWNrID0gZmFsc2U7XG4gICAgICAgIGxldCBncmlkRHJhd0hhbmRsZTogbnVtYmVyIHwgbnVsbCA9IG51bGw7XG4gICAgICAgIGxldCBkcmFnZ2luZzoge1xuICAgICAgICAgICAgYm91bmRhcnk6IEdyaWRCb3VuZGFyeTsgcG9pbnRlcklkOiBudW1iZXI7IHJlY3RzOiBTbGljZVJlY3RbXTtcbiAgICAgICAgICAgIGFuY2hvcnM6IChGcmFtZUFuY2hvciB8IHVuZGVmaW5lZClbXTsgbGluZXM6IFBhcnRpYWw8R3JpZExpbmVzPjsgcGlja2luZzogYm9vbGVhbjtcbiAgICAgICAgfSB8IG51bGwgPSBudWxsO1xuICAgICAgICBsZXQgc291cmNlUGl4ZWxzOiBVaW50OENsYW1wZWRBcnJheSB8IG51bGwgPSBudWxsO1xuICAgICAgICBsZXQgY29udGVudEtleSA9ICcnO1xuICAgICAgICBsZXQgY29udGVudEJvdW5kczogKENvbnRlbnRCb3VuZHMgfCBudWxsKVtdID0gW107XG4gICAgICAgIGxldCBvdmVydmlld1ZpZXc6IE92ZXJ2aWV3VmlldyA9IHsgem9vbTogMSwgb2Zmc2V0WDogMCwgb2Zmc2V0WTogMCB9O1xuICAgICAgICBsZXQgcGFubmluZzogeyBwb2ludGVySWQ6IG51bWJlcjsgc3RhcnRYOiBudW1iZXI7IHN0YXJ0WTogbnVtYmVyOyB2aWV3OiBPdmVydmlld1ZpZXcgfSB8IG51bGwgPSBudWxsO1xuICAgICAgICBjb25zdCBjYW52YXMgPSB0aGlzLiQuY2FudmFzISBhcyBIVE1MQ2FudmFzRWxlbWVudDtcbiAgICAgICAgY29uc3Qgb3ZlcmxhcENhbnZhcyA9IHRoaXMuJC5vdmVybGFwQ2FudmFzISBhcyBIVE1MQ2FudmFzRWxlbWVudDtcbiAgICAgICAgY29uc3QgcGxheWJhY2tDYW52YXMgPSB0aGlzLiQucGxheWJhY2tDYW52YXMhIGFzIEhUTUxDYW52YXNFbGVtZW50O1xuICAgICAgICBjb25zdCBleHBvcnRDYW52YXMgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdjYW52YXMnKTtcbiAgICAgICAgbGV0IGxvYWRJZCA9IDA7XG4gICAgICAgIGxldCBsb2FkaW5nID0gZmFsc2U7XG4gICAgICAgIGxldCBleHBvcnRpbmcgPSBmYWxzZTtcbiAgICAgICAgbGV0IHBsYXliYWNrUmVjdHM6IFJlbmRlclNsaWNlW10gPSBbXTtcbiAgICAgICAgbGV0IHBsYXliYWNrRXJyb3IgPSAnJztcbiAgICAgICAgY29uc3QgcGxheUJ1dHRvbiA9IHRoaXMuJC5wbGF5QnRuISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfTtcbiAgICAgICAgY29uc3QgdXBkYXRlUGxheUJ1dHRvbiA9ICgpID0+IHtcbiAgICAgICAgICAgIHBsYXlCdXR0b24uZGlzYWJsZWQgPSBsb2FkaW5nIHx8IHBsYXliYWNrUmVjdHMubGVuZ3RoID09PSAwIHx8ICEhcGxheWJhY2tFcnJvcjtcbiAgICAgICAgICAgIHBsYXlCdXR0b24udGV4dENvbnRlbnQgPSBwbGF5ZXIuaXNQbGF5aW5nID8gJ+aaguWBnCcgOiAn5pKt5pS+JztcbiAgICAgICAgICAgIHBsYXlCdXR0b24uc2V0QXR0cmlidXRlKCdhcmlhLXByZXNzZWQnLCBTdHJpbmcocGxheWVyLmlzUGxheWluZykpO1xuICAgICAgICB9O1xuICAgICAgICBjb25zdCByZW5kZXJQbGF5YmFjayA9ICgpID0+IHtcbiAgICAgICAgICAgIGlmIChpbWdFbGVtZW50KSB7XG4gICAgICAgICAgICAgICAgdGhpcy4kLnBsYXliYWNrSW5mbyEudGV4dENvbnRlbnQgPSBkcmF3RnJhbWUocGxheWJhY2tDYW52YXMsIHRoaXMuJC5wbGF5YmFja0FyZWEhLFxuICAgICAgICAgICAgICAgICAgICBpbWdFbGVtZW50LCBwbGF5YmFja1JlY3RzLCBwbGF5ZXIuaW5kZXgpO1xuICAgICAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICAgICAgICB0aGlzLiQucGxheWJhY2tJbmZvIS50ZXh0Q29udGVudCA9ICcwIOW4pyDCtyDmi5blhaXlm77niYflkI7mkq3mlL4nO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKHBsYXliYWNrRXJyb3IpIHtcbiAgICAgICAgICAgICAgICB0aGlzLiQucGxheWJhY2tJbmZvIS50ZXh0Q29udGVudCA9IHBsYXliYWNrRXJyb3I7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICB0aGlzLiQucGxheWJhY2tJbmZvIS5zZXRBdHRyaWJ1dGUoJ2RhdGEtZXJyb3InLCBTdHJpbmcoISFwbGF5YmFja0Vycm9yKSk7XG4gICAgICAgICAgICB1cGRhdGVQbGF5QnV0dG9uKCk7XG4gICAgICAgIH07XG4gICAgICAgIGNvbnN0IHBsYXllciA9IG5ldyBGcmFtZVBsYXllcihyZW5kZXJQbGF5YmFjaywge1xuICAgICAgICAgICAgbm93OiAoKSA9PiBwZXJmb3JtYW5jZS5ub3coKSxcbiAgICAgICAgICAgIHJlcXVlc3Q6IGNhbGxiYWNrID0+IHJlcXVlc3RBbmltYXRpb25GcmFtZShjYWxsYmFjayksXG4gICAgICAgICAgICBjYW5jZWw6IGlkID0+IGNhbmNlbEFuaW1hdGlvbkZyYW1lKGlkKSxcbiAgICAgICAgfSk7XG5cbiAgICAgICAgY29uc3QgcmVhZENyb3AgPSAoKTogQ3JvcE1hcmdpbiA9PiB7XG4gICAgICAgICAgICBjb25zdCBwYXJzZSA9IChlbGVtZW50PzogSFRNTElucHV0RWxlbWVudCkgPT4ge1xuICAgICAgICAgICAgICAgIGNvbnN0IHZhbHVlID0gTnVtYmVyKGVsZW1lbnQ/LnZhbHVlKTtcbiAgICAgICAgICAgICAgICByZXR1cm4gTnVtYmVyLmlzRmluaXRlKHZhbHVlKSA/IHZhbHVlIDogMDtcbiAgICAgICAgICAgIH07XG4gICAgICAgICAgICByZXR1cm4ge1xuICAgICAgICAgICAgICAgIHRvcDogcGFyc2UodGhpcy4kLmNyb3BUb3AgYXMgSFRNTElucHV0RWxlbWVudCB8IHVuZGVmaW5lZCksXG4gICAgICAgICAgICAgICAgYm90dG9tOiBwYXJzZSh0aGlzLiQuY3JvcEJvdHRvbSBhcyBIVE1MSW5wdXRFbGVtZW50IHwgdW5kZWZpbmVkKSxcbiAgICAgICAgICAgICAgICBsZWZ0OiBwYXJzZSh0aGlzLiQuY3JvcExlZnQgYXMgSFRNTElucHV0RWxlbWVudCB8IHVuZGVmaW5lZCksXG4gICAgICAgICAgICAgICAgcmlnaHQ6IHBhcnNlKHRoaXMuJC5jcm9wUmlnaHQgYXMgSFRNTElucHV0RWxlbWVudCB8IHVuZGVmaW5lZCksXG4gICAgICAgICAgICB9O1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IHNldFN0YXR1cyA9IChtZXNzYWdlOiBzdHJpbmcsIGVycm9yID0gZmFsc2UpID0+IHtcbiAgICAgICAgICAgIHRoaXMuJC5zdGF0dXMhLnRleHRDb250ZW50ID0gbWVzc2FnZTtcbiAgICAgICAgICAgIHRoaXMuJC5zdGF0dXMhLnNldEF0dHJpYnV0ZSgnZGF0YS1lcnJvcicsIFN0cmluZyhlcnJvcikpO1xuICAgICAgICAgICAgdGhpcy4kLnN0YXR1cyEudGl0bGUgPSBtZXNzYWdlO1xuICAgICAgICB9O1xuICAgICAgICBjb25zdCB1cGRhdGVPdmVydmlld0NvbnRyb2xzID0gKCkgPT4ge1xuICAgICAgICAgICAgdGhpcy4kLnpvb21WYWx1ZSEudGV4dENvbnRlbnQgPSBgJHtNYXRoLnJvdW5kKG92ZXJ2aWV3Vmlldy56b29tICogMTAwKX0lYDtcbiAgICAgICAgICAgICh0aGlzLiQucmVzZXRab29tQnRuISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfSkuZGlzYWJsZWQgPSAhaW1nRWxlbWVudCB8fCBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhIWRyYWdnaW5nIHx8ICEhcGFubmluZyB8fFxuICAgICAgICAgICAgICAgIG92ZXJ2aWV3Vmlldy56b29tID09PSAxICYmIG92ZXJ2aWV3Vmlldy5vZmZzZXRYID09PSAwICYmIG92ZXJ2aWV3Vmlldy5vZmZzZXRZID09PSAwO1xuICAgICAgICB9O1xuICAgICAgICBjb25zdCB1cGRhdGVFeHBvcnRCdXR0b25zID0gKCkgPT4ge1xuICAgICAgICAgICAgbGV0IHZhbGlkID0gZmFsc2U7XG4gICAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgICAgIGNvbnN0IHJlY3RzID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgICAgIHZhbGlkID0gIWFsaWdubWVudEVuYWJsZWQgfHwgcmVjdHMuZXZlcnkoKF8sIGluZGV4KSA9PiBhbmNob3JzW2luZGV4XSk7XG4gICAgICAgICAgICAgICAgaWYgKHZhbGlkICYmIGFsaWdubWVudEVuYWJsZWQpIHtcbiAgICAgICAgICAgICAgICAgICAgcmVhZEFsaWdubWVudChyZWN0cyk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSBjYXRjaCB7IHZhbGlkID0gZmFsc2U7IC8qIEludmFsaWQgc2V0dGluZ3MgYXJlIGV4cGxhaW5lZCBieSBkcmF3SW1hZ2UuICovIH1cbiAgICAgICAgICAgIGZvciAoY29uc3Qga2V5IG9mIFsnc2xpY2VCdG4nLCAncGxpc3RCdG4nXSBhcyBjb25zdCkge1xuICAgICAgICAgICAgICAgICh0aGlzLiRba2V5XSEgYXMgSFRNTEVsZW1lbnQgJiB7IGRpc2FibGVkOiBib29sZWFuIH0pLmRpc2FibGVkID0gbG9hZGluZyB8fCBleHBvcnRpbmcgfHwgISFkcmFnZ2luZyB8fCAhIXBhbm5pbmcgfHwgIWltZ0VsZW1lbnQgfHwgIXZhbGlkO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgZm9yIChjb25zdCBrZXkgb2YgWydyb3cnLCAnY29sdW1uJywgJ2Nyb3BUb3AnLCAnY3JvcEJvdHRvbScsICdjcm9wTGVmdCcsICdjcm9wUmlnaHQnLCAncG93ZXJPZlR3bycsICdlZGdlUGFkZGluZyddIGFzIGNvbnN0KSB7XG4gICAgICAgICAgICAgICAgKHRoaXMuJFtrZXldISBhcyBIVE1MSW5wdXRFbGVtZW50KS5kaXNhYmxlZCA9IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmcgfHwgISFwYW5uaW5nO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgKHRoaXMuJC5waWNrQ2VudGVyQnRuISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfSkuZGlzYWJsZWQgPSBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhIWRyYWdnaW5nIHx8ICEhcGFubmluZyB8fCAhaW1nRWxlbWVudDtcbiAgICAgICAgICAgICh0aGlzLiQucmVzZXRDZW50ZXJCdG4hIGFzIEhUTUxFbGVtZW50ICYgeyBkaXNhYmxlZDogYm9vbGVhbiB9KS5kaXNhYmxlZCA9IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmcgfHwgISFwYW5uaW5nIHx8ICFhbGlnbm1lbnRFbmFibGVkO1xuICAgICAgICAgICAgKHRoaXMuJC5yZXNldEdyaWRCdG4hIGFzIEhUTUxFbGVtZW50ICYgeyBkaXNhYmxlZDogYm9vbGVhbiB9KS5kaXNhYmxlZCA9IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmcgfHwgISFwYW5uaW5nIHx8ICFpbWdFbGVtZW50IHx8XG4gICAgICAgICAgICAgICAgKCFjdXN0b21HcmlkLmNvbHVtbnMgJiYgIWN1c3RvbUdyaWQucm93cyk7XG4gICAgICAgICAgICB1cGRhdGVPdmVydmlld0NvbnRyb2xzKCk7XG4gICAgICAgIH07XG4gICAgICAgIGNvbnN0IHJlZnJlc2hPdXRwdXRzID0gYXN5bmMgKGRpcmVjdG9yeTogc3RyaW5nKSA9PiB7XG4gICAgICAgICAgICBjb25zdCBhc3NldFBhdGggPSByZWxhdGl2ZShqb2luKEVkaXRvci5Qcm9qZWN0LnBhdGgsICdhc3NldHMnKSwgZGlyZWN0b3J5KTtcbiAgICAgICAgICAgIGlmIChpc0Fic29sdXRlKGFzc2V0UGF0aCkgfHwgYXNzZXRQYXRoID09PSAnLi4nIHx8IGFzc2V0UGF0aC5zdGFydHNXaXRoKCcuLi8nKSB8fCBhc3NldFBhdGguc3RhcnRzV2l0aCgnLi5cXFxcJykpIHtcbiAgICAgICAgICAgICAgICByZXR1cm4gZmFsc2U7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBjb25zdCB1cmwgPSBgZGI6Ly9hc3NldHMke2Fzc2V0UGF0aCA/IGAvJHthc3NldFBhdGgucmVwbGFjZSgvXFxcXC9nLCAnLycpfWAgOiAnJ31gO1xuICAgICAgICAgICAgY29uc3QgcmVmcmVzaGVkID0gYXdhaXQgRWRpdG9yLk1lc3NhZ2UucmVxdWVzdCgnYXNzZXQtZGInLCAncmVmcmVzaC1hc3NldCcsIHVybCk7XG4gICAgICAgICAgICBpZiAoIXJlZnJlc2hlZCkge1xuICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcign6LWE5rqQ5pWw5o2u5bqT5pyq5a6M5oiQ5Yi35paw44CCJyk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICByZXR1cm4gdHJ1ZTtcbiAgICAgICAgfTtcbiAgICAgICAgcGFuZWxDbG9zZUd1YXJkcy5zZXQodGhpcywgKCkgPT4ge1xuICAgICAgICAgICAgaWYgKGV4cG9ydGluZykge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cygn5q2j5Zyo5a+85Ye677yM6K+35a6M5oiQ5ZCO5YaN5YWz6Zet6Z2i5p2/44CCJyk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICByZXR1cm4gIWV4cG9ydGluZztcbiAgICAgICAgfSk7XG5cbiAgICAgICAgY29uc3QgcmVhZFNsaWNlcyA9ICgpID0+IHtcbiAgICAgICAgICAgIGNvbnN0IHJvd3MgPSBOdW1iZXIoKHRoaXMuJC5yb3chIGFzIEhUTUxJbnB1dEVsZW1lbnQpLnZhbHVlKTtcbiAgICAgICAgICAgIGNvbnN0IGNvbHVtbnMgPSBOdW1iZXIoKHRoaXMuJC5jb2x1bW4hIGFzIEhUTUxJbnB1dEVsZW1lbnQpLnZhbHVlKTtcbiAgICAgICAgICAgIGNvbnN0IGNyb3AgPSByZWFkQ3JvcCgpO1xuICAgICAgICAgICAgY29uc3Qga2V5ID0gSlNPTi5zdHJpbmdpZnkoW2ltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJvd3MsIGNvbHVtbnMsIGNyb3BdKTtcbiAgICAgICAgICAgIGNvbnN0IHNhbWVTZXR0aW5ncyA9IGtleSA9PT0gZ3JpZFNldHRpbmdzS2V5O1xuICAgICAgICAgICAgY29uc3QgcmVjdHMgPSBjb21wdXRlU2xpY2VzKGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJvd3MsIGNvbHVtbnMsIGNyb3AsIHNhbWVTZXR0aW5ncyA/IGN1c3RvbUdyaWQgOiB7fSk7XG4gICAgICAgICAgICBpZiAoIXNhbWVTZXR0aW5ncykge1xuICAgICAgICAgICAgICAgIGlmIChncmlkU2V0dGluZ3NLZXkpIHtcbiAgICAgICAgICAgICAgICAgICAgYW5jaG9yVW5kby5sZW5ndGggPSAwO1xuICAgICAgICAgICAgICAgICAgICBhbmNob3JzID0gW107XG4gICAgICAgICAgICAgICAgICAgIHNlbGVjdGVkQW5jaG9yID0gLTE7XG4gICAgICAgICAgICAgICAgICAgIHBpY2tpbmcgPSBhbGlnbm1lbnRFbmFibGVkO1xuICAgICAgICAgICAgICAgICAgICBjb250aW51b3VzUGlja2luZyA9IGZhbHNlO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBjdXN0b21HcmlkID0ge307XG4gICAgICAgICAgICAgICAgc2VsZWN0ZWRCb3VuZGFyeSA9IGhvdmVyZWRCb3VuZGFyeSA9IG51bGw7XG4gICAgICAgICAgICAgICAgZ3JpZFNldHRpbmdzS2V5ID0ga2V5O1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgcmV0dXJuIHJlY3RzO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IGltYWdlU3RhdHVzID0gKCkgPT4gYCR7dGV4dHVyZUZpbGVOYW1lfSDCtyAke2ltZ05hdGl2ZVdpZHRofSDDlyAke2ltZ05hdGl2ZUhlaWdodH0gwrcg5ouW5YWl5paw5Zu+54mH5Y+v5pu/5o2iYDtcblxuICAgICAgICBjb25zdCByZWFkQWxpZ25tZW50ID0gKHJlY3RzOiBSZW5kZXJTbGljZVtdKSA9PiB7XG4gICAgICAgICAgICBpZiAoIWFsaWdubWVudEVuYWJsZWQpIHsgcmV0dXJuIG51bGw7IH1cbiAgICAgICAgICAgIGlmICghc291cmNlUGl4ZWxzKSB7XG4gICAgICAgICAgICAgICAgdmFsaWRhdGVDYW52YXNTaXplKGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQpO1xuICAgICAgICAgICAgICAgIGNvbnN0IGFuYWx5c2lzQ2FudmFzID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnY2FudmFzJyk7XG4gICAgICAgICAgICAgICAgYW5hbHlzaXNDYW52YXMud2lkdGggPSBpbWdOYXRpdmVXaWR0aDtcbiAgICAgICAgICAgICAgICBhbmFseXNpc0NhbnZhcy5oZWlnaHQgPSBpbWdOYXRpdmVIZWlnaHQ7XG4gICAgICAgICAgICAgICAgY29uc3QgY29udGV4dCA9IGFuYWx5c2lzQ2FudmFzLmdldENvbnRleHQoJzJkJywgeyB3aWxsUmVhZEZyZXF1ZW50bHk6IHRydWUgfSk7XG4gICAgICAgICAgICAgICAgaWYgKCFjb250ZXh0KSB7IHRocm93IG5ldyBFcnJvcign5peg5rOV6K+75Y+W5Y6f5Zu+55qE6YCP5piO5YOP57Sg5L+h5oGv44CCJyk7IH1cbiAgICAgICAgICAgICAgICBjb250ZXh0LmRyYXdJbWFnZShpbWdFbGVtZW50LCAwLCAwKTtcbiAgICAgICAgICAgICAgICBzb3VyY2VQaXhlbHMgPSBjb250ZXh0LmdldEltYWdlRGF0YSgwLCAwLCBpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0KS5kYXRhO1xuICAgICAgICAgICAgICAgIGFuYWx5c2lzQ2FudmFzLndpZHRoID0gYW5hbHlzaXNDYW52YXMuaGVpZ2h0ID0gMTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGNvbnN0IGtleSA9IEpTT04uc3RyaW5naWZ5KHJlY3RzKTtcbiAgICAgICAgICAgIGlmIChjb250ZW50S2V5ICE9PSBrZXkpIHtcbiAgICAgICAgICAgICAgICBjb250ZW50Qm91bmRzID0gZmluZENvbnRlbnRCb3VuZHMoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgc291cmNlUGl4ZWxzLCByZWN0cyk7XG4gICAgICAgICAgICAgICAgY29udGVudEtleSA9IGtleTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJldHVybiBjb21wdXRlQWxpZ25tZW50KHJlY3RzLCBhbmNob3JzLCAodGhpcy4kLnBvd2VyT2ZUd28hIGFzIEhUTUxJbnB1dEVsZW1lbnQpLmNoZWNrZWQsXG4gICAgICAgICAgICAgICAgTnVtYmVyKCh0aGlzLiQuZWRnZVBhZGRpbmchIGFzIEhUTUxJbnB1dEVsZW1lbnQpLnZhbHVlKSwgY29udGVudEJvdW5kcyk7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgdXBkYXRlQWxpZ25tZW50SW5mbyA9IChyZWN0czogUmVuZGVyU2xpY2VbXSwgbGF5b3V0ID0gcmVhZEFsaWdubWVudChyZWN0cykpID0+IHtcbiAgICAgICAgICAgIGNvbnN0IGNvdW50ID0gcmVjdHMuZmlsdGVyKChfLCBpbmRleCkgPT4gYW5jaG9yc1tpbmRleF0pLmxlbmd0aDtcbiAgICAgICAgICAgIHRoaXMuJC5waWNrQ2VudGVyQnRuIS50ZXh0Q29udGVudCA9IHBpY2tpbmcgPyAn57uT5p2f54K56YCJJyA6IGFsaWdubWVudEVuYWJsZWQgPyAn6LCD5pW06YeN5ZCI54K5JyA6ICfngrnpgInph43lkIjngrknO1xuICAgICAgICAgICAgdGhpcy4kLnBpY2tDZW50ZXJCdG4hLnNldEF0dHJpYnV0ZSgnYXJpYS1wcmVzc2VkJywgU3RyaW5nKHBpY2tpbmcpKTtcbiAgICAgICAgICAgIHRoaXMuJC5wcmV2aWV3SW1nIS5zZXRBdHRyaWJ1dGUoJ2RhdGEtcGlja2luZycsIFN0cmluZyhwaWNraW5nKSk7XG4gICAgICAgICAgICBjb25zdCBuZXh0ID0gcmVjdHMuZmluZCgoXywgaW5kZXgpID0+ICFhbmNob3JzW2luZGV4XSk7XG4gICAgICAgICAgICBjb25zdCBzZWxlY3RlZCA9IHJlY3RzW3NlbGVjdGVkQW5jaG9yXTtcbiAgICAgICAgICAgIGNvbnN0IHBvaW50ID0gYW5jaG9yc1tzZWxlY3RlZEFuY2hvcl07XG4gICAgICAgICAgICBjb25zdCBzZWxlY3Rpb24gPSBzZWxlY3RlZCAmJiBwb2ludCA/IGAgwrcg56ysICR7c2VsZWN0ZWQucm93ICsgMX0g6KGM56ysICR7c2VsZWN0ZWQuY29sICsgMX0g5YiX6YCJ54K5ICgke3BvaW50Lnh9LCAke3BvaW50Lnl9Ke+8jOaWueWQkemUruWPr+W+ruiwg2AgOiAnJztcbiAgICAgICAgICAgIGNvbnN0IGNvbXBsZXRlZCA9IHBpY2tpbmcgJiYgY29udGludW91c1BpY2tpbmcgPyAn77yM5q2j5Zyo5oyB57ut6LCD5pW077yb5a6M5oiQ5ZCO54K55Ye74oCc57uT5p2f54K56YCJ4oCdJyA6ICfvvIzlj6/lr7zlh7rmiJbph43mlrDngrnpgInkv67mraMnO1xuICAgICAgICAgICAgdGhpcy4kLmFsaWdubWVudEluZm8hLnRleHRDb250ZW50ID0gbGF5b3V0XG4gICAgICAgICAgICAgICAgPyBg5bey54K5ICR7Y291bnR9IC8gJHtyZWN0cy5sZW5ndGh9IOW4pyR7bmV4dCA/IGDvvIzor7fngrnnrKwgJHtuZXh0LnJvdyArIDF9IOihjOesrCAke25leHQuY29sICsgMX0g5YiX77yb5pyq54K55a6M5LiN6IO95a+85Ye6YCA6IGNvbXBsZXRlZH0gwrcg5YaF5a65ICR7bGF5b3V0LmNvbnRlbnRXaWR0aH0gw5cgJHtsYXlvdXQuY29udGVudEhlaWdodH0gcHggwrcg5q+P5binICR7bGF5b3V0LmZyYW1lV2lkdGh9IMOXICR7bGF5b3V0LmZyYW1lSGVpZ2h0fSBweCDCtyDlrp7pmYXnlZnnmb0g5bemJHtsYXlvdXQucGFkZGluZy5sZWZ0fSDlj7Mke2xheW91dC5wYWRkaW5nLnJpZ2h0fSDkuIoke2xheW91dC5wYWRkaW5nLnRvcH0g5LiLJHtsYXlvdXQucGFkZGluZy5ib3R0b219IHB4IMK3IOmHjeWQiOeCuSAoJHtsYXlvdXQuYW5jaG9yLnh9LCAke2xheW91dC5hbmNob3IueX0pIMK3IOWbvumbhiAke2xheW91dC50ZXh0dXJlV2lkdGh9IMOXICR7bGF5b3V0LnRleHR1cmVIZWlnaHR9IHB4JHtzZWxlY3Rpb259YFxuICAgICAgICAgICAgICAgIDogJ+iuvue9ruihjOWIl+WQjueCueKAnOeCuemAiemHjeWQiOeCueKAne+8jOWcqOavj+agvOeahOebuOWQjOmDqOS9jeWQhOeCueS4gOasoeOAguaMieWPr+ingeWDj+e0oOaUtue0p+i+ueeVjO+8jOWGjea3u+WKoOi+uee8mOeVmeeZve+8m+aUueWPmOihjOWIl+aIlui+uei3neS8mua4hemZpOmAieeCueOAgic7XG4gICAgICAgICAgICB0aGlzLiQuYWxpZ25tZW50SW5mbyEuc2V0QXR0cmlidXRlKCdkYXRhLWVycm9yJywgJ2ZhbHNlJyk7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgdXBkYXRlR3JpZEluZm8gPSAocmVjdHM6IFNsaWNlUmVjdFtdKSA9PiB7XG4gICAgICAgICAgICBjb25zdCB3aWR0aHMgPSByZWN0cy5maWx0ZXIocmVjdCA9PiByZWN0LnJvdyA9PT0gMCkubWFwKHJlY3QgPT4gcmVjdC53aWR0aCk7XG4gICAgICAgICAgICBjb25zdCBoZWlnaHRzID0gcmVjdHMuZmlsdGVyKHJlY3QgPT4gcmVjdC5jb2wgPT09IDApLm1hcChyZWN0ID0+IHJlY3QuaGVpZ2h0KTtcbiAgICAgICAgICAgIGNvbnN0IHN1bW1hcml6ZSA9ICh2YWx1ZXM6IG51bWJlcltdKSA9PiB2YWx1ZXMuc2xpY2UoMCwgMTIpLmpvaW4oJyAvICcpICsgKHZhbHVlcy5sZW5ndGggPiAxMiA/ICcgLyDigKYnIDogJycpO1xuICAgICAgICAgICAgY29uc3QgYWN0aXZlID0gZHJhZ2dpbmc/LmJvdW5kYXJ5IHx8IGhvdmVyZWRCb3VuZGFyeSB8fCBzZWxlY3RlZEJvdW5kYXJ5O1xuICAgICAgICAgICAgY29uc3QgY29vcmRpbmF0ZSA9IGFjdGl2ZSA/IChhY3RpdmUuYXhpcyA9PT0gJ2NvbHVtbicgPyBncmlkTGluZXMocmVjdHMpLmNvbHVtbnMgOiBncmlkTGluZXMocmVjdHMpLnJvd3MpW2FjdGl2ZS5pbmRleF0gOiB1bmRlZmluZWQ7XG4gICAgICAgICAgICB0aGlzLiQuZ3JpZEluZm8hLnRleHRDb250ZW50ID0gYOWIl+WuvSAke3N1bW1hcml6ZSh3aWR0aHMpfSBweCDCtyDooYzpq5ggJHtzdW1tYXJpemUoaGVpZ2h0cyl9IHB4JHthY3RpdmUgJiYgY29vcmRpbmF0ZSAhPT0gdW5kZWZpbmVkXG4gICAgICAgICAgICAgICAgPyBgIMK3IOesrCAke2FjdGl2ZS5pbmRleCArIDF9IOadoSR7YWN0aXZlLmF4aXMgPT09ICdjb2x1bW4nID8gJ+erlicgOiAn5qiqJ33nur8gJHthY3RpdmUuYXhpcyA9PT0gJ2NvbHVtbicgPyAneCcgOiAneSd9PSR7Y29vcmRpbmF0ZX0gcHjvvIzmlrnlkJHplK7lvq7osIPvvIxTaGlmdCDliqDpgJ9gXG4gICAgICAgICAgICAgICAgOiAnIMK3IOaLluWKqOe6ouiJsuerlue6v+iwg+WIl+WuveOAgeaoque6v+iwg+ihjOmrmO+8m+avj+agvOiHs+WwkSAxIHB4J31gO1xuICAgICAgICAgICAgY2FudmFzLnNldEF0dHJpYnV0ZSgnZGF0YS1ncmlkLWF4aXMnLCAoZHJhZ2dpbmc/LmJvdW5kYXJ5IHx8IGhvdmVyZWRCb3VuZGFyeSk/LmF4aXMgfHwgJycpO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IGRyYXdJbWFnZSA9ICh1cGRhdGVTdGF0dXMgPSBmYWxzZSwgcmVzZXRQbGF5YmFjayA9IGZhbHNlKSA9PiB7XG4gICAgICAgICAgICBpZiAoIWltZ0VsZW1lbnQpIHtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgICAgIGNvbnN0IHJlY3RzID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgICAgIGNvbnN0IGxheW91dCA9IGNvbXB1dGVBdGxhc0xheW91dChpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByZWN0cyk7XG4gICAgICAgICAgICAgICAgY29uc3QgYWxpZ25tZW50ID0gcmVhZEFsaWdubWVudChyZWN0cyk7XG4gICAgICAgICAgICAgICAgY29uc3QgZnJhbWVzID0gYWxpZ25tZW50Py5mcmFtZXMgfHwgcmVjdHM7XG4gICAgICAgICAgICAgICAgZHJhd092ZXJ2aWV3KGNhbnZhcywgdGhpcy4kLnByZXZpZXdJbWchLCBpbWdFbGVtZW50LCByZWN0cywgbGF5b3V0LCBhbGlnbm1lbnRFbmFibGVkID8gYW5jaG9ycyA6IFtdLCBwaWNraW5nLFxuICAgICAgICAgICAgICAgICAgICBkcmFnZ2luZz8uYm91bmRhcnkgfHwgaG92ZXJlZEJvdW5kYXJ5IHx8IHNlbGVjdGVkQm91bmRhcnksIG92ZXJ2aWV3Vmlldyk7XG4gICAgICAgICAgICAgICAgdXBkYXRlR3JpZEluZm8ocmVjdHMpO1xuICAgICAgICAgICAgICAgIGNvbnN0IG9wYWNpdHkgPSBOdW1iZXIoKHRoaXMuJC5vdmVybGFwT3BhY2l0eSEgYXMgSFRNTElucHV0RWxlbWVudCkudmFsdWUpO1xuICAgICAgICAgICAgICAgIHRoaXMuJC5vcGFjaXR5VmFsdWUhLnRleHRDb250ZW50ID0gYCR7TWF0aC5yb3VuZChvcGFjaXR5ICogMTAwKX0lYDtcbiAgICAgICAgICAgICAgICB0aGlzLiQub3ZlcmxhcEluZm8hLnRleHRDb250ZW50ID0gZHJhd092ZXJsYXAob3ZlcmxhcENhbnZhcywgdGhpcy4kLm92ZXJsYXBBcmVhISwgaW1nRWxlbWVudCwgZnJhbWVzLCBvcGFjaXR5KTtcbiAgICAgICAgICAgICAgICBwbGF5YmFja1JlY3RzID0gb3JkZXJTbGljZXMoZnJhbWVzLFxuICAgICAgICAgICAgICAgICAgICAodGhpcy4kLnBsYXliYWNrT3JkZXIhIGFzIEhUTUxTZWxlY3RFbGVtZW50KS52YWx1ZSA9PT0gJ2NvbHVtbicgPyAnY29sdW1uJyA6ICdyb3cnKTtcbiAgICAgICAgICAgICAgICBpZiAocmVzZXRQbGF5YmFjaykge1xuICAgICAgICAgICAgICAgICAgICBwbGF5ZXIuc2V0RnJhbWVzKHBsYXliYWNrUmVjdHMubGVuZ3RoKTtcbiAgICAgICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgICAgICByZW5kZXJQbGF5YmFjaygpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICB1cGRhdGVBbGlnbm1lbnRJbmZvKHJlY3RzLCBhbGlnbm1lbnQpO1xuICAgICAgICAgICAgICAgIHVwZGF0ZUV4cG9ydEJ1dHRvbnMoKTtcbiAgICAgICAgICAgICAgICBpZiAodXBkYXRlU3RhdHVzKSB7XG4gICAgICAgICAgICAgICAgICAgIHNldFN0YXR1cyhgJHtpbWFnZVN0YXR1cygpfSR7bGF5b3V0LmV4cGFuZGVkID8gYCDCtyDmianovrnlupXlm74gJHtsYXlvdXQud2lkdGh9IMOXICR7bGF5b3V0LmhlaWdodH1gIDogJyd9YCk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgICAgICAgICAgICBjb25zdCBtZXNzYWdlID0gZXJyb3IgaW5zdGFuY2VvZiBFcnJvciA/IGVycm9yLm1lc3NhZ2UgOiBTdHJpbmcoZXJyb3IpO1xuICAgICAgICAgICAgICAgIGRyYXdPdmVydmlldyhjYW52YXMsIHRoaXMuJC5wcmV2aWV3SW1nISwgaW1nRWxlbWVudCwgW10sIGNvbXB1dGVBdGxhc0xheW91dChpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCBbXSksXG4gICAgICAgICAgICAgICAgICAgIFtdLCBmYWxzZSwgbnVsbCwgb3ZlcnZpZXdWaWV3KTtcbiAgICAgICAgICAgICAgICBkcmF3T3ZlcmxhcChvdmVybGFwQ2FudmFzLCB0aGlzLiQub3ZlcmxhcEFyZWEhLCBpbWdFbGVtZW50LCBbXSwgMC4zNSk7XG4gICAgICAgICAgICAgICAgdGhpcy4kLm92ZXJsYXBJbmZvIS50ZXh0Q29udGVudCA9IG1lc3NhZ2U7XG4gICAgICAgICAgICAgICAgcGxheWJhY2tSZWN0cyA9IFtdO1xuICAgICAgICAgICAgICAgIHBsYXllci5zZXRGcmFtZXMoMCk7XG4gICAgICAgICAgICAgICAgdGhpcy4kLnBsYXliYWNrSW5mbyEudGV4dENvbnRlbnQgPSBtZXNzYWdlO1xuICAgICAgICAgICAgICAgIHRoaXMuJC5hbGlnbm1lbnRJbmZvIS50ZXh0Q29udGVudCA9IG1lc3NhZ2U7XG4gICAgICAgICAgICAgICAgdGhpcy4kLmFsaWdubWVudEluZm8hLnNldEF0dHJpYnV0ZSgnZGF0YS1lcnJvcicsICd0cnVlJyk7XG4gICAgICAgICAgICAgICAgZm9yIChjb25zdCBrZXkgb2YgWydzbGljZUJ0bicsICdwbGlzdEJ0biddIGFzIGNvbnN0KSB7XG4gICAgICAgICAgICAgICAgICAgICh0aGlzLiRba2V5XSEgYXMgSFRNTEVsZW1lbnQgJiB7IGRpc2FibGVkOiBib29sZWFuIH0pLmRpc2FibGVkID0gdHJ1ZTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKG1lc3NhZ2UsIHRydWUpO1xuICAgICAgICAgICAgfVxuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IHVuZG9BbmNob3JFZGl0ID0gKCkgPT4ge1xuICAgICAgICAgICAgLy8gVmFsaWRhdGUgdGhlIGN1cnJlbnQgZ3JpZCBmaXJzdDsgcmVhZFNsaWNlcyBjbGVhcnMgaGlzdG9yeSB3aGVuIGl0cyBnZW9tZXRyeSBjaGFuZ2VzLlxuICAgICAgICAgICAgdHJ5IHsgcmVhZFNsaWNlcygpOyB9IGNhdGNoIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBwcmV2aW91cyA9IGFuY2hvclVuZG8ucG9wKCk7XG4gICAgICAgICAgICBpZiAoIXByZXZpb3VzKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgYW5jaG9ycyA9IHByZXZpb3VzLmFuY2hvcnM7XG4gICAgICAgICAgICBhbGlnbm1lbnRFbmFibGVkID0gcHJldmlvdXMuYWxpZ25tZW50RW5hYmxlZDtcbiAgICAgICAgICAgIHBpY2tpbmcgPSBwcmV2aW91cy5waWNraW5nO1xuICAgICAgICAgICAgY29udGludW91c1BpY2tpbmcgPSBwcmV2aW91cy5jb250aW51b3VzUGlja2luZztcbiAgICAgICAgICAgIHNlbGVjdGVkQW5jaG9yID0gcHJldmlvdXMuc2VsZWN0ZWRBbmNob3I7XG4gICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgIGNhbnZhcy5mb2N1cygpO1xuICAgICAgICAgICAgZHJhd0ltYWdlKGZhbHNlLCB0cnVlKTtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCByZWRyYXdHcmlkID0gKCkgPT4ge1xuICAgICAgICAgICAgaWYgKCFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgbGV0IHJlY3RzOiBTbGljZVJlY3RbXTtcbiAgICAgICAgICAgIHRyeSB7IHJlY3RzID0gcmVhZFNsaWNlcygpOyB9IGNhdGNoIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBkcmF3T3ZlcnZpZXcoY2FudmFzLCB0aGlzLiQucHJldmlld0ltZyEsIGltZ0VsZW1lbnQsIHJlY3RzLFxuICAgICAgICAgICAgICAgIGNvbXB1dGVBdGxhc0xheW91dChpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByZWN0cyksIGFsaWdubWVudEVuYWJsZWQgPyBhbmNob3JzIDogW10sIHBpY2tpbmcsXG4gICAgICAgICAgICAgICAgZHJhZ2dpbmc/LmJvdW5kYXJ5IHx8IGhvdmVyZWRCb3VuZGFyeSB8fCBzZWxlY3RlZEJvdW5kYXJ5LCBvdmVydmlld1ZpZXcpO1xuICAgICAgICAgICAgdXBkYXRlR3JpZEluZm8ocmVjdHMpO1xuICAgICAgICAgICAgdXBkYXRlT3ZlcnZpZXdDb250cm9scygpO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IGdyaWRQb2ludGVyID0gKGV2ZW50OiB7IGNsaWVudFg6IG51bWJlcjsgY2xpZW50WTogbnVtYmVyIH0sIHJlY3RzOiBTbGljZVJlY3RbXSkgPT4ge1xuICAgICAgICAgICAgY29uc3QgYm91bmRzID0gY2FudmFzLmdldEJvdW5kaW5nQ2xpZW50UmVjdCgpO1xuICAgICAgICAgICAgaWYgKCFib3VuZHMud2lkdGggfHwgIWJvdW5kcy5oZWlnaHQpIHsgcmV0dXJuIG51bGw7IH1cbiAgICAgICAgICAgIGNvbnN0IGxheW91dCA9IGNvbXB1dGVBdGxhc0xheW91dChpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByZWN0cyk7XG4gICAgICAgICAgICBjb25zdCBwb2ludCA9IG92ZXJ2aWV3U291cmNlUG9pbnQoY2FudmFzLndpZHRoLCBjYW52YXMuaGVpZ2h0LCBsYXlvdXQsXG4gICAgICAgICAgICAgICAgKGV2ZW50LmNsaWVudFggLSBib3VuZHMubGVmdCkgKiBjYW52YXMud2lkdGggLyBib3VuZHMud2lkdGgsXG4gICAgICAgICAgICAgICAgKGV2ZW50LmNsaWVudFkgLSBib3VuZHMudG9wKSAqIGNhbnZhcy5oZWlnaHQgLyBib3VuZHMuaGVpZ2h0LCBvdmVydmlld1ZpZXcpO1xuICAgICAgICAgICAgY29uc3Qgc2NhbGUgPSBvdmVydmlld1RyYW5zZm9ybShjYW52YXMud2lkdGgsIGNhbnZhcy5oZWlnaHQsIGxheW91dCwgb3ZlcnZpZXdWaWV3KS5zY2FsZTtcbiAgICAgICAgICAgIGNvbnN0IGhpdCA9IGhpdEdyaWRCb3VuZGFyeShyZWN0cywgcG9pbnQueCwgcG9pbnQueSxcbiAgICAgICAgICAgICAgICA2ICogY2FudmFzLndpZHRoIC8gYm91bmRzLndpZHRoIC8gc2NhbGUsIDYgKiBjYW52YXMuaGVpZ2h0IC8gYm91bmRzLmhlaWdodCAvIHNjYWxlKTtcbiAgICAgICAgICAgIHJldHVybiB7IHBvaW50LCBoaXQgfTtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCByZXNldE92ZXJ2aWV3ID0gKCkgPT4ge1xuICAgICAgICAgICAgaWYgKCFpbWdFbGVtZW50IHx8IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8IHBhbm5pbmcpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBvdmVydmlld1ZpZXcgPSB7IHpvb206IDEsIG9mZnNldFg6IDAsIG9mZnNldFk6IDAgfTtcbiAgICAgICAgICAgIGhvdmVyZWRCb3VuZGFyeSA9IG51bGw7XG4gICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgIH07XG4gICAgICAgIHRoaXMuJC5yZXNldFpvb21CdG4hLm9uY2xpY2sgPSByZXNldE92ZXJ2aWV3O1xuICAgICAgICB0aGlzLiQucHJldmlld0ltZyEuYWRkRXZlbnRMaXN0ZW5lcignd2hlZWwnLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAoIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgZXZlbnQuc3RvcFByb3BhZ2F0aW9uKCk7XG4gICAgICAgICAgICBpZiAobG9hZGluZyB8fCBleHBvcnRpbmcgfHwgZHJhZ2dpbmcgfHwgcGFubmluZyB8fCAhZXZlbnQuZGVsdGFZKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgbGV0IHJlY3RzOiBTbGljZVJlY3RbXTtcbiAgICAgICAgICAgIHRyeSB7IHJlY3RzID0gcmVhZFNsaWNlcygpOyB9IGNhdGNoIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBib3VuZHMgPSBjYW52YXMuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XG4gICAgICAgICAgICBpZiAoIWJvdW5kcy53aWR0aCB8fCAhYm91bmRzLmhlaWdodCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IGxheW91dCA9IGNvbXB1dGVBdGxhc0xheW91dChpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByZWN0cyk7XG4gICAgICAgICAgICBjb25zdCBkZWx0YSA9IGV2ZW50LmRlbHRhWSAqIChldmVudC5kZWx0YU1vZGUgPT09IDEgPyAxNiA6IGV2ZW50LmRlbHRhTW9kZSA9PT0gMiA/IGNhbnZhcy5oZWlnaHQgOiAxKTtcbiAgICAgICAgICAgIG92ZXJ2aWV3VmlldyA9IHpvb21PdmVydmlld0F0KGNhbnZhcy53aWR0aCwgY2FudmFzLmhlaWdodCwgbGF5b3V0LCBvdmVydmlld1ZpZXcsXG4gICAgICAgICAgICAgICAgTWF0aC5leHAoTWF0aC5tYXgoLTEsIE1hdGgubWluKDEsIC1kZWx0YSAqIDAuMDAyKSkpLFxuICAgICAgICAgICAgICAgIChldmVudC5jbGllbnRYIC0gYm91bmRzLmxlZnQpICogY2FudmFzLndpZHRoIC8gYm91bmRzLndpZHRoLFxuICAgICAgICAgICAgICAgIChldmVudC5jbGllbnRZIC0gYm91bmRzLnRvcCkgKiBjYW52YXMuaGVpZ2h0IC8gYm91bmRzLmhlaWdodCk7XG4gICAgICAgICAgICBob3ZlcmVkQm91bmRhcnkgPSBncmlkUG9pbnRlcihldmVudCwgcmVjdHMpPy5oaXQgfHwgbnVsbDtcbiAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgfSwgeyBwYXNzaXZlOiBmYWxzZSB9KTtcblxuICAgICAgICBjb25zdCB1cGRhdGVPdmVydmlld1BhbiA9IChldmVudDogeyBjbGllbnRYOiBudW1iZXI7IGNsaWVudFk6IG51bWJlciB9KSA9PiB7XG4gICAgICAgICAgICBpZiAoIXBhbm5pbmcpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBib3VuZHMgPSBjYW52YXMuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XG4gICAgICAgICAgICBvdmVydmlld1ZpZXcgPSBwYW5PdmVydmlld0J5KGJvdW5kcy53aWR0aCwgYm91bmRzLmhlaWdodCwgcGFubmluZy52aWV3LFxuICAgICAgICAgICAgICAgIGV2ZW50LmNsaWVudFggLSBwYW5uaW5nLnN0YXJ0WCwgZXZlbnQuY2xpZW50WSAtIHBhbm5pbmcuc3RhcnRZKTtcbiAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgfTtcbiAgICAgICAgY29uc3QgZmluaXNoT3ZlcnZpZXdQYW4gPSAoY2FuY2VsID0gZmFsc2UpID0+IHtcbiAgICAgICAgICAgIGlmICghcGFubmluZykgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IHBhbiA9IHBhbm5pbmc7XG4gICAgICAgICAgICBwYW5uaW5nID0gbnVsbDtcbiAgICAgICAgICAgIGlmIChjYW5jZWwpIHsgb3ZlcnZpZXdWaWV3ID0gcGFuLnZpZXc7IH1cbiAgICAgICAgICAgIGNhbnZhcy5zZXRBdHRyaWJ1dGUoJ2RhdGEtcGFubmluZycsICdmYWxzZScpO1xuICAgICAgICAgICAgaWYgKGNhbnZhcy5oYXNQb2ludGVyQ2FwdHVyZShwYW4ucG9pbnRlcklkKSkgeyBjYW52YXMucmVsZWFzZVBvaW50ZXJDYXB0dXJlKHBhbi5wb2ludGVySWQpOyB9XG4gICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgICAgICB1cGRhdGVFeHBvcnRCdXR0b25zKCk7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgYXBwbHlCb3VuZGFyeSA9IChib3VuZGFyeTogR3JpZEJvdW5kYXJ5LCBwb3NpdGlvbjogbnVtYmVyKSA9PiB7XG4gICAgICAgICAgICBjb25zdCBwcmV2aW91cyA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgIGNvbnN0IG5leHRMaW5lcyA9IG1vdmVHcmlkQm91bmRhcnkocHJldmlvdXMsIGJvdW5kYXJ5LCBwb3NpdGlvbik7XG4gICAgICAgICAgICBpZiAoSlNPTi5zdHJpbmdpZnkobmV4dExpbmVzKSA9PT0gSlNPTi5zdHJpbmdpZnkoZ3JpZExpbmVzKHByZXZpb3VzKSkpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBpZiAoIWRyYWdnaW5nKSB7IGFuY2hvclVuZG8ubGVuZ3RoID0gMDsgfVxuICAgICAgICAgICAgY3VzdG9tR3JpZCA9IG5leHRMaW5lcztcbiAgICAgICAgICAgIGNvbnN0IG5leHQgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICBhbmNob3JzID0gcmViYXNlU2xpY2VQb2ludHMoZHJhZ2dpbmc/LnJlY3RzIHx8IHByZXZpb3VzLCBuZXh0LCBkcmFnZ2luZz8uYW5jaG9ycyB8fCBhbmNob3JzKTtcbiAgICAgICAgICAgIGlmIChzZWxlY3RlZEFuY2hvciA+PSAwICYmICFhbmNob3JzW3NlbGVjdGVkQW5jaG9yXSkgeyBzZWxlY3RlZEFuY2hvciA9IC0xOyB9XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgZmluaXNoQm91bmRhcnlEcmFnID0gKGNhbmNlbCA9IGZhbHNlKSA9PiB7XG4gICAgICAgICAgICBpZiAoIWRyYWdnaW5nKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgZHJhZyA9IGRyYWdnaW5nO1xuICAgICAgICAgICAgZHJhZ2dpbmcgPSBudWxsO1xuICAgICAgICAgICAgaWYgKGdyaWREcmF3SGFuZGxlICE9PSBudWxsKSB7IGNhbmNlbEFuaW1hdGlvbkZyYW1lKGdyaWREcmF3SGFuZGxlKTsgZ3JpZERyYXdIYW5kbGUgPSBudWxsOyB9XG4gICAgICAgICAgICBpZiAoY2FuY2VsKSB7XG4gICAgICAgICAgICAgICAgY3VzdG9tR3JpZCA9IGRyYWcubGluZXM7XG4gICAgICAgICAgICAgICAgYW5jaG9ycyA9IGRyYWcuYW5jaG9ycztcbiAgICAgICAgICAgICAgICBwaWNraW5nID0gZHJhZy5waWNraW5nO1xuICAgICAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICAgICAgICBjb25zdCByZWN0cyA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgICAgICBpZiAoSlNPTi5zdHJpbmdpZnkoZ3JpZExpbmVzKHJlY3RzKSkgIT09IEpTT04uc3RyaW5naWZ5KGdyaWRMaW5lcyhkcmFnLnJlY3RzKSkpIHsgYW5jaG9yVW5kby5sZW5ndGggPSAwOyB9XG4gICAgICAgICAgICAgICAgaWYgKGFsaWdubWVudEVuYWJsZWQgJiYgcmVjdHMuc29tZSgoXywgaW5kZXgpID0+ICFhbmNob3JzW2luZGV4XSkpIHsgcGlja2luZyA9IHRydWU7IH1cbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChjYW52YXMuaGFzUG9pbnRlckNhcHR1cmUoZHJhZy5wb2ludGVySWQpKSB7IGNhbnZhcy5yZWxlYXNlUG9pbnRlckNhcHR1cmUoZHJhZy5wb2ludGVySWQpOyB9XG4gICAgICAgICAgICBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpO1xuICAgICAgICB9O1xuXG4gICAgICAgIHRoaXMuJC5yZXNldEdyaWRCdG4hLm9uY2xpY2sgPSAoKSA9PiB7XG4gICAgICAgICAgICBpZiAobG9hZGluZyB8fCBleHBvcnRpbmcgfHwgZHJhZ2dpbmcgfHwgcGFubmluZyB8fCAhaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IHByZXZpb3VzID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgY3VzdG9tR3JpZCA9IHt9O1xuICAgICAgICAgICAgY29uc3QgbmV4dCA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgIGlmIChKU09OLnN0cmluZ2lmeShncmlkTGluZXMocHJldmlvdXMpKSAhPT0gSlNPTi5zdHJpbmdpZnkoZ3JpZExpbmVzKG5leHQpKSkgeyBhbmNob3JVbmRvLmxlbmd0aCA9IDA7IH1cbiAgICAgICAgICAgIGFuY2hvcnMgPSByZWJhc2VTbGljZVBvaW50cyhwcmV2aW91cywgbmV4dCwgYW5jaG9ycyk7XG4gICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgIGlmIChhbGlnbm1lbnRFbmFibGVkICYmIG5leHQuc29tZSgoXywgaW5kZXgpID0+ICFhbmNob3JzW2luZGV4XSkpIHsgcGlja2luZyA9IHRydWU7IH1cbiAgICAgICAgICAgIGRyYXdJbWFnZSh0cnVlLCB0cnVlKTtcbiAgICAgICAgfTtcblxuICAgICAgICBjYW52YXMuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcmRvd24nLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAoZXZlbnQuYnV0dG9uID09PSAxKSB7XG4gICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBldmVudC5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBpZiAobG9hZGluZyB8fCBleHBvcnRpbmcgfHwgZHJhZ2dpbmcgfHwgcGFubmluZyB8fCAhaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgICAgICBwYW5uaW5nID0geyBwb2ludGVySWQ6IGV2ZW50LnBvaW50ZXJJZCwgc3RhcnRYOiBldmVudC5jbGllbnRYLCBzdGFydFk6IGV2ZW50LmNsaWVudFksIHZpZXc6IHsgLi4ub3ZlcnZpZXdWaWV3IH0gfTtcbiAgICAgICAgICAgICAgICBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgICAgIGNhbnZhcy5zZXRBdHRyaWJ1dGUoJ2RhdGEtcGFubmluZycsICd0cnVlJyk7XG4gICAgICAgICAgICAgICAgY2FudmFzLnNldFBvaW50ZXJDYXB0dXJlKGV2ZW50LnBvaW50ZXJJZCk7XG4gICAgICAgICAgICAgICAgY2FudmFzLmZvY3VzKCk7XG4gICAgICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICAgICAgICAgIHVwZGF0ZUV4cG9ydEJ1dHRvbnMoKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAoZXZlbnQuYnV0dG9uICE9PSAwIHx8IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8IHBhbm5pbmcgfHwgIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBsZXQgcmVjdHM6IFNsaWNlUmVjdFtdO1xuICAgICAgICAgICAgdHJ5IHsgcmVjdHMgPSByZWFkU2xpY2VzKCk7IH0gY2F0Y2ggeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IGxvY2F0aW9uID0gZ3JpZFBvaW50ZXIoZXZlbnQsIHJlY3RzKTtcbiAgICAgICAgICAgIHN1cHByZXNzR3JpZENsaWNrID0gZmFsc2U7XG4gICAgICAgICAgICBpZiAoIWxvY2F0aW9uPy5oaXQpIHtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgIGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgc2VsZWN0ZWRCb3VuZGFyeSA9IGhvdmVyZWRCb3VuZGFyeSA9IGxvY2F0aW9uLmhpdDtcbiAgICAgICAgICAgIHNlbGVjdGVkQW5jaG9yID0gLTE7XG4gICAgICAgICAgICBzdXBwcmVzc0dyaWRDbGljayA9IHRydWU7XG4gICAgICAgICAgICBkcmFnZ2luZyA9IHtcbiAgICAgICAgICAgICAgICBib3VuZGFyeTogbG9jYXRpb24uaGl0LCBwb2ludGVySWQ6IGV2ZW50LnBvaW50ZXJJZCwgcmVjdHMsXG4gICAgICAgICAgICAgICAgYW5jaG9yczogYW5jaG9ycy5tYXAocG9pbnQgPT4gcG9pbnQgPyB7IC4uLnBvaW50IH0gOiB1bmRlZmluZWQpLFxuICAgICAgICAgICAgICAgIGxpbmVzOiBjdXN0b21HcmlkLCBwaWNraW5nLFxuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIGNhbnZhcy5zZXRQb2ludGVyQ2FwdHVyZShldmVudC5wb2ludGVySWQpO1xuICAgICAgICAgICAgY2FudmFzLmZvY3VzKCk7XG4gICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgICAgICB1cGRhdGVFeHBvcnRCdXR0b25zKCk7XG4gICAgICAgIH0pO1xuICAgICAgICBjYW52YXMuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcm1vdmUnLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAobG9hZGluZyB8fCBleHBvcnRpbmcgfHwgIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBpZiAocGFubmluZykge1xuICAgICAgICAgICAgICAgIGlmIChwYW5uaW5nLnBvaW50ZXJJZCAhPT0gZXZlbnQucG9pbnRlcklkKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgaWYgKCEoZXZlbnQuYnV0dG9ucyAmIDQpKSB7IGZpbmlzaE92ZXJ2aWV3UGFuKCk7IHJldHVybjsgfVxuICAgICAgICAgICAgICAgIHVwZGF0ZU92ZXJ2aWV3UGFuKGV2ZW50KTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBsZXQgcmVjdHM6IFNsaWNlUmVjdFtdO1xuICAgICAgICAgICAgdHJ5IHsgcmVjdHMgPSByZWFkU2xpY2VzKCk7IH0gY2F0Y2ggeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IGxvY2F0aW9uID0gZ3JpZFBvaW50ZXIoZXZlbnQsIHJlY3RzKTtcbiAgICAgICAgICAgIGlmICghbG9jYXRpb24pIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBpZiAoZHJhZ2dpbmcgJiYgZHJhZ2dpbmcucG9pbnRlcklkID09PSBldmVudC5wb2ludGVySWQpIHtcbiAgICAgICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgICAgIGFwcGx5Qm91bmRhcnkoZHJhZ2dpbmcuYm91bmRhcnksIGRyYWdnaW5nLmJvdW5kYXJ5LmF4aXMgPT09ICdjb2x1bW4nID8gbG9jYXRpb24ucG9pbnQueCA6IGxvY2F0aW9uLnBvaW50LnkpO1xuICAgICAgICAgICAgICAgIGlmIChncmlkRHJhd0hhbmRsZSA9PT0gbnVsbCkge1xuICAgICAgICAgICAgICAgICAgICBncmlkRHJhd0hhbmRsZSA9IHJlcXVlc3RBbmltYXRpb25GcmFtZSgoKSA9PiB7IGdyaWREcmF3SGFuZGxlID0gbnVsbDsgZHJhd0ltYWdlKGZhbHNlLCB0cnVlKTsgfSk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSBlbHNlIGlmIChKU09OLnN0cmluZ2lmeShob3ZlcmVkQm91bmRhcnkpICE9PSBKU09OLnN0cmluZ2lmeShsb2NhdGlvbi5oaXQpKSB7XG4gICAgICAgICAgICAgICAgaG92ZXJlZEJvdW5kYXJ5ID0gbG9jYXRpb24uaGl0O1xuICAgICAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgfSk7XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVydXAnLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAocGFubmluZz8ucG9pbnRlcklkID09PSBldmVudC5wb2ludGVySWQpIHtcbiAgICAgICAgICAgICAgICB1cGRhdGVPdmVydmlld1BhbihldmVudCk7XG4gICAgICAgICAgICAgICAgZmluaXNoT3ZlcnZpZXdQYW4oKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAoIWRyYWdnaW5nIHx8IGRyYWdnaW5nLnBvaW50ZXJJZCAhPT0gZXZlbnQucG9pbnRlcklkKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgbG9jYXRpb24gPSBncmlkUG9pbnRlcihldmVudCwgcmVhZFNsaWNlcygpKTtcbiAgICAgICAgICAgIGlmIChsb2NhdGlvbikgeyBhcHBseUJvdW5kYXJ5KGRyYWdnaW5nLmJvdW5kYXJ5LCBkcmFnZ2luZy5ib3VuZGFyeS5heGlzID09PSAnY29sdW1uJyA/IGxvY2F0aW9uLnBvaW50LnggOiBsb2NhdGlvbi5wb2ludC55KTsgfVxuICAgICAgICAgICAgZmluaXNoQm91bmRhcnlEcmFnKCk7XG4gICAgICAgIH0pO1xuICAgICAgICBjYW52YXMuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcmNhbmNlbCcsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChwYW5uaW5nPy5wb2ludGVySWQgPT09IGV2ZW50LnBvaW50ZXJJZCkgeyBmaW5pc2hPdmVydmlld1Bhbih0cnVlKTsgfVxuICAgICAgICAgICAgaWYgKGRyYWdnaW5nPy5wb2ludGVySWQgPT09IGV2ZW50LnBvaW50ZXJJZCkgeyBmaW5pc2hCb3VuZGFyeURyYWcodHJ1ZSk7IH1cbiAgICAgICAgfSk7XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdsb3N0cG9pbnRlcmNhcHR1cmUnLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAocGFubmluZz8ucG9pbnRlcklkID09PSBldmVudC5wb2ludGVySWQpIHsgZmluaXNoT3ZlcnZpZXdQYW4oKTsgfVxuICAgICAgICAgICAgaWYgKGRyYWdnaW5nPy5wb2ludGVySWQgPT09IGV2ZW50LnBvaW50ZXJJZCkgeyBmaW5pc2hCb3VuZGFyeURyYWcoKTsgfVxuICAgICAgICB9KTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ2F1eGNsaWNrJywgZXZlbnQgPT4ge1xuICAgICAgICAgICAgaWYgKGV2ZW50LmJ1dHRvbiA9PT0gMSkgeyBldmVudC5wcmV2ZW50RGVmYXVsdCgpOyBldmVudC5zdG9wUHJvcGFnYXRpb24oKTsgfVxuICAgICAgICB9KTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJsZWF2ZScsICgpID0+IHtcbiAgICAgICAgICAgIGlmICghZHJhZ2dpbmcgJiYgIXBhbm5pbmcgJiYgaG92ZXJlZEJvdW5kYXJ5KSB7IGhvdmVyZWRCb3VuZGFyeSA9IG51bGw7IHJlZHJhd0dyaWQoKTsgfVxuICAgICAgICB9KTtcblxuICAgICAgICBjb25zdCBleHBvcnRDb250ZXh0ID0gKHdpZHRoOiBudW1iZXIsIGhlaWdodDogbnVtYmVyKSA9PiB7XG4gICAgICAgICAgICB2YWxpZGF0ZUNhbnZhc1NpemUod2lkdGgsIGhlaWdodCk7XG4gICAgICAgICAgICBleHBvcnRDYW52YXMud2lkdGggPSB3aWR0aDtcbiAgICAgICAgICAgIGV4cG9ydENhbnZhcy5oZWlnaHQgPSBoZWlnaHQ7XG4gICAgICAgICAgICBjb25zdCBjb250ZXh0ID0gZXhwb3J0Q2FudmFzLmdldENvbnRleHQoJzJkJyk7XG4gICAgICAgICAgICBpZiAoIWNvbnRleHQgfHwgZXhwb3J0Q2FudmFzLndpZHRoICE9PSB3aWR0aCB8fCBleHBvcnRDYW52YXMuaGVpZ2h0ICE9PSBoZWlnaHQpIHtcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+aXoOazleWIm+W7uuWvvOWHuueUu+W4g++8jOivt+WHj+Wwj+aJqei+ueWwuuWvuOOAgicpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgY29udGV4dC5jbGVhclJlY3QoMCwgMCwgd2lkdGgsIGhlaWdodCk7XG4gICAgICAgICAgICBjb250ZXh0LmltYWdlU21vb3RoaW5nRW5hYmxlZCA9IGZhbHNlO1xuICAgICAgICAgICAgcmV0dXJuIGNvbnRleHQ7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgcG5nQnVmZmVyID0gKCkgPT4ge1xuICAgICAgICAgICAgY29uc3QgZGF0YSA9IGV4cG9ydENhbnZhcy50b0RhdGFVUkwoJ2ltYWdlL3BuZycpO1xuICAgICAgICAgICAgaWYgKCFkYXRhLnN0YXJ0c1dpdGgoJ2RhdGE6aW1hZ2UvcG5nO2Jhc2U2NCwnKSkge1xuICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcignUE5HIOe8lueggeWksei0pe+8jOivt+WHj+Wwj+aJqei+ueWwuuWvuOOAgicpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgcmV0dXJuIEJ1ZmZlci5mcm9tKGRhdGEuc3BsaXQoJywnKVsxXSwgJ2Jhc2U2NCcpO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IGRlY29kZUltYWdlID0gKHNvdXJjZTogc3RyaW5nKSA9PiBuZXcgUHJvbWlzZTxIVE1MSW1hZ2VFbGVtZW50PigocmVzb2x2ZSwgcmVqZWN0KSA9PiB7XG4gICAgICAgICAgICBjb25zdCBpbWFnZSA9IG5ldyBJbWFnZSgpO1xuICAgICAgICAgICAgaW1hZ2Uub25sb2FkID0gKCkgPT4gcmVzb2x2ZShpbWFnZSk7XG4gICAgICAgICAgICBpbWFnZS5vbmVycm9yID0gKCkgPT4gcmVqZWN0KG5ldyBFcnJvcign5Zu+54mH6Kej56CB5aSx6LSl77yM6K+356Gu6K6k5paH5Lu25rKh5pyJ5o2f5Z2P44CCJykpO1xuICAgICAgICAgICAgaW1hZ2Uuc3JjID0gc291cmNlO1xuICAgICAgICB9KTtcblxuICAgICAgICB0aGlzLiQucGlja0NlbnRlckJ0biEub25jbGljayA9ICgpID0+IHtcbiAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZyB8fCBwYW5uaW5nIHx8ICFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgYmVnaW5QaWNraW5nID0gIXBpY2tpbmc7XG4gICAgICAgICAgICBjb250aW51b3VzUGlja2luZyA9IGZhbHNlO1xuICAgICAgICAgICAgaWYgKGJlZ2luUGlja2luZykge1xuICAgICAgICAgICAgICAgIHRyeSB7IGNvbnRpbnVvdXNQaWNraW5nID0gcmVhZFNsaWNlcygpLmV2ZXJ5KChfLCBpbmRleCkgPT4gYW5jaG9yc1tpbmRleF0pOyB9XG4gICAgICAgICAgICAgICAgY2F0Y2ggeyAvKiBkcmF3SW1hZ2Uga2VlcHMgZ3JpZCB2YWxpZGF0aW9uIHZpc2libGUuICovIH1cbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGFsaWdubWVudEVuYWJsZWQgPSB0cnVlO1xuICAgICAgICAgICAgcGlja2luZyA9IGJlZ2luUGlja2luZztcbiAgICAgICAgICAgIGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSk7XG4gICAgICAgICAgICBjYW52YXMuZm9jdXMoKTtcbiAgICAgICAgfTtcbiAgICAgICAgdGhpcy4kLnJlc2V0Q2VudGVyQnRuIS5vbmNsaWNrID0gKCkgPT4ge1xuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8IHBhbm5pbmcpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBpZiAoYW5jaG9ycy5zb21lKHBvaW50ID0+IHBvaW50KSkgeyByZW1lbWJlckFuY2hvckVkaXQoKTsgfVxuICAgICAgICAgICAgYWxpZ25tZW50RW5hYmxlZCA9IGZhbHNlO1xuICAgICAgICAgICAgcGlja2luZyA9IGZhbHNlO1xuICAgICAgICAgICAgY29udGludW91c1BpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgIGFuY2hvcnMgPSBbXTtcbiAgICAgICAgICAgIHNlbGVjdGVkQW5jaG9yID0gLTE7XG4gICAgICAgICAgICBkcmF3SW1hZ2UodHJ1ZSwgdHJ1ZSk7XG4gICAgICAgICAgICBjYW52YXMuZm9jdXMoKTtcbiAgICAgICAgfTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgZXZlbnQgPT4ge1xuICAgICAgICAgICAgaWYgKGV2ZW50LmJ1dHRvbiAhPT0gMCB8fCBwYW5uaW5nKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgaWYgKHN1cHByZXNzR3JpZENsaWNrKSB7IHN1cHByZXNzR3JpZENsaWNrID0gZmFsc2U7IHJldHVybjsgfVxuICAgICAgICAgICAgaWYgKCFwaWNraW5nIHx8IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBjb25zdCByZWN0cyA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgICAgICBjb25zdCBsYXlvdXQgPSBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcmVjdHMpO1xuICAgICAgICAgICAgICAgIGNvbnN0IGJvdW5kcyA9IGNhbnZhcy5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcbiAgICAgICAgICAgICAgICBpZiAoIWJvdW5kcy53aWR0aCB8fCAhYm91bmRzLmhlaWdodCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgICAgICBjb25zdCBwb2ludCA9IG92ZXJ2aWV3U291cmNlUG9pbnQoY2FudmFzLndpZHRoLCBjYW52YXMuaGVpZ2h0LCBsYXlvdXQsXG4gICAgICAgICAgICAgICAgICAgIChldmVudC5jbGllbnRYIC0gYm91bmRzLmxlZnQpICogY2FudmFzLndpZHRoIC8gYm91bmRzLndpZHRoLFxuICAgICAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WSAtIGJvdW5kcy50b3ApICogY2FudmFzLmhlaWdodCAvIGJvdW5kcy5oZWlnaHQsIG92ZXJ2aWV3Vmlldyk7XG4gICAgICAgICAgICAgICAgY29uc3QgaW5kZXggPSByZWN0cy5maW5kSW5kZXgocmVjdCA9PiBwb2ludC54ID49IHJlY3QueCAmJiBwb2ludC54IDwgcmVjdC54ICsgcmVjdC53aWR0aCAmJlxuICAgICAgICAgICAgICAgICAgICBwb2ludC55ID49IHJlY3QueSAmJiBwb2ludC55IDwgcmVjdC55ICsgcmVjdC5oZWlnaHQpO1xuICAgICAgICAgICAgICAgIGlmIChpbmRleCA8IDApIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgY29uc3QgcmVjdCA9IHJlY3RzW2luZGV4XTtcbiAgICAgICAgICAgICAgICBjb25zdCBuZXh0ID0ge1xuICAgICAgICAgICAgICAgICAgICB4OiBNYXRoLm1heCgwLCBNYXRoLm1pbihyZWN0LndpZHRoLCBNYXRoLnJvdW5kKHBvaW50LnggLSByZWN0LngpKSksXG4gICAgICAgICAgICAgICAgICAgIHk6IE1hdGgubWF4KDAsIE1hdGgubWluKHJlY3QuaGVpZ2h0LCBNYXRoLnJvdW5kKHBvaW50LnkgLSByZWN0LnkpKSksXG4gICAgICAgICAgICAgICAgfTtcbiAgICAgICAgICAgICAgICBjb25zdCBwcmV2aW91cyA9IGFuY2hvcnNbaW5kZXhdO1xuICAgICAgICAgICAgICAgIGlmICghcHJldmlvdXMgfHwgcHJldmlvdXMueCAhPT0gbmV4dC54IHx8IHByZXZpb3VzLnkgIT09IG5leHQueSkge1xuICAgICAgICAgICAgICAgICAgICByZW1lbWJlckFuY2hvckVkaXQoKTtcbiAgICAgICAgICAgICAgICAgICAgYW5jaG9yc1tpbmRleF0gPSBuZXh0O1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBzZWxlY3RlZEFuY2hvciA9IGluZGV4O1xuICAgICAgICAgICAgICAgIGlmICghY29udGludW91c1BpY2tpbmcgJiYgcmVjdHMuZXZlcnkoKF8sIGZyYW1lKSA9PiBhbmNob3JzW2ZyYW1lXSkpIHsgcGlja2luZyA9IGZhbHNlOyB9XG4gICAgICAgICAgICAgICAgY2FudmFzLmZvY3VzKCk7XG4gICAgICAgICAgICAgICAgZHJhd0ltYWdlKGZhbHNlLCB0cnVlKTtcbiAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogU3RyaW5nKGVycm9yKSwgdHJ1ZSk7XG4gICAgICAgICAgICB9XG4gICAgICAgIH0pO1xuICAgICAgICBjYW52YXMuYWRkRXZlbnRMaXN0ZW5lcignY29udGV4dG1lbnUnLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAoIWFsaWdubWVudEVuYWJsZWQgfHwgIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgZXZlbnQuc3RvcFByb3BhZ2F0aW9uKCk7XG4gICAgICAgICAgICBpZiAobG9hZGluZyB8fCBleHBvcnRpbmcgfHwgZHJhZ2dpbmcgfHwgcGFubmluZykgeyByZXR1cm47IH1cbiAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgY29uc3QgcmVjdHMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICAgICAgY29uc3QgcG9pbnQgPSBncmlkUG9pbnRlcihldmVudCwgcmVjdHMpPy5wb2ludDtcbiAgICAgICAgICAgICAgICBpZiAoIXBvaW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgICAgIGNvbnN0IGluZGV4ID0gcmVjdHMuZmluZEluZGV4KHJlY3QgPT4gcG9pbnQueCA+PSByZWN0LnggJiYgcG9pbnQueCA8IHJlY3QueCArIHJlY3Qud2lkdGggJiZcbiAgICAgICAgICAgICAgICAgICAgcG9pbnQueSA+PSByZWN0LnkgJiYgcG9pbnQueSA8IHJlY3QueSArIHJlY3QuaGVpZ2h0KTtcbiAgICAgICAgICAgICAgICBpZiAoaW5kZXggPCAwIHx8ICFhbmNob3JzW2luZGV4XSkgeyByZXR1cm47IH1cbiAgICAgICAgICAgICAgICByZW1lbWJlckFuY2hvckVkaXQoKTtcbiAgICAgICAgICAgICAgICBhbmNob3JzW2luZGV4XSA9IHVuZGVmaW5lZDtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEFuY2hvciA9IGluZGV4O1xuICAgICAgICAgICAgICAgIHNlbGVjdGVkQm91bmRhcnkgPSBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgICAgIHBpY2tpbmcgPSB0cnVlO1xuICAgICAgICAgICAgICAgIGNhbnZhcy5mb2N1cygpO1xuICAgICAgICAgICAgICAgIGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSk7XG4gICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cyhlcnJvciBpbnN0YW5jZW9mIEVycm9yID8gZXJyb3IubWVzc2FnZSA6IFN0cmluZyhlcnJvciksIHRydWUpO1xuICAgICAgICAgICAgfVxuICAgICAgICB9KTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ2tleWRvd24nLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAoZXZlbnQua2V5ID09PSAnRXNjYXBlJyAmJiBwYW5uaW5nKSB7XG4gICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBldmVudC5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBmaW5pc2hPdmVydmlld1Bhbih0cnVlKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAoZXZlbnQua2V5ID09PSAnRXNjYXBlJyAmJiBkcmFnZ2luZykge1xuICAgICAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZmluaXNoQm91bmRhcnlEcmFnKHRydWUpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmICgoZXZlbnQuY3RybEtleSB8fCBldmVudC5tZXRhS2V5KSAmJiAhZXZlbnQuYWx0S2V5ICYmICFldmVudC5zaGlmdEtleSAmJiBldmVudC5rZXkudG9Mb3dlckNhc2UoKSA9PT0gJ3onKSB7XG4gICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBldmVudC5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBpZiAoIWxvYWRpbmcgJiYgIWV4cG9ydGluZyAmJiAhZHJhZ2dpbmcgJiYgIXBhbm5pbmcgJiYgaW1nRWxlbWVudCkgeyB1bmRvQW5jaG9yRWRpdCgpOyB9XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8IHBhbm5pbmcpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBpZiAoIWV2ZW50LmN0cmxLZXkgJiYgIWV2ZW50Lm1ldGFLZXkgJiYgWycrJywgJz0nLCAnLScsICcwJ10uaW5jbHVkZXMoZXZlbnQua2V5KSkge1xuICAgICAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZXZlbnQuc3RvcFByb3BhZ2F0aW9uKCk7XG4gICAgICAgICAgICAgICAgaWYgKGV2ZW50LmtleSA9PT0gJzAnKSB7IHJlc2V0T3ZlcnZpZXcoKTsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgaWYgKCFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IHJlY3RzID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgICAgICAgICBvdmVydmlld1ZpZXcgPSB6b29tT3ZlcnZpZXdBdChjYW52YXMud2lkdGgsIGNhbnZhcy5oZWlnaHQsXG4gICAgICAgICAgICAgICAgICAgICAgICBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcmVjdHMpLCBvdmVydmlld1ZpZXcsXG4gICAgICAgICAgICAgICAgICAgICAgICBldmVudC5rZXkgPT09ICctJyA/IDEgLyAxLjIgOiAxLjIsIGNhbnZhcy53aWR0aCAvIDIsIGNhbnZhcy5oZWlnaHQgLyAyKTtcbiAgICAgICAgICAgICAgICAgICAgaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICAgICAgICAgIH0gY2F0Y2ggeyAvKiBHcmlkIHZhbGlkYXRpb24gcmVtYWlucyB2aXNpYmxlIGluIHRoZSBzdGF0dXMgYXJlYS4gKi8gfVxuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChldmVudC5rZXkgPT09ICdFc2NhcGUnICYmIHNlbGVjdGVkQm91bmRhcnkpIHtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKHNlbGVjdGVkQm91bmRhcnkpIHtcbiAgICAgICAgICAgICAgICBjb25zdCB2ZXJ0aWNhbCA9IHNlbGVjdGVkQm91bmRhcnkuYXhpcyA9PT0gJ2NvbHVtbic7XG4gICAgICAgICAgICAgICAgY29uc3QgZGVsdGEgPSBldmVudC5rZXkgPT09ICh2ZXJ0aWNhbCA/ICdBcnJvd0xlZnQnIDogJ0Fycm93VXAnKSA/IC0xXG4gICAgICAgICAgICAgICAgICAgIDogZXZlbnQua2V5ID09PSAodmVydGljYWwgPyAnQXJyb3dSaWdodCcgOiAnQXJyb3dEb3duJykgPyAxIDogMDtcbiAgICAgICAgICAgICAgICBpZiAoZGVsdGEpIHtcbiAgICAgICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgbGluZXMgPSBncmlkTGluZXMocmVhZFNsaWNlcygpKTtcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgdmFsdWUgPSAodmVydGljYWwgPyBsaW5lcy5jb2x1bW5zIDogbGluZXMucm93cylbc2VsZWN0ZWRCb3VuZGFyeS5pbmRleF07XG4gICAgICAgICAgICAgICAgICAgIGFwcGx5Qm91bmRhcnkoc2VsZWN0ZWRCb3VuZGFyeSwgdmFsdWUgKyBkZWx0YSAqIChldmVudC5zaGlmdEtleSA/IDEwIDogMSkpO1xuICAgICAgICAgICAgICAgICAgICBpZiAoYWxpZ25tZW50RW5hYmxlZCAmJiByZWFkU2xpY2VzKCkuc29tZSgoXywgaW5kZXgpID0+ICFhbmNob3JzW2luZGV4XSkpIHsgcGlja2luZyA9IHRydWU7IH1cbiAgICAgICAgICAgICAgICAgICAgZHJhd0ltYWdlKGZhbHNlLCB0cnVlKTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICFhbGlnbm1lbnRFbmFibGVkIHx8ICFhbmNob3JzW3NlbGVjdGVkQW5jaG9yXSkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IGRlbHRhID0geyBBcnJvd0xlZnQ6IFstMSwgMF0sIEFycm93UmlnaHQ6IFsxLCAwXSwgQXJyb3dVcDogWzAsIC0xXSwgQXJyb3dEb3duOiBbMCwgMV0gfVtldmVudC5rZXldO1xuICAgICAgICAgICAgaWYgKCFkZWx0YSkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICBjb25zdCByZWN0ID0gcmVhZFNsaWNlcygpW3NlbGVjdGVkQW5jaG9yXTtcbiAgICAgICAgICAgIGNvbnN0IHBvaW50ID0gYW5jaG9yc1tzZWxlY3RlZEFuY2hvcl0hO1xuICAgICAgICAgICAgY29uc3Qgc3RlcCA9IGV2ZW50LnNoaWZ0S2V5ID8gMTAgOiAxO1xuICAgICAgICAgICAgY29uc3QgbmV4dCA9IHtcbiAgICAgICAgICAgICAgICB4OiBNYXRoLm1heCgwLCBNYXRoLm1pbihyZWN0LndpZHRoLCBwb2ludC54ICsgZGVsdGFbMF0gKiBzdGVwKSksXG4gICAgICAgICAgICAgICAgeTogTWF0aC5tYXgoMCwgTWF0aC5taW4ocmVjdC5oZWlnaHQsIHBvaW50LnkgKyBkZWx0YVsxXSAqIHN0ZXApKSxcbiAgICAgICAgICAgIH07XG4gICAgICAgICAgICBpZiAobmV4dC54ID09PSBwb2ludC54ICYmIG5leHQueSA9PT0gcG9pbnQueSkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIHJlbWVtYmVyQW5jaG9yRWRpdCgpO1xuICAgICAgICAgICAgYW5jaG9yc1tzZWxlY3RlZEFuY2hvcl0gPSBuZXh0O1xuICAgICAgICAgICAgZHJhd0ltYWdlKGZhbHNlLCB0cnVlKTtcbiAgICAgICAgfSk7XG4gICAgICAgIHRoaXMuJC5wb3dlck9mVHdvIS5hZGRFdmVudExpc3RlbmVyKCdjaGFuZ2UnLCAoKSA9PiBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpKTtcbiAgICAgICAgdGhpcy4kLmVkZ2VQYWRkaW5nIS5hZGRFdmVudExpc3RlbmVyKCdpbnB1dCcsICgpID0+IGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSkpO1xuXG4gICAgICAgIGNvbnN0IGV4cG9ydEltYWdlcyA9IGFzeW5jIChhdGxhczogYm9vbGVhbikgPT4ge1xuICAgICAgICAgICAgaWYgKGV4cG9ydGluZykge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cygn5q2j5Zyo5a+85Ye677yM6K+356iN5YCZ44CCJyk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKGxvYWRpbmcpIHtcbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoJ+WbvueJh+ato+WcqOWKoOi9ve+8jOivt+eojeWAmeWGjeWvvOWHuuOAgicpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmICghaW1nRWxlbWVudCkge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cygn6K+35YWI5ouW5YWl5LiA5byg5Zu+54mH44CCJywgdHJ1ZSk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgZXhwb3J0aW5nID0gdHJ1ZTtcbiAgICAgICAgICAgIHVwZGF0ZUV4cG9ydEJ1dHRvbnMoKTtcbiAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgY29uc3QgcmVjdHMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICAgICAgY29uc3QgaW1hZ2UgPSBpbWdFbGVtZW50O1xuICAgICAgICAgICAgICAgIGNvbnN0IGRpcmVjdG9yeSA9IGZpbGVQYXRoO1xuICAgICAgICAgICAgICAgIGNvbnN0IG5hbWUgPSBmaWxlTmFtZTtcbiAgICAgICAgICAgICAgICBjb25zdCBsYXlvdXQgPSBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcmVjdHMpO1xuICAgICAgICAgICAgICAgIGNvbnN0IGFsaWdubWVudCA9IHJlYWRBbGlnbm1lbnQocmVjdHMpO1xuICAgICAgICAgICAgICAgIGlmIChhbGlnbm1lbnQgJiYgIXJlY3RzLmV2ZXJ5KChfLCBpbmRleCkgPT4gYW5jaG9yc1tpbmRleF0pKSB7XG4gICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcign6K+35YWI5Zyo5q+P5LiA5qC85Lit54K56YCJ6YeN5ZCI54K577yM5YaN5a+85Ye644CCJyk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIGNvbnN0IGZyYW1lcyA9IGFsaWdubWVudD8uZnJhbWVzIHx8IHJlY3RzO1xuICAgICAgICAgICAgICAgIGNvbnN0IHJlbmRlclNoZWV0ID0gKHdpZHRoOiBudW1iZXIsIGhlaWdodDogbnVtYmVyKSA9PiB7XG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IGNvbnRleHQgPSBleHBvcnRDb250ZXh0KHdpZHRoLCBoZWlnaHQpO1xuICAgICAgICAgICAgICAgICAgICBmb3IgKGNvbnN0IGZyYW1lIG9mIGZyYW1lcykge1xuICAgICAgICAgICAgICAgICAgICAgICAgZHJhd1NsaWNlUGl4ZWxzKGNvbnRleHQsIGltYWdlLCBmcmFtZSwgZnJhbWUueCwgZnJhbWUueSk7XG4gICAgICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICAgICAgcmV0dXJuIHBuZ0J1ZmZlcigpO1xuICAgICAgICAgICAgICAgIH07XG4gICAgICAgICAgICAgICAgbGV0IHNhdmVkOiBzdHJpbmc7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKGF0bGFzID8gJ+ato+WcqOeUn+aIkOWbvumbhuKApicgOiAn5q2j5Zyo5YiH5Zu+4oCmJyk7XG4gICAgICAgICAgICAgICAgaWYgKGF0bGFzKSB7XG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IHRleHR1cmUgPSBgJHtuYW1lfV9hbGlnbmVkLnBuZ2A7XG4gICAgICAgICAgICAgICAgICAgIGlmIChhbGlnbm1lbnQpIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIGF3YWl0IHdyaXRlRmlsZShqb2luKGRpcmVjdG9yeSwgdGV4dHVyZSksIHJlbmRlclNoZWV0KGFsaWdubWVudC50ZXh0dXJlV2lkdGgsIGFsaWdubWVudC50ZXh0dXJlSGVpZ2h0KSk7XG4gICAgICAgICAgICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAgICAgICAgICAgICBjb25zdCBjb250ZXh0ID0gZXhwb3J0Q29udGV4dChsYXlvdXQud2lkdGgsIGxheW91dC5oZWlnaHQpO1xuICAgICAgICAgICAgICAgICAgICAgICAgY29udGV4dC5kcmF3SW1hZ2UoaW1hZ2UsIGxheW91dC5vZmZzZXRYLCBsYXlvdXQub2Zmc2V0WSk7XG4gICAgICAgICAgICAgICAgICAgICAgICBhd2FpdCB3cml0ZUZpbGUoam9pbihkaXJlY3RvcnksIHRleHR1cmUpLCBwbmdCdWZmZXIoKSk7XG4gICAgICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICAgICAgY29uc3QgYXRsYXNQYXRoID0gam9pbihkaXJlY3RvcnksIGAke25hbWV9LnBsaXN0YCk7XG4gICAgICAgICAgICAgICAgICAgIGF3YWl0IHdyaXRlRmlsZShhdGxhc1BhdGgsXG4gICAgICAgICAgICAgICAgICAgICAgICBjcmVhdGVQbGlzdChuYW1lLCB0ZXh0dXJlLCBhbGlnbm1lbnQ/LnRleHR1cmVXaWR0aCB8fCBsYXlvdXQud2lkdGgsXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgYWxpZ25tZW50Py50ZXh0dXJlSGVpZ2h0IHx8IGxheW91dC5oZWlnaHQsIGFsaWdubWVudD8uZnJhbWVzIHx8IGxheW91dC5yZWN0cykpO1xuICAgICAgICAgICAgICAgICAgICBzYXZlZCA9IGDlt7LnlJ/miJDlm77pm4bvvJoke2F0bGFzUGF0aH3vvIgke3JlY3RzLmxlbmd0aH0g5bin77yJ77yM5bqV5Zu+ICR7dGV4dHVyZX3vvIgke2FsaWdubWVudD8udGV4dHVyZVdpZHRoIHx8IGxheW91dC53aWR0aH0gw5cgJHthbGlnbm1lbnQ/LnRleHR1cmVIZWlnaHQgfHwgbGF5b3V0LmhlaWdodH3vvIkke2FsaWdubWVudCA/IGDvvIzmr4/luKcgJHthbGlnbm1lbnQuZnJhbWVXaWR0aH0gw5cgJHthbGlnbm1lbnQuZnJhbWVIZWlnaHR9YCA6ICcnfWA7XG4gICAgICAgICAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICAgICAgICAgICAgZm9yIChjb25zdCBmcmFtZSBvZiBmcmFtZXMpIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnN0IGNvbnRleHQgPSBleHBvcnRDb250ZXh0KGZyYW1lLndpZHRoLCBmcmFtZS5oZWlnaHQpO1xuICAgICAgICAgICAgICAgICAgICAgICAgZHJhd1NsaWNlUGl4ZWxzKGNvbnRleHQsIGltYWdlLCBmcmFtZSwgMCwgMCk7XG4gICAgICAgICAgICAgICAgICAgICAgICBhd2FpdCB3cml0ZUZpbGUoam9pbihkaXJlY3RvcnksIGAke25hbWV9XyR7ZnJhbWUucm93fV8ke2ZyYW1lLmNvbH0ucG5nYCksIHBuZ0J1ZmZlcigpKTtcbiAgICAgICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgICAgICBzYXZlZCA9IGDlt7LliIflh7ogJHtyZWN0cy5sZW5ndGh9IOW8oOWwj+WbvuWIsO+8miR7ZGlyZWN0b3J5fe+8iCR7bmFtZX1fMF8wLnBuZyR7cmVjdHMubGVuZ3RoID4gMSA/ICcg562JJyA6ICcnfe+8iSR7YWxpZ25tZW50ID8gYO+8jOavj+W4pyAke2FsaWdubWVudC5mcmFtZVdpZHRofSDDlyAke2FsaWdubWVudC5mcmFtZUhlaWdodH3vvIzph43lkIjngrnkuIDoh7RgIDogJyd9YDtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKGAke3NhdmVkfSDCtyDmraPlnKjliLfmlrDotYTmupDnrqHnkIblmajigKZgKTtcbiAgICAgICAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgICAgICAgICBjb25zdCByZWZyZXNoZWQgPSBhd2FpdCByZWZyZXNoT3V0cHV0cyhkaXJlY3RvcnkpO1xuICAgICAgICAgICAgICAgICAgICBzZXRTdGF0dXMoYCR7c2F2ZWR9IMK3ICR7cmVmcmVzaGVkID8gJ+i1hOa6kOeuoeeQhuWZqOW3suWIt+aWsCcgOiAn5Zu+54mH5L2N5LqO6aG555uuIGFzc2V0cyDnm67lvZXlpJbvvIzor7flnKjmlofku7bnrqHnkIblmajmn6XnnIsnfWApO1xuICAgICAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICAgICAgICAgIHNldFN0YXR1cyhgJHtzYXZlZH0gwrcg6LWE5rqQ566h55CG5Zmo5Yi35paw5aSx6LSl77yaJHtlcnJvciBpbnN0YW5jZW9mIEVycm9yID8gZXJyb3IubWVzc2FnZSA6IFN0cmluZyhlcnJvcil9YCwgdHJ1ZSk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoZXJyb3IgaW5zdGFuY2VvZiBFcnJvciA/IGVycm9yLm1lc3NhZ2UgOiBTdHJpbmcoZXJyb3IpLCB0cnVlKTtcbiAgICAgICAgICAgIH0gZmluYWxseSB7XG4gICAgICAgICAgICAgICAgZXhwb3J0aW5nID0gZmFsc2U7XG4gICAgICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICAgICAgfVxuICAgICAgICB9O1xuXG4gICAgICAgIHRoaXMuJC5zbGljZUJ0biEub25jbGljayA9ICgpID0+IGV4cG9ydEltYWdlcyhmYWxzZSk7XG4gICAgICAgIHRoaXMuJC5wbGlzdEJ0biEub25jbGljayA9ICgpID0+IGV4cG9ydEltYWdlcyh0cnVlKTtcblxuICAgICAgICBjb25zdCBsb2FkRHJvcHBlZEltYWdlID0gYXN5bmMgKGluZm8/OiBEcmFnSW5mbyB8IG51bGwsIGZpbGU/OiBGaWxlKSA9PiB7XG4gICAgICAgICAgICBpZiAoZXhwb3J0aW5nKSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKCfmraPlnKjlr7zlh7rvvIzor7fnqI3lgJnlho3mm7/mjaLlm77niYfjgIInKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBmaW5pc2hCb3VuZGFyeURyYWcodHJ1ZSk7XG4gICAgICAgICAgICBmaW5pc2hPdmVydmlld1Bhbih0cnVlKTtcbiAgICAgICAgICAgIGNvbnN0IGN1cnJlbnRMb2FkSWQgPSArK2xvYWRJZDtcbiAgICAgICAgICAgIGxvYWRpbmcgPSB0cnVlO1xuICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICAgICAgcGxheWVyLnBhdXNlKCk7XG4gICAgICAgICAgICB1cGRhdGVQbGF5QnV0dG9uKCk7XG4gICAgICAgICAgICBzZXRTdGF0dXMoJ+ato+WcqOivu+WPluWbvueJh+KApicpO1xuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBsZXQgaW1hZ2VQYXRoOiBzdHJpbmc7XG4gICAgICAgICAgICAgICAgaWYgKGZpbGUpIHtcbiAgICAgICAgICAgICAgICAgICAgaW1hZ2VQYXRoID0gKGZpbGUgYXMgRmlsZSAmIHsgcGF0aD86IHN0cmluZyB9KS5wYXRoIHx8ICcnO1xuICAgICAgICAgICAgICAgICAgICBpZiAoIWltYWdlUGF0aCkge1xuICAgICAgICAgICAgICAgICAgICAgICAgaW1hZ2VQYXRoID0gcmVxdWlyZSgnZWxlY3Ryb24nKS53ZWJVdGlscz8uZ2V0UGF0aEZvckZpbGUoZmlsZSkgfHwgJyc7XG4gICAgICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICAgICAgaWYgKCFpc0ltYWdlUGF0aChmaWxlLm5hbWUpIHx8ICFpbWFnZVBhdGgpIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcign6K+35ouW5YWl56OB55uY5LiK55qEIFBORyDmiJYgSlBHIOWbvueJh+aWh+S7tuOAgicpO1xuICAgICAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICAgICAgICAgICAgaW1hZ2VQYXRoID0gYXdhaXQgcmVzb2x2ZUltYWdlUGF0aChpbmZvLCB2YWx1ZSA9PiBFZGl0b3IuTWVzc2FnZS5yZXF1ZXN0KCdhc3NldC1kYicsICdxdWVyeS1wYXRoJywgdmFsdWUpKTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgY29uc3QgYnVmZmVyID0gYXdhaXQgcmVhZEZpbGUoaW1hZ2VQYXRoKTtcbiAgICAgICAgICAgICAgICBjb25zdCBtaW1lID0gZXh0bmFtZShpbWFnZVBhdGgpLnRvTG93ZXJDYXNlKCkgPT09ICcucG5nJyA/ICdpbWFnZS9wbmcnIDogJ2ltYWdlL2pwZWcnO1xuICAgICAgICAgICAgICAgIGlmIChjdXJyZW50TG9hZElkICE9PSBsb2FkSWQpIHtcbiAgICAgICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBjb25zdCBpbWFnZSA9IGF3YWl0IGRlY29kZUltYWdlKGBkYXRhOiR7bWltZX07YmFzZTY0LCR7YnVmZmVyLnRvU3RyaW5nKCdiYXNlNjQnKX1gKTtcbiAgICAgICAgICAgICAgICBpZiAoY3VycmVudExvYWRJZCAhPT0gbG9hZElkKSB7XG4gICAgICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgaW1nRWxlbWVudCA9IGltYWdlO1xuICAgICAgICAgICAgICAgIG92ZXJ2aWV3VmlldyA9IHsgem9vbTogMSwgb2Zmc2V0WDogMCwgb2Zmc2V0WTogMCB9O1xuICAgICAgICAgICAgICAgIHNvdXJjZVBpeGVscyA9IG51bGw7XG4gICAgICAgICAgICAgICAgY29udGVudEtleSA9ICcnO1xuICAgICAgICAgICAgICAgIGltZ05hdGl2ZVdpZHRoID0gaW1hZ2UubmF0dXJhbFdpZHRoO1xuICAgICAgICAgICAgICAgIGltZ05hdGl2ZUhlaWdodCA9IGltYWdlLm5hdHVyYWxIZWlnaHQ7XG4gICAgICAgICAgICAgICAgZmlsZVBhdGggPSBkaXJuYW1lKGltYWdlUGF0aCk7XG4gICAgICAgICAgICAgICAgZmlsZU5hbWUgPSBiYXNlbmFtZShpbWFnZVBhdGgsIGV4dG5hbWUoaW1hZ2VQYXRoKSk7XG4gICAgICAgICAgICAgICAgdGV4dHVyZUZpbGVOYW1lID0gYmFzZW5hbWUoaW1hZ2VQYXRoKTtcbiAgICAgICAgICAgICAgICBhbmNob3JVbmRvLmxlbmd0aCA9IDA7XG4gICAgICAgICAgICAgICAgYW5jaG9ycyA9IFtdO1xuICAgICAgICAgICAgICAgIGFsaWdubWVudEVuYWJsZWQgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICBwaWNraW5nID0gZmFsc2U7XG4gICAgICAgICAgICAgICAgY29udGludW91c1BpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEFuY2hvciA9IC0xO1xuICAgICAgICAgICAgICAgIGdyaWRTZXR0aW5nc0tleSA9ICcnO1xuICAgICAgICAgICAgICAgIGN1c3RvbUdyaWQgPSB7fTtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgICAgICBkcmF3SW1hZ2UodHJ1ZSwgdHJ1ZSk7XG4gICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICAgICAgICAgIGlmIChjdXJyZW50TG9hZElkID09PSBsb2FkSWQpIHtcbiAgICAgICAgICAgICAgICAgICAgc2V0U3RhdHVzKGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogU3RyaW5nKGVycm9yKSwgdHJ1ZSk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSBmaW5hbGx5IHtcbiAgICAgICAgICAgICAgICBpZiAoY3VycmVudExvYWRJZCA9PT0gbG9hZElkKSB7XG4gICAgICAgICAgICAgICAgICAgIGxvYWRpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICAgICAgICAgICAgICB1cGRhdGVQbGF5QnV0dG9uKCk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfVxuICAgICAgICB9O1xuICAgICAgICBpbWFnZUxvYWRlcnMuc2V0KHRoaXMsIGxvYWREcm9wcGVkSW1hZ2UpO1xuXG4gICAgICAgIGlmKHRoaXMuJC5wcmV2aWV3SW1nKXtcbiAgICAgICAgICAgIGxldCBwcmV2aWV3SW1nID0gdGhpcy4kLnByZXZpZXdJbWc7XG4gICAgICAgICAgICBwcmV2aWV3SW1nLm9uZHJhZ2VudGVyID0gKGUpID0+IHtcbiAgICAgICAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZS5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBcbiAgICAgICAgICAgIH07XG4gICAgICAgICAgICBwcmV2aWV3SW1nLm9uZHJhZ292ZXIgPSAoZSkgPT4ge1xuICAgICAgICAgICAgICAgIGUucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBlLnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIHByZXZpZXdJbWcub25kcmFnbGVhdmUgPSAoZSkgPT4ge1xuICAgICAgICAgICAgICAgIFxuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIHByZXZpZXdJbWcub25kcm9wID0gYXN5bmMgKGUpID0+IHtcbiAgICAgICAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZS5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBjb25zdCBmaWxlID0gZS5kYXRhVHJhbnNmZXI/LmZpbGVzWzBdO1xuICAgICAgICAgICAgICAgIGNvbnN0IGluZm8gPSBjdXJyZW50RHJhZ0luZm8oKTtcbiAgICAgICAgICAgICAgICBhd2FpdCBsb2FkRHJvcHBlZEltYWdlKGluZm8sIGZpbGUpO1xuICAgICAgICAgICAgfTtcbiAgICAgICAgfVxuXG5cbiAgICAgICAgZm9yIChjb25zdCBrZXkgb2YgWydyb3cnLCAnY29sdW1uJywgJ2Nyb3BUb3AnLCAnY3JvcEJvdHRvbScsICdjcm9wTGVmdCcsICdjcm9wUmlnaHQnXSBhcyBjb25zdCkge1xuICAgICAgICAgICAgdGhpcy4kW2tleV0hLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4gZHJhd0ltYWdlKHRydWUsIHRydWUpKTtcbiAgICAgICAgfVxuICAgICAgICB0aGlzLiQub3ZlcmxhcE9wYWNpdHkhLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4gZHJhd0ltYWdlKHRydWUpKTtcbiAgICAgICAgdGhpcy4kLnBsYXliYWNrT3JkZXIhLmFkZEV2ZW50TGlzdGVuZXIoJ2NoYW5nZScsICgpID0+IGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSkpO1xuICAgICAgICB0aGlzLiQucGxheWJhY2tGcHMhLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4ge1xuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBwbGF5ZXIuc2V0RnBzKE51bWJlcigodGhpcy4kLnBsYXliYWNrRnBzISBhcyBIVE1MSW5wdXRFbGVtZW50KS52YWx1ZSkpO1xuICAgICAgICAgICAgICAgIHBsYXliYWNrRXJyb3IgPSAnJztcbiAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICAgICAgcGxheWVyLnBhdXNlKCk7XG4gICAgICAgICAgICAgICAgcGxheWJhY2tFcnJvciA9IGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogU3RyaW5nKGVycm9yKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJlbmRlclBsYXliYWNrKCk7XG4gICAgICAgIH0pO1xuICAgICAgICBwbGF5QnV0dG9uLm9uY2xpY2sgPSAoKSA9PiB7XG4gICAgICAgICAgICBpZiAocGxheUJ1dHRvbi5kaXNhYmxlZCkge1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChwbGF5ZXIuaXNQbGF5aW5nKSB7XG4gICAgICAgICAgICAgICAgcGxheWVyLnBhdXNlKCk7XG4gICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgIHBsYXllci5wbGF5KCk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICB1cGRhdGVQbGF5QnV0dG9uKCk7XG4gICAgICAgIH07XG4gICAgICAgIHVwZGF0ZVBsYXlCdXR0b24oKTtcbiAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICBjb25zdCByZXNpemUgPSAoKSA9PiBkcmF3SW1hZ2UoKTtcbiAgICAgICAgY29uc3Qgb2JzZXJ2ZXIgPSBuZXcgUmVzaXplT2JzZXJ2ZXIocmVzaXplKTtcbiAgICAgICAgb2JzZXJ2ZXIub2JzZXJ2ZSh0aGlzLiQucHJldmlld0ltZyEpO1xuICAgICAgICBvYnNlcnZlci5vYnNlcnZlKHRoaXMuJC5vdmVybGFwQXJlYSEpO1xuICAgICAgICBvYnNlcnZlci5vYnNlcnZlKHRoaXMuJC5wbGF5YmFja0FyZWEhKTtcbiAgICAgICAgd2luZG93LmFkZEV2ZW50TGlzdGVuZXIoJ3Jlc2l6ZScsIHJlc2l6ZSk7XG4gICAgICAgIHBhbmVsQ2xlYW51cHMuc2V0KHRoaXMsICgpID0+IHtcbiAgICAgICAgICAgIHBsYXllci5wYXVzZSgpO1xuICAgICAgICAgICAgaWYgKGdyaWREcmF3SGFuZGxlICE9PSBudWxsKSB7IGNhbmNlbEFuaW1hdGlvbkZyYW1lKGdyaWREcmF3SGFuZGxlKTsgZ3JpZERyYXdIYW5kbGUgPSBudWxsOyB9XG4gICAgICAgICAgICBjb25zdCBkcmFnID0gZHJhZ2dpbmc7XG4gICAgICAgICAgICBkcmFnZ2luZyA9IG51bGw7XG4gICAgICAgICAgICBpZiAoZHJhZyAmJiBjYW52YXMuaGFzUG9pbnRlckNhcHR1cmUoZHJhZy5wb2ludGVySWQpKSB7IGNhbnZhcy5yZWxlYXNlUG9pbnRlckNhcHR1cmUoZHJhZy5wb2ludGVySWQpOyB9XG4gICAgICAgICAgICBjb25zdCBwYW4gPSBwYW5uaW5nO1xuICAgICAgICAgICAgcGFubmluZyA9IG51bGw7XG4gICAgICAgICAgICBjYW52YXMuc2V0QXR0cmlidXRlKCdkYXRhLXBhbm5pbmcnLCAnZmFsc2UnKTtcbiAgICAgICAgICAgIGlmIChwYW4gJiYgY2FudmFzLmhhc1BvaW50ZXJDYXB0dXJlKHBhbi5wb2ludGVySWQpKSB7IGNhbnZhcy5yZWxlYXNlUG9pbnRlckNhcHR1cmUocGFuLnBvaW50ZXJJZCk7IH1cbiAgICAgICAgICAgIG9ic2VydmVyLmRpc2Nvbm5lY3QoKTtcbiAgICAgICAgICAgIHdpbmRvdy5yZW1vdmVFdmVudExpc3RlbmVyKCdyZXNpemUnLCByZXNpemUpO1xuICAgICAgICAgICAgbG9hZElkKys7XG4gICAgICAgIH0pO1xuICAgIH0sXG4gICAgYmVmb3JlQ2xvc2UoKSB7XG4gICAgICAgIHJldHVybiBwYW5lbENsb3NlR3VhcmRzLmdldCh0aGlzKT8uKCk7XG4gICAgfSxcbiAgICBjbG9zZSgpIHtcbiAgICAgICAgaW1hZ2VMb2FkZXJzLmRlbGV0ZSh0aGlzKTtcbiAgICAgICAgcGFuZWxDbGVhbnVwcy5nZXQodGhpcyk/LigpO1xuICAgICAgICBwYW5lbENsZWFudXBzLmRlbGV0ZSh0aGlzKTtcbiAgICAgICAgcGFuZWxDbG9zZUd1YXJkcy5kZWxldGUodGhpcyk7XG4gICAgfVxufSk7XG4iXX0=