import type { SliceRect } from './slice-grid';
import { LocalizedError } from './i18n';

export type PlaybackOrder = 'row' | 'column';

export function orderSlices<T extends SliceRect>(rects: readonly T[], order: PlaybackOrder = 'row'): T[] {
    return [...rects].sort((a, b) => order === 'column'
        ? a.col - b.col || a.row - b.row
        : a.row - b.row || a.col - b.col);
}

interface PlaybackClock {
    now(): number;
    request(callback: FrameRequestCallback): number;
    cancel(id: number): void;
}

export class FramePlayer {
    private frameCount = 0;
    private frameIndex = 0;
    private fps = 12;
    private playing = false;
    private handle: number | null = null;
    private lastTime = 0;
    private readonly onFrame: (index: number) => void;
    private readonly clock: PlaybackClock;

    constructor(onFrame: (index: number) => void,
        clock: PlaybackClock = {
            now: () => performance.now(),
            request: callback => requestAnimationFrame(callback),
            cancel: id => cancelAnimationFrame(id),
        }) {
        this.onFrame = onFrame;
        this.clock = clock;
    }

    get index(): number { return this.frameIndex; }
    get isPlaying(): boolean { return this.playing; }

    setFrames(count: number): void {
        if (!Number.isInteger(count) || count < 0) {
            throw new LocalizedError('error_frame_count');
        }
        this.frameCount = count;
        this.frameIndex = 0;
        this.lastTime = this.clock.now();
        if (count === 0) {
            this.pause();
        }
        this.onFrame(this.frameIndex);
    }

    setFps(fps: number): void {
        if (!Number.isInteger(fps) || fps < 1 || fps > 120) {
            throw new LocalizedError('error_fps');
        }
        this.fps = fps;
        this.lastTime = this.clock.now();
    }

    play(): void {
        if (this.playing || this.frameCount === 0) {
            return;
        }
        this.playing = true;
        this.lastTime = this.clock.now();
        this.handle = this.clock.request(() => this.tick());
    }

    pause(): void {
        this.playing = false;
        if (this.handle !== null) {
            this.clock.cancel(this.handle);
            this.handle = null;
        }
    }

    private tick(): void {
        this.handle = null;
        if (!this.playing) {
            return;
        }
        const now = this.clock.now();
        const interval = 1000 / this.fps;
        const steps = Math.floor((Math.max(0, now - this.lastTime) + 1e-7) / interval);
        if (steps > 0) {
            this.frameIndex = (this.frameIndex + steps) % this.frameCount;
            this.lastTime += steps * interval;
            this.onFrame(this.frameIndex);
        }
        if (this.playing) {
            this.handle = this.clock.request(() => this.tick());
        }
    }
}
