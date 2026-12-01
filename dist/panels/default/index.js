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
            this.$.resetZoomBtn.disabled = !imgElement || loading || exporting || !!dragging ||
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
                this.$[key].disabled = loading || exporting || !!dragging || !imgElement || !valid;
            }
            for (const key of ['row', 'column', 'cropTop', 'cropBottom', 'cropLeft', 'cropRight', 'powerOfTwo', 'edgePadding']) {
                this.$[key].disabled = loading || exporting || !!dragging;
            }
            this.$.pickCenterBtn.disabled = loading || exporting || !!dragging || !imgElement;
            this.$.resetCenterBtn.disabled = loading || exporting || !!dragging || !alignmentEnabled;
            this.$.resetGridBtn.disabled = loading || exporting || !!dragging || !imgElement ||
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
            this.$.alignmentInfo.textContent = layout
                ? `已点 ${count} / ${rects.length} 帧${next ? `，请点第 ${next.row + 1} 行第 ${next.col + 1} 列；未点完不能导出` : '，可导出或重新点选修正'} · 内容 ${layout.contentWidth} × ${layout.contentHeight} px · 每帧 ${layout.frameWidth} × ${layout.frameHeight} px · 实际留白 左${layout.padding.left} 右${layout.padding.right} 上${layout.padding.top} 下${layout.padding.bottom} px · 重合点 (${layout.anchor.x}, ${layout.anchor.y}) · 图集 ${layout.textureWidth} × ${layout.textureHeight} px${selection}`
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
            if (!imgElement || loading || exporting || dragging) {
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
            if (loading || exporting || dragging || !event.deltaY) {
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
            if (loading || exporting || dragging || !imgElement) {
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
            if (event.button !== 0 || loading || exporting || !imgElement) {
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
            if (!dragging || dragging.pointerId !== event.pointerId) {
                return;
            }
            const location = gridPointer(event, readSlices());
            if (location) {
                applyBoundary(dragging.boundary, dragging.boundary.axis === 'column' ? location.point.x : location.point.y);
            }
            finishBoundaryDrag();
        });
        canvas.addEventListener('pointercancel', () => finishBoundaryDrag(true));
        canvas.addEventListener('lostpointercapture', () => finishBoundaryDrag());
        canvas.addEventListener('pointerleave', () => {
            if (!dragging && hoveredBoundary) {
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
            if (loading || exporting || !imgElement) {
                return;
            }
            alignmentEnabled = true;
            picking = !picking;
            drawImage(false, true);
        };
        this.$.resetCenterBtn.onclick = () => {
            if (loading || exporting) {
                return;
            }
            alignmentEnabled = false;
            picking = false;
            anchors = [];
            selectedAnchor = -1;
            drawImage(true, true);
        };
        canvas.addEventListener('click', event => {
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
                if (rects.every((_, frame) => anchors[frame])) {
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
            if (event.key === 'Escape' && dragging) {
                event.preventDefault();
                finishBoundaryDrag(true);
                return;
            }
            if (loading || exporting || dragging) {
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
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW5kZXguanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi8uLi9zb3VyY2UvcGFuZWxzL2RlZmF1bHQvaW5kZXgudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7QUFBQSx1Q0FBNkQ7QUFDN0QsK0JBQThFO0FBQzlFLDZDQUF1RTtBQUN2RSw2Q0FDeUU7QUFDekUsbUNBQXNDO0FBQ3RDLG1EQUM2RTtBQUM3RSxxREFBNEQ7QUFDNUQsdURBQXFJO0FBRXJJLE1BQU0sWUFBWSxHQUFHLElBQUksT0FBTyxFQUFrRSxDQUFDO0FBQ25HLE1BQU0sYUFBYSxHQUFHLElBQUksT0FBTyxFQUFzQixDQUFDO0FBQ3hELE1BQU0sZ0JBQWdCLEdBQUcsSUFBSSxPQUFPLEVBQXlCLENBQUM7QUFFOUQsU0FBUyxlQUFlO0lBQ3BCLE1BQU0sSUFBSSxHQUFJLE1BQU0sQ0FBQyxFQUF1RSxDQUFDLFFBQVEsQ0FBQztJQUN0RyxPQUFPLENBQUEsSUFBSSxhQUFKLElBQUksdUJBQUosSUFBSSxDQUFFLGVBQWUsRUFBQyxDQUFDLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQyxJQUFJLENBQUMsU0FBUyxDQUFDLElBQUksQ0FBQyxlQUFlLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUM7QUFDM0YsQ0FBQztBQUNEOzs7R0FHRztBQUNILHlGQUF5RjtBQUN6RixNQUFNLENBQUMsT0FBTyxHQUFHLE1BQU0sQ0FBQyxLQUFLLENBQUMsTUFBTSxDQUFDO0lBQ2pDLFNBQVMsRUFBRTtRQUNQLElBQUksS0FBSyxPQUFPLENBQUMsR0FBRyxDQUFDLE1BQU0sQ0FBQyxDQUFDLENBQUMsQ0FBQztRQUMvQixJQUFJLEtBQUssT0FBTyxDQUFDLEdBQUcsQ0FBQyxNQUFNLENBQUMsQ0FBQyxDQUFDLENBQUM7S0FDbEM7SUFDRCxRQUFRLEVBQUUsSUFBQSx1QkFBWSxFQUFDLElBQUEsV0FBSSxFQUFDLFNBQVMsRUFBRSw2Q0FBNkMsQ0FBQyxFQUFFLE9BQU8sQ0FBQztJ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LFlBQVksQ0FBQyxjQUFjLEVBQUUsTUFBTSxDQUFDLE9BQU8sQ0FBQyxDQUFDLENBQUM7WUFDakUsTUFBTSxJQUFJLEdBQUcsS0FBSyxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsRUFBRSxLQUFLLEVBQUUsRUFBRSxDQUFDLENBQUMsT0FBTyxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUM7WUFDdkQsTUFBTSxRQUFRLEdBQUcsS0FBSyxDQUFDLGNBQWMsQ0FBQyxDQUFDO1lBQ3ZDLE1BQU0sS0FBSyxHQUFHLE9BQU8sQ0FBQyxjQUFjLENBQUMsQ0FBQztZQUN0QyxNQUFNLFNBQVMsR0FBRyxRQUFRLElBQUksS0FBSyxDQUFDLENBQUMsQ0FBQyxRQUFRLFFBQVEsQ0FBQyxHQUFHLEdBQUcsQ0FBQyxPQUFPLFFBQVEsQ0FBQyxHQUFHLEdBQUcsQ0FBQyxTQUFTLEtBQUssQ0FBQyxDQUFDLEtBQUssS0FBSyxDQUFDLENBQUMsVUFBVSxDQUFDLENBQUMsQ0FBQyxFQUFFLENBQUM7WUFDakksSUFBSSxDQUFDLENBQUMsQ0FBQyxhQUFjLENBQUMsV0FBVyxHQUFHLE1BQU07Z0JBQ3RDLENBQUMsQ0FBQyxNQUFNLEtBQUssTUFBTSxLQUFLLENBQUMsTUFBTSxLQUFLLElBQUksQ0FBQyxDQUFDLENBQUMsUUFBUSxJQUFJLENBQUMsR0FBRyxHQUFHLENBQUMsT0FBTyxJQUFJLENBQUMsR0FBRyxHQUFHLENBQUMsWUFBWSxDQUFDLENBQUMsQ0FBQyxhQUFhLFNBQVMsTUFBTSxDQUFDLFlBQVksTUFBTSxNQUFNLENBQUMsYUFBYSxZQUFZLE1BQU0sQ0FBQyxVQUFVLE1BQU0sTUFBTSxDQUFDLFdBQVcsZUFBZSxNQUFNLENBQUMsT0FBTyxDQUFDLElBQUksS0FBSyxNQUFNLENBQUMsT0FBTyxDQUFDLEtBQUssS0FBSyxNQUFNLENBQUMsT0FBTyxDQUFDLEdBQUcsS0FBSyxNQUFNLENBQUMsT0FBTyxDQUFDLE1BQU0sY0FBYyxNQUFNLENBQUMsTUFBTSxDQUFDLENBQUMsS0FBSyxNQUFNLENBQUMsTUFBTSxDQUFDLENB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TUFBTSxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQzFCLE1BQUEsYUFBYSxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsMkNBQUksQ0FBQztRQUM1QixhQUFhLENBQUMsTUFBTSxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQzNCLGdCQUFnQixDQUFDLE1BQU0sQ0FBQyxJQUFJLENBQUMsQ0FBQztJQUNsQyxDQUFDO0NBQ0osQ0FBQyxDQUFDIiwic291cmNlc0NvbnRlbnQiOlsiaW1wb3J0IHsgcmVhZEZpbGUsIHJlYWRGaWxlU3luYywgd3JpdGVGaWxlIH0gZnJvbSAnZnMtZXh0cmEnO1xuaW1wb3J0IHsgYmFzZW5hbWUsIGRpcm5hbWUsIGV4dG5hbWUsIGlzQWJzb2x1dGUsIGpvaW4sIHJlbGF0aXZlIH0gZnJvbSAncGF0aCc7XG5pbXBvcnQgeyBEcmFnSW5mbywgaXNJbWFnZVBhdGgsIHJlc29sdmVJbWFnZVBhdGggfSBmcm9tICcuL2RyYWctaW1hZ2UnO1xuaW1wb3J0IHsgY29tcHV0ZVNsaWNlcywgY29tcHV0ZUF0bGFzTGF5b3V0LCBncmlkTGluZXMsIG1vdmVHcmlkQm91bmRhcnksIGhpdEdyaWRCb3VuZGFyeSwgcmViYXNlU2xpY2VQb2ludHMsXG4gICAgQ3JvcE1hcmdpbiwgR3JpZExpbmVzLCBHcmlkQm91bmRhcnksIFNsaWNlUmVjdCB9IGZyb20gJy4vc2xpY2UtZ3JpZCc7XG5pbXBvcnQgeyBjcmVhdGVQbGlzdCB9IGZyb20gJy4vYXRsYXMnO1xuaW1wb3J0IHsgZHJhd092ZXJ2aWV3LCBkcmF3T3ZlcmxhcCwgZHJhd0ZyYW1lLCBkcmF3U2xpY2VQaXhlbHMsIG92ZXJ2aWV3U291cmNlUG9pbnQsXG4gICAgb3ZlcnZpZXdUcmFuc2Zvcm0sIHpvb21PdmVydmlld0F0LCBPdmVydmlld1ZpZXcgfSBmcm9tICcuL3NsaWNlLXByZXZpZXcnO1xuaW1wb3J0IHsgRnJhbWVQbGF5ZXIsIG9yZGVyU2xpY2VzIH0gZnJvbSAnLi9zbGljZS1wbGF5YmFjayc7XG5pbXBvcnQgeyBjb21wdXRlQWxpZ25tZW50LCBmaW5kQ29udGVudEJvdW5kcywgdmFsaWRhdGVDYW52YXNTaXplLCBGcmFtZUFuY2hvciwgUmVuZGVyU2xpY2UsIENvbnRlbnRCb3VuZHMgfSBmcm9tICcuL3NsaWNlLWFsaWdubWVudCc7XG5cbmNvbnN0IGltYWdlTG9hZGVycyA9IG5ldyBXZWFrTWFwPG9iamVjdCwgKGluZm8/OiBEcmFnSW5mbyB8IG51bGwsIGZpbGU/OiBGaWxlKSA9PiBQcm9taXNlPHZvaWQ+PigpO1xuY29uc3QgcGFuZWxDbGVhbnVwcyA9IG5ldyBXZWFrTWFwPG9iamVjdCwgKCkgPT4gdm9pZD4oKTtcbmNvbnN0IHBhbmVsQ2xvc2VHdWFyZHMgPSBuZXcgV2Vha01hcDxvYmplY3QsICgpID0+IGJvb2xlYW4+KCk7XG5cbmZ1bmN0aW9uIGN1cnJlbnREcmFnSW5mbygpOiBEcmFnSW5mbyB8IG51bGwge1xuICAgIGNvbnN0IGFyZWEgPSAoRWRpdG9yLlVJIGFzIHR5cGVvZiBFZGl0b3IuVUkgJiB7IERyYWdBcmVhPzogeyBjdXJyZW50RHJhZ0luZm8/OiBEcmFnSW5mbyB9IH0pLkRyYWdBcmVhO1xuICAgIHJldHVybiBhcmVhPy5jdXJyZW50RHJhZ0luZm8gPyBKU09OLnBhcnNlKEpTT04uc3RyaW5naWZ5KGFyZWEuY3VycmVudERyYWdJbmZvKSkgOiBudWxsO1xufVxuLyoqXG4gKiBAemgg5aaC5p6c5biM5pyb5YW85a65IDMuMyDkuYvliY3nmoTniYjmnKzlj6/ku6Xkvb/nlKjkuIvmlrnnmoTku6PnoIFcbiAqIEBlbiBZb3UgY2FuIGFkZCB0aGUgY29kZSBiZWxvdyBpZiB5b3Ugd2FudCBjb21wYXRpYmlsaXR5IHdpdGggdmVyc2lvbnMgcHJpb3IgdG8gMy4zXG4gKi9cbi8vIEVkaXRvci5QYW5lbC5kZWZpbmUgPSBFZGl0b3IuUGFuZWwuZGVmaW5lIHx8IGZ1bmN0aW9uKG9wdGlvbnM6IGFueSkgeyByZXR1cm4gb3B0aW9ucyB9XG5tb2R1bGUuZXhwb3J0cyA9IEVkaXRvci5QYW5lbC5kZWZpbmUoe1xuICAgIGxpc3RlbmVyczoge1xuICAgICAgICBzaG93KCkgeyBjb25zb2xlLmxvZygnc2hvdycpOyB9LFxuICAgICAgICBoaWRlKCkgeyBjb25zb2xlLmxvZygnaGlkZScpOyB9LFxuICAgIH0sXG4gICAgdGVtcGxhdGU6IHJlYWRGaWxlU3luYyhqb2luKF9fZGlybmFtZSwgJy4uLy4uLy4uL3N0YXRpYy90ZW1wbGF0ZS9kZWZhdWx0L2luZGV4Lmh0bWwnKSwgJ3V0Zi04JyksXG4gICAgc3R5bGU6IHJlYWRGaWxlU3luYyhqb2luKF9fZGlybmFtZSwgJy4uLy4uLy4uL3N0YXRpYy9zdHlsZS9kZWZhdWx0L2luZGV4LmNzcycpLCAndXRmLTgnKSxcbiAgICAkOiB7XG4gICAgICAgIHNsaWNlQnRuOiAnI3NsaWNlQnRuJyxcbiAgICAgICAgcGxpc3RCdG46ICcjcGxpc3RCdG4nLFxuICAgICAgICBwcmV2aWV3SW1nOiAnI3ByZXZpZXdJbWcnLFxuICAgICAgICBjYW52YXM6ICcjY2FudmFzJyxcbiAgICAgICAgem9vbVZhbHVlOiAnI3pvb21WYWx1ZScsXG4gICAgICAgIHJlc2V0Wm9vbUJ0bjogJyNyZXNldFpvb21CdG4nLFxuICAgICAgICByb3c6ICcjcm93JyxcbiAgICAgICAgY29sdW1uOiAnI2NvbHVtbicsXG4gICAgICAgIHJlc2V0R3JpZEJ0bjogJyNyZXNldEdyaWRCdG4nLFxuICAgICAgICBncmlkSW5mbzogJyNncmlkSW5mbycsXG4gICAgICAgIGNyb3BUb3A6ICcjY3JvcFRvcCcsXG4gICAgICAgIGNyb3BCb3R0b206ICcjY3JvcEJvdHRvbScsXG4gICAgICAgIGNyb3BMZWZ0OiAnI2Nyb3BMZWZ0JyxcbiAgICAgICAgY3JvcFJpZ2h0OiAnI2Nyb3BSaWdodCcsXG4gICAgICAgIHN0YXR1czogJyNzdGF0dXMnLFxuICAgICAgICBvdmVybGFwQXJlYTogJyNvdmVybGFwQXJlYScsXG4gICAgICAgIG92ZXJsYXBDYW52YXM6ICcjb3ZlcmxhcENhbnZhcycsXG4gICAgICAgIG92ZXJsYXBJbmZvOiAnI292ZXJsYXBJbmZvJyxcbiAgICAgICAgb3ZlcmxhcE9wYWNpdHk6ICcjb3ZlcmxhcE9wYWNpdHknLFxuICAgICAgICBvcGFjaXR5VmFsdWU6ICcjb3BhY2l0eVZhbHVlJyxcbiAgICAgICAgcGxheWJhY2tBcmVhOiAnI3BsYXliYWNrQXJlYScsXG4gICAgICAgIHBsYXliYWNrQ2FudmFzOiAnI3BsYXliYWNrQ2FudmFzJyxcbiAgICAgICAgcGxheWJhY2tJbmZvOiAnI3BsYXliYWNrSW5mbycsXG4gICAgICAgIHBsYXliYWNrRnBzOiAnI3BsYXliYWNrRnBzJyxcbiAgICAgICAgcGxheWJhY2tPcmRlcjogJyNwbGF5YmFja09yZGVyJyxcbiAgICAgICAgcGxheUJ0bjogJyNwbGF5QnRuJyxcbiAgICAgICAgcGlja0NlbnRlckJ0bjogJyNwaWNrQ2VudGVyQnRuJyxcbiAgICAgICAgcmVzZXRDZW50ZXJCdG46ICcjcmVzZXRDZW50ZXJCdG4nLFxuICAgICAgICBwb3dlck9mVHdvOiAnI3Bvd2VyT2ZUd28nLFxuICAgICAgICBlZGdlUGFkZGluZzogJyNlZGdlUGFkZGluZycsXG4gICAgICAgIGFsaWdubWVudEluZm86ICcjYWxpZ25tZW50SW5mbycsXG4gICAgfSxcbiAgICBtZXRob2RzOiB7XG4gICAgICAgIGFzeW5jIGRyb3BBc3NldCguLi5hcmdzOiBhbnlbXSkge1xuICAgICAgICAgICAgLy8g5raI5oGv5Y+C5pWw5Y+v6IO955u05o6l5pivIERyYWdJbmZv77yM5Lmf5Y+v6IO95bimIGV2ZW50IOWJjee8gFxuICAgICAgICAgICAgY29uc3QgbG9hZGVyID0gaW1hZ2VMb2FkZXJzLmdldCh0aGlzKTtcbiAgICAgICAgICAgIGlmICghbG9hZGVyKSB7XG4gICAgICAgICAgICAgICAgY29uc29sZS53YXJuKCdkcm9wQXNzZXQ6IHBhbmVsIGxvYWRlciBub3QgcmVhZHknKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBjb25zdCBpbmZvID0gYXJncy5maW5kKGFyZyA9PiBhcmcgJiYgdHlwZW9mIGFyZyA9PT0gJ29iamVjdCcgJiYgdHlwZW9mIGFyZy52YWx1ZSA9PT0gJ3N0cmluZycpIHx8IGN1cnJlbnREcmFnSW5mbygpO1xuICAgICAgICAgICAgYXdhaXQgbG9hZGVyKGluZm8pO1xuICAgICAgICB9LFxuICAgIH0sXG4gICAgcmVhZHkoKSB7XG4gICAgICAgIGxldCBmaWxlUGF0aCA9ICcnO1xuICAgICAgICBsZXQgZmlsZU5hbWUgPSAnJztcbiAgICAgICAgbGV0IHRleHR1cmVGaWxlTmFtZSA9ICcnO1xuICAgICAgICBsZXQgaW1nTmF0aXZlV2lkdGggPSAwO1xuICAgICAgICBsZXQgaW1nTmF0aXZlSGVpZ2h0ID0gMDtcbiAgICAgICAgbGV0IGltZ0VsZW1lbnQ6IEhUTUxJbWFnZUVsZW1lbnQ7XG4gICAgICAgIGxldCBhbmNob3JzOiAoRnJhbWVBbmNob3IgfCB1bmRlZmluZWQpW10gPSBbXTtcbiAgICAgICAgbGV0IGFsaWdubWVudEVuYWJsZWQgPSBmYWxzZTtcbiAgICAgICAgbGV0IHBpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgbGV0IHNlbGVjdGVkQW5jaG9yID0gLTE7XG4gICAgICAgIGxldCBncmlkU2V0dGluZ3NLZXkgPSAnJztcbiAgICAgICAgbGV0IGN1c3RvbUdyaWQ6IFBhcnRpYWw8R3JpZExpbmVzPiA9IHt9O1xuICAgICAgICBsZXQgc2VsZWN0ZWRCb3VuZGFyeTogR3JpZEJvdW5kYXJ5IHwgbnVsbCA9IG51bGw7XG4gICAgICAgIGxldCBob3ZlcmVkQm91bmRhcnk6IEdyaWRCb3VuZGFyeSB8IG51bGwgPSBudWxsO1xuICAgICAgICBsZXQgc3VwcHJlc3NHcmlkQ2xpY2sgPSBmYWxzZTtcbiAgICAgICAgbGV0IGdyaWREcmF3SGFuZGxlOiBudW1iZXIgfCBudWxsID0gbnVsbDtcbiAgICAgICAgbGV0IGRyYWdnaW5nOiB7XG4gICAgICAgICAgICBib3VuZGFyeTogR3JpZEJvdW5kYXJ5OyBwb2ludGVySWQ6IG51bWJlcjsgcmVjdHM6IFNsaWNlUmVjdFtdO1xuICAgICAgICAgICAgYW5jaG9yczogKEZyYW1lQW5jaG9yIHwgdW5kZWZpbmVkKVtdOyBsaW5lczogUGFydGlhbDxHcmlkTGluZXM+OyBwaWNraW5nOiBib29sZWFuO1xuICAgICAgICB9IHwgbnVsbCA9IG51bGw7XG4gICAgICAgIGxldCBzb3VyY2VQaXhlbHM6IFVpbnQ4Q2xhbXBlZEFycmF5IHwgbnVsbCA9IG51bGw7XG4gICAgICAgIGxldCBjb250ZW50S2V5ID0gJyc7XG4gICAgICAgIGxldCBjb250ZW50Qm91bmRzOiAoQ29udGVudEJvdW5kcyB8IG51bGwpW10gPSBbXTtcbiAgICAgICAgbGV0IG92ZXJ2aWV3VmlldzogT3ZlcnZpZXdWaWV3ID0geyB6b29tOiAxLCBvZmZzZXRYOiAwLCBvZmZzZXRZOiAwIH07XG4gICAgICAgIGNvbnN0IGNhbnZhcyA9IHRoaXMuJC5jYW52YXMhIGFzIEhUTUxDYW52YXNFbGVtZW50O1xuICAgICAgICBjb25zdCBvdmVybGFwQ2FudmFzID0gdGhpcy4kLm92ZXJsYXBDYW52YXMhIGFzIEhUTUxDYW52YXNFbGVtZW50O1xuICAgICAgICBjb25zdCBwbGF5YmFja0NhbnZhcyA9IHRoaXMuJC5wbGF5YmFja0NhbnZhcyEgYXMgSFRNTENhbnZhc0VsZW1lbnQ7XG4gICAgICAgIGNvbnN0IGV4cG9ydENhbnZhcyA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2NhbnZhcycpO1xuICAgICAgICBsZXQgbG9hZElkID0gMDtcbiAgICAgICAgbGV0IGxvYWRpbmcgPSBmYWxzZTtcbiAgICAgICAgbGV0IGV4cG9ydGluZyA9IGZhbHNlO1xuICAgICAgICBsZXQgcGxheWJhY2tSZWN0czogUmVuZGVyU2xpY2VbXSA9IFtdO1xuICAgICAgICBsZXQgcGxheWJhY2tFcnJvciA9ICcnO1xuICAgICAgICBjb25zdCBwbGF5QnV0dG9uID0gdGhpcy4kLnBsYXlCdG4hIGFzIEhUTUxFbGVtZW50ICYgeyBkaXNhYmxlZDogYm9vbGVhbiB9O1xuICAgICAgICBjb25zdCB1cGRhdGVQbGF5QnV0dG9uID0gKCkgPT4ge1xuICAgICAgICAgICAgcGxheUJ1dHRvbi5kaXNhYmxlZCA9IGxvYWRpbmcgfHwgcGxheWJhY2tSZWN0cy5sZW5ndGggPT09IDAgfHwgISFwbGF5YmFja0Vycm9yO1xuICAgICAgICAgICAgcGxheUJ1dHRvbi50ZXh0Q29udGVudCA9IHBsYXllci5pc1BsYXlpbmcgPyAn5pqC5YGcJyA6ICfmkq3mlL4nO1xuICAgICAgICAgICAgcGxheUJ1dHRvbi5zZXRBdHRyaWJ1dGUoJ2FyaWEtcHJlc3NlZCcsIFN0cmluZyhwbGF5ZXIuaXNQbGF5aW5nKSk7XG4gICAgICAgIH07XG4gICAgICAgIGNvbnN0IHJlbmRlclBsYXliYWNrID0gKCkgPT4ge1xuICAgICAgICAgICAgaWYgKGltZ0VsZW1lbnQpIHtcbiAgICAgICAgICAgICAgICB0aGlzLiQucGxheWJhY2tJbmZvIS50ZXh0Q29udGVudCA9IGRyYXdGcmFtZShwbGF5YmFja0NhbnZhcywgdGhpcy4kLnBsYXliYWNrQXJlYSEsXG4gICAgICAgICAgICAgICAgICAgIGltZ0VsZW1lbnQsIHBsYXliYWNrUmVjdHMsIHBsYXllci5pbmRleCk7XG4gICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgIHRoaXMuJC5wbGF5YmFja0luZm8hLnRleHRDb250ZW50ID0gJzAg5binIMK3IOaLluWFpeWbvueJh+WQjuaSreaUvic7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAocGxheWJhY2tFcnJvcikge1xuICAgICAgICAgICAgICAgIHRoaXMuJC5wbGF5YmFja0luZm8hLnRleHRDb250ZW50ID0gcGxheWJhY2tFcnJvcjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHRoaXMuJC5wbGF5YmFja0luZm8hLnNldEF0dHJpYnV0ZSgnZGF0YS1lcnJvcicsIFN0cmluZyghIXBsYXliYWNrRXJyb3IpKTtcbiAgICAgICAgICAgIHVwZGF0ZVBsYXlCdXR0b24oKTtcbiAgICAgICAgfTtcbiAgICAgICAgY29uc3QgcGxheWVyID0gbmV3IEZyYW1lUGxheWVyKHJlbmRlclBsYXliYWNrLCB7XG4gICAgICAgICAgICBub3c6ICgpID0+IHBlcmZvcm1hbmNlLm5vdygpLFxuICAgICAgICAgICAgcmVxdWVzdDogY2FsbGJhY2sgPT4gcmVxdWVzdEFuaW1hdGlvbkZyYW1lKGNhbGxiYWNrKSxcbiAgICAgICAgICAgIGNhbmNlbDogaWQgPT4gY2FuY2VsQW5pbWF0aW9uRnJhbWUoaWQpLFxuICAgICAgICB9KTtcblxuICAgICAgICBjb25zdCByZWFkQ3JvcCA9ICgpOiBDcm9wTWFyZ2luID0+IHtcbiAgICAgICAgICAgIGNvbnN0IHBhcnNlID0gKGVsZW1lbnQ/OiBIVE1MSW5wdXRFbGVtZW50KSA9PiB7XG4gICAgICAgICAgICAgICAgY29uc3QgdmFsdWUgPSBOdW1iZXIoZWxlbWVudD8udmFsdWUpO1xuICAgICAgICAgICAgICAgIHJldHVybiBOdW1iZXIuaXNGaW5pdGUodmFsdWUpID8gdmFsdWUgOiAwO1xuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIHJldHVybiB7XG4gICAgICAgICAgICAgICAgdG9wOiBwYXJzZSh0aGlzLiQuY3JvcFRvcCBhcyBIVE1MSW5wdXRFbGVtZW50IHwgdW5kZWZpbmVkKSxcbiAgICAgICAgICAgICAgICBib3R0b206IHBhcnNlKHRoaXMuJC5jcm9wQm90dG9tIGFzIEhUTUxJbnB1dEVsZW1lbnQgfCB1bmRlZmluZWQpLFxuICAgICAgICAgICAgICAgIGxlZnQ6IHBhcnNlKHRoaXMuJC5jcm9wTGVmdCBhcyBIVE1MSW5wdXRFbGVtZW50IHwgdW5kZWZpbmVkKSxcbiAgICAgICAgICAgICAgICByaWdodDogcGFyc2UodGhpcy4kLmNyb3BSaWdodCBhcyBIVE1MSW5wdXRFbGVtZW50IHwgdW5kZWZpbmVkKSxcbiAgICAgICAgICAgIH07XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3Qgc2V0U3RhdHVzID0gKG1lc3NhZ2U6IHN0cmluZywgZXJyb3IgPSBmYWxzZSkgPT4ge1xuICAgICAgICAgICAgdGhpcy4kLnN0YXR1cyEudGV4dENvbnRlbnQgPSBtZXNzYWdlO1xuICAgICAgICAgICAgdGhpcy4kLnN0YXR1cyEuc2V0QXR0cmlidXRlKCdkYXRhLWVycm9yJywgU3RyaW5nKGVycm9yKSk7XG4gICAgICAgICAgICB0aGlzLiQuc3RhdHVzIS50aXRsZSA9IG1lc3NhZ2U7XG4gICAgICAgIH07XG4gICAgICAgIGNvbnN0IHVwZGF0ZU92ZXJ2aWV3Q29udHJvbHMgPSAoKSA9PiB7XG4gICAgICAgICAgICB0aGlzLiQuem9vbVZhbHVlIS50ZXh0Q29udGVudCA9IGAke01hdGgucm91bmQob3ZlcnZpZXdWaWV3Lnpvb20gKiAxMDApfSVgO1xuICAgICAgICAgICAgKHRoaXMuJC5yZXNldFpvb21CdG4hIGFzIEhUTUxFbGVtZW50ICYgeyBkaXNhYmxlZDogYm9vbGVhbiB9KS5kaXNhYmxlZCA9ICFpbWdFbGVtZW50IHx8IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmcgfHxcbiAgICAgICAgICAgICAgICBvdmVydmlld1ZpZXcuem9vbSA9PT0gMSAmJiBvdmVydmlld1ZpZXcub2Zmc2V0WCA9PT0gMCAmJiBvdmVydmlld1ZpZXcub2Zmc2V0WSA9PT0gMDtcbiAgICAgICAgfTtcbiAgICAgICAgY29uc3QgdXBkYXRlRXhwb3J0QnV0dG9ucyA9ICgpID0+IHtcbiAgICAgICAgICAgIGxldCB2YWxpZCA9IGZhbHNlO1xuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBjb25zdCByZWN0cyA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgICAgICB2YWxpZCA9ICFhbGlnbm1lbnRFbmFibGVkIHx8IHJlY3RzLmV2ZXJ5KChfLCBpbmRleCkgPT4gYW5jaG9yc1tpbmRleF0pO1xuICAgICAgICAgICAgICAgIGlmICh2YWxpZCAmJiBhbGlnbm1lbnRFbmFibGVkKSB7XG4gICAgICAgICAgICAgICAgICAgIHJlYWRBbGlnbm1lbnQocmVjdHMpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH0gY2F0Y2ggeyB2YWxpZCA9IGZhbHNlOyAvKiBJbnZhbGlkIHNldHRpbmdzIGFyZSBleHBsYWluZWQgYnkgZHJhd0ltYWdlLiAqLyB9XG4gICAgICAgICAgICBmb3IgKGNvbnN0IGtleSBvZiBbJ3NsaWNlQnRuJywgJ3BsaXN0QnRuJ10gYXMgY29uc3QpIHtcbiAgICAgICAgICAgICAgICAodGhpcy4kW2tleV0hIGFzIEhUTUxFbGVtZW50ICYgeyBkaXNhYmxlZDogYm9vbGVhbiB9KS5kaXNhYmxlZCA9IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmcgfHwgIWltZ0VsZW1lbnQgfHwgIXZhbGlkO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgZm9yIChjb25zdCBrZXkgb2YgWydyb3cnLCAnY29sdW1uJywgJ2Nyb3BUb3AnLCAnY3JvcEJvdHRvbScsICdjcm9wTGVmdCcsICdjcm9wUmlnaHQnLCAncG93ZXJPZlR3bycsICdlZGdlUGFkZGluZyddIGFzIGNvbnN0KSB7XG4gICAgICAgICAgICAgICAgKHRoaXMuJFtrZXldISBhcyBIVE1MSW5wdXRFbGVtZW50KS5kaXNhYmxlZCA9IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmc7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICAodGhpcy4kLnBpY2tDZW50ZXJCdG4hIGFzIEhUTUxFbGVtZW50ICYgeyBkaXNhYmxlZDogYm9vbGVhbiB9KS5kaXNhYmxlZCA9IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmcgfHwgIWltZ0VsZW1lbnQ7XG4gICAgICAgICAgICAodGhpcy4kLnJlc2V0Q2VudGVyQnRuISBhcyBIVE1MRWxlbWVudCAmIHsgZGlzYWJsZWQ6IGJvb2xlYW4gfSkuZGlzYWJsZWQgPSBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhIWRyYWdnaW5nIHx8ICFhbGlnbm1lbnRFbmFibGVkO1xuICAgICAgICAgICAgKHRoaXMuJC5yZXNldEdyaWRCdG4hIGFzIEhUTUxFbGVtZW50ICYgeyBkaXNhYmxlZDogYm9vbGVhbiB9KS5kaXNhYmxlZCA9IGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8ICEhZHJhZ2dpbmcgfHwgIWltZ0VsZW1lbnQgfHxcbiAgICAgICAgICAgICAgICAoIWN1c3RvbUdyaWQuY29sdW1ucyAmJiAhY3VzdG9tR3JpZC5yb3dzKTtcbiAgICAgICAgICAgIHVwZGF0ZU92ZXJ2aWV3Q29udHJvbHMoKTtcbiAgICAgICAgfTtcbiAgICAgICAgY29uc3QgcmVmcmVzaE91dHB1dHMgPSBhc3luYyAoZGlyZWN0b3J5OiBzdHJpbmcpID0+IHtcbiAgICAgICAgICAgIGNvbnN0IGFzc2V0UGF0aCA9IHJlbGF0aXZlKGpvaW4oRWRpdG9yLlByb2plY3QucGF0aCwgJ2Fzc2V0cycpLCBkaXJlY3RvcnkpO1xuICAgICAgICAgICAgaWYgKGlzQWJzb2x1dGUoYXNzZXRQYXRoKSB8fCBhc3NldFBhdGggPT09ICcuLicgfHwgYXNzZXRQYXRoLnN0YXJ0c1dpdGgoJy4uLycpIHx8IGFzc2V0UGF0aC5zdGFydHNXaXRoKCcuLlxcXFwnKSkge1xuICAgICAgICAgICAgICAgIHJldHVybiBmYWxzZTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGNvbnN0IHVybCA9IGBkYjovL2Fzc2V0cyR7YXNzZXRQYXRoID8gYC8ke2Fzc2V0UGF0aC5yZXBsYWNlKC9cXFxcL2csICcvJyl9YCA6ICcnfWA7XG4gICAgICAgICAgICBjb25zdCByZWZyZXNoZWQgPSBhd2FpdCBFZGl0b3IuTWVzc2FnZS5yZXF1ZXN0KCdhc3NldC1kYicsICdyZWZyZXNoLWFzc2V0JywgdXJsKTtcbiAgICAgICAgICAgIGlmICghcmVmcmVzaGVkKSB7XG4gICAgICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCfotYTmupDmlbDmja7lupPmnKrlrozmiJDliLfmlrDjgIInKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJldHVybiB0cnVlO1xuICAgICAgICB9O1xuICAgICAgICBwYW5lbENsb3NlR3VhcmRzLnNldCh0aGlzLCAoKSA9PiB7XG4gICAgICAgICAgICBpZiAoZXhwb3J0aW5nKSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKCfmraPlnKjlr7zlh7rvvIzor7flrozmiJDlkI7lho3lhbPpl63pnaLmnb/jgIInKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJldHVybiAhZXhwb3J0aW5nO1xuICAgICAgICB9KTtcblxuICAgICAgICBjb25zdCByZWFkU2xpY2VzID0gKCkgPT4ge1xuICAgICAgICAgICAgY29uc3Qgcm93cyA9IE51bWJlcigodGhpcy4kLnJvdyEgYXMgSFRNTElucHV0RWxlbWVudCkudmFsdWUpO1xuICAgICAgICAgICAgY29uc3QgY29sdW1ucyA9IE51bWJlcigodGhpcy4kLmNvbHVtbiEgYXMgSFRNTElucHV0RWxlbWVudCkudmFsdWUpO1xuICAgICAgICAgICAgY29uc3QgY3JvcCA9IHJlYWRDcm9wKCk7XG4gICAgICAgICAgICBjb25zdCBrZXkgPSBKU09OLnN0cmluZ2lmeShbaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcm93cywgY29sdW1ucywgY3JvcF0pO1xuICAgICAgICAgICAgY29uc3Qgc2FtZVNldHRpbmdzID0ga2V5ID09PSBncmlkU2V0dGluZ3NLZXk7XG4gICAgICAgICAgICBjb25zdCByZWN0cyA9IGNvbXB1dGVTbGljZXMoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcm93cywgY29sdW1ucywgY3JvcCwgc2FtZVNldHRpbmdzID8gY3VzdG9tR3JpZCA6IHt9KTtcbiAgICAgICAgICAgIGlmICghc2FtZVNldHRpbmdzKSB7XG4gICAgICAgICAgICAgICAgaWYgKGdyaWRTZXR0aW5nc0tleSkge1xuICAgICAgICAgICAgICAgICAgICBhbmNob3JzID0gW107XG4gICAgICAgICAgICAgICAgICAgIHNlbGVjdGVkQW5jaG9yID0gLTE7XG4gICAgICAgICAgICAgICAgICAgIHBpY2tpbmcgPSBhbGlnbm1lbnRFbmFibGVkO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBjdXN0b21HcmlkID0ge307XG4gICAgICAgICAgICAgICAgc2VsZWN0ZWRCb3VuZGFyeSA9IGhvdmVyZWRCb3VuZGFyeSA9IG51bGw7XG4gICAgICAgICAgICAgICAgZ3JpZFNldHRpbmdzS2V5ID0ga2V5O1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgcmV0dXJuIHJlY3RzO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IGltYWdlU3RhdHVzID0gKCkgPT4gYCR7dGV4dHVyZUZpbGVOYW1lfSDCtyAke2ltZ05hdGl2ZVdpZHRofSDDlyAke2ltZ05hdGl2ZUhlaWdodH0gwrcg5ouW5YWl5paw5Zu+54mH5Y+v5pu/5o2iYDtcblxuICAgICAgICBjb25zdCByZWFkQWxpZ25tZW50ID0gKHJlY3RzOiBSZW5kZXJTbGljZVtdKSA9PiB7XG4gICAgICAgICAgICBpZiAoIWFsaWdubWVudEVuYWJsZWQpIHsgcmV0dXJuIG51bGw7IH1cbiAgICAgICAgICAgIGlmICghc291cmNlUGl4ZWxzKSB7XG4gICAgICAgICAgICAgICAgdmFsaWRhdGVDYW52YXNTaXplKGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQpO1xuICAgICAgICAgICAgICAgIGNvbnN0IGFuYWx5c2lzQ2FudmFzID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnY2FudmFzJyk7XG4gICAgICAgICAgICAgICAgYW5hbHlzaXNDYW52YXMud2lkdGggPSBpbWdOYXRpdmVXaWR0aDtcbiAgICAgICAgICAgICAgICBhbmFseXNpc0NhbnZhcy5oZWlnaHQgPSBpbWdOYXRpdmVIZWlnaHQ7XG4gICAgICAgICAgICAgICAgY29uc3QgY29udGV4dCA9IGFuYWx5c2lzQ2FudmFzLmdldENvbnRleHQoJzJkJywgeyB3aWxsUmVhZEZyZXF1ZW50bHk6IHRydWUgfSk7XG4gICAgICAgICAgICAgICAgaWYgKCFjb250ZXh0KSB7IHRocm93IG5ldyBFcnJvcign5peg5rOV6K+75Y+W5Y6f5Zu+55qE6YCP5piO5YOP57Sg5L+h5oGv44CCJyk7IH1cbiAgICAgICAgICAgICAgICBjb250ZXh0LmRyYXdJbWFnZShpbWdFbGVtZW50LCAwLCAwKTtcbiAgICAgICAgICAgICAgICBzb3VyY2VQaXhlbHMgPSBjb250ZXh0LmdldEltYWdlRGF0YSgwLCAwLCBpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0KS5kYXRhO1xuICAgICAgICAgICAgICAgIGFuYWx5c2lzQ2FudmFzLndpZHRoID0gYW5hbHlzaXNDYW52YXMuaGVpZ2h0ID0gMTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGNvbnN0IGtleSA9IEpTT04uc3RyaW5naWZ5KHJlY3RzKTtcbiAgICAgICAgICAgIGlmIChjb250ZW50S2V5ICE9PSBrZXkpIHtcbiAgICAgICAgICAgICAgICBjb250ZW50Qm91bmRzID0gZmluZENvbnRlbnRCb3VuZHMoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgc291cmNlUGl4ZWxzLCByZWN0cyk7XG4gICAgICAgICAgICAgICAgY29udGVudEtleSA9IGtleTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJldHVybiBjb21wdXRlQWxpZ25tZW50KHJlY3RzLCBhbmNob3JzLCAodGhpcy4kLnBvd2VyT2ZUd28hIGFzIEhUTUxJbnB1dEVsZW1lbnQpLmNoZWNrZWQsXG4gICAgICAgICAgICAgICAgTnVtYmVyKCh0aGlzLiQuZWRnZVBhZGRpbmchIGFzIEhUTUxJbnB1dEVsZW1lbnQpLnZhbHVlKSwgY29udGVudEJvdW5kcyk7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgdXBkYXRlQWxpZ25tZW50SW5mbyA9IChyZWN0czogUmVuZGVyU2xpY2VbXSwgbGF5b3V0ID0gcmVhZEFsaWdubWVudChyZWN0cykpID0+IHtcbiAgICAgICAgICAgIGNvbnN0IGNvdW50ID0gcmVjdHMuZmlsdGVyKChfLCBpbmRleCkgPT4gYW5jaG9yc1tpbmRleF0pLmxlbmd0aDtcbiAgICAgICAgICAgIHRoaXMuJC5waWNrQ2VudGVyQnRuIS50ZXh0Q29udGVudCA9IHBpY2tpbmcgPyAn57uT5p2f54K56YCJJyA6IGFsaWdubWVudEVuYWJsZWQgPyAn6LCD5pW06YeN5ZCI54K5JyA6ICfngrnpgInph43lkIjngrknO1xuICAgICAgICAgICAgdGhpcy4kLnBpY2tDZW50ZXJCdG4hLnNldEF0dHJpYnV0ZSgnYXJpYS1wcmVzc2VkJywgU3RyaW5nKHBpY2tpbmcpKTtcbiAgICAgICAgICAgIHRoaXMuJC5wcmV2aWV3SW1nIS5zZXRBdHRyaWJ1dGUoJ2RhdGEtcGlja2luZycsIFN0cmluZyhwaWNraW5nKSk7XG4gICAgICAgICAgICBjb25zdCBuZXh0ID0gcmVjdHMuZmluZCgoXywgaW5kZXgpID0+ICFhbmNob3JzW2luZGV4XSk7XG4gICAgICAgICAgICBjb25zdCBzZWxlY3RlZCA9IHJlY3RzW3NlbGVjdGVkQW5jaG9yXTtcbiAgICAgICAgICAgIGNvbnN0IHBvaW50ID0gYW5jaG9yc1tzZWxlY3RlZEFuY2hvcl07XG4gICAgICAgICAgICBjb25zdCBzZWxlY3Rpb24gPSBzZWxlY3RlZCAmJiBwb2ludCA/IGAgwrcg56ysICR7c2VsZWN0ZWQucm93ICsgMX0g6KGM56ysICR7c2VsZWN0ZWQuY29sICsgMX0g5YiX6YCJ54K5ICgke3BvaW50Lnh9LCAke3BvaW50Lnl9Ke+8jOaWueWQkemUruWPr+W+ruiwg2AgOiAnJztcbiAgICAgICAgICAgIHRoaXMuJC5hbGlnbm1lbnRJbmZvIS50ZXh0Q29udGVudCA9IGxheW91dFxuICAgICAgICAgICAgICAgID8gYOW3sueCuSAke2NvdW50fSAvICR7cmVjdHMubGVuZ3RofSDluKcke25leHQgPyBg77yM6K+354K556ysICR7bmV4dC5yb3cgKyAxfSDooYznrKwgJHtuZXh0LmNvbCArIDF9IOWIl++8m+acqueCueWujOS4jeiDveWvvOWHumAgOiAn77yM5Y+v5a+85Ye65oiW6YeN5paw54K56YCJ5L+u5q2jJ30gwrcg5YaF5a65ICR7bGF5b3V0LmNvbnRlbnRXaWR0aH0gw5cgJHtsYXlvdXQuY29udGVudEhlaWdodH0gcHggwrcg5q+P5binICR7bGF5b3V0LmZyYW1lV2lkdGh9IMOXICR7bGF5b3V0LmZyYW1lSGVpZ2h0fSBweCDCtyDlrp7pmYXnlZnnmb0g5bemJHtsYXlvdXQucGFkZGluZy5sZWZ0fSDlj7Mke2xheW91dC5wYWRkaW5nLnJpZ2h0fSDkuIoke2xheW91dC5wYWRkaW5nLnRvcH0g5LiLJHtsYXlvdXQucGFkZGluZy5ib3R0b219IHB4IMK3IOmHjeWQiOeCuSAoJHtsYXlvdXQuYW5jaG9yLnh9LCAke2xheW91dC5hbmNob3IueX0pIMK3IOWbvumbhiAke2xheW91dC50ZXh0dXJlV2lkdGh9IMOXICR7bGF5b3V0LnRleHR1cmVIZWlnaHR9IHB4JHtzZWxlY3Rpb259YFxuICAgICAgICAgICAgICAgIDogJ+iuvue9ruihjOWIl+WQjueCueKAnOeCuemAiemHjeWQiOeCueKAne+8jOWcqOavj+agvOeahOebuOWQjOmDqOS9jeWQhOeCueS4gOasoeOAguaMieWPr+ingeWDj+e0oOaUtue0p+i+ueeVjO+8jOWGjea3u+WKoOi+uee8mOeVmeeZve+8m+aUueWPmOihjOWIl+aIlui+uei3neS8mua4hemZpOmAieeCueOAgic7XG4gICAgICAgICAgICB0aGlzLiQuYWxpZ25tZW50SW5mbyEuc2V0QXR0cmlidXRlKCdkYXRhLWVycm9yJywgJ2ZhbHNlJyk7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgdXBkYXRlR3JpZEluZm8gPSAocmVjdHM6IFNsaWNlUmVjdFtdKSA9PiB7XG4gICAgICAgICAgICBjb25zdCB3aWR0aHMgPSByZWN0cy5maWx0ZXIocmVjdCA9PiByZWN0LnJvdyA9PT0gMCkubWFwKHJlY3QgPT4gcmVjdC53aWR0aCk7XG4gICAgICAgICAgICBjb25zdCBoZWlnaHRzID0gcmVjdHMuZmlsdGVyKHJlY3QgPT4gcmVjdC5jb2wgPT09IDApLm1hcChyZWN0ID0+IHJlY3QuaGVpZ2h0KTtcbiAgICAgICAgICAgIGNvbnN0IHN1bW1hcml6ZSA9ICh2YWx1ZXM6IG51bWJlcltdKSA9PiB2YWx1ZXMuc2xpY2UoMCwgMTIpLmpvaW4oJyAvICcpICsgKHZhbHVlcy5sZW5ndGggPiAxMiA/ICcgLyDigKYnIDogJycpO1xuICAgICAgICAgICAgY29uc3QgYWN0aXZlID0gZHJhZ2dpbmc/LmJvdW5kYXJ5IHx8IGhvdmVyZWRCb3VuZGFyeSB8fCBzZWxlY3RlZEJvdW5kYXJ5O1xuICAgICAgICAgICAgY29uc3QgY29vcmRpbmF0ZSA9IGFjdGl2ZSA/IChhY3RpdmUuYXhpcyA9PT0gJ2NvbHVtbicgPyBncmlkTGluZXMocmVjdHMpLmNvbHVtbnMgOiBncmlkTGluZXMocmVjdHMpLnJvd3MpW2FjdGl2ZS5pbmRleF0gOiB1bmRlZmluZWQ7XG4gICAgICAgICAgICB0aGlzLiQuZ3JpZEluZm8hLnRleHRDb250ZW50ID0gYOWIl+WuvSAke3N1bW1hcml6ZSh3aWR0aHMpfSBweCDCtyDooYzpq5ggJHtzdW1tYXJpemUoaGVpZ2h0cyl9IHB4JHthY3RpdmUgJiYgY29vcmRpbmF0ZSAhPT0gdW5kZWZpbmVkXG4gICAgICAgICAgICAgICAgPyBgIMK3IOesrCAke2FjdGl2ZS5pbmRleCArIDF9IOadoSR7YWN0aXZlLmF4aXMgPT09ICdjb2x1bW4nID8gJ+erlicgOiAn5qiqJ33nur8gJHthY3RpdmUuYXhpcyA9PT0gJ2NvbHVtbicgPyAneCcgOiAneSd9PSR7Y29vcmRpbmF0ZX0gcHjvvIzmlrnlkJHplK7lvq7osIPvvIxTaGlmdCDliqDpgJ9gXG4gICAgICAgICAgICAgICAgOiAnIMK3IOaLluWKqOe6ouiJsuerlue6v+iwg+WIl+WuveOAgeaoque6v+iwg+ihjOmrmO+8m+avj+agvOiHs+WwkSAxIHB4J31gO1xuICAgICAgICAgICAgY2FudmFzLnNldEF0dHJpYnV0ZSgnZGF0YS1ncmlkLWF4aXMnLCAoZHJhZ2dpbmc/LmJvdW5kYXJ5IHx8IGhvdmVyZWRCb3VuZGFyeSk/LmF4aXMgfHwgJycpO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IGRyYXdJbWFnZSA9ICh1cGRhdGVTdGF0dXMgPSBmYWxzZSwgcmVzZXRQbGF5YmFjayA9IGZhbHNlKSA9PiB7XG4gICAgICAgICAgICBpZiAoIWltZ0VsZW1lbnQpIHtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICB0cnkge1xuICAgICAgICAgICAgICAgIGNvbnN0IHJlY3RzID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgICAgIGNvbnN0IGxheW91dCA9IGNvbXB1dGVBdGxhc0xheW91dChpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByZWN0cyk7XG4gICAgICAgICAgICAgICAgY29uc3QgYWxpZ25tZW50ID0gcmVhZEFsaWdubWVudChyZWN0cyk7XG4gICAgICAgICAgICAgICAgY29uc3QgZnJhbWVzID0gYWxpZ25tZW50Py5mcmFtZXMgfHwgcmVjdHM7XG4gICAgICAgICAgICAgICAgZHJhd092ZXJ2aWV3KGNhbnZhcywgdGhpcy4kLnByZXZpZXdJbWchLCBpbWdFbGVtZW50LCByZWN0cywgbGF5b3V0LCBhbGlnbm1lbnRFbmFibGVkID8gYW5jaG9ycyA6IFtdLCBwaWNraW5nLFxuICAgICAgICAgICAgICAgICAgICBkcmFnZ2luZz8uYm91bmRhcnkgfHwgaG92ZXJlZEJvdW5kYXJ5IHx8IHNlbGVjdGVkQm91bmRhcnksIG92ZXJ2aWV3Vmlldyk7XG4gICAgICAgICAgICAgICAgdXBkYXRlR3JpZEluZm8ocmVjdHMpO1xuICAgICAgICAgICAgICAgIGNvbnN0IG9wYWNpdHkgPSBOdW1iZXIoKHRoaXMuJC5vdmVybGFwT3BhY2l0eSEgYXMgSFRNTElucHV0RWxlbWVudCkudmFsdWUpO1xuICAgICAgICAgICAgICAgIHRoaXMuJC5vcGFjaXR5VmFsdWUhLnRleHRDb250ZW50ID0gYCR7TWF0aC5yb3VuZChvcGFjaXR5ICogMTAwKX0lYDtcbiAgICAgICAgICAgICAgICB0aGlzLiQub3ZlcmxhcEluZm8hLnRleHRDb250ZW50ID0gZHJhd092ZXJsYXAob3ZlcmxhcENhbnZhcywgdGhpcy4kLm92ZXJsYXBBcmVhISwgaW1nRWxlbWVudCwgZnJhbWVzLCBvcGFjaXR5KTtcbiAgICAgICAgICAgICAgICBwbGF5YmFja1JlY3RzID0gb3JkZXJTbGljZXMoZnJhbWVzLFxuICAgICAgICAgICAgICAgICAgICAodGhpcy4kLnBsYXliYWNrT3JkZXIhIGFzIEhUTUxTZWxlY3RFbGVtZW50KS52YWx1ZSA9PT0gJ2NvbHVtbicgPyAnY29sdW1uJyA6ICdyb3cnKTtcbiAgICAgICAgICAgICAgICBpZiAocmVzZXRQbGF5YmFjaykge1xuICAgICAgICAgICAgICAgICAgICBwbGF5ZXIuc2V0RnJhbWVzKHBsYXliYWNrUmVjdHMubGVuZ3RoKTtcbiAgICAgICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgICAgICByZW5kZXJQbGF5YmFjaygpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICB1cGRhdGVBbGlnbm1lbnRJbmZvKHJlY3RzLCBhbGlnbm1lbnQpO1xuICAgICAgICAgICAgICAgIHVwZGF0ZUV4cG9ydEJ1dHRvbnMoKTtcbiAgICAgICAgICAgICAgICBpZiAodXBkYXRlU3RhdHVzKSB7XG4gICAgICAgICAgICAgICAgICAgIHNldFN0YXR1cyhgJHtpbWFnZVN0YXR1cygpfSR7bGF5b3V0LmV4cGFuZGVkID8gYCDCtyDmianovrnlupXlm74gJHtsYXlvdXQud2lkdGh9IMOXICR7bGF5b3V0LmhlaWdodH1gIDogJyd9YCk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgICAgICAgICAgICBjb25zdCBtZXNzYWdlID0gZXJyb3IgaW5zdGFuY2VvZiBFcnJvciA/IGVycm9yLm1lc3NhZ2UgOiBTdHJpbmcoZXJyb3IpO1xuICAgICAgICAgICAgICAgIGRyYXdPdmVydmlldyhjYW52YXMsIHRoaXMuJC5wcmV2aWV3SW1nISwgaW1nRWxlbWVudCwgW10sIGNvbXB1dGVBdGxhc0xheW91dChpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCBbXSksXG4gICAgICAgICAgICAgICAgICAgIFtdLCBmYWxzZSwgbnVsbCwgb3ZlcnZpZXdWaWV3KTtcbiAgICAgICAgICAgICAgICBkcmF3T3ZlcmxhcChvdmVybGFwQ2FudmFzLCB0aGlzLiQub3ZlcmxhcEFyZWEhLCBpbWdFbGVtZW50LCBbXSwgMC4zNSk7XG4gICAgICAgICAgICAgICAgdGhpcy4kLm92ZXJsYXBJbmZvIS50ZXh0Q29udGVudCA9IG1lc3NhZ2U7XG4gICAgICAgICAgICAgICAgcGxheWJhY2tSZWN0cyA9IFtdO1xuICAgICAgICAgICAgICAgIHBsYXllci5zZXRGcmFtZXMoMCk7XG4gICAgICAgICAgICAgICAgdGhpcy4kLnBsYXliYWNrSW5mbyEudGV4dENvbnRlbnQgPSBtZXNzYWdlO1xuICAgICAgICAgICAgICAgIHRoaXMuJC5hbGlnbm1lbnRJbmZvIS50ZXh0Q29udGVudCA9IG1lc3NhZ2U7XG4gICAgICAgICAgICAgICAgdGhpcy4kLmFsaWdubWVudEluZm8hLnNldEF0dHJpYnV0ZSgnZGF0YS1lcnJvcicsICd0cnVlJyk7XG4gICAgICAgICAgICAgICAgZm9yIChjb25zdCBrZXkgb2YgWydzbGljZUJ0bicsICdwbGlzdEJ0biddIGFzIGNvbnN0KSB7XG4gICAgICAgICAgICAgICAgICAgICh0aGlzLiRba2V5XSEgYXMgSFRNTEVsZW1lbnQgJiB7IGRpc2FibGVkOiBib29sZWFuIH0pLmRpc2FibGVkID0gdHJ1ZTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKG1lc3NhZ2UsIHRydWUpO1xuICAgICAgICAgICAgfVxuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IHJlZHJhd0dyaWQgPSAoKSA9PiB7XG4gICAgICAgICAgICBpZiAoIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBsZXQgcmVjdHM6IFNsaWNlUmVjdFtdO1xuICAgICAgICAgICAgdHJ5IHsgcmVjdHMgPSByZWFkU2xpY2VzKCk7IH0gY2F0Y2ggeyByZXR1cm47IH1cbiAgICAgICAgICAgIGRyYXdPdmVydmlldyhjYW52YXMsIHRoaXMuJC5wcmV2aWV3SW1nISwgaW1nRWxlbWVudCwgcmVjdHMsXG4gICAgICAgICAgICAgICAgY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJlY3RzKSwgYWxpZ25tZW50RW5hYmxlZCA/IGFuY2hvcnMgOiBbXSwgcGlja2luZyxcbiAgICAgICAgICAgICAgICBkcmFnZ2luZz8uYm91bmRhcnkgfHwgaG92ZXJlZEJvdW5kYXJ5IHx8IHNlbGVjdGVkQm91bmRhcnksIG92ZXJ2aWV3Vmlldyk7XG4gICAgICAgICAgICB1cGRhdGVHcmlkSW5mbyhyZWN0cyk7XG4gICAgICAgICAgICB1cGRhdGVPdmVydmlld0NvbnRyb2xzKCk7XG4gICAgICAgIH07XG5cbiAgICAgICAgY29uc3QgZ3JpZFBvaW50ZXIgPSAoZXZlbnQ6IHsgY2xpZW50WDogbnVtYmVyOyBjbGllbnRZOiBudW1iZXIgfSwgcmVjdHM6IFNsaWNlUmVjdFtdKSA9PiB7XG4gICAgICAgICAgICBjb25zdCBib3VuZHMgPSBjYW52YXMuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XG4gICAgICAgICAgICBpZiAoIWJvdW5kcy53aWR0aCB8fCAhYm91bmRzLmhlaWdodCkgeyByZXR1cm4gbnVsbDsgfVxuICAgICAgICAgICAgY29uc3QgbGF5b3V0ID0gY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJlY3RzKTtcbiAgICAgICAgICAgIGNvbnN0IHBvaW50ID0gb3ZlcnZpZXdTb3VyY2VQb2ludChjYW52YXMud2lkdGgsIGNhbnZhcy5oZWlnaHQsIGxheW91dCxcbiAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WCAtIGJvdW5kcy5sZWZ0KSAqIGNhbnZhcy53aWR0aCAvIGJvdW5kcy53aWR0aCxcbiAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WSAtIGJvdW5kcy50b3ApICogY2FudmFzLmhlaWdodCAvIGJvdW5kcy5oZWlnaHQsIG92ZXJ2aWV3Vmlldyk7XG4gICAgICAgICAgICBjb25zdCBzY2FsZSA9IG92ZXJ2aWV3VHJhbnNmb3JtKGNhbnZhcy53aWR0aCwgY2FudmFzLmhlaWdodCwgbGF5b3V0LCBvdmVydmlld1ZpZXcpLnNjYWxlO1xuICAgICAgICAgICAgY29uc3QgaGl0ID0gaGl0R3JpZEJvdW5kYXJ5KHJlY3RzLCBwb2ludC54LCBwb2ludC55LFxuICAgICAgICAgICAgICAgIDYgKiBjYW52YXMud2lkdGggLyBib3VuZHMud2lkdGggLyBzY2FsZSwgNiAqIGNhbnZhcy5oZWlnaHQgLyBib3VuZHMuaGVpZ2h0IC8gc2NhbGUpO1xuICAgICAgICAgICAgcmV0dXJuIHsgcG9pbnQsIGhpdCB9O1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IHJlc2V0T3ZlcnZpZXcgPSAoKSA9PiB7XG4gICAgICAgICAgICBpZiAoIWltZ0VsZW1lbnQgfHwgbG9hZGluZyB8fCBleHBvcnRpbmcgfHwgZHJhZ2dpbmcpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBvdmVydmlld1ZpZXcgPSB7IHpvb206IDEsIG9mZnNldFg6IDAsIG9mZnNldFk6IDAgfTtcbiAgICAgICAgICAgIGhvdmVyZWRCb3VuZGFyeSA9IG51bGw7XG4gICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgIH07XG4gICAgICAgIHRoaXMuJC5yZXNldFpvb21CdG4hLm9uY2xpY2sgPSByZXNldE92ZXJ2aWV3O1xuICAgICAgICB0aGlzLiQucHJldmlld0ltZyEuYWRkRXZlbnRMaXN0ZW5lcignd2hlZWwnLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAoIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgZXZlbnQuc3RvcFByb3BhZ2F0aW9uKCk7XG4gICAgICAgICAgICBpZiAobG9hZGluZyB8fCBleHBvcnRpbmcgfHwgZHJhZ2dpbmcgfHwgIWV2ZW50LmRlbHRhWSkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGxldCByZWN0czogU2xpY2VSZWN0W107XG4gICAgICAgICAgICB0cnkgeyByZWN0cyA9IHJlYWRTbGljZXMoKTsgfSBjYXRjaCB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgYm91bmRzID0gY2FudmFzLmdldEJvdW5kaW5nQ2xpZW50UmVjdCgpO1xuICAgICAgICAgICAgaWYgKCFib3VuZHMud2lkdGggfHwgIWJvdW5kcy5oZWlnaHQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBsYXlvdXQgPSBjb21wdXRlQXRsYXNMYXlvdXQoaW1nTmF0aXZlV2lkdGgsIGltZ05hdGl2ZUhlaWdodCwgcmVjdHMpO1xuICAgICAgICAgICAgY29uc3QgZGVsdGEgPSBldmVudC5kZWx0YVkgKiAoZXZlbnQuZGVsdGFNb2RlID09PSAxID8gMTYgOiBldmVudC5kZWx0YU1vZGUgPT09IDIgPyBjYW52YXMuaGVpZ2h0IDogMSk7XG4gICAgICAgICAgICBvdmVydmlld1ZpZXcgPSB6b29tT3ZlcnZpZXdBdChjYW52YXMud2lkdGgsIGNhbnZhcy5oZWlnaHQsIGxheW91dCwgb3ZlcnZpZXdWaWV3LFxuICAgICAgICAgICAgICAgIE1hdGguZXhwKE1hdGgubWF4KC0xLCBNYXRoLm1pbigxLCAtZGVsdGEgKiAwLjAwMikpKSxcbiAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WCAtIGJvdW5kcy5sZWZ0KSAqIGNhbnZhcy53aWR0aCAvIGJvdW5kcy53aWR0aCxcbiAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WSAtIGJvdW5kcy50b3ApICogY2FudmFzLmhlaWdodCAvIGJvdW5kcy5oZWlnaHQpO1xuICAgICAgICAgICAgaG92ZXJlZEJvdW5kYXJ5ID0gZ3JpZFBvaW50ZXIoZXZlbnQsIHJlY3RzKT8uaGl0IHx8IG51bGw7XG4gICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgIH0sIHsgcGFzc2l2ZTogZmFsc2UgfSk7XG5cbiAgICAgICAgY29uc3QgYXBwbHlCb3VuZGFyeSA9IChib3VuZGFyeTogR3JpZEJvdW5kYXJ5LCBwb3NpdGlvbjogbnVtYmVyKSA9PiB7XG4gICAgICAgICAgICBjb25zdCBwcmV2aW91cyA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgIGNvbnN0IG5leHRMaW5lcyA9IG1vdmVHcmlkQm91bmRhcnkocHJldmlvdXMsIGJvdW5kYXJ5LCBwb3NpdGlvbik7XG4gICAgICAgICAgICBpZiAoSlNPTi5zdHJpbmdpZnkobmV4dExpbmVzKSA9PT0gSlNPTi5zdHJpbmdpZnkoZ3JpZExpbmVzKHByZXZpb3VzKSkpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjdXN0b21HcmlkID0gbmV4dExpbmVzO1xuICAgICAgICAgICAgY29uc3QgbmV4dCA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgIGFuY2hvcnMgPSByZWJhc2VTbGljZVBvaW50cyhkcmFnZ2luZz8ucmVjdHMgfHwgcHJldmlvdXMsIG5leHQsIGRyYWdnaW5nPy5hbmNob3JzIHx8IGFuY2hvcnMpO1xuICAgICAgICAgICAgaWYgKHNlbGVjdGVkQW5jaG9yID49IDAgJiYgIWFuY2hvcnNbc2VsZWN0ZWRBbmNob3JdKSB7IHNlbGVjdGVkQW5jaG9yID0gLTE7IH1cbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCBmaW5pc2hCb3VuZGFyeURyYWcgPSAoY2FuY2VsID0gZmFsc2UpID0+IHtcbiAgICAgICAgICAgIGlmICghZHJhZ2dpbmcpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBjb25zdCBkcmFnID0gZHJhZ2dpbmc7XG4gICAgICAgICAgICBkcmFnZ2luZyA9IG51bGw7XG4gICAgICAgICAgICBpZiAoZ3JpZERyYXdIYW5kbGUgIT09IG51bGwpIHsgY2FuY2VsQW5pbWF0aW9uRnJhbWUoZ3JpZERyYXdIYW5kbGUpOyBncmlkRHJhd0hhbmRsZSA9IG51bGw7IH1cbiAgICAgICAgICAgIGlmIChjYW5jZWwpIHtcbiAgICAgICAgICAgICAgICBjdXN0b21HcmlkID0gZHJhZy5saW5lcztcbiAgICAgICAgICAgICAgICBhbmNob3JzID0gZHJhZy5hbmNob3JzO1xuICAgICAgICAgICAgICAgIHBpY2tpbmcgPSBkcmFnLnBpY2tpbmc7XG4gICAgICAgICAgICB9IGVsc2UgaWYgKGFsaWdubWVudEVuYWJsZWQgJiYgcmVhZFNsaWNlcygpLnNvbWUoKF8sIGluZGV4KSA9PiAhYW5jaG9yc1tpbmRleF0pKSB7XG4gICAgICAgICAgICAgICAgcGlja2luZyA9IHRydWU7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAoY2FudmFzLmhhc1BvaW50ZXJDYXB0dXJlKGRyYWcucG9pbnRlcklkKSkgeyBjYW52YXMucmVsZWFzZVBvaW50ZXJDYXB0dXJlKGRyYWcucG9pbnRlcklkKTsgfVxuICAgICAgICAgICAgZHJhd0ltYWdlKGZhbHNlLCB0cnVlKTtcbiAgICAgICAgfTtcblxuICAgICAgICB0aGlzLiQucmVzZXRHcmlkQnRuIS5vbmNsaWNrID0gKCkgPT4ge1xuICAgICAgICAgICAgaWYgKGxvYWRpbmcgfHwgZXhwb3J0aW5nIHx8IGRyYWdnaW5nIHx8ICFpbWdFbGVtZW50KSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgcHJldmlvdXMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICBjdXN0b21HcmlkID0ge307XG4gICAgICAgICAgICBjb25zdCBuZXh0ID0gcmVhZFNsaWNlcygpO1xuICAgICAgICAgICAgYW5jaG9ycyA9IHJlYmFzZVNsaWNlUG9pbnRzKHByZXZpb3VzLCBuZXh0LCBhbmNob3JzKTtcbiAgICAgICAgICAgIHNlbGVjdGVkQm91bmRhcnkgPSBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgaWYgKGFsaWdubWVudEVuYWJsZWQgJiYgbmV4dC5zb21lKChfLCBpbmRleCkgPT4gIWFuY2hvcnNbaW5kZXhdKSkgeyBwaWNraW5nID0gdHJ1ZTsgfVxuICAgICAgICAgICAgZHJhd0ltYWdlKHRydWUsIHRydWUpO1xuICAgICAgICB9O1xuXG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVyZG93bicsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChldmVudC5idXR0b24gIT09IDAgfHwgbG9hZGluZyB8fCBleHBvcnRpbmcgfHwgIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBsZXQgcmVjdHM6IFNsaWNlUmVjdFtdO1xuICAgICAgICAgICAgdHJ5IHsgcmVjdHMgPSByZWFkU2xpY2VzKCk7IH0gY2F0Y2ggeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IGxvY2F0aW9uID0gZ3JpZFBvaW50ZXIoZXZlbnQsIHJlY3RzKTtcbiAgICAgICAgICAgIHN1cHByZXNzR3JpZENsaWNrID0gZmFsc2U7XG4gICAgICAgICAgICBpZiAoIWxvY2F0aW9uPy5oaXQpIHtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgIGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgc2VsZWN0ZWRCb3VuZGFyeSA9IGhvdmVyZWRCb3VuZGFyeSA9IGxvY2F0aW9uLmhpdDtcbiAgICAgICAgICAgIHNlbGVjdGVkQW5jaG9yID0gLTE7XG4gICAgICAgICAgICBzdXBwcmVzc0dyaWRDbGljayA9IHRydWU7XG4gICAgICAgICAgICBkcmFnZ2luZyA9IHtcbiAgICAgICAgICAgICAgICBib3VuZGFyeTogbG9jYXRpb24uaGl0LCBwb2ludGVySWQ6IGV2ZW50LnBvaW50ZXJJZCwgcmVjdHMsXG4gICAgICAgICAgICAgICAgYW5jaG9yczogYW5jaG9ycy5tYXAocG9pbnQgPT4gcG9pbnQgPyB7IC4uLnBvaW50IH0gOiB1bmRlZmluZWQpLFxuICAgICAgICAgICAgICAgIGxpbmVzOiBjdXN0b21HcmlkLCBwaWNraW5nLFxuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIGNhbnZhcy5zZXRQb2ludGVyQ2FwdHVyZShldmVudC5wb2ludGVySWQpO1xuICAgICAgICAgICAgY2FudmFzLmZvY3VzKCk7XG4gICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgICAgICB1cGRhdGVFeHBvcnRCdXR0b25zKCk7XG4gICAgICAgIH0pO1xuICAgICAgICBjYW52YXMuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcm1vdmUnLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAobG9hZGluZyB8fCBleHBvcnRpbmcgfHwgIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBsZXQgcmVjdHM6IFNsaWNlUmVjdFtdO1xuICAgICAgICAgICAgdHJ5IHsgcmVjdHMgPSByZWFkU2xpY2VzKCk7IH0gY2F0Y2ggeyByZXR1cm47IH1cbiAgICAgICAgICAgIGNvbnN0IGxvY2F0aW9uID0gZ3JpZFBvaW50ZXIoZXZlbnQsIHJlY3RzKTtcbiAgICAgICAgICAgIGlmICghbG9jYXRpb24pIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBpZiAoZHJhZ2dpbmcgJiYgZHJhZ2dpbmcucG9pbnRlcklkID09PSBldmVudC5wb2ludGVySWQpIHtcbiAgICAgICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgICAgIGFwcGx5Qm91bmRhcnkoZHJhZ2dpbmcuYm91bmRhcnksIGRyYWdnaW5nLmJvdW5kYXJ5LmF4aXMgPT09ICdjb2x1bW4nID8gbG9jYXRpb24ucG9pbnQueCA6IGxvY2F0aW9uLnBvaW50LnkpO1xuICAgICAgICAgICAgICAgIGlmIChncmlkRHJhd0hhbmRsZSA9PT0gbnVsbCkge1xuICAgICAgICAgICAgICAgICAgICBncmlkRHJhd0hhbmRsZSA9IHJlcXVlc3RBbmltYXRpb25GcmFtZSgoKSA9PiB7IGdyaWREcmF3SGFuZGxlID0gbnVsbDsgZHJhd0ltYWdlKGZhbHNlLCB0cnVlKTsgfSk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSBlbHNlIGlmIChKU09OLnN0cmluZ2lmeShob3ZlcmVkQm91bmRhcnkpICE9PSBKU09OLnN0cmluZ2lmeShsb2NhdGlvbi5oaXQpKSB7XG4gICAgICAgICAgICAgICAgaG92ZXJlZEJvdW5kYXJ5ID0gbG9jYXRpb24uaGl0O1xuICAgICAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgfSk7XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVydXAnLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAoIWRyYWdnaW5nIHx8IGRyYWdnaW5nLnBvaW50ZXJJZCAhPT0gZXZlbnQucG9pbnRlcklkKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgbG9jYXRpb24gPSBncmlkUG9pbnRlcihldmVudCwgcmVhZFNsaWNlcygpKTtcbiAgICAgICAgICAgIGlmIChsb2NhdGlvbikgeyBhcHBseUJvdW5kYXJ5KGRyYWdnaW5nLmJvdW5kYXJ5LCBkcmFnZ2luZy5ib3VuZGFyeS5heGlzID09PSAnY29sdW1uJyA/IGxvY2F0aW9uLnBvaW50LnggOiBsb2NhdGlvbi5wb2ludC55KTsgfVxuICAgICAgICAgICAgZmluaXNoQm91bmRhcnlEcmFnKCk7XG4gICAgICAgIH0pO1xuICAgICAgICBjYW52YXMuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcmNhbmNlbCcsICgpID0+IGZpbmlzaEJvdW5kYXJ5RHJhZyh0cnVlKSk7XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdsb3N0cG9pbnRlcmNhcHR1cmUnLCAoKSA9PiBmaW5pc2hCb3VuZGFyeURyYWcoKSk7XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVybGVhdmUnLCAoKSA9PiB7XG4gICAgICAgICAgICBpZiAoIWRyYWdnaW5nICYmIGhvdmVyZWRCb3VuZGFyeSkgeyBob3ZlcmVkQm91bmRhcnkgPSBudWxsOyByZWRyYXdHcmlkKCk7IH1cbiAgICAgICAgfSk7XG5cbiAgICAgICAgY29uc3QgZXhwb3J0Q29udGV4dCA9ICh3aWR0aDogbnVtYmVyLCBoZWlnaHQ6IG51bWJlcikgPT4ge1xuICAgICAgICAgICAgdmFsaWRhdGVDYW52YXNTaXplKHdpZHRoLCBoZWlnaHQpO1xuICAgICAgICAgICAgZXhwb3J0Q2FudmFzLndpZHRoID0gd2lkdGg7XG4gICAgICAgICAgICBleHBvcnRDYW52YXMuaGVpZ2h0ID0gaGVpZ2h0O1xuICAgICAgICAgICAgY29uc3QgY29udGV4dCA9IGV4cG9ydENhbnZhcy5nZXRDb250ZXh0KCcyZCcpO1xuICAgICAgICAgICAgaWYgKCFjb250ZXh0IHx8IGV4cG9ydENhbnZhcy53aWR0aCAhPT0gd2lkdGggfHwgZXhwb3J0Q2FudmFzLmhlaWdodCAhPT0gaGVpZ2h0KSB7XG4gICAgICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCfml6Dms5XliJvlu7rlr7zlh7rnlLvluIPvvIzor7flh4/lsI/mianovrnlsLrlr7jjgIInKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGNvbnRleHQuY2xlYXJSZWN0KDAsIDAsIHdpZHRoLCBoZWlnaHQpO1xuICAgICAgICAgICAgY29udGV4dC5pbWFnZVNtb290aGluZ0VuYWJsZWQgPSBmYWxzZTtcbiAgICAgICAgICAgIHJldHVybiBjb250ZXh0O1xuICAgICAgICB9O1xuXG4gICAgICAgIGNvbnN0IHBuZ0J1ZmZlciA9ICgpID0+IHtcbiAgICAgICAgICAgIGNvbnN0IGRhdGEgPSBleHBvcnRDYW52YXMudG9EYXRhVVJMKCdpbWFnZS9wbmcnKTtcbiAgICAgICAgICAgIGlmICghZGF0YS5zdGFydHNXaXRoKCdkYXRhOmltYWdlL3BuZztiYXNlNjQsJykpIHtcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ1BORyDnvJbnoIHlpLHotKXvvIzor7flh4/lsI/mianovrnlsLrlr7jjgIInKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJldHVybiBCdWZmZXIuZnJvbShkYXRhLnNwbGl0KCcsJylbMV0sICdiYXNlNjQnKTtcbiAgICAgICAgfTtcblxuICAgICAgICBjb25zdCBkZWNvZGVJbWFnZSA9IChzb3VyY2U6IHN0cmluZykgPT4gbmV3IFByb21pc2U8SFRNTEltYWdlRWxlbWVudD4oKHJlc29sdmUsIHJlamVjdCkgPT4ge1xuICAgICAgICAgICAgY29uc3QgaW1hZ2UgPSBuZXcgSW1hZ2UoKTtcbiAgICAgICAgICAgIGltYWdlLm9ubG9hZCA9ICgpID0+IHJlc29sdmUoaW1hZ2UpO1xuICAgICAgICAgICAgaW1hZ2Uub25lcnJvciA9ICgpID0+IHJlamVjdChuZXcgRXJyb3IoJ+WbvueJh+ino+eggeWksei0pe+8jOivt+ehruiupOaWh+S7tuayoeacieaNn+Wdj+OAgicpKTtcbiAgICAgICAgICAgIGltYWdlLnNyYyA9IHNvdXJjZTtcbiAgICAgICAgfSk7XG5cbiAgICAgICAgdGhpcy4kLnBpY2tDZW50ZXJCdG4hLm9uY2xpY2sgPSAoKSA9PiB7XG4gICAgICAgICAgICBpZiAobG9hZGluZyB8fCBleHBvcnRpbmcgfHwgIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICBhbGlnbm1lbnRFbmFibGVkID0gdHJ1ZTtcbiAgICAgICAgICAgIHBpY2tpbmcgPSAhcGlja2luZztcbiAgICAgICAgICAgIGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSk7XG4gICAgICAgIH07XG4gICAgICAgIHRoaXMuJC5yZXNldENlbnRlckJ0biEub25jbGljayA9ICgpID0+IHtcbiAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZykgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGFsaWdubWVudEVuYWJsZWQgPSBmYWxzZTtcbiAgICAgICAgICAgIHBpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgIGFuY2hvcnMgPSBbXTtcbiAgICAgICAgICAgIHNlbGVjdGVkQW5jaG9yID0gLTE7XG4gICAgICAgICAgICBkcmF3SW1hZ2UodHJ1ZSwgdHJ1ZSk7XG4gICAgICAgIH07XG4gICAgICAgIGNhbnZhcy5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIGV2ZW50ID0+IHtcbiAgICAgICAgICAgIGlmIChzdXBwcmVzc0dyaWRDbGljaykgeyBzdXBwcmVzc0dyaWRDbGljayA9IGZhbHNlOyByZXR1cm47IH1cbiAgICAgICAgICAgIGlmICghcGlja2luZyB8fCBsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCAhaW1nRWxlbWVudCkgeyByZXR1cm47IH1cbiAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgY29uc3QgcmVjdHMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICAgICAgY29uc3QgbGF5b3V0ID0gY29tcHV0ZUF0bGFzTGF5b3V0KGltZ05hdGl2ZVdpZHRoLCBpbWdOYXRpdmVIZWlnaHQsIHJlY3RzKTtcbiAgICAgICAgICAgICAgICBjb25zdCBib3VuZHMgPSBjYW52YXMuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XG4gICAgICAgICAgICAgICAgaWYgKCFib3VuZHMud2lkdGggfHwgIWJvdW5kcy5oZWlnaHQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgY29uc3QgcG9pbnQgPSBvdmVydmlld1NvdXJjZVBvaW50KGNhbnZhcy53aWR0aCwgY2FudmFzLmhlaWdodCwgbGF5b3V0LFxuICAgICAgICAgICAgICAgICAgICAoZXZlbnQuY2xpZW50WCAtIGJvdW5kcy5sZWZ0KSAqIGNhbnZhcy53aWR0aCAvIGJvdW5kcy53aWR0aCxcbiAgICAgICAgICAgICAgICAgICAgKGV2ZW50LmNsaWVudFkgLSBib3VuZHMudG9wKSAqIGNhbnZhcy5oZWlnaHQgLyBib3VuZHMuaGVpZ2h0LCBvdmVydmlld1ZpZXcpO1xuICAgICAgICAgICAgICAgIGNvbnN0IGluZGV4ID0gcmVjdHMuZmluZEluZGV4KHJlY3QgPT4gcG9pbnQueCA+PSByZWN0LnggJiYgcG9pbnQueCA8IHJlY3QueCArIHJlY3Qud2lkdGggJiZcbiAgICAgICAgICAgICAgICAgICAgcG9pbnQueSA+PSByZWN0LnkgJiYgcG9pbnQueSA8IHJlY3QueSArIHJlY3QuaGVpZ2h0KTtcbiAgICAgICAgICAgICAgICBpZiAoaW5kZXggPCAwKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgICAgIGNvbnN0IHJlY3QgPSByZWN0c1tpbmRleF07XG4gICAgICAgICAgICAgICAgYW5jaG9yc1tpbmRleF0gPSB7XG4gICAgICAgICAgICAgICAgICAgIHg6IE1hdGgubWF4KDAsIE1hdGgubWluKHJlY3Qud2lkdGgsIE1hdGgucm91bmQocG9pbnQueCAtIHJlY3QueCkpKSxcbiAgICAgICAgICAgICAgICAgICAgeTogTWF0aC5tYXgoMCwgTWF0aC5taW4ocmVjdC5oZWlnaHQsIE1hdGgucm91bmQocG9pbnQueSAtIHJlY3QueSkpKSxcbiAgICAgICAgICAgICAgICB9O1xuICAgICAgICAgICAgICAgIHNlbGVjdGVkQW5jaG9yID0gaW5kZXg7XG4gICAgICAgICAgICAgICAgaWYgKHJlY3RzLmV2ZXJ5KChfLCBmcmFtZSkgPT4gYW5jaG9yc1tmcmFtZV0pKSB7IHBpY2tpbmcgPSBmYWxzZTsgfVxuICAgICAgICAgICAgICAgIGNhbnZhcy5mb2N1cygpO1xuICAgICAgICAgICAgICAgIGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSk7XG4gICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cyhlcnJvciBpbnN0YW5jZW9mIEVycm9yID8gZXJyb3IubWVzc2FnZSA6IFN0cmluZyhlcnJvciksIHRydWUpO1xuICAgICAgICAgICAgfVxuICAgICAgICB9KTtcbiAgICAgICAgY2FudmFzLmFkZEV2ZW50TGlzdGVuZXIoJ2tleWRvd24nLCBldmVudCA9PiB7XG4gICAgICAgICAgICBpZiAoZXZlbnQua2V5ID09PSAnRXNjYXBlJyAmJiBkcmFnZ2luZykge1xuICAgICAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZmluaXNoQm91bmRhcnlEcmFnKHRydWUpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChsb2FkaW5nIHx8IGV4cG9ydGluZyB8fCBkcmFnZ2luZykgeyByZXR1cm47IH1cbiAgICAgICAgICAgIGlmICghZXZlbnQuY3RybEtleSAmJiAhZXZlbnQubWV0YUtleSAmJiBbJysnLCAnPScsICctJywgJzAnXS5pbmNsdWRlcyhldmVudC5rZXkpKSB7XG4gICAgICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBldmVudC5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBpZiAoZXZlbnQua2V5ID09PSAnMCcpIHsgcmVzZXRPdmVydmlldygpOyByZXR1cm47IH1cbiAgICAgICAgICAgICAgICBpZiAoIWltZ0VsZW1lbnQpIHsgcmV0dXJuOyB9XG4gICAgICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgcmVjdHMgPSByZWFkU2xpY2VzKCk7XG4gICAgICAgICAgICAgICAgICAgIG92ZXJ2aWV3VmlldyA9IHpvb21PdmVydmlld0F0KGNhbnZhcy53aWR0aCwgY2FudmFzLmhlaWdodCxcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbXB1dGVBdGxhc0xheW91dChpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByZWN0cyksIG92ZXJ2aWV3VmlldyxcbiAgICAgICAgICAgICAgICAgICAgICAgIGV2ZW50LmtleSA9PT0gJy0nID8gMSAvIDEuMiA6IDEuMiwgY2FudmFzLndpZHRoIC8gMiwgY2FudmFzLmhlaWdodCAvIDIpO1xuICAgICAgICAgICAgICAgICAgICBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgICAgICAgICByZWRyYXdHcmlkKCk7XG4gICAgICAgICAgICAgICAgfSBjYXRjaCB7IC8qIEdyaWQgdmFsaWRhdGlvbiByZW1haW5zIHZpc2libGUgaW4gdGhlIHN0YXR1cyBhcmVhLiAqLyB9XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKGV2ZW50LmtleSA9PT0gJ0VzY2FwZScgJiYgc2VsZWN0ZWRCb3VuZGFyeSkge1xuICAgICAgICAgICAgICAgIHNlbGVjdGVkQm91bmRhcnkgPSBob3ZlcmVkQm91bmRhcnkgPSBudWxsO1xuICAgICAgICAgICAgICAgIHJlZHJhd0dyaWQoKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAoc2VsZWN0ZWRCb3VuZGFyeSkge1xuICAgICAgICAgICAgICAgIGNvbnN0IHZlcnRpY2FsID0gc2VsZWN0ZWRCb3VuZGFyeS5heGlzID09PSAnY29sdW1uJztcbiAgICAgICAgICAgICAgICBjb25zdCBkZWx0YSA9IGV2ZW50LmtleSA9PT0gKHZlcnRpY2FsID8gJ0Fycm93TGVmdCcgOiAnQXJyb3dVcCcpID8gLTFcbiAgICAgICAgICAgICAgICAgICAgOiBldmVudC5rZXkgPT09ICh2ZXJ0aWNhbCA/ICdBcnJvd1JpZ2h0JyA6ICdBcnJvd0Rvd24nKSA/IDEgOiAwO1xuICAgICAgICAgICAgICAgIGlmIChkZWx0YSkge1xuICAgICAgICAgICAgICAgICAgICBldmVudC5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgICAgICAgICAgICBjb25zdCBsaW5lcyA9IGdyaWRMaW5lcyhyZWFkU2xpY2VzKCkpO1xuICAgICAgICAgICAgICAgICAgICBjb25zdCB2YWx1ZSA9ICh2ZXJ0aWNhbCA/IGxpbmVzLmNvbHVtbnMgOiBsaW5lcy5yb3dzKVtzZWxlY3RlZEJvdW5kYXJ5LmluZGV4XTtcbiAgICAgICAgICAgICAgICAgICAgYXBwbHlCb3VuZGFyeShzZWxlY3RlZEJvdW5kYXJ5LCB2YWx1ZSArIGRlbHRhICogKGV2ZW50LnNoaWZ0S2V5ID8gMTAgOiAxKSk7XG4gICAgICAgICAgICAgICAgICAgIGlmIChhbGlnbm1lbnRFbmFibGVkICYmIHJlYWRTbGljZXMoKS5zb21lKChfLCBpbmRleCkgPT4gIWFuY2hvcnNbaW5kZXhdKSkgeyBwaWNraW5nID0gdHJ1ZTsgfVxuICAgICAgICAgICAgICAgICAgICBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAobG9hZGluZyB8fCBleHBvcnRpbmcgfHwgIWFsaWdubWVudEVuYWJsZWQgfHwgIWFuY2hvcnNbc2VsZWN0ZWRBbmNob3JdKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgY29uc3QgZGVsdGEgPSB7IEFycm93TGVmdDogWy0xLCAwXSwgQXJyb3dSaWdodDogWzEsIDBdLCBBcnJvd1VwOiBbMCwgLTFdLCBBcnJvd0Rvd246IFswLCAxXSB9W2V2ZW50LmtleV07XG4gICAgICAgICAgICBpZiAoIWRlbHRhKSB7IHJldHVybjsgfVxuICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgIGNvbnN0IHJlY3QgPSByZWFkU2xpY2VzKClbc2VsZWN0ZWRBbmNob3JdO1xuICAgICAgICAgICAgY29uc3QgcG9pbnQgPSBhbmNob3JzW3NlbGVjdGVkQW5jaG9yXSE7XG4gICAgICAgICAgICBjb25zdCBzdGVwID0gZXZlbnQuc2hpZnRLZXkgPyAxMCA6IDE7XG4gICAgICAgICAgICBhbmNob3JzW3NlbGVjdGVkQW5jaG9yXSA9IHtcbiAgICAgICAgICAgICAgICB4OiBNYXRoLm1heCgwLCBNYXRoLm1pbihyZWN0LndpZHRoLCBwb2ludC54ICsgZGVsdGFbMF0gKiBzdGVwKSksXG4gICAgICAgICAgICAgICAgeTogTWF0aC5tYXgoMCwgTWF0aC5taW4ocmVjdC5oZWlnaHQsIHBvaW50LnkgKyBkZWx0YVsxXSAqIHN0ZXApKSxcbiAgICAgICAgICAgIH07XG4gICAgICAgICAgICBkcmF3SW1hZ2UoZmFsc2UsIHRydWUpO1xuICAgICAgICB9KTtcbiAgICAgICAgdGhpcy4kLnBvd2VyT2ZUd28hLmFkZEV2ZW50TGlzdGVuZXIoJ2NoYW5nZScsICgpID0+IGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSkpO1xuICAgICAgICB0aGlzLiQuZWRnZVBhZGRpbmchLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4gZHJhd0ltYWdlKGZhbHNlLCB0cnVlKSk7XG5cbiAgICAgICAgY29uc3QgZXhwb3J0SW1hZ2VzID0gYXN5bmMgKGF0bGFzOiBib29sZWFuKSA9PiB7XG4gICAgICAgICAgICBpZiAoZXhwb3J0aW5nKSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKCfmraPlnKjlr7zlh7rvvIzor7fnqI3lgJnjgIInKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAobG9hZGluZykge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cygn5Zu+54mH5q2j5Zyo5Yqg6L2977yM6K+356iN5YCZ5YaN5a+85Ye644CCJyk7XG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgfVxuICAgICAgICAgICAgaWYgKCFpbWdFbGVtZW50KSB7XG4gICAgICAgICAgICAgICAgc2V0U3RhdHVzKCfor7flhYjmi5blhaXkuIDlvKDlm77niYfjgIInLCB0cnVlKTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBleHBvcnRpbmcgPSB0cnVlO1xuICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBjb25zdCByZWN0cyA9IHJlYWRTbGljZXMoKTtcbiAgICAgICAgICAgICAgICBjb25zdCBpbWFnZSA9IGltZ0VsZW1lbnQ7XG4gICAgICAgICAgICAgICAgY29uc3QgZGlyZWN0b3J5ID0gZmlsZVBhdGg7XG4gICAgICAgICAgICAgICAgY29uc3QgbmFtZSA9IGZpbGVOYW1lO1xuICAgICAgICAgICAgICAgIGNvbnN0IGxheW91dCA9IGNvbXB1dGVBdGxhc0xheW91dChpbWdOYXRpdmVXaWR0aCwgaW1nTmF0aXZlSGVpZ2h0LCByZWN0cyk7XG4gICAgICAgICAgICAgICAgY29uc3QgYWxpZ25tZW50ID0gcmVhZEFsaWdubWVudChyZWN0cyk7XG4gICAgICAgICAgICAgICAgaWYgKGFsaWdubWVudCAmJiAhcmVjdHMuZXZlcnkoKF8sIGluZGV4KSA9PiBhbmNob3JzW2luZGV4XSkpIHtcbiAgICAgICAgICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCfor7flhYjlnKjmr4/kuIDmoLzkuK3ngrnpgInph43lkIjngrnvvIzlho3lr7zlh7rjgIInKTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgY29uc3QgZnJhbWVzID0gYWxpZ25tZW50Py5mcmFtZXMgfHwgcmVjdHM7XG4gICAgICAgICAgICAgICAgY29uc3QgcmVuZGVyU2hlZXQgPSAod2lkdGg6IG51bWJlciwgaGVpZ2h0OiBudW1iZXIpID0+IHtcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgY29udGV4dCA9IGV4cG9ydENvbnRleHQod2lkdGgsIGhlaWdodCk7XG4gICAgICAgICAgICAgICAgICAgIGZvciAoY29uc3QgZnJhbWUgb2YgZnJhbWVzKSB7XG4gICAgICAgICAgICAgICAgICAgICAgICBkcmF3U2xpY2VQaXhlbHMoY29udGV4dCwgaW1hZ2UsIGZyYW1lLCBmcmFtZS54LCBmcmFtZS55KTtcbiAgICAgICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgICAgICByZXR1cm4gcG5nQnVmZmVyKCk7XG4gICAgICAgICAgICAgICAgfTtcbiAgICAgICAgICAgICAgICBsZXQgc2F2ZWQ6IHN0cmluZztcbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoYXRsYXMgPyAn5q2j5Zyo55Sf5oiQ5Zu+6ZuG4oCmJyA6ICfmraPlnKjliIflm77igKYnKTtcbiAgICAgICAgICAgICAgICBpZiAoYXRsYXMpIHtcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgdGV4dHVyZSA9IGAke25hbWV9X2FsaWduZWQucG5nYDtcbiAgICAgICAgICAgICAgICAgICAgaWYgKGFsaWdubWVudCkge1xuICAgICAgICAgICAgICAgICAgICAgICAgYXdhaXQgd3JpdGVGaWxlKGpvaW4oZGlyZWN0b3J5LCB0ZXh0dXJlKSwgcmVuZGVyU2hlZXQoYWxpZ25tZW50LnRleHR1cmVXaWR0aCwgYWxpZ25tZW50LnRleHR1cmVIZWlnaHQpKTtcbiAgICAgICAgICAgICAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnN0IGNvbnRleHQgPSBleHBvcnRDb250ZXh0KGxheW91dC53aWR0aCwgbGF5b3V0LmhlaWdodCk7XG4gICAgICAgICAgICAgICAgICAgICAgICBjb250ZXh0LmRyYXdJbWFnZShpbWFnZSwgbGF5b3V0Lm9mZnNldFgsIGxheW91dC5vZmZzZXRZKTtcbiAgICAgICAgICAgICAgICAgICAgICAgIGF3YWl0IHdyaXRlRmlsZShqb2luKGRpcmVjdG9yeSwgdGV4dHVyZSksIHBuZ0J1ZmZlcigpKTtcbiAgICAgICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgICAgICBjb25zdCBhdGxhc1BhdGggPSBqb2luKGRpcmVjdG9yeSwgYCR7bmFtZX0ucGxpc3RgKTtcbiAgICAgICAgICAgICAgICAgICAgYXdhaXQgd3JpdGVGaWxlKGF0bGFzUGF0aCxcbiAgICAgICAgICAgICAgICAgICAgICAgIGNyZWF0ZVBsaXN0KG5hbWUsIHRleHR1cmUsIGFsaWdubWVudD8udGV4dHVyZVdpZHRoIHx8IGxheW91dC53aWR0aCxcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBhbGlnbm1lbnQ/LnRleHR1cmVIZWlnaHQgfHwgbGF5b3V0LmhlaWdodCwgYWxpZ25tZW50Py5mcmFtZXMgfHwgbGF5b3V0LnJlY3RzKSk7XG4gICAgICAgICAgICAgICAgICAgIHNhdmVkID0gYOW3sueUn+aIkOWbvumbhu+8miR7YXRsYXNQYXRofe+8iCR7cmVjdHMubGVuZ3RofSDluKfvvInvvIzlupXlm74gJHt0ZXh0dXJlfe+8iCR7YWxpZ25tZW50Py50ZXh0dXJlV2lkdGggfHwgbGF5b3V0LndpZHRofSDDlyAke2FsaWdubWVudD8udGV4dHVyZUhlaWdodCB8fCBsYXlvdXQuaGVpZ2h0fe+8iSR7YWxpZ25tZW50ID8gYO+8jOavj+W4pyAke2FsaWdubWVudC5mcmFtZVdpZHRofSDDlyAke2FsaWdubWVudC5mcmFtZUhlaWdodH1gIDogJyd9YDtcbiAgICAgICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgICAgICBmb3IgKGNvbnN0IGZyYW1lIG9mIGZyYW1lcykge1xuICAgICAgICAgICAgICAgICAgICAgICAgY29uc3QgY29udGV4dCA9IGV4cG9ydENvbnRleHQoZnJhbWUud2lkdGgsIGZyYW1lLmhlaWdodCk7XG4gICAgICAgICAgICAgICAgICAgICAgICBkcmF3U2xpY2VQaXhlbHMoY29udGV4dCwgaW1hZ2UsIGZyYW1lLCAwLCAwKTtcbiAgICAgICAgICAgICAgICAgICAgICAgIGF3YWl0IHdyaXRlRmlsZShqb2luKGRpcmVjdG9yeSwgYCR7bmFtZX1fJHtmcmFtZS5yb3d9XyR7ZnJhbWUuY29sfS5wbmdgKSwgcG5nQnVmZmVyKCkpO1xuICAgICAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgICAgIHNhdmVkID0gYOW3suWIh+WHuiAke3JlY3RzLmxlbmd0aH0g5byg5bCP5Zu+5Yiw77yaJHtkaXJlY3Rvcnl977yIJHtuYW1lfV8wXzAucG5nJHtyZWN0cy5sZW5ndGggPiAxID8gJyDnrYknIDogJyd977yJJHthbGlnbm1lbnQgPyBg77yM5q+P5binICR7YWxpZ25tZW50LmZyYW1lV2lkdGh9IMOXICR7YWxpZ25tZW50LmZyYW1lSGVpZ2h0fe+8jOmHjeWQiOeCueS4gOiHtGAgOiAnJ31gO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoYCR7c2F2ZWR9IMK3IOato+WcqOWIt+aWsOi1hOa6kOeuoeeQhuWZqOKApmApO1xuICAgICAgICAgICAgICAgIHRyeSB7XG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IHJlZnJlc2hlZCA9IGF3YWl0IHJlZnJlc2hPdXRwdXRzKGRpcmVjdG9yeSk7XG4gICAgICAgICAgICAgICAgICAgIHNldFN0YXR1cyhgJHtzYXZlZH0gwrcgJHtyZWZyZXNoZWQgPyAn6LWE5rqQ566h55CG5Zmo5bey5Yi35pawJyA6ICflm77niYfkvY3kuo7pobnnm64gYXNzZXRzIOebruW9leWklu+8jOivt+WcqOaWh+S7tueuoeeQhuWZqOafpeeciyd9YCk7XG4gICAgICAgICAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgICAgICAgICAgICAgICAgc2V0U3RhdHVzKGAke3NhdmVkfSDCtyDotYTmupDnrqHnkIblmajliLfmlrDlpLHotKXvvJoke2Vycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogU3RyaW5nKGVycm9yKX1gLCB0cnVlKTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICAgICAgICAgIHNldFN0YXR1cyhlcnJvciBpbnN0YW5jZW9mIEVycm9yID8gZXJyb3IubWVzc2FnZSA6IFN0cmluZyhlcnJvciksIHRydWUpO1xuICAgICAgICAgICAgfSBmaW5hbGx5IHtcbiAgICAgICAgICAgICAgICBleHBvcnRpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICB1cGRhdGVFeHBvcnRCdXR0b25zKCk7XG4gICAgICAgICAgICB9XG4gICAgICAgIH07XG5cbiAgICAgICAgdGhpcy4kLnNsaWNlQnRuIS5vbmNsaWNrID0gKCkgPT4gZXhwb3J0SW1hZ2VzKGZhbHNlKTtcbiAgICAgICAgdGhpcy4kLnBsaXN0QnRuIS5vbmNsaWNrID0gKCkgPT4gZXhwb3J0SW1hZ2VzKHRydWUpO1xuXG4gICAgICAgIGNvbnN0IGxvYWREcm9wcGVkSW1hZ2UgPSBhc3luYyAoaW5mbz86IERyYWdJbmZvIHwgbnVsbCwgZmlsZT86IEZpbGUpID0+IHtcbiAgICAgICAgICAgIGlmIChleHBvcnRpbmcpIHtcbiAgICAgICAgICAgICAgICBzZXRTdGF0dXMoJ+ato+WcqOWvvOWHuu+8jOivt+eojeWAmeWGjeabv+aNouWbvueJh+OAgicpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGZpbmlzaEJvdW5kYXJ5RHJhZyh0cnVlKTtcbiAgICAgICAgICAgIGNvbnN0IGN1cnJlbnRMb2FkSWQgPSArK2xvYWRJZDtcbiAgICAgICAgICAgIGxvYWRpbmcgPSB0cnVlO1xuICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICAgICAgcGxheWVyLnBhdXNlKCk7XG4gICAgICAgICAgICB1cGRhdGVQbGF5QnV0dG9uKCk7XG4gICAgICAgICAgICBzZXRTdGF0dXMoJ+ato+WcqOivu+WPluWbvueJh+KApicpO1xuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBsZXQgaW1hZ2VQYXRoOiBzdHJpbmc7XG4gICAgICAgICAgICAgICAgaWYgKGZpbGUpIHtcbiAgICAgICAgICAgICAgICAgICAgaW1hZ2VQYXRoID0gKGZpbGUgYXMgRmlsZSAmIHsgcGF0aD86IHN0cmluZyB9KS5wYXRoIHx8ICcnO1xuICAgICAgICAgICAgICAgICAgICBpZiAoIWltYWdlUGF0aCkge1xuICAgICAgICAgICAgICAgICAgICAgICAgaW1hZ2VQYXRoID0gcmVxdWlyZSgnZWxlY3Ryb24nKS53ZWJVdGlscz8uZ2V0UGF0aEZvckZpbGUoZmlsZSkgfHwgJyc7XG4gICAgICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICAgICAgaWYgKCFpc0ltYWdlUGF0aChmaWxlLm5hbWUpIHx8ICFpbWFnZVBhdGgpIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcign6K+35ouW5YWl56OB55uY5LiK55qEIFBORyDmiJYgSlBHIOWbvueJh+aWh+S7tuOAgicpO1xuICAgICAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICAgICAgICAgICAgaW1hZ2VQYXRoID0gYXdhaXQgcmVzb2x2ZUltYWdlUGF0aChpbmZvLCB2YWx1ZSA9PiBFZGl0b3IuTWVzc2FnZS5yZXF1ZXN0KCdhc3NldC1kYicsICdxdWVyeS1wYXRoJywgdmFsdWUpKTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgY29uc3QgYnVmZmVyID0gYXdhaXQgcmVhZEZpbGUoaW1hZ2VQYXRoKTtcbiAgICAgICAgICAgICAgICBjb25zdCBtaW1lID0gZXh0bmFtZShpbWFnZVBhdGgpLnRvTG93ZXJDYXNlKCkgPT09ICcucG5nJyA/ICdpbWFnZS9wbmcnIDogJ2ltYWdlL2pwZWcnO1xuICAgICAgICAgICAgICAgIGlmIChjdXJyZW50TG9hZElkICE9PSBsb2FkSWQpIHtcbiAgICAgICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBjb25zdCBpbWFnZSA9IGF3YWl0IGRlY29kZUltYWdlKGBkYXRhOiR7bWltZX07YmFzZTY0LCR7YnVmZmVyLnRvU3RyaW5nKCdiYXNlNjQnKX1gKTtcbiAgICAgICAgICAgICAgICBpZiAoY3VycmVudExvYWRJZCAhPT0gbG9hZElkKSB7XG4gICAgICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgaW1nRWxlbWVudCA9IGltYWdlO1xuICAgICAgICAgICAgICAgIG92ZXJ2aWV3VmlldyA9IHsgem9vbTogMSwgb2Zmc2V0WDogMCwgb2Zmc2V0WTogMCB9O1xuICAgICAgICAgICAgICAgIHNvdXJjZVBpeGVscyA9IG51bGw7XG4gICAgICAgICAgICAgICAgY29udGVudEtleSA9ICcnO1xuICAgICAgICAgICAgICAgIGltZ05hdGl2ZVdpZHRoID0gaW1hZ2UubmF0dXJhbFdpZHRoO1xuICAgICAgICAgICAgICAgIGltZ05hdGl2ZUhlaWdodCA9IGltYWdlLm5hdHVyYWxIZWlnaHQ7XG4gICAgICAgICAgICAgICAgZmlsZVBhdGggPSBkaXJuYW1lKGltYWdlUGF0aCk7XG4gICAgICAgICAgICAgICAgZmlsZU5hbWUgPSBiYXNlbmFtZShpbWFnZVBhdGgsIGV4dG5hbWUoaW1hZ2VQYXRoKSk7XG4gICAgICAgICAgICAgICAgdGV4dHVyZUZpbGVOYW1lID0gYmFzZW5hbWUoaW1hZ2VQYXRoKTtcbiAgICAgICAgICAgICAgICBhbmNob3JzID0gW107XG4gICAgICAgICAgICAgICAgYWxpZ25tZW50RW5hYmxlZCA9IGZhbHNlO1xuICAgICAgICAgICAgICAgIHBpY2tpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEFuY2hvciA9IC0xO1xuICAgICAgICAgICAgICAgIGdyaWRTZXR0aW5nc0tleSA9ICcnO1xuICAgICAgICAgICAgICAgIGN1c3RvbUdyaWQgPSB7fTtcbiAgICAgICAgICAgICAgICBzZWxlY3RlZEJvdW5kYXJ5ID0gaG92ZXJlZEJvdW5kYXJ5ID0gbnVsbDtcbiAgICAgICAgICAgICAgICBkcmF3SW1hZ2UodHJ1ZSwgdHJ1ZSk7XG4gICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICAgICAgICAgIGlmIChjdXJyZW50TG9hZElkID09PSBsb2FkSWQpIHtcbiAgICAgICAgICAgICAgICAgICAgc2V0U3RhdHVzKGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogU3RyaW5nKGVycm9yKSwgdHJ1ZSk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSBmaW5hbGx5IHtcbiAgICAgICAgICAgICAgICBpZiAoY3VycmVudExvYWRJZCA9PT0gbG9hZElkKSB7XG4gICAgICAgICAgICAgICAgICAgIGxvYWRpbmcgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICAgICAgICAgICAgICB1cGRhdGVQbGF5QnV0dG9uKCk7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfVxuICAgICAgICB9O1xuICAgICAgICBpbWFnZUxvYWRlcnMuc2V0KHRoaXMsIGxvYWREcm9wcGVkSW1hZ2UpO1xuXG4gICAgICAgIGlmKHRoaXMuJC5wcmV2aWV3SW1nKXtcbiAgICAgICAgICAgIGxldCBwcmV2aWV3SW1nID0gdGhpcy4kLnByZXZpZXdJbWc7XG4gICAgICAgICAgICBwcmV2aWV3SW1nLm9uZHJhZ2VudGVyID0gKGUpID0+IHtcbiAgICAgICAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZS5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBcbiAgICAgICAgICAgIH07XG4gICAgICAgICAgICBwcmV2aWV3SW1nLm9uZHJhZ292ZXIgPSAoZSkgPT4ge1xuICAgICAgICAgICAgICAgIGUucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgICAgICBlLnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIHByZXZpZXdJbWcub25kcmFnbGVhdmUgPSAoZSkgPT4ge1xuICAgICAgICAgICAgICAgIFxuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIHByZXZpZXdJbWcub25kcm9wID0gYXN5bmMgKGUpID0+IHtcbiAgICAgICAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICAgICAgZS5zdG9wUHJvcGFnYXRpb24oKTtcbiAgICAgICAgICAgICAgICBjb25zdCBmaWxlID0gZS5kYXRhVHJhbnNmZXI/LmZpbGVzWzBdO1xuICAgICAgICAgICAgICAgIGNvbnN0IGluZm8gPSBjdXJyZW50RHJhZ0luZm8oKTtcbiAgICAgICAgICAgICAgICBhd2FpdCBsb2FkRHJvcHBlZEltYWdlKGluZm8sIGZpbGUpO1xuICAgICAgICAgICAgfTtcbiAgICAgICAgfVxuXG5cbiAgICAgICAgZm9yIChjb25zdCBrZXkgb2YgWydyb3cnLCAnY29sdW1uJywgJ2Nyb3BUb3AnLCAnY3JvcEJvdHRvbScsICdjcm9wTGVmdCcsICdjcm9wUmlnaHQnXSBhcyBjb25zdCkge1xuICAgICAgICAgICAgdGhpcy4kW2tleV0hLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4gZHJhd0ltYWdlKHRydWUsIHRydWUpKTtcbiAgICAgICAgfVxuICAgICAgICB0aGlzLiQub3ZlcmxhcE9wYWNpdHkhLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4gZHJhd0ltYWdlKHRydWUpKTtcbiAgICAgICAgdGhpcy4kLnBsYXliYWNrT3JkZXIhLmFkZEV2ZW50TGlzdGVuZXIoJ2NoYW5nZScsICgpID0+IGRyYXdJbWFnZShmYWxzZSwgdHJ1ZSkpO1xuICAgICAgICB0aGlzLiQucGxheWJhY2tGcHMhLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKCkgPT4ge1xuICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBwbGF5ZXIuc2V0RnBzKE51bWJlcigodGhpcy4kLnBsYXliYWNrRnBzISBhcyBIVE1MSW5wdXRFbGVtZW50KS52YWx1ZSkpO1xuICAgICAgICAgICAgICAgIHBsYXliYWNrRXJyb3IgPSAnJztcbiAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICAgICAgcGxheWVyLnBhdXNlKCk7XG4gICAgICAgICAgICAgICAgcGxheWJhY2tFcnJvciA9IGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogU3RyaW5nKGVycm9yKTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJlbmRlclBsYXliYWNrKCk7XG4gICAgICAgIH0pO1xuICAgICAgICBwbGF5QnV0dG9uLm9uY2xpY2sgPSAoKSA9PiB7XG4gICAgICAgICAgICBpZiAocGxheUJ1dHRvbi5kaXNhYmxlZCkge1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChwbGF5ZXIuaXNQbGF5aW5nKSB7XG4gICAgICAgICAgICAgICAgcGxheWVyLnBhdXNlKCk7XG4gICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgIHBsYXllci5wbGF5KCk7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICB1cGRhdGVQbGF5QnV0dG9uKCk7XG4gICAgICAgIH07XG4gICAgICAgIHVwZGF0ZVBsYXlCdXR0b24oKTtcbiAgICAgICAgdXBkYXRlRXhwb3J0QnV0dG9ucygpO1xuICAgICAgICBjb25zdCByZXNpemUgPSAoKSA9PiBkcmF3SW1hZ2UoKTtcbiAgICAgICAgY29uc3Qgb2JzZXJ2ZXIgPSBuZXcgUmVzaXplT2JzZXJ2ZXIocmVzaXplKTtcbiAgICAgICAgb2JzZXJ2ZXIub2JzZXJ2ZSh0aGlzLiQucHJldmlld0ltZyEpO1xuICAgICAgICBvYnNlcnZlci5vYnNlcnZlKHRoaXMuJC5vdmVybGFwQXJlYSEpO1xuICAgICAgICBvYnNlcnZlci5vYnNlcnZlKHRoaXMuJC5wbGF5YmFja0FyZWEhKTtcbiAgICAgICAgd2luZG93LmFkZEV2ZW50TGlzdGVuZXIoJ3Jlc2l6ZScsIHJlc2l6ZSk7XG4gICAgICAgIHBhbmVsQ2xlYW51cHMuc2V0KHRoaXMsICgpID0+IHtcbiAgICAgICAgICAgIHBsYXllci5wYXVzZSgpO1xuICAgICAgICAgICAgaWYgKGdyaWREcmF3SGFuZGxlICE9PSBudWxsKSB7IGNhbmNlbEFuaW1hdGlvbkZyYW1lKGdyaWREcmF3SGFuZGxlKTsgZ3JpZERyYXdIYW5kbGUgPSBudWxsOyB9XG4gICAgICAgICAgICBjb25zdCBkcmFnID0gZHJhZ2dpbmc7XG4gICAgICAgICAgICBkcmFnZ2luZyA9IG51bGw7XG4gICAgICAgICAgICBpZiAoZHJhZyAmJiBjYW52YXMuaGFzUG9pbnRlckNhcHR1cmUoZHJhZy5wb2ludGVySWQpKSB7IGNhbnZhcy5yZWxlYXNlUG9pbnRlckNhcHR1cmUoZHJhZy5wb2ludGVySWQpOyB9XG4gICAgICAgICAgICBvYnNlcnZlci5kaXNjb25uZWN0KCk7XG4gICAgICAgICAgICB3aW5kb3cucmVtb3ZlRXZlbnRMaXN0ZW5lcigncmVzaXplJywgcmVzaXplKTtcbiAgICAgICAgICAgIGxvYWRJZCsrO1xuICAgICAgICB9KTtcbiAgICB9LFxuICAgIGJlZm9yZUNsb3NlKCkge1xuICAgICAgICByZXR1cm4gcGFuZWxDbG9zZUd1YXJkcy5nZXQodGhpcyk/LigpO1xuICAgIH0sXG4gICAgY2xvc2UoKSB7XG4gICAgICAgIGltYWdlTG9hZGVycy5kZWxldGUodGhpcyk7XG4gICAgICAgIHBhbmVsQ2xlYW51cHMuZ2V0KHRoaXMpPy4oKTtcbiAgICAgICAgcGFuZWxDbGVhbnVwcy5kZWxldGUodGhpcyk7XG4gICAgICAgIHBhbmVsQ2xvc2VHdWFyZHMuZGVsZXRlKHRoaXMpO1xuICAgIH1cbn0pO1xuIl19