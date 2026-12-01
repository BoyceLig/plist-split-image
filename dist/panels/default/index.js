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
            else if (alignmentEnabled && readSlices().some((_, index) => !anchors[index])) {
                picking = true;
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
        };
        this.$.resetCenterBtn.onclick = () => {
            if (loading || exporting || dragging || panning) {
                return;
            }
            alignmentEnabled = false;
            picking = false;
            continuousPicking = false;
            anchors = [];
            selectedAnchor = -1;
            drawImage(true, true);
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
                anchors[index] = {
                    x: Math.max(0, Math.min(rect.width, Math.round(point.x - rect.x))),
                    y: Math.max(0, Math.min(rect.height, Math.round(point.y - rect.y))),
                };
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
            anchors[selectedAnchor] = {
                x: Math.max(0, Math.min(rect.width, point.x + delta[0] * step)),
                y: Math.max(0, Math.min(rect.height, point.y + delta[1] * step)),
            };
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
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW5kZXguanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi8uLi9zb3VyY2UvcGFuZWxzL2RlZmF1bHQvaW5kZXgudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7QUFBQSx1Q0FBNkQ7QUFDN0QsK0JBQThFO0FBQzlFLDZDQUF1RTtBQUN2RSw2Q0FDeUU7QUFDekUsbUNBQXNDO0FBQ3RDLG1EQUM0RjtBQUM1RixxREFBNEQ7QUFDNUQsdURBQXFJO0FBRXJJLE1BQU0sWUFBWSxHQUFHLElBQUksT0FBTyxFQUFrRSxDQUFDO0FBQ25HLE1BQU0sYUFBYSxHQUFHLElBQUksT0FBTyxFQUFzQixDQUFDO0FBQ3hELE1BQU0sZ0JBQWdCLEdBQUcsSUFBSSxPQUFPLEVBQXlCLENBQUM7QUFFOUQsU0FBUyxlQUFlO0lBQ3BCLE1BQU0sSUFBSSxHQUFJLE1BQU0sQ0FBQyxFQUF1RSxDQUFDLFFBQVEsQ0FBQztJQUN0RyxPQUFPLENBQUEsSUFBSSxhQUFKLElBQUksdUJBQUosSUFBSSxDQUFFLGVBQWUsRUFBQyxDQUFDLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQyxJQUFJLENBQUMsU0FBUyxDQUFDLElBQUksQ0FBQyxlQUFlLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUM7QUFDM0YsQ0FBQztBQUNEOzs7R0FHRztBQUNILHlGQUF5RjtBQUN6RixNQUFNLENBQUMsT0FBTyxHQUFHLE1BQU0sQ0FBQyxLQUFLLENBQUMsTUFBTSxDQUFDO0lBQ2pDLFNBQVMsRUFBRTtRQUNQLElBQUksS0FBSyxPQUFPLENBQUMsR0FBRyxDQUFDLE1BQU0sQ0FBQyxDQUFDLENBQUMsQ0FBQztRQUMvQixJQUFJLEtBQUssT0FBTyxDQUFDLEdBQUcsQ0FBQyxNQUFNLENBQUMsQ0FBQyxDQUFDLENBQUM7S0FDbEM7SUFDRCxRQUFRLEVBQUUsSUFBQSx1QkFBWSxFQUFDLElBQUEsV0FBSSxFQUFDLFNBQVMsRUFBRSw2Q0FBNkMsQ0FBQyxFQUFFLE9BQU8sQ0FBQztJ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RSxDQUFDO1lBQ3RCLE1BQU0sQ0FBQyxtQkFBbUIsQ0FBQyxRQUFRLEVBQUUsTUFBTSxDQUFDLENBQUM7WUFDN0MsTUFBTSxFQUFFLENBQUM7UUFDYixDQUFDLENBQUMsQ0FBQztJQUNQLENBQUM7SUFDRCxXQUFXOztRQUNQLE9BQU8sTUFBQSxnQkFBZ0IsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLDJDQUFJLENBQUM7SUFDMUMsQ0FBQztJQUNELEtBQUs7O1FBQ0QsWUFBWSxDQUFDLE1BQU0sQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUMxQixNQUFBLGFBQWEsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLDJDQUFJLENBQUM7UUFDNUIsYUFBYSxDQUFDLE1BQU0sQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUMzQixnQkFBZ0IsQ0FBQyxNQUFNLENBQUMsSUFBSSxDQUFDLENBQUM7SUFDbEMsQ0FBQztDQUNKLENBQUMsQ0FBQyIsInNvdXJjZXNDb250ZW50IjpbImltcG9ydCB7IHJlYWRGaWxlLCByZWFkRmlsZVN5bmMsIHdyaXRlRmlsZSB9IGZyb20gJ2ZzLWV4dHJhJztcbmltcG9ydCB7IGJhc2VuYW1lLCBkaXJuYW1lLCBleHRuYW1lLCBpc0Fic29sdXRlLCBqb2luLCByZWxhdGl2ZSB9IGZyb20gJ3BhdGgnO1xuaW1wb3J0IHsgRHJhZ0luZm8sIGlzSW1hZ2VQYXRoLCByZXNvbHZlSW1hZ2VQYXRoIH0gZnJvbSAnLi9kcmFnLWltYWdlJztcbmltcG9ydCB7IGNvbXB1dGVTbGljZXMsIGNvbXB1dGVBdGxhc0xheW91dCwgZ3JpZExpbmVzLCBtb3ZlR3JpZEJvdW5kYXJ5LCBoaXRHcmlkQm91bmRhcnksIHJlYmFzZVNsaWNlUG9pbnRzLFxuICAgIENyb3BNYXJnaW4sIEdyaWRMaW5lcywgR3JpZEJvdW5kYXJ5LCBTbGljZVJlY3QgfSBmcm9tICcuL3NsaWNlLWdyaWQnO1xuaW1wb3J0IHsgY3JlYXRlUGxpc3QgfSBmcm9tICcuL2F0bGFzJztcbmltcG9ydCB7IGRyYXdPdmVydmlldywgZHJhd092ZXJsYXAsIGRyYXdGcmFtZSwgZHJhd1NsaWNlUGl4ZWxzLCBvdmVydmlld1NvdXJjZVBvaW50LFxuICAgIG92ZXJ2aWV3VHJhbnNmb3JtLCB6b29tT3ZlcnZpZXdBdCwgcGFuT3ZlcnZpZXdCeSwgT3ZlcnZpZXdWaWV3IH0gZnJvbSAnLi9zbGljZS1wcmV2aWV3JztcbmltcG9ydCB7IEZyYW1lUGxheWVyLCBvcmRlclNsaWNlcyB9IGZyb20gJy4vc2xpY2UtcGxheWJhY2snO1xuaW1wb3J0IHsgY29tcHV0ZUFsaWdubWVudCwgZmluZENvbnRlbnRCb3VuZHMsIHZhbGlkYXRlQ2FudmFzU2l6ZSwgRnJhbWVBbmNob3IsIFJlbmRlclNsaWNlLCBDb250ZW50Qm91bmRzIH0gZnJvbSAnLi9zbGljZS1hbGlnbm1lbnQnO1xuXG5jb25zdCBpbWFnZUxvYWRlcnMgPSBuZXcgV2Vha01hcDxvYmplY3QsIChpbmZvPzogRHJhZ0luZm8gfCBudWxsLCBmaWxlPzogRmlsZSkgPT4gUHJvbWlzZTx2b2lkPj4oKTtcbmNvbnN0IHBhbmVsQ2xlYW51cHMgPSBuZXcgV2Vha01hcDxvYmplY3QsICgpID0+IHZvaWQ+KCk7XG5jb25zdCBwYW5lbENsb3NlR3VhcmRzID0gbmV3IFdlYWtNYXA8b2JqZWN0LCAoKSA9PiBib29sZWFuPigpO1xuXG5mdW5jdGlvbiBjdXJyZW50RHJhZ0luZm8oKTogRHJhZ0luZm8gfCBudWxsIHtcbiAgICBjb25zdCBhcmVhID0gKEVkaXRvci5VSSBhcyB0eXBlb2YgRWRpdG9yLlVJICYgeyBEcmFnQXJlYT86IHsgY3VycmVudERyYWdJbmZvPzogRHJhZ0luZm8gfSB9KS5EcmFnQXJlYTtcbiAgICByZXR1cm4gYXJlYT8uY3VycmVudERyYWdJbmZvID8gSlNPTi5wYXJzZShKU09OLnN0cmluZ2lmeShhcmVhLmN1cnJlbnREcmFnSW5mbykpIDogbnVsbDtcbn1cbi8qKlxuICogQHpoIOWmguaenOW4jOacm+WFvOWuuSAzLjMg5LmL5YmN55qE54mI5pys5Y+v5Lul5L2/55So5LiL5pa555qE5Luj56CBXG4gKiBAZW4gWW91IGNhbiBhZGQgdGhlIGNvZGUgYmVsb3cgaWYgeW91IHdhbnQgY29tcGF0aWJpbGl0eSB3aXRoIHZlcnNpb25zIHByaW9yIHRvIDMuM1xuICovXG4vLyBFZGl0b3IuUGFuZWwuZGVmaW5lID0gRWRpdG9yLlBhbmVsLmRlZmluZSB8fCBmdW5jdGlvbihvcHRpb25zOiBhbnkpIHsgcmV0dXJuIG9wdGlvbnMgfVxubW9kdWxlLmV4cG9ydHMgPSBFZGl0b3IuUGFuZWwuZGVmaW5lKHtcbiAgICBsaXN0ZW5lcnM6IHtcbiAgICAgICAgc2hvdygpIHsgY29uc29sZS5sb2coJ3Nob3cnKTsgfSxcbiAgICAgICAgaGlkZSgpIHsgY29uc29sZS5sb2coJ2hpZGUnKTsgfSxcbiAgICB9LFxuICAgIHRlbXBsYXRlOiByZWFkRmlsZVN5bmMoam9pbihfX2Rpcm5hbWUsICcuLi8uLi8uLi9zdGF0aWMvdGVtcGxhdGUvZGVmYXVsdC9pbmRleC5odG1sJyksICd1dGYtOCcpLFxuICAgIHN0eWxlOiByZWFkRmlsZVN5bmMoam9pbihfX2Rpcm5hbWUsICcuLi8uLi8uLi9zdGF0aWMvc3R5bGUvZGVmYXVsdC9pbmRleC5jc3MnKSwgJ3V0Zi04JyksXG4gICAgJDoge1xuICAgICAgICBzbGljZUJ0bjogJyNzbGljZUJ0bicsXG4gICAgICAgIHBsaXN0QnRuOiAnI3BsaXN0QnRuJyxcbiAgICAgICAgcHJldmlld0ltZzogJyNwcmV2aWV3SW1nJyxcbiAgICAgICAgY2FudmFzOiAnI2NhbnZhcycsXG4gICAgICAgIHpvb21WYWx1ZTogJyN6b29tVmFsdWUnLFxuICAgICAgICByZXNldFpvb21CdG46ICcjcmVzZXRab29tQnRuJyxcbiAgICAgICAgcm93OiAnI3JvdycsXG4gICAgICAgIGNvbHVtbjogJyNjb2x1bW4nLFxuICAgICAgICByZXNldEdyaWRCdG46ICcjcmVzZXRHcmlkQnRuJyxcbiAgICAgICAgZ3JpZEluZm86ICcjZ3JpZEluZm8nLFxuICAgICAgICBjcm9wVG9wOiAnI2Nyb3BUb3AnLFxuICAgICAgICBjcm9wQm90dG9tOiAnI2Nyb3BCb3R0b20nLFxuICAgICAgICBjcm9wTGVmdDogJyNjcm9wTGVmdCcsXG4gICAgICAgIGNyb3BSaWdodDogJyNjcm9wUmlnaHQnLFxuICAgICAgICBzdGF0dXM6ICcjc3RhdHVzJyxcbiAgICAgICAgb3ZlcmxhcEFyZWE6ICcjb3ZlcmxhcEFyZWEnLFxuICAgICAgICBvdmVybGFwQ2FudmFzOiAnI292ZXJsYXBDYW52YXMnLFxuICAgICAgICBvdmVybGFwSW5mbzogJyNvdmVybGFwSW5mbycsXG4gICAgICAgIG92ZXJsYXBPcGFjaXR5OiAnI292ZXJsYXBPcGFjaXR5JyxcbiAgICAgICAgb3BhY2l0eVZhbHVlOiAnI29wYWNpdHlWYWx1ZScsXG4gICAgICAgIHBsYXliYWNrQXJlYTogJyNwbGF5YmFja0FyZWEnLFxuICAgICAgICBwbGF5YmFja0NhbnZhczogJyNwbGF5YmFja0NhbnZhcycsXG4gICAgICAgIHBsYXliYWNrSW5mbzogJyNwbGF5YmFja0luZm8nLFxuICAgICAgICBwbGF5YmFja0ZwczogJyNwbGF5YmFja0ZwcycsXG4gICAgICAgIHBsYXliYWNrT3JkZXI6ICcjcGxheWJhY2tPcmRlcicsXG4gICAgICAgIHBsYXlCdG46ICcjcGxheUJ0bicsXG4gICAgICAgIHBpY2tDZW50ZXJCdG46ICcjcGlja0NlbnRlckJ0bicsXG4gICAgICAgIHJlc2V0Q2VudGVyQnRuOiAnI3Jlc2V0Q2VudGVyQnRuJyxcbiAgICAgICAgcG93ZXJPZlR3bzogJyNwb3dlck9mVHdvJyxcbiAgICAgICAgZWRnZVBhZGRpbmc6ICcjZWRnZVBhZGRpbmcnLFxuICAgICAgICBhbGlnbm1lbnRJbmZvOiAnI2FsaWdubWVudEluZm8nLFxuICAgIH0sXG4gICAgbWV0aG9kczoge1xuICAgICAgICBhc3luYyBkcm9wQXNzZXQoLi4uYXJnczogYW55W10pIHtcbiAgICAgICAgICAgIC8vIOa2iOaBr+WPguaVsOWPr+iDveebtOaOpeaYryBEcmFnSW5mb++8jOS5n+WPr+iDveW4piBldmVudCDliY3nvIBcbiAgICAgICAgICAgIGNvbnN0IGxvYWRlciA9IGltYWdlTG9hZGVycy5nZXQodGhpcyk7XG4gICAgICAgICAgICBpZiAoIWxvYWRlcikge1xuICAgICAgICAgICAgICAgIGNvbnNvbGUud2FybignZHJvcEFzc2V0OiBwYW5lbCBsb2FkZXIgbm90IHJlYWR5Jyk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgY29uc3QgaW5mbyA9IGFyZ3MuZmluZChhcmcgPT4gYXJnICYmIHR5cGVvZiBhcmcgPT09ICdvYmplY3QnICYmIHR5cGVvZiBhcmcudmFsdWUgPT09ICdzdHJpbmcnKSB8fCBjdXJyZW50RHJhZ0luZm8oKTtcbiAgICAgICAgICAgIGF3YWl0IGxvYWRlcihpbmZvKTtcbiAgICAgICAgfSxcbiAgICB9LFxuICAgIHJlYWR5KCkge1xuICAgICAgICBsZXQgZmlsZVBhdGggPSAnJztcbiAgICAgICAgbGV0IGZpbGVOYW1lID0gJyc7XG4gICAgICAgIGxldCB0ZXh0dXJlRmlsZU5hbWUgPSAnJztcbiAgICAgICAgbGV0IGltZ05hdGl2ZVdpZHRoID0gMDtcbiAgICAgICAgbGV0IGltZ05hdGl2ZUhlaWdodCA9IDA7XG4gICAgICAgIGxldCBpbWdFbGVtZW50OiBIVE1MSW1hZ2VFbGVtZW50O1xuICAgICAgICBsZXQgYW5jaG9yczogKEZyYW1lQW5jaG9yIHwgdW5kZWZpbmVkKVtdID0gW107XG4gICAgICAgIGxldCBhbGlnbm1lbnRFbmFibGVkID0gZmFsc2U7XG4gICAgICAgIGxldCBwaWNraW5nID0gZmFsc2U7XG4gICAgICAgIGxldCBjb250aW51b3VzUGlja2luZyA9IGZhbHNlO1xuICAgICAgICBsZXQgc2VsZWN0ZWRBbmNob3IgPSAtMTtcbiAgICAgICAgbGV0IGdyaWRTZXR0aW5nc0tleSA9ICcnO1xuICAgICAgICBsZXQgY3VzdG9tR3JpZDogUGFydGlhbDxHcmlkTGluZXM+ID0ge307XG4gICAgICAgIGxldCBzZWxlY3RlZEJvdW5kYXJ5OiBHcmlkQm91bmRhcnkgfCBudWxsID0gbnVsbDtcbiAgICAgICAgbGV0IGhvdmVyZWRCb3VuZGFyeTogR3JpZEJvdW5kYXJ5IHwgbnVsbCA9IG51bGw7XG4gICAgICAgIGxldCBzdXBwcmVzc0dyaWRDbGljayA9IGZhbHNlO1xuICAgICAgICBsZXQgZ3JpZERyYXdIYW5kbGU6IG51bWJlciB8IG51bGwgPSBudWxsO1xuICAgICAgICBsZXQgZHJhZ2dpbmc6IHtcbiAgICAgICAgICAgIGJvdW5kYXJ5OiBHcmlkQm91bmRhcnk7IHBvaW50ZXJJZDogbnVtYmVyOyByZWN0czogU2xpY2VSZWN0W107XG4gICAgICAgICAgICBhbmNob3JzOiAoRnJhbWVBbmNob3IgfCB1bmRlZmluZWQpW107IGxpbmVzOiBQYXJ0aWFsPEdyaWRMaW5lcz47IHBpY2tpbmc6IGJvb2xlYW47XG4gICAgICAgIH0gfCBudWxsID0gbnVsbDtcbiAgICAgICAgbGV0IHNvdXJjZVBpeGVsczogVWludDhDbGFtcGVkQXJyYXkgfCBudWxsID0gbnVsbDtcbiAgICAgICAgbGV0IGNvbnRlbnRLZXkgPSAnJztcbiAgICAgICAgbGV0IGNvbnRlbnRCb3VuZHM6IChDb250ZW50Qm91bmRzIHwgbnVsbClbXSA9IFtdO1xuICAgICAgICBsZXQgb3ZlcnZpZXdWaWV3OiBPdmVydmlld1ZpZXcgPSB7IHpvb206IDEsIG9mZnNldFg6IDAsIG9mZnNldFk6IDAgfTtcbiAgICAgICAgbGV0IHBhbm5pbmc6IHsgcG9pbnRlcklkOiBudW1iZXI7IHN0YXJ0WDogbnVtYmVyOyBzdGFydFk6IG51bWJlcjsgdmlldzogT3ZlcnZpZXdWaWV3IH0gfCBudWxsID0gbnVsbDtcbiAgICAgICAgY29uc3QgY2FudmFzID0gdGhpcy4kLmNhbnZhcyEgYXMgSFRNTENhbnZhc0VsZW1lbnQ7XG4gICAgICAgIGNvbnN0IG92ZXJsYXBDYW52YXMgPSB0aGlzLiQub3ZlcmxhcENhbnZhcyEgYXMgSFRNTENhbnZhc0VsZW1lbnQ7XG4gICAgICAgIGNvbnN0IHBsYXliYWNrQ2FudmFzID0gdGhpcy4kLnBsYXliYWNrQ2FudmFzISBhcyBIVE1MQ2FudmFzRWxlbWVudDtcbiAgICAgICAgY29uc3QgZXhwb3J0Q2FudmFzID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnY2FudmFzJyk7XG4gICAgICAgIGxldCBsb2FkSWQgPSAwO1xuICAgICAgICBsZXQgbG9hZGluZyA9IGZhbHNlO1xuICAgICAgICBsZXQgZXhwb3J0aW5nID0gZmFsc2U7XG4gICAgICAgIGxldCBwbGF5YmFja1JlY3RzOiBSZW5kZXJTbGljZVtdID0gW107XG4gICAgICAgIGxldCBwbGF5YmFja0Vycm9yID0gJyc7XG4gICAgICAgIGNvbnN0IHBsYXlCdXR0b24gPSB0aGlzLiQucGxheUJ0biEgYXMgSFRNTEVsZW1lbnQgJiB7IGRpc2FibGVkOiBib29sZWFuIH07XG4gICAgICAgIGNvbnN0IHVwZGF0ZVBsYXlCdXR0b24gPSAoKSA9PiB7XG4gICAgICAgICAgICBwbGF5QnV0dG9uLmRpc2FibGVkID0gbG9hZGluZyB8fCBwbGF5YmFja1JlY3RzLmxlbmd0aCA9PT0gMCB8fCAhIXBsYXliYWNrRXJyb3I7XG4gICAgICAgICAgICBwbGF5QnV0dG9uLnRleHRDb250ZW50ID0gcGxheWVyLmlzUGxheWluZyA/ICfmmoLlgZwnIDogJ+aSreaUvic7XG4gICAgICAgICAgICBwbGF5QnV0dG9uLnNldEF0dHJpYnV0ZSgnYXJpYS1wcmVzc2VkJywgU3RyaW5nKHBsYXllci5pc1BsYXlpbmcpKTtcbiAgICAgICAgfTtcbiAgICAgICAgY29uc3QgcmVuZGVyUGxheWJhY2sgPSAoKSA9PiB7XG4gICAgICAgICAgICBpZiAoaW1nRWxlbWVudCkge1xuICAgICAgICAgICAgICAgIHRoaXMuJC5wbGF5YmFja0luZm8hLnRleHRDb250ZW50ID0gZHJhd0ZyYW1lKHBsYXliYWNrQ2FudmFzLCB0aGlzLiQucGxheWJhY2tBcmVhISxcbiAgICAgICAgICAgICAgICAgICAgaW1nRWxlbWVudCwgcGxheWJhY2tSZWN0cywgcGxheWVyLmluZGV4KTtcbiAgICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAgICAgdGhpcy4kLnBsYXliYWNrSW5mbyEudGV4dENvbnRlbnQgPSAnMCDluKcgwrcg5ouW5YWl5Zu+54mH5ZCO5pKt5pS+JztcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChwbGF5YmFja0Vycm9yKSB7XG4gICAgICAgICAgICAgICAgdGhpcy4kLnBsYXliYWNrSW5mbyEudGV4dENvbnRlbnQgPSBwbGF5YmFja0Vycm9yO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgdGhpcy4kLnBsYXliYWNrSW5mbyEuc2V0QXR0cmlidXRlKCdkYXRhLWVycm9yJywgU3RyaW5nKCEhcGxheWJhY2tFcnJvcikpO1xuICAgICAgICAgICAgdXBkYXRlUGxheUJ1dHRvbigpO1xuICAgICAgICB9O1xuICAgICAgICBjb25zdCBwbGF5ZXIgPSBuZXcgRnJhbWVQbGF5ZXIocmVuZGVyUGxheWJhY2ssIHtcbiAgICAgICAgICAgIG5vdzogKCkgPT4gcGVyZm9ybWFuY2Uubm93KCksXG4gICAgICAgICAgICByZXF1ZXN0OiBjYWxsYmFjayA9PiByZXF1ZXN0QW5pbWF0aW9uRnJhbWUoY2FsbGJhY2spLFxuICAgICAgICAgICAgY2FuY2VsOiBpZCA9PiBjYW5jZWxBbmltYXRpb25GcmFtZShpZCksXG4gICAgICAgIH0pO1xuXG4gICAgICAgIGNvbnN0IHJlYWRDcm9wID0gKCk6IENyb3BNYXJnaW4gPT4ge1xuICAgICAgICAgICAgY29uc3QgcGFyc2UgPSAoZWxlbWVudD86IEhUTUxJbnB1dEVsZW1lbnQpID0+IHtcbiAgICAgICAgICAgICAgICBjb25zdCB2YWx1ZSA9IE51bWJlcihlbGVtZW50Py52YWx1ZSk7XG4gICAgICAgICAgICAgICAgcmV0dXJuIE51bWJlci5pc0Zpbml0ZSh2YWx1ZSkgPyB2YWx1ZSA6IDA7XG4gICAgICAgICAgICB9O1xuICAgICAgICAgICAgcmV0dXJuIHtcbiAgICAgICAgICAgICAgICB0b3A6IHBhcnNlKHRoaXMuJC5jcm9wVG9wIGFzIEhUTUxJbnB1dEVsZW1lbnQgfCB1bmRlZmluZWQpLFxuICAgICAgICAgICAgICAgIGJvdHRvbTogcGFyc2UodGhpcy4kLmNyb3BCb3R0b20gYXMgSFRNTElucHV0RWxlbWVudCB8IHVuZGVmaW5lZCksXG4gICAgICAgICAgICAgICAgbGVmdDogcGFyc2UodGhpcy4kLmNyb3BMZWZ0IGFzIEhUTUxJbnB1dEVsZW1lbnQgfCB1bmRlZmluZWQpLFxuICAgICAgICAgICAgICAgIHJpZ2h0OiBwYXJzZSh0aGlzLiQuY3JvcFJpZ2h0IGFzIEhUTUxJbnB1dEVsZW1lbnQgfCB1bmRlZmluZWQpLFxuICAgICAgICAgICAgfTtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCBzZXRTdGF0dXMgPSAobWVzc2FnZTogc3RyaW5nLCBlcnJvciA9IGZhbHNlKSA9PiB7XG4gICAgICAgICAgICB0aGlzLiQuc3RhdHVzIS50ZXh0Q29udGVudCA9IG1lc3NhZ2U7XG4gICAgICAgICAgICB0aGlzLiQuc3RhdHVzIS5zZXRBdHRyaWJ1dGUoJ2RhdGEtZXJyb3InLCBTdHJpbmcoZXJyb3IpKTtcbiAgICAgICAgICAgIHRoaXMuJC5zdGF0dXMhLnRpdGxlID0gbWVzc2FnZTtcbiAgICAgICAgfTtcbiAgICAgICAgY29uc3QgdXBkYXRlT3ZlcnZpZXdDb250cm9scyA9ICgpID0+IHtcbiAgICAgICAgICAgIHRoaXMuJC56b29tVmFsdWUhLnRleHRDb250ZW50ID0gYCR7TWF0aC5yb3VuZChvdmVydmlld1ZpZXcuem9vbSAqIDEwMCl9JWA7XG4gICAgICAgICAgICAodGhpcy4kLnJlc2V0Wm9vbUJ0biEgYXMgSFRNTEVsZW1lbnQgJiB7IGRpc2FibGVkOiBib29sZWFuIH0pLmRpc2FibGVkID0gIWltZ0VsZW1lbnQgfHwgbG9hZGluZyB8fCBleHBvcnRpbmcgfHwgISFkcmFnZ2luZyB8fCAhIXBhbm5pbmcgfHxcbiAgICAgICAgICAgICAgICBvdmVydmlld1ZpZXcuem9vbSA9PT0gMSAmJiBvdmVydmlld1ZpZXcub2Zmc2V0WCA9PT0gMCAmJiBvdmVydmlld1ZpZXcub2Zmc2V0WSA9PT0gMDtcbiAgICAgICAgfTtcbiAgICAgICAgY29uc3QgdXBkYXRlRXhwb3J0QnV0dG9ucyA9ICgpID0+IHtcbiAgICAgICAgICAgIGxldCB2YWxpZCA9IGZhbHNlO1xuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBjb25zdCByZWN0cyA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgICAgICB2YWxpZCA9ICFhbGlnbm1lbnRFbmFibGVkIHx8IHJlY3RzLmV2ZXJ5KChfLCBpbmRleCkgPT4gYW5jaG9yc1tpbmRleF0pO1xuICAgICAgICAgICAgICAgIGlmICh2YWxpZCAmJiBhbGlnbm1lbnRFbmFibGVkKSB7XG4gICAgICAgICAgICAgICAgICAgIHJlYWRBbGlnbm1lbnQocmVjdHMpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH0gY2F0Y2ggeyB2YWxpZCA9IGZhbHNlOyAvKiBJbnZhbGlkIHNldHRpbmdzIGFyZSBleHBsYWluZWQgYnkgZHJhd0ltYWdlLiAqLyB9XG4gICAgICAgICAgICBmb3IgKGNvbnN0IGtleSBvZiBbJ3NsaWNlQnRuJywgJ3BsaXN0QnRuJ10gYXMgY29uc3QpIHtcbiAgICAgICAgICAgICAgICAodGhpcy4kW2tleV0hIGFzIEhUTUxFbGVtZW50ICYgeyBkaXNhYmxlZDogYm9vbGVhbiB9KS5kaXNhYmxlZCA9IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmcgfHwgISFwYW5uaW5nIHx8ICFpbWdFbGVtZW50IHx8ICF2YWxpZDtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGZvciAoY29uc3Qga2V5IG9mIFsncm93JywgJ2NvbHVtbicsICdjcm9wVG9wJywgJ2Nyb3BCb3R0b20nLCAnY3JvcExlZnQnLCAnY3JvcFJpZ2h0JywgJ3Bvd2VyT2ZUd28nLCAnZWRnZVBhZGRpbmcnXSBhcyBjb25zdCkge1xuICAgICAgICAgICAgICAgICh0aGlzLiRba2V5XSEgYXMgSFRNTElucHV0RWxlbWVudCkuZGlzYWJsZWQgPSBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhIWRyYWdnaW5nIHx8ICEhcGFubmluZztcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgICh0aGlzLiQucGlja0NlbnRlckJ0biEgYXMgSFRNTEVsZW1lbnQgJiB7IGRpc2FibGVkOiBib29sZWFuIH0pLmRpc2FibGVkID0gbG9hZGluZyB8fCBleHBvcnRpbmcgfHwgISFkcmFnZ2luZyB8fCAhIXBhbm5pbmcgfHwgIWltZ0VsZW1lbnQ7XG4gICAgICAgICAgICAodGhpcy4kLnJlc2V0Q2VudGVyQnRuISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfSkuZGlzYWJsZWQgPSBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhIWRyYWdnaW5nIHx8ICEhcGFubmluZyB8fCAhYWxpZ25tZW50RW5hYmxlZDtcbiAgICAgICAgICAgICh0aGlzLiQucmVzZXRHcmlkQnRuISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfSkuZGlzYWJsZWQgPSBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhIWRyYWdnaW5nIHx8ICEhcGFubmluZyB8fCAhaW1nRWxlbWVudCB8fFxuICAgICAgICAgICAgICAgICghY3VzdG9tR3JpZC5jb2x1bW5zICYmICFjdXN0b21HcmlkLnJvd3MpO1xuICAgICAgICAgICAgdXBkYXRlT3ZlcnZpZXdDb250cm9scygpO1xuICAgICAgICB9O1xuICAgICAgICBjb25zdCByZWZyZXNoT3V0cHV0cyA9IGFzeW5jIChkaXJlY3Rvcnk6IHN0cmluZykgPT4ge1xuICAgICAgICAgICAgY29uc3QgYXNzZXRQYXRoID0gcmVsYXRpdmUoam9pbihFZGl0b3IuUHJvamVjdC5wYXRoLCAnYXNzZXRzJyksIGRpcmVjdG9yeSk7XG4gICAgICAgICAgICBpZiAoaXNBYnNvbHV0ZShhc3NldFBhdGgpIHx8IGFzc2V0UGF0aCA9PT0gJy4uJyB8fCBhc3NldFBhdGguc3RhcnRzV2l0aCgnLi4vJykgfHwgYXNzZXRQYXRoLnN0YXJ0c1dpdGgoJy4uXFxcXCcpKSB7XG4gICAgICAgICAgICAgICAgcmV0dXJuIGZhbHNlO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgY29uc3QgdXJsID0gYGRiOi8vYXNzZXRzJHthc3NldFBhdGggPyBgLyR7YXNzZXRQYXRoLnJlcGxhY2UoL1xcXFwvZywgJy8nKX1gIDogJyd9YDtcbiAgICAgICAgICAgIGNvbnN0IHJlZnJlc2hlZCA9IGF3YWl0IEVkaXRvci5NZXNzYWdlLnJlcXVlc3QoJ2Fzc2V0LWRiJywgJ3JlZnJlc2gtYXNzZXQnLCB1cmwpO1xuICAgICAgICAgICAgaWYgKCFyZWZyZXNoZWQpIHtcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+i1hOa6kOaVsOaNruW6k+acquWujOaIkOWIt+aWsOOAgicpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgcmV0dXJuIHRydWU7XG4gICAgICAgIH07XG4gICAgICAgIHBhbmVsQ2xvc2VHdWFyZHMuc2V0KHRoaXMsICgpID0+IHtcbiAgICAgICAgICAgIGlmIChleHBvcnRpbmcpIHtcbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoJ+ato+WcqOWvvOWHuu+8jOivt+WujOaIkOWQjuWGjeWFs+mXremdouadv+OAgicpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgcmV0dXJuICFleHBvcnRpbmc7XG4gICAgICAgIH0pO1xuXG4gICAgICAgIGNvbnN0IHJlYWRTbGljZXMgPSAoKSA9PiB7XG4gICAgICAgICAgICBjb25zdCByb3dzID0gTnVtYmVyKCh0aGlzLiQucm93ISBhcyBIVE1MSW5wdXRFbGVtZW50KS52YWx1ZSk7XG4gICAgICAgICAgICBjb25zdCBjb2x1bW5zID0gTnVtYmVyKCh0aGlzLiQuY29sdW1uISBhcyBIVE1MSW5wdXRFbGVtZW50KS52YWx1ZSk7XG4gICAgICAgICAgICBjb25zdCBjcm9wID0gcmVhZENyb3AoKTtcbiAgICAgICAgICAgIGNvbnN0IGtleSA9IEpTT04uc3RyaW5naWZ5KFtpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByb3dzLCBjb2x1bW5zLCBjcm9wXSk7XG4gICAgICAgICAgICBjb25zdCBzYW1lU2V0dGluZ3MgPSBrZXkgPT09IGdyaWRTZXR0aW5nc0tleTtcbiAgICAgICAgICAgIGNvbnN0IHJlY3RzID0gY29tcHV0ZVNsaWNlcyhpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByb3dzLCBjb2x1bW5zLCBjcm9wLCBzYW1lU2V0dGluZ3MgPyBjdXN0b21HcmlkIDoge30pO1xuICAgICAgICAgICAgaWYgKCFzYW1lU2V0dGluZ3MpIHtcbiAgICAgICAgICAgICAgICBpZiAoZ3JpZFNldHRpbmdzS2V5KSB7XG4gICAgICAgICAgICAgICAgICAgIGFuY2hvcnMgPSBbXTtcbiAgICAgICAgICAgICAgICAgICAgc2VsZWN0ZWRBbmNob3IgPSAtMTtcbiAgICAgICAgICAgICAgICAgICAgcGlja2luZyA9IGFsaWdubWVudEVuYWJsZWQ7XG4gICAgICAgICAgICAgICAgICAgIGNvbnRpbnVvdXNQaWNraW5nID0gZmFsc2U7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIGN1c3RvbUdyaWQgPSB7fTtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgICAgICBncmlkU2V0dGluZ3NLZXkgPSBrZXk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICByZXR1cm4gcmVjdHM7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgaW1hZ2VTdGF0dXMgPSAoKSA9PiBgJHt0ZXh0dXJlRmlsZU5hbWV9IMK3ICR7aW1nTmF0aXZlV2lkdGh9IMOXICR7aW1nTmF0aXZlSGVpZ2h0fSDCtyDmi5blhaXmlrDlm77niYflj6/mm7/mjaJgO1xuXG4gICAgICAgIGNvbnN0IHJlYWRBbGlnbm1lbnQgPSAocmVjdHM6IFJlbmRlclNsaWNlW10pID0+IHtcbiAgICAgICAgICAgIGlmICghYWxpZ25tZW50RW5hYmxlZCkgeyByZXR1cm4gbnVsbDsgfVxuICAgICAgICAgICAgaWYgKCFzb3VyY2VQaXhlbHMpIHtcbiAgICAgICAgICAgICAgICB2YWxpZGF0ZUNhbnZhc1NpemUoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCk7XG4gICAgICAgICAgICAgICAgY29uc3QgYW5hbHlzaXNDYW52YXMgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdjYW52YXMnKTtcbiAgICAgICAgICAgICAgICBhbmFseXNpc0NhbnZhcy53aWR0aCA9IGltZ05hdGl2ZVdpZHRoO1xuICAgICAgICAgICAgICAgIGFuYWx5c2lzQ2FudmFzLmhlaWdodCA9IGltZ05hdGl2ZUhlaWdodDtcbiAgICAgICAgICAgICAgICBjb25zdCBjb250ZXh0ID0gYW5hbHlzaXNDYW52YXMuZ2V0Q29udGV4dCgnMmQnLCB7IHdpbGxSZWFkRnJlcXVlbnRseTogdHJ1ZSB9KTtcbiAgICAgICAgICAgICAgICBpZiAoIWNvbnRleHQpIHsgdGhyb3cgbmV3IEVycm9yKCfml6Dms5Xor7vlj5bljp/lm77nmoTpgI/mmI7lg4/ntKDkv6Hmga/jgIInKTsgfVxuICAgICAgICAgICAgICAgIGNvbnRleHQuZHJhd0ltYWdlKGltZ0VsZW1lbnQsIDAsIDApO1xuICAgICAgICAgICAgICAgIHNvdXJjZVBpeGVscyA9IGNvbnRleHQuZ2V0SW1hZ2VEYXRhKDAsIDAsIGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQpLmRhdGE7XG4gICAgICAgICAgICAgICAgYW5hbHlzaXNDYW52YXMud2lkdGggPSBhbmFseXNpc0NhbnZhcy5oZWlnaHQgPSAxO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgY29uc3Qga2V5ID0gSlNPTi5zdHJpbmdpZnkocmVjdHMpO1xuICAgICAgICAgICAgaWYgKGNvbnRlbnRLZXkgIT09IGtleSkge1xuICAgICAgICAgICAgICAgIGNvbnRlbnRCb3VuZHMgPSBmaW5kQ29udGVudEJvdW5kcyhpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCBzb3VyY2VQaXhlbHMsIHJlY3RzKTtcbiAgICAgICAgICAgICAgICBjb250ZW50S2V5ID0ga2V5O1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgcmV0dXJuIGNvbXB1dGVBbGlnbm1lbnQocmVjdHMsIGFuY2hvcnMsICh0aGlzLiQucG93ZXJPZlR3byEgYXMgSFRNTElucHV0RWxlbWVudCkuY2hlY2tlZCxcbiAgICAgICAgICAgICAgICBOdW1iZXIoKHRoaXMuJC5lZGdlUGFkZGluZyEgYXMgSFRNTElucHV0RWxlbWVudCkudmFsdWUpLCBjb250ZW50Qm91bmRzKTtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCB1cGRhdGVBbGlnbm1lbnRJbmZvID0gKHJlY3RzOiBSZW5kZXJTbGljZVtdLCBsYXlvdXQgPSByZWFkQWxpZ25tZW50KHJlY3RzKSkgPT4ge1xuICAgICAgICAgICAgY29uc3QgY291bnQgPSByZWN0cy5maWx0ZXIoKF8sIGluZGV4KSA9PiBhbmNob3JzW2luZGV4XSkubGVuZ3RoO1xuICAgICAgICAgICAgdGhpcy4kLnBpY2tDZW50ZXJCdG4hLnRleHRDb250ZW50ID0gcGlja2luZyA/ICfnu5PmnZ/ngrnpgIknIDogYWxpZ25tZW50RW5hYmxlZCA/ICfosIPmlbTph43lkIjngrknIDogJ+eCuemAiemHjeWQiOeCuSc7XG4gICAgICAgICAgICB0aGlzLiQucGlja0NlbnRlckJ0biEuc2V0QXR0cmlidXRlKCdhcmlhLXByZXNzZWQnLCBTdHJpbmcocGlja2luZykpO1xuICAgICAgICAgICAgdGhpcy4kLnByZXZpZXdJbWchLnNldEF0dHJpYnV0ZSgnZGF0YS1waWNraW5nJywgU3RyaW5nKHBpY2tpbmcpKTtcbiAgICAgICAgICAgIGNvbnN0IG5leHQgPSByZWN0cy5maW5kKChfLCBpbmRleCkgPT4gIWFuY2hvcnNbaW5kZXhdKTtcbiAgICAgICAgICAgIGNvbnN0IHNlbGVjdGVkID0gcmVjdHNbc2VsZWN0ZWRBbmNob3JdO1xuICAgICAgICAgICAgY29uc3QgcG9pbnQgPSBhbmNob3JzW3NlbGVjdGVkQW5jaG9yXTtcbiAgICAgICAgICAgIGNvbnN0IHNlbGVjdGlvbiA9IHNlbGVjdGVkICYmIHBvaW50ID8gYCDCtyDnrKwgJHtzZWxlY3RlZC5yb3cgKyAxfSDooYznrKwgJHtzZWxlY3RlZC5jb2wgKyAxfSDliJfpgInngrkgKCR7cG9pbnQueH0sICR7cG9pbnQueX0p77yM5pa55ZCR6ZSu5Y+v5b6u6LCDYCA6ICcnO1xuICAgICAgICAgICAgY29uc3QgY29tcGxldGVkID0gcGlja2luZyAmJiBjb250aW51b3VzUGlja2luZyA/ICfvvIzmraPlnKjmjIHnu63osIPmlbTvvJvlrozmiJDlkI7ngrnlh7vigJznu5PmnZ/ngrnpgInigJ0nIDogJ++8jOWPr+WvvOWHuuaIlumHjeaWsOeCuemAieS/ruatoyc7XG4gICAgICAgICAgICB0aGlzLiQuYWxpZ25tZW50SW5mbyEudGV4dENvbnRlbnQgPSBsYXlvdXRcbiAgICAgICAgICAgICAgICA/IGDlt7LngrkgJHtjb3VudH0gLyAke3JlY3RzLmxlbmd0aH0g5binJHtuZXh0ID8gYO+8jOivt+eCueesrCAke25leHQucm93ICsgMX0g6KGM56ysICR7bmV4dC5jb2wgKyAxfSDliJfvvJvmnKrngrnlrozkuI3og73lr7zlh7pgIDogY29tcGxldGVkfSDCtyDlhoXlrrkgJHtsYXlvdXQuY29udGVudFdpZHRofSDDlyAke2xheW91dC5jb250ZW50SGVpZ2h0fSBweCDCtyDmr4/luKcgJHtsYXlvdXQuZnJhbWVXaWR0aH0gw5cgJHtsYXlvdXQuZnJhbWVIZWlnaHR9IHB4IMK3IOWunumZheeVmeeZvSDlt6Yke2xheW91dC5wYWRkaW5nLmxlZnR9IOWPsyR7bGF5b3V0LnBhZGRpbmcucmlnaHR9IOS4iiR7bGF5b3V0LnBhZGRpbmcudG9wfSDkuIske2xheW91dC5wYWRkaW5nLmJvdHRvbX0gcHggwrcg6YeN5ZCI54K5ICgke2xheW91dC5hbmNob3IueH0sICR7bGF5b3V0LmFuY2hvci55fSkgwrcg5Zu+6ZuGICR7bGF5b3V0LnRleHR1cmVXaWR0aH0gw5cgJHtsYXlvdXQudGV4dHVyZUhlaWdodH0gcHgke3NlbGVjdGlvbn1gXG4gICAgICAgICAgICAgICAgOiAn6K6+572u6KGM5YiX5ZCO54K54oCc54K56YCJ6YeN5ZCI54K54oCd77yM5Zyo5q+P5qC855qE55u45ZCM6YOo5L2N5ZCE54K55LiA5qyh44CC5oyJ5Y+v6KeB5YOP57Sg5pS257Sn6L6555WM77yM5YaN5re75Yqg6L6557yY55WZ55m977yb5pS55Y+Y6KGM5YiX5oiW6L656Led5Lya5riF6Zmk6YCJ54K544CCJztcbiAgICAgICAgICAgIHRoaXMuJC5hbGlnbm1lbnRJbmZvIS5zZXRBdHRyaWJ1dGUoJ2RhdGEtZXJyb3InLCAnZmFsc2UnKTtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCB1cGRhdGVHcmlkSW5mbyA9IChyZWN0czogU2xpY2VSZWN0W10pID0+IHtcbiAgICAgICAgICAgIGNvbnN0IHdpZHRocyA9IHJlY3RzLmZpbHRlcihyZWN0ID0+IHJlY3Qucm93ID09PSAwKS5tYXAocmVjdCA9PiByZWN0LndpZHRoKTtcbiAgICAgICAgICAgIGNvbnN0IGhlaWdodHMgPSByZWN0cy5maWx0ZXIocmVjdCA9PiByZWN0LmNvbCA9PT0gMCkubWFwKHJlY3QgPT4gcmVjdC5oZWlnaHQpO1xuICAgICAgICAgICAgY29uc3Qgc3VtbWFyaXplID0gKHZhbHVlczogbnVtYmVyW10pID0+IHZhbHVlcy5zbGljZSgwLCAxMikuam9pbignIC8gJykgKyAodmFsdWVzLmxlbmd0aCA+IDEyID8gJyAvIOKApicgOiAnJyk7XG4gICAgICAgICAgICBjb25zdCBhY3RpdmUgPSBkcmFnZ2luZz8uYm91bmRhcnkgfHwgaG92ZXJlZEJvdW5kYXJ5IHx8IHNlbGVjdGVkQm91bmRhcnk7XG4gICAgICAgICAgICBjb25zdCBjb29yZGluYXRlID0gYWN0aXZlID8gKGFjdGl2ZS5heGlzID09PSAnY29sdW1uJyA/IGdyaWRMaW5lcyhyZWN0cykuY29sdW1ucyA6IGdyaWRMaW5lcyhyZWN0cykucm93cylbYWN0aXZlLmluZGV4XSA6IHVuZGVmaW5lZDtcbiAgICAgICAgICAgIHRoaXMuJC5ncmlkSW5mbyEudGV4dENvbnRlbnQgPSBg5YiX5a69ICR7c3VtbWFyaXplKHdpZHRocyl9IHB4IMK3IOihjOmrmCAke3N1bW1hcml6ZShoZWlnaHRzKX0gcHgke2FjdGl2ZSAmJiBjb29yZGluYXRlICE9PSB1bmRlZmluZWRcbiAgICAgICAgICAgICAgICA/IGAgwrcg56ysICR7YWN0aXZlLmluZGV4ICsgMX0g5p2hJHthY3RpdmUuYXhpcyA9PT0gJ2NvbHVtbicgPyAn56uWJyA6ICfmqKonfee6vyAke2FjdGl2ZS5heGlzID09PSAnY29sdW1uJyA/ICd4JyA6ICd5J309JHtjb29yZGluYXRlfSBweO+8jOaWueWQkemUruW+ruiwg++8jFNoaWZ0IOWKoOmAn2BcbiAgICAgICAgICAgICAgICA6ICcgwrcg5ouW5Yqo57qi6Imy56uW57q/6LCD5YiX5a6944CB5qiq57q/6LCD6KGM6auY77yb5q+P5qC86Iez5bCRIDEgcHgnfWA7XG4gICAgICAgICAgICBjYW52YXMuc2V0QXR0cmlidXRlKCdkYXRhLWdyaWQtYXhpcycsIChkcmFnZ2luZz8uYm91bmRhcnkgfHwgaG92ZXJlZEJvdW5kYXJ5KT8uYXhpcyB8fCAnJyk7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgZHJhd0ltYWdlID0gKHVwZGF0ZVN0YXR1cyA9IGZhbHNlLCByZXNldFBsYXliYWNrID0gZmFsc2UpID0+IHtcbiAgICAgICAgICAgIGlmICghaW1nRWxlbWVudCkge1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgY29uc3QgcmVjdHMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICAgICAgY29uc3QgbGF5b3V0ID0gY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJlY3RzKTtcbiAgICAgICAgICAgICAgICBjb25zdCBhbGlnbm1lbnQgPSByZWFkQWxpZ25tZW50KHJlY3RzKTtcbiAgICAgICAgICAgICAgICBjb25zdCBmcmFtZXMgPSBhbGlnbm1lbnQ/LmZyYW1lcyB8fCByZWN0cztcbiAgICAgICAgICAgICAgICBkcmF3T3ZlcnZpZXcoY2FudmFzLCB0aGlzLiQucHJldmlld0ltZyEsIGltZ0VsZW1lbnQsIHJlY3RzLCBsYXlvdXQsIGFsaWdubWVudEVuYWJsZWQgPyBhbmNob3JzIDogW10sIHBpY2tpbmcsXG4gICAgICAgICAgICAgICAgICAgIGRyYWdnaW5nPy5ib3VuZGFyeSB8fCBob3ZlcmVkQm91bmRhcnkgfHwgc2VsZWN0ZWRCb3VuZGFyeSwgb3ZlcnZpZXdWaWV3KTtcbiAgICAgICAgICAgICAgICB1cGRhdGVHcmlkSW5mbyhyZWN0cyk7XG4gICAgICAgICAgICAgICAgY29uc3Qgb3BhY2l0eSA9IE51bWJlcigodGhpcy4kLm92ZXJsYXBPcGFjaXR5ISBhcyBIVE1MSW5wdXRFbGVtZW50KS52YWx1ZSk7XG4gICAgICAgICAgICAgICAgdGhpcy4kLm9wYWNpdHlWYWx1ZSEudGV4dENvbnRlbnQgPSBgJHtNYXRoLnJvdW5kKG9wYWNpdHkgKiAxMDApfSVgO1xuICAgICAgICAgICAgICAgIHRoaXMuJC5vdmVybGFwSW5mbyEudGV4dENvbnRlbnQgPSBkcmF3T3ZlcmxhcChvdmVybGFwQ2FudmFzLCB0aGlzLiQub3ZlcmxhcEFyZWEhLCBpbWdFbGVtZW50LCBmcmFtZXMsIG9wYWNpdHkpO1xuICAgICAgICAgICAgICAgIHBsYXliYWNrUmVjdHMgPSBvcmRlclNsaWNlcyhmcmFtZXMsXG4gICAgICAgICAgICAgICAgICAgICh0aGlzLiQucGxheWJhY2tPcmRlciEgYXMgSFRNTFNlbGVjdEVsZW1lbnQpLnZhbHVlID09PSAnY29sdW1uJyA/ICdjb2x1bW4nIDogJ3JvdycpO1xuICAgICAgICAgICAgICAgIGlmIChyZXNldFBsYXliYWNrKSB7XG4gICAgICAgICAgICAgICAgICAgIHBsYXllci5zZXRGcmFtZXMocGxheWJhY2tSZWN0cy5sZW5ndGgpO1xuICAgICAgICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAgICAgICAgIHJlbmRlclBsYXliYWNrKCk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIHVwZGF0ZUFsaWdubWVudEluZm8ocmVjdHMsIGFsaWdubWVudCk7XG4gICAgICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICAgICAgICAgIGlmICh1cGRhdGVTdGF0dXMpIHtcbiAgICAgICAgICAgICAgICAgICAgc2V0U3RhdHVzKGAke2ltYWdlU3RhdHVzKCl9JHtsYXlvdXQuZXhwYW5kZWQgPyBgIMK3IOaJqei+ueW6leWbviAke2xheW91dC53aWR0aH0gw5cgJHtsYXlvdXQuaGVpZ2h0fWAgOiAnJ31gKTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICAgICAgICAgIGNvbnN0IG1lc3NhZ2UgPSBlcnJvciBpbnN0YW5jZW9mIEVycm9yID8gZXJyb3IubWVzc2FnZSA6IFN0cmluZyhlcnJvcik7XG4gICAgICAgICAgICAgICAgZHJhd092ZXJ2aWV3KGNhbnZhcywgdGhpcy4kLnByZXZpZXdJbWchLCBpbWdFbGVtZW50LCBbXSwgY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIFtdKSxcbiAgICAgICAgICAgICAgICAgICAgW10sIGZhbHNlLCBudWxsLCBvdmVydmlld1ZpZXcpO1xuICAgICAgICAgICAgICAgIGRyYXdPdmVybGFwKG92ZXJsYXBDYW52YXMsIHRoaXMuJC5vdmVybGFwQXJlYSEsIGltZ0VsZW1lbnQsIFtdLCAwLjM1KTtcbiAgICAgICAgICAgICAgICB0aGlzLiQub3ZlcmxhcEluZm8hLnRleHRDb250ZW50ID0gbWVzc2FnZTtcbiAgICAgICAgICAgICAgICBwbGF5YmFja1JlY3RzID0gW107XG4gICAgICAgICAgICAgICAgcGxheWVyLnNldEZyYW1lcygwKTtcbiAgICAgICAgICAgICAgICB0aGlzLiQucGxheWJhY2tJbmZvIS50ZXh0Q29udGVudCA9IG1lc3NhZ2U7XG4gICAgICAgICAgICAgICAgdGhpcy4kLmFsaWdubWVudEluZm8hLnRleHRDb250ZW50ID0gbWVzc2FnZTtcbiAgICAgICAgICAgICAgICB0aGlzLiQuYWxpZ25tZW50SW5mbyEuc2V0QXR0cmlidXRlKCdkYXRhLWVycm9yJywgJ3RydWUnKTtcbiAgICAgICAgICAgICAgICBmb3IgKGNvbnN0IGtleSBvZiBbJ3NsaWNlQnRuJywgJ3BsaXN0QnRuJ10gYXMgY29uc3QpIHtcbiAgICAgICAgICAgICAgICAgICAgKHRoaXMuJFtrZXldISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfSkuZGlzYWJsZWQgPSB0cnVlO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMobWVzc2FnZSwgdHJ1ZSk7XG4gICAgICAgICAgICB9XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgcmVkcmF3R3JpZCA9ICgpID0+IHtcbiAgICAgICAgICAgIGlmICghaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGxldCByZWN0czogU2xpY2VSZWN0W107XG4gICAgICAgICAgICB0cnkgeyByZWN0cyA9IHJlYWRTbGljZXMoKTsgfSBjYXRjaCB7IHJldHVybjsgfVxuICAgICAgICAgICAgZHJhd092ZXJ2aWV3KGNhbnZhcywgdGhpcy4kLnByZXZpZXdJbWchLCBpbWdFbGVtZW50LCByZWN0cyxcbiAgICAgICAgICAgICAgICBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcmVjdHMpLCBhbGlnbm1lbnRFbmFibGVkID8gYW5jaG9ycyA6IFtdLCBwaWNraW5nLFxuICAgICAgICAgICAgICAgIGRyYWdnaW5nPy5ib3VuZGFyeSB8fCBob3ZlcmVkQm91bmRhcnkgfHwgc2VsZWN0ZWRCb3VuZGFyeSwgb3ZlcnZpZXdWaWV3KTtcbiAgICAgICAgICAgIHVwZGF0ZUdyaWRJbmZvKHJlY3RzKTtcbiAgICAgICAgICAgIHVwZGF0ZU92ZXJ2aWV3Q29udHJvbHMoKTtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCBncmlkUG9pbnRlciA9IChldmVudDogeyBjbGllbnRYOiBudW1iZXI7IGNsaWVudFk6IG51bWJlciB9LCByZWN0czogU2xpY2VSZWN0W10pID0+IHtcbiAgICAgICAgICAgIGNvbnN0IGJvdW5kcyA9IGNhbnZhcy5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcbiAgICAgICAgICAgIGlmICghYm91bmRzLndpZHRoIHx8ICFib3VuZHMuaGVpZ2h0KSB7IHJldHVybiBudWxsOyB9XG4gICAgICAgICAgICBjb25zdCBsYXlvdXQgPSBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcmVjdHMpO1xuICAgICAgICAgICAgY29uc3QgcG9pbnQgPSBvdmVydmlld1NvdXJjZVBvaW50KGNhbnZhcy53aWR0aCwgY2FudmFzLmhlaWdodCwgbGF5b3V0LFxuICAgICAgICAgICAgICAgIChldmVudC5jbGllbnRYIC0gYm91bmRzLmxlZnQpICogY2FudmFzLndpZHRoIC8gYm91bmRzLndpZHRoLFxuICAgICAgICAgICAgICAgIChldmVudC5jbGllbnRZIC0gYm91bmRzLnRvcCkgKiBjYW52YXMuaGVpZ2h0IC8gYm91bmRzLmhlaWdodCwgb3ZlcnZpZXdWaWV3KTtcbiAgICAgICAgICAgIGNvbnN0IHNjYWxlID0gb3ZlcnZpZXdUcmFuc2Zvcm0oY2FudmFzLndpZHRoLCBjYW52YXMuaGVpZ2h0LCBsYXlvdXQsIG92ZXJ2aWV3Vmlldykuc2NhbGU7XG4gICAgICAgICAgICBjb25zdCBoaXQgPSBoaXRHcmlkQm91bmRhcnkocmVjdHMsIHBvaW50LngsIHBvaW50LnksXG4gICAgICAgICAgICAgICAgNiAqIGNhbnZhcy53aWR0aCAvIGJvdW5kcy53aWR0aCAvIHNjYWxlLCA2ICogY2FudmFzLmhlaWdodCAvIGJvdW5kcy5oZWlnaHQgLyBzY2FsZSk7XG4gICAgICAgICAgICByZXR1cm4geyBwb2ludCwgaGl0IH07XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgcmVzZXRPdmVydmlldyA9ICgpID0+IHtcbiAgICAgICAgICAgIGlmICghaW1nRWxlbWVudCB8fCBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZyB8fCBwYW5uaW5nKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgb3ZlcnZpZXdWaWV3ID0geyB6b29tOiAxLCBvZmZzZXRYOiAwLCBvZmZzZXRZOiAwIH07XG4gICAgICAgICAgICBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICB9O1xuICAgICAgICB0aGlzLiQucmVzZXRab29tQnRuIS5vbmNsaWNrID0gcmVzZXRPdmVydmlldztcbiAgICAgICAgdGhpcy4kLnByZXZpZXdJbWchLmFkZEV2ZW50TGlzdGVuZXIoJ3doZWVsJywgZXZlbnQgPT4ge1xuICAgICAgICAgICAgaWYgKCFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgIGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8IHBhbm5pbmcgfHwgIWV2ZW50LmRlbHRhWSkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGxldCByZWN0czogU2xpY2VSZWN0W107XG4gICAgICAgICAgICB0cnkgeyByZWN0cyA9IHJlYWRTbGljZXMoKTsgfSBjYXRjaCB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgYm91bmRzID0gY2FudmFzLmdldEJvdW5kaW5nQ2xpZW50UmVjdCgpO1xuICAgICAgICAgICAgaWYgKCFib3VuZHMud2lkdGggfHwgIWJvdW5kcy5oZWlnaHQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBsYXlvdXQgPSBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcmVjdHMpO1xuICAgICAgICAgICAgY29uc3QgZGVsdGEgPSBldmVudC5kZWx0YVkgKiAoZXZlbnQuZGVsdGFNb2RlID09PSAxID8gMTYgOiBldmVudC5kZWx0YU1vZGUgPT09IDIgPyBjYW52YXMuaGVpZ2h0IDogMSk7XG4gICAgICAgICAgICBvdmVydmlld1ZpZXcgPSB6b29tT3ZlcnZpZXdBdChjYW52YXMud2lkdGgsIGNhbnZhcy5oZWlnaHQsIGxheW91dCwgb3ZlcnZpZXdWaWV3LFxuICAgICAgICAgICAgICAgIE1hdGguZXhwKE1hdGgubWF4KC0xLCBNYXRoLm1pbigxLCAtZGVsdGEgKiAwLjAwMikpKSxcbiAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WCAtIGJvdW5kcy5sZWZ0KSAqIGNhbnZhcy53aWR0aCAvIGJvdW5kcy53aWR0aCxcbiAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WSAtIGJvdW5kcy50b3ApICogY2FudmFzLmhlaWdodCAvIGJvdW5kcy5oZWlnaHQpO1xuICAgICAgICAgICAgaG92ZXJlZEJvdW5kYXJ5ID0gZ3JpZFBvaW50ZXIoZXZlbnQsIHJlY3RzKT8uaGl0IHx8IG51bGw7XG4gICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgIH0sIHsgcGFzc2l2ZTogZmFsc2UgfSk7XG5cbiAgICAgICAgY29uc3QgdXBkYXRlT3ZlcnZpZXdQYW4gPSAoZXZlbnQ6IHsgY2xpZW50WDogbnVtYmVyOyBjbGllbnRZOiBudW1iZXIgfSkgPT4ge1xuICAgICAgICAgICAgaWYgKCFwYW5uaW5nKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgYm91bmRzID0gY2FudmFzLmdldEJvdW5kaW5nQ2xpZW50UmVjdCgpO1xuICAgICAgICAgICAgb3ZlcnZpZXdWaWV3ID0gcGFuT3ZlcnZpZXdCeShib3VuZHMud2lkdGgsIGJvdW5kcy5oZWlnaHQsIHBhbm5pbmcudmlldyxcbiAgICAgICAgICAgICAgICBldmVudC5jbGllbnRYIC0gcGFubmluZy5zdGFydFgsIGV2ZW50LmNsaWVudFkgLSBwYW5uaW5nLnN0YXJ0WSk7XG4gICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgIH07XG4gICAgICAgIGNvbnN0IGZpbmlzaE92ZXJ2aWV3UGFuID0gKGNhbmNlbCA9IGZhbHNlKSA9PiB7XG4gICAgICAgICAgICBpZiAoIXBhbm5pbmcpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBwYW4gPSBwYW5uaW5nO1xuICAgICAgICAgICAgcGFubmluZyA9IG51bGw7XG4gICAgICAgICAgICBpZiAoY2FuY2VsKSB7IG92ZXJ2aWV3VmlldyA9IHBhbi52aWV3OyB9XG4gICAgICAgICAgICBjYW52YXMuc2V0QXR0cmlidXRlKCdkYXRhLXBhbm5pbmcnLCAnZmFsc2UnKTtcbiAgICAgICAgICAgIGlmIChjYW52YXMuaGFzUG9pbnRlckNhcHR1cmUocGFuLnBvaW50ZXJJZCkpIHsgY2FudmFzLnJlbGVhc2VQb2ludGVyQ2FwdHVyZShwYW4ucG9pbnRlcklkKTsgfVxuICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IGFwcGx5Qm91bmRhcnkgPSAoYm91bmRhcnk6IEdyaWRCb3VuZGFyeSwgcG9zaXRpb246IG51bWJlcikgPT4ge1xuICAgICAgICAgICAgY29uc3QgcHJldmlvdXMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICBjb25zdCBuZXh0TGluZXMgPSBtb3ZlR3JpZEJvdW5kYXJ5KHByZXZpb3VzLCBib3VuZGFyeSwgcG9zaXRpb24pO1xuICAgICAgICAgICAgaWYgKEpTT04uc3RyaW5naWZ5KG5leHRMaW5lcykgPT09IEpTT04uc3RyaW5naWZ5KGdyaWRMaW5lcyhwcmV2aW91cykpKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY3VzdG9tR3JpZCA9IG5leHRMaW5lcztcbiAgICAgICAgICAgIGNvbnN0IG5leHQgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICBhbmNob3JzID0gcmViYXNlU2xpY2VQb2ludHMoZHJhZ2dpbmc/LnJlY3RzIHx8IHByZXZpb3VzLCBuZXh0LCBkcmFnZ2luZz8uYW5jaG9ycyB8fCBhbmNob3JzKTtcbiAgICAgICAgICAgIGlmIChzZWxlY3RlZEFuY2hvciA+PSAwICYmICFhbmNob3JzW3NlbGVjdGVkQW5jaG9yXSkgeyBzZWxlY3RlZEFuY2hvciA9IC0xOyB9XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgZmluaXNoQm91bmRhcnlEcmFnID0gKGNhbmNlbCA9IGZhbHNlKSA9PiB7XG4gICAgICAgICAgICBpZiAoIWRyYWdnaW5nKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgZHJhZyA9IGRyYWdnaW5nO1xuICAgICAgICAgICAgZHJhZ2dpbmcgPSBudWxsO1xuICAgICAgICAgICAgaWYgKGdyaWREcmF3SGFuZGxlICE9PSBudWxsKSB7IGNhbmNlbEFuaW1hdGlvbkZyYW1lKGdyaWREcmF3SGFuZGxlKTsgZ3JpZERyYXdIYW5kbGUgPSBudWxsOyB9XG4gICAgICAgICAgICBpZiAoY2FuY2VsKSB7XG4gICAgICAgICAgICAgICAgY3VzdG9tR3JpZCA9IGRyYWcubGluZXM7XG4gICAgICAgICAgICAgICAgYW5jaG9ycyA9IGRyYWcuYW5jaG9ycztcbiAgICAgICAgICAgICAgICBwaWNraW5nID0gZHJhZy5waWNraW5nO1xuICAgICAgICAgICAgfSBlbHNlIGlmIChhbGlnbm1lbnRFbmFibGVkICYmIHJlYWRTbGljZXMoKS5zb21lKChfLCBpbmRleCkgPT4gIWFuY2hvcnNbaW5kZXhdKSkge1xuICAgICAgICAgICAgICAgIHBpY2tpbmcgPSB0cnVlO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKGNhbnZhcy5oYXNQb2ludGVyQ2FwdHVyZShkcmFnLnBvaW50ZXJJZCkpIHsgY2FudmFzLnJlbGVhc2VQb2ludGVyQ2FwdHVyZShkcmFnLnBvaW50ZXJJZCk7IH1cbiAgICAgICAgICAgIGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSk7XG4gICAgICAgIH07XG5cbiAgICAgICAgdGhpcy4kLnJlc2V0R3JpZEJ0biEub25jbGljayA9ICgpID0+IHtcbiAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZyB8fCBwYW5uaW5nIHx8ICFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgcHJldmlvdXMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICBjdXN0b21HcmlkID0ge307XG4gICAgICAgICAgICBjb25zdCBuZXh0ID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgYW5jaG9ycyA9IHJlYmFzZVNsaWNlUG9pbnRzKHByZXZpb3VzLCBuZXh0LCBhbmNob3JzKTtcbiAgICAgICAgICAgIHNlbGVjdGVkQm91bmRhcnkgPSBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgaWYgKGFsaWdubWVudEVuYWJsZWQgJiYgbmV4dC5zb21lKChfLCBpbmRleCkgPT4gIWFuY2hvcnNbaW5kZXhdKSkgeyBwaWNraW5nID0gdHJ1ZTsgfVxuICAgICAgICAgICAgZHJhd0ltYWdlKHRydWUsIHRydWUpO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVyZG93bicsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChldmVudC5idXR0b24gPT09IDEpIHtcbiAgICAgICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgICAgIGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZyB8fCBwYW5uaW5nIHx8ICFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgICAgIHBhbm5pbmcgPSB7IHBvaW50ZXJJZDogZXZlbnQucG9pbnRlcklkLCBzdGFydFg6IGV2ZW50LmNsaWVudFgsIHN0YXJ0WTogZXZlbnQuY2xpZW50WSwgdmlldzogeyAuLi5vdmVydmlld1ZpZXcgfSB9O1xuICAgICAgICAgICAgICAgIGhvdmVyZWRCb3VuZGFyeSA9IG51bGw7XG4gICAgICAgICAgICAgICAgY2FudmFzLnNldEF0dHJpYnV0ZSgnZGF0YS1wYW5uaW5nJywgJ3RydWUnKTtcbiAgICAgICAgICAgICAgICBjYW52YXMuc2V0UG9pbnRlckNhcHR1cmUoZXZlbnQucG9pbnRlcklkKTtcbiAgICAgICAgICAgICAgICBjYW52YXMuZm9jdXMoKTtcbiAgICAgICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChldmVudC5idXR0b24gIT09IDAgfHwgbG9hZGluZyB8fCBleHBvcnRpbmcgfHwgZHJhZ2dpbmcgfHwgcGFubmluZyB8fCAhaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGxldCByZWN0czogU2xpY2VSZWN0W107XG4gICAgICAgICAgICB0cnkgeyByZWN0cyA9IHJlYWRTbGljZXMoKTsgfSBjYXRjaCB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgbG9jYXRpb24gPSBncmlkUG9pbnRlcihldmVudCwgcmVjdHMpO1xuICAgICAgICAgICAgc3VwcHJlc3NHcmlkQ2xpY2sgPSBmYWxzZTtcbiAgICAgICAgICAgIGlmICghbG9jYXRpb24/LmhpdCkge1xuICAgICAgICAgICAgICAgIHNlbGVjdGVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgZXZlbnQuc3RvcFByb3BhZ2F0aW9uKCk7XG4gICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gaG92ZXJlZEJvdW5kYXJ5ID0gbG9jYXRpb24uaGl0O1xuICAgICAgICAgICAgc2VsZWN0ZWRBbmNob3IgPSAtMTtcbiAgICAgICAgICAgIHN1cHByZXNzR3JpZENsaWNrID0gdHJ1ZTtcbiAgICAgICAgICAgIGRyYWdnaW5nID0ge1xuICAgICAgICAgICAgICAgIGJvdW5kYXJ5OiBsb2NhdGlvbi5oaXQsIHBvaW50ZXJJZDogZXZlbnQucG9pbnRlcklkLCByZWN0cyxcbiAgICAgICAgICAgICAgICBhbmNob3JzOiBhbmNob3JzLm1hcChwb2ludCA9PiBwb2ludCA/IHsgLi4ucG9pbnQgfSA6IHVuZGVmaW5lZCksXG4gICAgICAgICAgICAgICAgbGluZXM6IGN1c3RvbUdyaWQsIHBpY2tpbmcsXG4gICAgICAgICAgICB9O1xuICAgICAgICAgICAgY2FudmFzLnNldFBvaW50ZXJDYXB0dXJlKGV2ZW50LnBvaW50ZXJJZCk7XG4gICAgICAgICAgICBjYW52YXMuZm9jdXMoKTtcbiAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgICAgIHVwZGF0ZUV4cG9ydEJ1dHRvbnMoKTtcbiAgICAgICAgfSk7XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVybW92ZScsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGlmIChwYW5uaW5nKSB7XG4gICAgICAgICAgICAgICAgaWYgKHBhbm5pbmcucG9pbnRlcklkICE9PSBldmVudC5wb2ludGVySWQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBpZiAoIShldmVudC5idXR0b25zICYgNCkpIHsgZmluaXNoT3ZlcnZpZXdQYW4oKTsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgdXBkYXRlT3ZlcnZpZXdQYW4oZXZlbnQpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGxldCByZWN0czogU2xpY2VSZWN0W107XG4gICAgICAgICAgICB0cnkgeyByZWN0cyA9IHJlYWRTbGljZXMoKTsgfSBjYXRjaCB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgbG9jYXRpb24gPSBncmlkUG9pbnRlcihldmVudCwgcmVjdHMpO1xuICAgICAgICAgICAgaWYgKCFsb2NhdGlvbikgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGlmIChkcmFnZ2luZyAmJiBkcmFnZ2luZy5wb2ludGVySWQgPT09IGV2ZW50LnBvaW50ZXJJZCkge1xuICAgICAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgYXBwbHlCb3VuZGFyeShkcmFnZ2luZy5ib3VuZGFyeSwgZHJhZ2dpbmcuYm91bmRhcnkuYXhpcyA9PT0gJ2NvbHVtbicgPyBsb2NhdGlvbi5wb2ludC54IDogbG9jYXRpb24ucG9pbnQueSk7XG4gICAgICAgICAgICAgICAgaWYgKGdyaWREcmF3SGFuZGxlID09PSBudWxsKSB7XG4gICAgICAgICAgICAgICAgICAgIGdyaWREcmF3SGFuZGxlID0gcmVxdWVzdEFuaW1hdGlvbkZyYW1lKCgpID0+IHsgZ3JpZERyYXdIYW5kbGUgPSBudWxsOyBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpOyB9KTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICB9IGVsc2UgaWYgKEpTT04uc3RyaW5naWZ5KGhvdmVyZWRCb3VuZGFyeSkgIT09IEpTT04uc3RyaW5naWZ5KGxvY2F0aW9uLmhpdCkpIHtcbiAgICAgICAgICAgICAgICBob3ZlcmVkQm91bmRhcnkgPSBsb2NhdGlvbi5oaXQ7XG4gICAgICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICAgICAgfVxuICAgICAgICB9KTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJ1cCcsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChwYW5uaW5nPy5wb2ludGVySWQgPT09IGV2ZW50LnBvaW50ZXJJZCkge1xuICAgICAgICAgICAgICAgIHVwZGF0ZU92ZXJ2aWV3UGFuKGV2ZW50KTtcbiAgICAgICAgICAgICAgICBmaW5pc2hPdmVydmlld1BhbigpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmICghZHJhZ2dpbmcgfHwgZHJhZ2dpbmcucG9pbnRlcklkICE9PSBldmVudC5wb2ludGVySWQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBsb2NhdGlvbiA9IGdyaWRQb2ludGVyKGV2ZW50LCByZWFkU2xpY2VzKCkpO1xuICAgICAgICAgICAgaWYgKGxvY2F0aW9uKSB7IGFwcGx5Qm91bmRhcnkoZHJhZ2dpbmcuYm91bmRhcnksIGRyYWdnaW5nLmJvdW5kYXJ5LmF4aXMgPT09ICdjb2x1bW4nID8gbG9jYXRpb24ucG9pbnQueCA6IGxvY2F0aW9uLnBvaW50LnkpOyB9XG4gICAgICAgICAgICBmaW5pc2hCb3VuZGFyeURyYWcoKTtcbiAgICAgICAgfSk7XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVyY2FuY2VsJywgZXZlbnQgPT4ge1xuICAgICAgICAgICAgaWYgKHBhbm5pbmc/LnBvaW50ZXJJZCA9PT0gZXZlbnQucG9pbnRlcklkKSB7IGZpbmlzaE92ZXJ2aWV3UGFuKHRydWUpOyB9XG4gICAgICAgICAgICBpZiAoZHJhZ2dpbmc/LnBvaW50ZXJJZCA9PT0gZXZlbnQucG9pbnRlcklkKSB7IGZpbmlzaEJvdW5kYXJ5RHJhZyh0cnVlKTsgfVxuICAgICAgICB9KTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ2xvc3Rwb2ludGVyY2FwdHVyZScsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChwYW5uaW5nPy5wb2ludGVySWQgPT09IGV2ZW50LnBvaW50ZXJJZCkgeyBmaW5pc2hPdmVydmlld1BhbigpOyB9XG4gICAgICAgICAgICBpZiAoZHJhZ2dpbmc/LnBvaW50ZXJJZCA9PT0gZXZlbnQucG9pbnRlcklkKSB7IGZpbmlzaEJvdW5kYXJ5RHJhZygpOyB9XG4gICAgICAgIH0pO1xuICAgICAgICBjYW52YXMuYWRkRXZlbnRMaXN0ZW5lcignYXV4Y2xpY2snLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAoZXZlbnQuYnV0dG9uID09PSAxKSB7IGV2ZW50LnByZXZlbnREZWZhdWx0KCk7IGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpOyB9XG4gICAgICAgIH0pO1xuICAgICAgICBjYW52YXMuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcmxlYXZlJywgKCkgPT4ge1xuICAgICAgICAgICAgaWYgKCFkcmFnZ2luZyAmJiAhcGFubmluZyAmJiBob3ZlcmVkQm91bmRhcnkpIHsgaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDsgcmVkcmF3R3JpZCgpOyB9XG4gICAgICAgIH0pO1xuXG4gICAgICAgIGNvbnN0IGV4cG9ydENvbnRleHQgPSAod2lkdGg6IG51bWJlciwgaGVpZ2h0OiBudW1iZXIpID0+IHtcbiAgICAgICAgICAgIHZhbGlkYXRlQ2FudmFzU2l6ZSh3aWR0aCwgaGVpZ2h0KTtcbiAgICAgICAgICAgIGV4cG9ydENhbnZhcy53aWR0aCA9IHdpZHRoO1xuICAgICAgICAgICAgZXhwb3J0Q2FudmFzLmhlaWdodCA9IGhlaWdodDtcbiAgICAgICAgICAgIGNvbnN0IGNvbnRleHQgPSBleHBvcnRDYW52YXMuZ2V0Q29udGV4dCgnMmQnKTtcbiAgICAgICAgICAgIGlmICghY29udGV4dCB8fCBleHBvcnRDYW52YXMud2lkdGggIT09IHdpZHRoIHx8IGV4cG9ydENhbnZhcy5oZWlnaHQgIT09IGhlaWdodCkge1xuICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcign5peg5rOV5Yib5bu65a+85Ye655S75biD77yM6K+35YeP5bCP5omp6L655bC65a+444CCJyk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBjb250ZXh0LmNsZWFyUmVjdCgwLCAwLCB3aWR0aCwgaGVpZ2h0KTtcbiAgICAgICAgICAgIGNvbnRleHQuaW1hZ2VTbW9vdGhpbmdFbmFibGVkID0gZmFsc2U7XG4gICAgICAgICAgICByZXR1cm4gY29udGV4dDtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCBwbmdCdWZmZXIgPSAoKSA9PiB7XG4gICAgICAgICAgICBjb25zdCBkYXRhID0gZXhwb3J0Q2FudmFzLnRvRGF0YVVSTCgnaW1hZ2UvcG5nJyk7XG4gICAgICAgICAgICBpZiAoIWRhdGEuc3RhcnRzV2l0aCgnZGF0YTppbWFnZS9wbmc7YmFzZTY0LCcpKSB7XG4gICAgICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCdQTkcg57yW56CB5aSx6LSl77yM6K+35YeP5bCP5omp6L655bC65a+444CCJyk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICByZXR1cm4gQnVmZmVyLmZyb20oZGF0YS5zcGxpdCgnLCcpWzFdLCAnYmFzZTY0Jyk7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgZGVjb2RlSW1hZ2UgPSAoc291cmNlOiBzdHJpbmcpID0+IG5ldyBQcm9taXNlPEhUTUxJbWFnZUVsZW1lbnQ+KChyZXNvbHZlLCByZWplY3QpID0+IHtcbiAgICAgICAgICAgIGNvbnN0IGltYWdlID0gbmV3IEltYWdlKCk7XG4gICAgICAgICAgICBpbWFnZS5vbmxvYWQgPSAoKSA9PiByZXNvbHZlKGltYWdlKTtcbiAgICAgICAgICAgIGltYWdlLm9uZXJyb3IgPSAoKSA9PiByZWplY3QobmV3IEVycm9yKCflm77niYfop6PnoIHlpLHotKXvvIzor7fnoa7orqTmlofku7bmsqHmnInmjZ/lnY/jgIInKSk7XG4gICAgICAgICAgICBpbWFnZS5zcmMgPSBzb3VyY2U7XG4gICAgICAgIH0pO1xuXG4gICAgICAgIHRoaXMuJC5waWNrQ2VudGVyQnRuIS5vbmNsaWNrID0gKCkgPT4ge1xuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8IHBhbm5pbmcgfHwgIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBiZWdpblBpY2tpbmcgPSAhcGlja2luZztcbiAgICAgICAgICAgIGNvbnRpbnVvdXNQaWNraW5nID0gZmFsc2U7XG4gICAgICAgICAgICBpZiAoYmVnaW5QaWNraW5nKSB7XG4gICAgICAgICAgICAgICAgdHJ5IHsgY29udGludW91c1BpY2tpbmcgPSByZWFkU2xpY2VzKCkuZXZlcnkoKF8sIGluZGV4KSA9PiBhbmNob3JzW2luZGV4XSk7IH1cbiAgICAgICAgICAgICAgICBjYXRjaCB7IC8qIGRyYXdJbWFnZSBrZWVwcyBncmlkIHZhbGlkYXRpb24gdmlzaWJsZS4gKi8gfVxuICAgICAgICAgICAgfVxuICAgICAgICAgICAgYWxpZ25tZW50RW5hYmxlZCA9IHRydWU7XG4gICAgICAgICAgICBwaWNraW5nID0gYmVnaW5QaWNraW5nO1xuICAgICAgICAgICAgZHJhd0ltYWdlKGZhbHNlLCB0cnVlKTtcbiAgICAgICAgfTtcbiAgICAgICAgdGhpcy4kLnJlc2V0Q2VudGVyQnRuIS5vbmNsaWNrID0gKCkgPT4ge1xuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8IHBhbm5pbmcpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBhbGlnbm1lbnRFbmFibGVkID0gZmFsc2U7XG4gICAgICAgICAgICBwaWNraW5nID0gZmFsc2U7XG4gICAgICAgICAgICBjb250aW51b3VzUGlja2luZyA9IGZhbHNlO1xuICAgICAgICAgICAgYW5jaG9ycyA9IFtdO1xuICAgICAgICAgICAgc2VsZWN0ZWRBbmNob3IgPSAtMTtcbiAgICAgICAgICAgIGRyYXdJbWFnZSh0cnVlLCB0cnVlKTtcbiAgICAgICAgfTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgZXZlbnQgPT4ge1xuICAgICAgICAgICAgaWYgKGV2ZW50LmJ1dHRvbiAhPT0gMCB8fCBwYW5uaW5nKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgaWYgKHN1cHByZXNzR3JpZENsaWNrKSB7IHN1cHByZXNzR3JpZENsaWNrID0gZmFsc2U7IHJldHVybjsgfVxuICAgICAgICAgICAgaWYgKCFwaWNraW5nIHx8IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBjb25zdCByZWN0cyA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgICAgICBjb25zdCBsYXlvdXQgPSBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcmVjdHMpO1xuICAgICAgICAgICAgICAgIGNvbnN0IGJvdW5kcyA9IGNhbnZhcy5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcbiAgICAgICAgICAgICAgICBpZiAoIWJvdW5kcy53aWR0aCB8fCAhYm91bmRzLmhlaWdodCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgICAgICBjb25zdCBwb2ludCA9IG92ZXJ2aWV3U291cmNlUG9pbnQoY2FudmFzLndpZHRoLCBjYW52YXMuaGVpZ2h0LCBsYXlvdXQsXG4gICAgICAgICAgICAgICAgICAgIChldmVudC5jbGllbnRYIC0gYm91bmRzLmxlZnQpICogY2FudmFzLndpZHRoIC8gYm91bmRzLndpZHRoLFxuICAgICAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WSAtIGJvdW5kcy50b3ApICogY2FudmFzLmhlaWdodCAvIGJvdW5kcy5oZWlnaHQsIG92ZXJ2aWV3Vmlldyk7XG4gICAgICAgICAgICAgICAgY29uc3QgaW5kZXggPSByZWN0cy5maW5kSW5kZXgocmVjdCA9PiBwb2ludC54ID49IHJlY3QueCAmJiBwb2ludC54IDwgcmVjdC54ICsgcmVjdC53aWR0aCAmJlxuICAgICAgICAgICAgICAgICAgICBwb2ludC55ID49IHJlY3QueSAmJiBwb2ludC55IDwgcmVjdC55ICsgcmVjdC5oZWlnaHQpO1xuICAgICAgICAgICAgICAgIGlmIChpbmRleCA8IDApIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgY29uc3QgcmVjdCA9IHJlY3RzW2luZGV4XTtcbiAgICAgICAgICAgICAgICBhbmNob3JzW2luZGV4XSA9IHtcbiAgICAgICAgICAgICAgICAgICAgeDogTWF0aC5tYXgoMCwgTWF0aC5taW4ocmVjdC53aWR0aCwgTWF0aC5yb3VuZChwb2ludC54IC0gcmVjdC54KSkpLFxuICAgICAgICAgICAgICAgICAgICB5OiBNYXRoLm1heCgwLCBNYXRoLm1pbihyZWN0LmhlaWdodCwgTWF0aC5yb3VuZChwb2ludC55IC0gcmVjdC55KSkpLFxuICAgICAgICAgICAgICAgIH07XG4gICAgICAgICAgICAgICAgc2VsZWN0ZWRBbmNob3IgPSBpbmRleDtcbiAgICAgICAgICAgICAgICBpZiAoIWNvbnRpbnVvdXNQaWNraW5nICYmIHJlY3RzLmV2ZXJ5KChfLCBmcmFtZSkgPT4gYW5jaG9yc1tmcmFtZV0pKSB7IHBpY2tpbmcgPSBmYWxzZTsgfVxuICAgICAgICAgICAgICAgIGNhbnZhcy5mb2N1cygpO1xuICAgICAgICAgICAgICAgIGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSk7XG4gICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cyhlcnJvciBpbnN0YW5jZW9mIEVycm9yID8gZXJyb3IubWVzc2FnZSA6IFN0cmluZyhlcnJvciksIHRydWUpO1xuICAgICAgICAgICAgfVxuICAgICAgICB9KTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ2tleWRvd24nLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAoZXZlbnQua2V5ID09PSAnRXNjYXBlJyAmJiBwYW5uaW5nKSB7XG4gICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBldmVudC5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBmaW5pc2hPdmVydmlld1Bhbih0cnVlKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAoZXZlbnQua2V5ID09PSAnRXNjYXBlJyAmJiBkcmFnZ2luZykge1xuICAgICAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZmluaXNoQm91bmRhcnlEcmFnKHRydWUpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZyB8fCBwYW5uaW5nKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgaWYgKCFldmVudC5jdHJsS2V5ICYmICFldmVudC5tZXRhS2V5ICYmIFsnKycsICc9JywgJy0nLCAnMCddLmluY2x1ZGVzKGV2ZW50LmtleSkpIHtcbiAgICAgICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgICAgIGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgICAgIGlmIChldmVudC5rZXkgPT09ICcwJykgeyByZXNldE92ZXJ2aWV3KCk7IHJldHVybjsgfVxuICAgICAgICAgICAgICAgIGlmICghaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgICAgICAgICBjb25zdCByZWN0cyA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgICAgICAgICAgb3ZlcnZpZXdWaWV3ID0gem9vbU92ZXJ2aWV3QXQoY2FudmFzLndpZHRoLCBjYW52YXMuaGVpZ2h0LFxuICAgICAgICAgICAgICAgICAgICAgICAgY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJlY3RzKSwgb3ZlcnZpZXdWaWV3LFxuICAgICAgICAgICAgICAgICAgICAgICAgZXZlbnQua2V5ID09PSAnLScgPyAxIC8gMS4yIDogMS4yLCBjYW52YXMud2lkdGggLyAyLCBjYW52YXMuaGVpZ2h0IC8gMik7XG4gICAgICAgICAgICAgICAgICAgIGhvdmVyZWRCb3VuZGFyeSA9IG51bGw7XG4gICAgICAgICAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgICAgICAgICB9IGNhdGNoIHsgLyogR3JpZCB2YWxpZGF0aW9uIHJlbWFpbnMgdmlzaWJsZSBpbiB0aGUgc3RhdHVzIGFyZWEuICovIH1cbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAoZXZlbnQua2V5ID09PSAnRXNjYXBlJyAmJiBzZWxlY3RlZEJvdW5kYXJ5KSB7XG4gICAgICAgICAgICAgICAgc2VsZWN0ZWRCb3VuZGFyeSA9IGhvdmVyZWRCb3VuZGFyeSA9IG51bGw7XG4gICAgICAgICAgICAgICAgcmVkcmF3R3JpZCgpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChzZWxlY3RlZEJvdW5kYXJ5KSB7XG4gICAgICAgICAgICAgICAgY29uc3QgdmVydGljYWwgPSBzZWxlY3RlZEJvdW5kYXJ5LmF4aXMgPT09ICdjb2x1bW4nO1xuICAgICAgICAgICAgICAgIGNvbnN0IGRlbHRhID0gZXZlbnQua2V5ID09PSAodmVydGljYWwgPyAnQXJyb3dMZWZ0JyA6ICdBcnJvd1VwJykgPyAtMVxuICAgICAgICAgICAgICAgICAgICA6IGV2ZW50LmtleSA9PT0gKHZlcnRpY2FsID8gJ0Fycm93UmlnaHQnIDogJ0Fycm93RG93bicpID8gMSA6IDA7XG4gICAgICAgICAgICAgICAgaWYgKGRlbHRhKSB7XG4gICAgICAgICAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IGxpbmVzID0gZ3JpZExpbmVzKHJlYWRTbGljZXMoKSk7XG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IHZhbHVlID0gKHZlcnRpY2FsID8gbGluZXMuY29sdW1ucyA6IGxpbmVzLnJvd3MpW3NlbGVjdGVkQm91bmRhcnkuaW5kZXhdO1xuICAgICAgICAgICAgICAgICAgICBhcHBseUJvdW5kYXJ5KHNlbGVjdGVkQm91bmRhcnksIHZhbHVlICsgZGVsdGEgKiAoZXZlbnQuc2hpZnRLZXkgPyAxMCA6IDEpKTtcbiAgICAgICAgICAgICAgICAgICAgaWYgKGFsaWdubWVudEVuYWJsZWQgJiYgcmVhZFNsaWNlcygpLnNvbWUoKF8sIGluZGV4KSA9PiAhYW5jaG9yc1tpbmRleF0pKSB7IHBpY2tpbmcgPSB0cnVlOyB9XG4gICAgICAgICAgICAgICAgICAgIGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhYWxpZ25tZW50RW5hYmxlZCB8fCAhYW5jaG9yc1tzZWxlY3RlZEFuY2hvcl0pIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBkZWx0YSA9IHsgQXJyb3dMZWZ0OiBbLTEsIDBdLCBBcnJvd1JpZ2h0OiBbMSwgMF0sIEFycm93VXA6IFswLCAtMV0sIEFycm93RG93bjogWzAsIDFdIH1bZXZlbnQua2V5XTtcbiAgICAgICAgICAgIGlmICghZGVsdGEpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgY29uc3QgcmVjdCA9IHJlYWRTbGljZXMoKVtzZWxlY3RlZEFuY2hvcl07XG4gICAgICAgICAgICBjb25zdCBwb2ludCA9IGFuY2hvcnNbc2VsZWN0ZWRBbmNob3JdITtcbiAgICAgICAgICAgIGNvbnN0IHN0ZXAgPSBldmVudC5zaGlmdEtleSA/IDEwIDogMTtcbiAgICAgICAgICAgIGFuY2hvcnNbc2VsZWN0ZWRBbmNob3JdID0ge1xuICAgICAgICAgICAgICAgIHg6IE1hdGgubWF4KDAsIE1hdGgubWluKHJlY3Qud2lkdGgsIHBvaW50LnggKyBkZWx0YVswXSAqIHN0ZXApKSxcbiAgICAgICAgICAgICAgICB5OiBNYXRoLm1heCgwLCBNYXRoLm1pbihyZWN0LmhlaWdodCwgcG9pbnQueSArIGRlbHRhWzFdICogc3RlcCkpLFxuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSk7XG4gICAgICAgIH0pO1xuICAgICAgICB0aGlzLiQucG93ZXJPZlR3byEuYWRkRXZlbnRMaXN0ZW5lcignY2hhbmdlJywgKCkgPT4gZHJhd0ltYWdlKGZhbHNlLCB0cnVlKSk7XG4gICAgICAgIHRoaXMuJC5lZGdlUGFkZGluZyEuYWRkRXZlbnRMaXN0ZW5lcignaW5wdXQnLCAoKSA9PiBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpKTtcblxuICAgICAgICBjb25zdCBleHBvcnRJbWFnZXMgPSBhc3luYyAoYXRsYXM6IGJvb2xlYW4pID0+IHtcbiAgICAgICAgICAgIGlmIChleHBvcnRpbmcpIHtcbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoJ+ato+WcqOWvvOWHuu+8jOivt+eojeWAmeOAgicpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChsb2FkaW5nKSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKCflm77niYfmraPlnKjliqDovb3vvIzor7fnqI3lgJnlho3lr7zlh7rjgIInKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAoIWltZ0VsZW1lbnQpIHtcbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoJ+ivt+WFiOaLluWFpeS4gOW8oOWbvueJh+OAgicsIHRydWUpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGV4cG9ydGluZyA9IHRydWU7XG4gICAgICAgICAgICB1cGRhdGVFeHBvcnRCdXR0b25zKCk7XG4gICAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgICAgIGNvbnN0IHJlY3RzID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgICAgIGNvbnN0IGltYWdlID0gaW1nRWxlbWVudDtcbiAgICAgICAgICAgICAgICBjb25zdCBkaXJlY3RvcnkgPSBmaWxlUGF0aDtcbiAgICAgICAgICAgICAgICBjb25zdCBuYW1lID0gZmlsZU5hbWU7XG4gICAgICAgICAgICAgICAgY29uc3QgbGF5b3V0ID0gY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJlY3RzKTtcbiAgICAgICAgICAgICAgICBjb25zdCBhbGlnbm1lbnQgPSByZWFkQWxpZ25tZW50KHJlY3RzKTtcbiAgICAgICAgICAgICAgICBpZiAoYWxpZ25tZW50ICYmICFyZWN0cy5ldmVyeSgoXywgaW5kZXgpID0+IGFuY2hvcnNbaW5kZXhdKSkge1xuICAgICAgICAgICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+ivt+WFiOWcqOavj+S4gOagvOS4reeCuemAiemHjeWQiOeCue+8jOWGjeWvvOWHuuOAgicpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBjb25zdCBmcmFtZXMgPSBhbGlnbm1lbnQ/LmZyYW1lcyB8fCByZWN0cztcbiAgICAgICAgICAgICAgICBjb25zdCByZW5kZXJTaGVldCA9ICh3aWR0aDogbnVtYmVyLCBoZWlnaHQ6IG51bWJlcikgPT4ge1xuICAgICAgICAgICAgICAgICAgICBjb25zdCBjb250ZXh0ID0gZXhwb3J0Q29udGV4dCh3aWR0aCwgaGVpZ2h0KTtcbiAgICAgICAgICAgICAgICAgICAgZm9yIChjb25zdCBmcmFtZSBvZiBmcmFtZXMpIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIGRyYXdTbGljZVBpeGVscyhjb250ZXh0LCBpbWFnZSwgZnJhbWUsIGZyYW1lLngsIGZyYW1lLnkpO1xuICAgICAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgICAgIHJldHVybiBwbmdCdWZmZXIoKTtcbiAgICAgICAgICAgICAgICB9O1xuICAgICAgICAgICAgICAgIGxldCBzYXZlZDogc3RyaW5nO1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cyhhdGxhcyA/ICfmraPlnKjnlJ/miJDlm77pm4bigKYnIDogJ+ato+WcqOWIh+WbvuKApicpO1xuICAgICAgICAgICAgICAgIGlmIChhdGxhcykge1xuICAgICAgICAgICAgICAgICAgICBjb25zdCB0ZXh0dXJlID0gYCR7bmFtZX1fYWxpZ25lZC5wbmdgO1xuICAgICAgICAgICAgICAgICAgICBpZiAoYWxpZ25tZW50KSB7XG4gICAgICAgICAgICAgICAgICAgICAgICBhd2FpdCB3cml0ZUZpbGUoam9pbihkaXJlY3RvcnksIHRleHR1cmUpLCByZW5kZXJTaGVldChhbGlnbm1lbnQudGV4dHVyZVdpZHRoLCBhbGlnbm1lbnQudGV4dHVyZUhlaWdodCkpO1xuICAgICAgICAgICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgICAgICAgICAgY29uc3QgY29udGV4dCA9IGV4cG9ydENvbnRleHQobGF5b3V0LndpZHRoLCBsYXlvdXQuaGVpZ2h0KTtcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnRleHQuZHJhd0ltYWdlKGltYWdlLCBsYXlvdXQub2Zmc2V0WCwgbGF5b3V0Lm9mZnNldFkpO1xuICAgICAgICAgICAgICAgICAgICAgICAgYXdhaXQgd3JpdGVGaWxlKGpvaW4oZGlyZWN0b3J5LCB0ZXh0dXJlKSwgcG5nQnVmZmVyKCkpO1xuICAgICAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IGF0bGFzUGF0aCA9IGpvaW4oZGlyZWN0b3J5LCBgJHtuYW1lfS5wbGlzdGApO1xuICAgICAgICAgICAgICAgICAgICBhd2FpdCB3cml0ZUZpbGUoYXRsYXNQYXRoLFxuICAgICAgICAgICAgICAgICAgICAgICAgY3JlYXRlUGxpc3QobmFtZSwgdGV4dHVyZSwgYWxpZ25tZW50Py50ZXh0dXJlV2lkdGggfHwgbGF5b3V0LndpZHRoLFxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIGFsaWdubWVudD8udGV4dHVyZUhlaWdodCB8fCBsYXlvdXQuaGVpZ2h0LCBhbGlnbm1lbnQ/LmZyYW1lcyB8fCBsYXlvdXQucmVjdHMpKTtcbiAgICAgICAgICAgICAgICAgICAgc2F2ZWQgPSBg5bey55Sf5oiQ5Zu+6ZuG77yaJHthdGxhc1BhdGh977yIJHtyZWN0cy5sZW5ndGh9IOW4p++8ie+8jOW6leWbviAke3RleHR1cmV977yIJHthbGlnbm1lbnQ/LnRleHR1cmVXaWR0aCB8fCBsYXlvdXQud2lkdGh9IMOXICR7YWxpZ25tZW50Py50ZXh0dXJlSGVpZ2h0IHx8IGxheW91dC5oZWlnaHR977yJJHthbGlnbm1lbnQgPyBg77yM5q+P5binICR7YWxpZ25tZW50LmZyYW1lV2lkdGh9IMOXICR7YWxpZ25tZW50LmZyYW1lSGVpZ2h0fWAgOiAnJ31gO1xuICAgICAgICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAgICAgICAgIGZvciAoY29uc3QgZnJhbWUgb2YgZnJhbWVzKSB7XG4gICAgICAgICAgICAgICAgICAgICAgICBjb25zdCBjb250ZXh0ID0gZXhwb3J0Q29udGV4dChmcmFtZS53aWR0aCwgZnJhbWUuaGVpZ2h0KTtcbiAgICAgICAgICAgICAgICAgICAgICAgIGRyYXdTbGljZVBpeGVscyhjb250ZXh0LCBpbWFnZSwgZnJhbWUsIDAsIDApO1xuICAgICAgICAgICAgICAgICAgICAgICAgYXdhaXQgd3JpdGVGaWxlKGpvaW4oZGlyZWN0b3J5LCBgJHtuYW1lfV8ke2ZyYW1lLnJvd31fJHtmcmFtZS5jb2x9LnBuZ2ApLCBwbmdCdWZmZXIoKSk7XG4gICAgICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICAgICAgc2F2ZWQgPSBg5bey5YiH5Ye6ICR7cmVjdHMubGVuZ3RofSDlvKDlsI/lm77liLDvvJoke2RpcmVjdG9yeX3vvIgke25hbWV9XzBfMC5wbmcke3JlY3RzLmxlbmd0aCA+IDEgPyAnIOetiScgOiAnJ33vvIkke2FsaWdubWVudCA/IGDvvIzmr4/luKcgJHthbGlnbm1lbnQuZnJhbWVXaWR0aH0gw5cgJHthbGlnbm1lbnQuZnJhbWVIZWlnaHR977yM6YeN5ZCI54K55LiA6Ie0YCA6ICcnfWA7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIHNldFN0YXR1cyhgJHtzYXZlZH0gwrcg5q2j5Zyo5Yi35paw6LWE5rqQ566h55CG5Zmo4oCmYCk7XG4gICAgICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgcmVmcmVzaGVkID0gYXdhaXQgcmVmcmVzaE91dHB1dHMoZGlyZWN0b3J5KTtcbiAgICAgICAgICAgICAgICAgICAgc2V0U3RhdHVzKGAke3NhdmVkfSDCtyAke3JlZnJlc2hlZCA/ICfotYTmupDnrqHnkIblmajlt7LliLfmlrAnIDogJ+WbvueJh+S9jeS6jumhueebriBhc3NldHMg55uu5b2V5aSW77yM6K+35Zyo5paH5Lu2566h55CG5Zmo5p+l55yLJ31gKTtcbiAgICAgICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICAgICAgICAgICAgICBzZXRTdGF0dXMoYCR7c2F2ZWR9IMK3IOi1hOa6kOeuoeeQhuWZqOWIt+aWsOWksei0pe+8miR7ZXJyb3IgaW5zdGFuY2VvZiBFcnJvciA/IGVycm9yLm1lc3NhZ2UgOiBTdHJpbmcoZXJyb3IpfWAsIHRydWUpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogU3RyaW5nKGVycm9yKSwgdHJ1ZSk7XG4gICAgICAgICAgICB9IGZpbmFsbHkge1xuICAgICAgICAgICAgICAgIGV4cG9ydGluZyA9IGZhbHNlO1xuICAgICAgICAgICAgICAgIHVwZGF0ZUV4cG9ydEJ1dHRvbnMoKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgfTtcblxuICAgICAgICB0aGlzLiQuc2xpY2VCdG4hLm9uY2xpY2sgPSAoKSA9PiBleHBvcnRJbWFnZXMoZmFsc2UpO1xuICAgICAgICB0aGlzLiQucGxpc3RCdG4hLm9uY2xpY2sgPSAoKSA9PiBleHBvcnRJbWFnZXModHJ1ZSk7XG5cbiAgICAgICAgY29uc3QgbG9hZERyb3BwZWRJbWFnZSA9IGFzeW5jIChpbmZvPzogRHJhZ0luZm8gfCBudWxsLCBmaWxlPzogRmlsZSkgPT4ge1xuICAgICAgICAgICAgaWYgKGV4cG9ydGluZykge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cygn5q2j5Zyo5a+85Ye677yM6K+356iN5YCZ5YaN5pu/5o2i5Zu+54mH44CCJyk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgZmluaXNoQm91bmRhcnlEcmFnKHRydWUpO1xuICAgICAgICAgICAgZmluaXNoT3ZlcnZpZXdQYW4odHJ1ZSk7XG4gICAgICAgICAgICBjb25zdCBjdXJyZW50TG9hZElkID0gKytsb2FkSWQ7XG4gICAgICAgICAgICBsb2FkaW5nID0gdHJ1ZTtcbiAgICAgICAgICAgIHVwZGF0ZUV4cG9ydEJ1dHRvbnMoKTtcbiAgICAgICAgICAgIHBsYXllci5wYXVzZSgpO1xuICAgICAgICAgICAgdXBkYXRlUGxheUJ1dHRvbigpO1xuICAgICAgICAgICAgc2V0U3RhdHVzKCfmraPlnKjor7vlj5blm77niYfigKYnKTtcbiAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgbGV0IGltYWdlUGF0aDogc3RyaW5nO1xuICAgICAgICAgICAgICAgIGlmIChmaWxlKSB7XG4gICAgICAgICAgICAgICAgICAgIGltYWdlUGF0aCA9IChmaWxlIGFzIEZpbGUgJiB7IHBhdGg/OiBzdHJpbmcgfSkucGF0aCB8fCAnJztcbiAgICAgICAgICAgICAgICAgICAgaWYgKCFpbWFnZVBhdGgpIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIGltYWdlUGF0aCA9IHJlcXVpcmUoJ2VsZWN0cm9uJykud2ViVXRpbHM/LmdldFBhdGhGb3JGaWxlKGZpbGUpIHx8ICcnO1xuICAgICAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgICAgIGlmICghaXNJbWFnZVBhdGgoZmlsZS5uYW1lKSB8fCAhaW1hZ2VQYXRoKSB7XG4gICAgICAgICAgICAgICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+ivt+aLluWFpeejgeebmOS4iueahCBQTkcg5oiWIEpQRyDlm77niYfmlofku7bjgIInKTtcbiAgICAgICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAgICAgICAgIGltYWdlUGF0aCA9IGF3YWl0IHJlc29sdmVJbWFnZVBhdGgoaW5mbywgdmFsdWUgPT4gRWRpdG9yLk1lc3NhZ2UucmVxdWVzdCgnYXNzZXQtZGInLCAncXVlcnktcGF0aCcsIHZhbHVlKSk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIGNvbnN0IGJ1ZmZlciA9IGF3YWl0IHJlYWRGaWxlKGltYWdlUGF0aCk7XG4gICAgICAgICAgICAgICAgY29uc3QgbWltZSA9IGV4dG5hbWUoaW1hZ2VQYXRoKS50b0xvd2VyQ2FzZSgpID09PSAnLnBuZycgPyAnaW1hZ2UvcG5nJyA6ICdpbWFnZS9qcGVnJztcbiAgICAgICAgICAgICAgICBpZiAoY3VycmVudExvYWRJZCAhPT0gbG9hZElkKSB7XG4gICAgICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgY29uc3QgaW1hZ2UgPSBhd2FpdCBkZWNvZGVJbWFnZShgZGF0YToke21pbWV9O2Jhc2U2NCwke2J1ZmZlci50b1N0cmluZygnYmFzZTY0Jyl9YCk7XG4gICAgICAgICAgICAgICAgaWYgKGN1cnJlbnRMb2FkSWQgIT09IGxvYWRJZCkge1xuICAgICAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIGltZ0VsZW1lbnQgPSBpbWFnZTtcbiAgICAgICAgICAgICAgICBvdmVydmlld1ZpZXcgPSB7IHpvb206IDEsIG9mZnNldFg6IDAsIG9mZnNldFk6IDAgfTtcbiAgICAgICAgICAgICAgICBzb3VyY2VQaXhlbHMgPSBudWxsO1xuICAgICAgICAgICAgICAgIGNvbnRlbnRLZXkgPSAnJztcbiAgICAgICAgICAgICAgICBpbWdOYXRpdmVXaWR0aCA9IGltYWdlLm5hdHVyYWxXaWR0aDtcbiAgICAgICAgICAgICAgICBpbWdOYXRpdmVIZWlnaHQgPSBpbWFnZS5uYXR1cmFsSGVpZ2h0O1xuICAgICAgICAgICAgICAgIGZpbGVQYXRoID0gZGlybmFtZShpbWFnZVBhdGgpO1xuICAgICAgICAgICAgICAgIGZpbGVOYW1lID0gYmFzZW5hbWUoaW1hZ2VQYXRoLCBleHRuYW1lKGltYWdlUGF0aCkpO1xuICAgICAgICAgICAgICAgIHRleHR1cmVGaWxlTmFtZSA9IGJhc2VuYW1lKGltYWdlUGF0aCk7XG4gICAgICAgICAgICAgICAgYW5jaG9ycyA9IFtdO1xuICAgICAgICAgICAgICAgIGFsaWdubWVudEVuYWJsZWQgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICBwaWNraW5nID0gZmFsc2U7XG4gICAgICAgICAgICAgICAgY29udGludW91c1BpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEFuY2hvciA9IC0xO1xuICAgICAgICAgICAgICAgIGdyaWRTZXR0aW5nc0tleSA9ICcnO1xuICAgICAgICAgICAgICAgIGN1c3RvbUdyaWQgPSB7fTtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgICAgICBkcmF3SW1hZ2UodHJ1ZSwgdHJ1ZSk7XG4gICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICAgICAgICAgIGlmIChjdXJyZW50TG9hZElkID09PSBsb2FkSWQpIHtcbiAgICAgICAgICAgICAgICAgICAgc2V0U3RhdHVzKGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogU3RyaW5nKGVycm9yKSwgdHJ1ZSk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSBmaW5hbGx5IHtcbiAgICAgICAgICAgICAgICBpZiAoY3VycmVudExvYWRJZCA9PT0gbG9hZElkKSB7XG4gICAgICAgICAgICAgICAgICAgIGxvYWRpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICAgICAgICAgICAgICB1cGRhdGVQbGF5QnV0dG9uKCk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfVxuICAgICAgICB9O1xuICAgICAgICBpbWFnZUxvYWRlcnMuc2V0KHRoaXMsIGxvYWREcm9wcGVkSW1hZ2UpO1xuXG4gICAgICAgIGlmKHRoaXMuJC5wcmV2aWV3SW1nKXtcbiAgICAgICAgICAgIGxldCBwcmV2aWV3SW1nID0gdGhpcy4kLnByZXZpZXdJbWc7XG4gICAgICAgICAgICBwcmV2aWV3SW1nLm9uZHJhZ2VudGVyID0gKGUpID0+IHtcbiAgICAgICAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZS5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBcbiAgICAgICAgICAgIH07XG4gICAgICAgICAgICBwcmV2aWV3SW1nLm9uZHJhZ292ZXIgPSAoZSkgPT4ge1xuICAgICAgICAgICAgICAgIGUucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBlLnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIHByZXZpZXdJbWcub25kcmFnbGVhdmUgPSAoZSkgPT4ge1xuICAgICAgICAgICAgICAgIFxuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIHByZXZpZXdJbWcub25kcm9wID0gYXN5bmMgKGUpID0+IHtcbiAgICAgICAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZS5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBjb25zdCBmaWxlID0gZS5kYXRhVHJhbnNmZXI/LmZpbGVzWzBdO1xuICAgICAgICAgICAgICAgIGNvbnN0IGluZm8gPSBjdXJyZW50RHJhZ0luZm8oKTtcbiAgICAgICAgICAgICAgICBhd2FpdCBsb2FkRHJvcHBlZEltYWdlKGluZm8sIGZpbGUpO1xuICAgICAgICAgICAgfTtcbiAgICAgICAgfVxuXG5cbiAgICAgICAgZm9yIChjb25zdCBrZXkgb2YgWydyb3cnLCAnY29sdW1uJywgJ2Nyb3BUb3AnLCAnY3JvcEJvdHRvbScsICdjcm9wTGVmdCcsICdjcm9wUmlnaHQnXSBhcyBjb25zdCkge1xuICAgICAgICAgICAgdGhpcy4kW2tleV0hLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4gZHJhd0ltYWdlKHRydWUsIHRydWUpKTtcbiAgICAgICAgfVxuICAgICAgICB0aGlzLiQub3ZlcmxhcE9wYWNpdHkhLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4gZHJhd0ltYWdlKHRydWUpKTtcbiAgICAgICAgdGhpcy4kLnBsYXliYWNrT3JkZXIhLmFkZEV2ZW50TGlzdGVuZXIoJ2NoYW5nZScsICgpID0+IGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSkpO1xuICAgICAgICB0aGlzLiQucGxheWJhY2tGcHMhLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4ge1xuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBwbGF5ZXIuc2V0RnBzKE51bWJlcigodGhpcy4kLnBsYXliYWNrRnBzISBhcyBIVE1MSW5wdXRFbGVtZW50KS52YWx1ZSkpO1xuICAgICAgICAgICAgICAgIHBsYXliYWNrRXJyb3IgPSAnJztcbiAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICAgICAgcGxheWVyLnBhdXNlKCk7XG4gICAgICAgICAgICAgICAgcGxheWJhY2tFcnJvciA9IGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogU3RyaW5nKGVycm9yKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJlbmRlclBsYXliYWNrKCk7XG4gICAgICAgIH0pO1xuICAgICAgICBwbGF5QnV0dG9uLm9uY2xpY2sgPSAoKSA9PiB7XG4gICAgICAgICAgICBpZiAocGxheUJ1dHRvbi5kaXNhYmxlZCkge1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChwbGF5ZXIuaXNQbGF5aW5nKSB7XG4gICAgICAgICAgICAgICAgcGxheWVyLnBhdXNlKCk7XG4gICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgIHBsYXllci5wbGF5KCk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICB1cGRhdGVQbGF5QnV0dG9uKCk7XG4gICAgICAgIH07XG4gICAgICAgIHVwZGF0ZVBsYXlCdXR0b24oKTtcbiAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICBjb25zdCByZXNpemUgPSAoKSA9PiBkcmF3SW1hZ2UoKTtcbiAgICAgICAgY29uc3Qgb2JzZXJ2ZXIgPSBuZXcgUmVzaXplT2JzZXJ2ZXIocmVzaXplKTtcbiAgICAgICAgb2JzZXJ2ZXIub2JzZXJ2ZSh0aGlzLiQucHJldmlld0ltZyEpO1xuICAgICAgICBvYnNlcnZlci5vYnNlcnZlKHRoaXMuJC5vdmVybGFwQXJlYSEpO1xuICAgICAgICBvYnNlcnZlci5vYnNlcnZlKHRoaXMuJC5wbGF5YmFja0FyZWEhKTtcbiAgICAgICAgd2luZG93LmFkZEV2ZW50TGlzdGVuZXIoJ3Jlc2l6ZScsIHJlc2l6ZSk7XG4gICAgICAgIHBhbmVsQ2xlYW51cHMuc2V0KHRoaXMsICgpID0+IHtcbiAgICAgICAgICAgIHBsYXllci5wYXVzZSgpO1xuICAgICAgICAgICAgaWYgKGdyaWREcmF3SGFuZGxlICE9PSBudWxsKSB7IGNhbmNlbEFuaW1hdGlvbkZyYW1lKGdyaWREcmF3SGFuZGxlKTsgZ3JpZERyYXdIYW5kbGUgPSBudWxsOyB9XG4gICAgICAgICAgICBjb25zdCBkcmFnID0gZHJhZ2dpbmc7XG4gICAgICAgICAgICBkcmFnZ2luZyA9IG51bGw7XG4gICAgICAgICAgICBpZiAoZHJhZyAmJiBjYW52YXMuaGFzUG9pbnRlckNhcHR1cmUoZHJhZy5wb2ludGVySWQpKSB7IGNhbnZhcy5yZWxlYXNlUG9pbnRlckNhcHR1cmUoZHJhZy5wb2ludGVySWQpOyB9XG4gICAgICAgICAgICBjb25zdCBwYW4gPSBwYW5uaW5nO1xuICAgICAgICAgICAgcGFubmluZyA9IG51bGw7XG4gICAgICAgICAgICBjYW52YXMuc2V0QXR0cmlidXRlKCdkYXRhLXBhbm5pbmcnLCAnZmFsc2UnKTtcbiAgICAgICAgICAgIGlmIChwYW4gJiYgY2FudmFzLmhhc1BvaW50ZXJDYXB0dXJlKHBhbi5wb2ludGVySWQpKSB7IGNhbnZhcy5yZWxlYXNlUG9pbnRlckNhcHR1cmUocGFuLnBvaW50ZXJJZCk7IH1cbiAgICAgICAgICAgIG9ic2VydmVyLmRpc2Nvbm5lY3QoKTtcbiAgICAgICAgICAgIHdpbmRvdy5yZW1vdmVFdmVudExpc3RlbmVyKCdyZXNpemUnLCByZXNpemUpO1xuICAgICAgICAgICAgbG9hZElkKys7XG4gICAgICAgIH0pO1xuICAgIH0sXG4gICAgYmVmb3JlQ2xvc2UoKSB7XG4gICAgICAgIHJldHVybiBwYW5lbENsb3NlR3VhcmRzLmdldCh0aGlzKT8uKCk7XG4gICAgfSxcbiAgICBjbG9zZSgpIHtcbiAgICAgICAgaW1hZ2VMb2FkZXJzLmRlbGV0ZSh0aGlzKTtcbiAgICAgICAgcGFuZWxDbGVhbnVwcy5nZXQodGhpcyk/LigpO1xuICAgICAgICBwYW5lbENsZWFudXBzLmRlbGV0ZSh0aGlzKTtcbiAgICAgICAgcGFuZWxDbG9zZUd1YXJkcy5kZWxldGUodGhpcyk7XG4gICAgfVxufSk7XG4iXX0=