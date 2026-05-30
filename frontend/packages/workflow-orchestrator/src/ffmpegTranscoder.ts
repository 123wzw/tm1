import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import type { TranscodeConfig, TranscodeProgress } from './types';

const DEFAULT_CONFIG: TranscodeConfig = {
  outputFormat: 'webm',
  videoCodec: 'libvpx-vp9',
  audioCodec: 'libopus',
  quality: 30,
};

export class FFmpegTranscoder {
  private ffmpeg: FFmpeg;
  private config: TranscodeConfig;
  private ffmpegCoreUrl: string;
  private ffmpegWasmUrl: string;
  private loaded: boolean = false;
  private onProgress?: (progress: TranscodeProgress) => void;
  private onLog?: (message: string) => void;

  constructor(config: Partial<TranscodeConfig> = {}, urls?: { core?: string; wasm?: string }) {
    this.ffmpeg = new FFmpeg();
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.ffmpegCoreUrl = urls?.core || 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/ffmpeg-core.js';
    this.ffmpegWasmUrl = urls?.wasm || 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/ffmpeg-core.wasm';

    this.ffmpeg.on('progress', (progress) => {
      if (this.onProgress) {
        this.onProgress({
          phase: 'processing',
          frame: progress.frame || 0,
          fps: progress.fps || 0,
          quality: progress.quality || 0,
          size: progress.size || 0,
          time: progress.time || '00:00:00.00',
          bitrate: progress.bitrate || 'N/A',
          speed: progress.speed || 'N/A',
          progress: progress.progress * 100,
        });
      }
    });

    this.ffmpeg.on('log', ({ message }) => {
      if (this.onLog) {
        this.onLog(message);
      }
    });
  }

  async load(): Promise<void> {
    if (this.loaded) return;

    const baseURL = this.ffmpegCoreUrl.substring(0, this.ffmpegCoreUrl.lastIndexOf('/'));
    const coreURL = await toBlobURL(this.ffmpegCoreUrl, 'text/javascript');
    const wasmURL = await toBlobURL(this.ffmpegWasmUrl, 'application/wasm');

    await this.ffmpeg.load({
      coreURL,
      wasmURL,
    });

    this.loaded = true;
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  setProgressCallback(callback: (progress: TranscodeProgress) => void): void {
    this.onProgress = callback;
  }

  setLogCallback(callback: (message: string) => void): void {
    this.onLog = callback;
  }

  async transcode(
    inputFile: File,
    outputFilename: string,
    onProgress?: (progress: TranscodeProgress) => void
  ): Promise<Blob> {
    if (!this.loaded) {
      throw new Error('FFmpeg not loaded. Call load() first.');
    }

    if (onProgress) {
      this.onProgress = onProgress;
    }

    const inputName = 'input.mp4';
    const outputName = outputFilename || `output.${this.config.outputFormat}`;

    if (this.onProgress) {
      this.onProgress({
        phase: 'loading',
        frame: 0,
        fps: 0,
        quality: 0,
        size: 0,
        time: '00:00:00.00',
        bitrate: 'N/A',
        speed: 'N/A',
        progress: 0,
      });
    }

    await this.ffmpeg.writeFile(inputName, await fetchFile(inputFile));

    if (this.onProgress) {
      this.onProgress({
        phase: 'processing',
        frame: 0,
        fps: 0,
        quality: this.config.quality || 30,
        size: 0,
        time: '00:00:00.00',
        bitrate: 'N/A',
        speed: 'N/A',
        progress: 1,
      });
    }

    const args = this.buildFFmpegArgs(inputName, outputName);

    await this.ffmpeg.exec(args);

    if (this.onProgress) {
      this.onProgress({
        phase: 'writing',
        frame: 0,
        fps: 0,
        quality: this.config.quality || 30,
        size: 0,
        time: '00:00:00.00',
        bitrate: 'N/A',
        speed: 'N/A',
        progress: 99,
      });
    }

    const data = await this.ffmpeg.readFile(outputName);
    const mimeType = this.getMimeType();
    const blob = new Blob([data], { type: mimeType });

    await this.ffmpeg.deleteFile(inputName);
    await this.ffmpeg.deleteFile(outputName);

    if (this.onProgress) {
      this.onProgress({
        phase: 'complete',
        frame: 0,
        fps: 0,
        quality: this.config.quality || 30,
        size: blob.size,
        time: '00:00:00.00',
        bitrate: 'N/A',
        speed: 'N/A',
        progress: 100,
      });
    }

    return blob;
  }

  private buildFFmpegArgs(inputName: string, outputName: string): string[] {
    const args: string[] = ['-i', inputName];

    if (this.config.videoCodec) {
      args.push('-c:v', this.config.videoCodec);
    }

    if (this.config.audioCodec) {
      args.push('-c:a', this.config.audioCodec);
    }

    if (this.config.quality && this.config.videoCodec === 'libvpx-vp9') {
      args.push('-crf', this.config.quality.toString());
      args.push('-b:v', '0');
    }

    if (this.config.bitrate?.video) {
      args.push('-b:v', this.config.bitrate.video);
    }

    if (this.config.bitrate?.audio) {
      args.push('-b:a', this.config.bitrate.audio);
    }

    if (this.config.resolution?.width || this.config.resolution?.height) {
      const w = this.config.resolution.width || -2;
      const h = this.config.resolution.height || -2;
      args.push('-vf', `scale=${w}:${h}`);
    }

    if (this.config.outputFormat === 'webm' && this.config.videoCodec === 'libvpx-vp9') {
      args.push('-row-mt', '1');
      args.push('-cpu-used', '2');
    }

    args.push('-y', outputName);

    return args;
  }

  private getMimeType(): string {
    switch (this.config.outputFormat) {
      case 'webm':
        return 'video/webm';
      case 'mp4':
        return 'video/mp4';
      case 'gif':
        return 'image/gif';
      default:
        return 'application/octet-stream';
    }
  }

  terminate(): void {
    try {
      this.ffmpeg.terminate();
    } catch (e) {
      console.error('Error terminating FFmpeg:', e);
    }
    this.loaded = false;
  }
}

export const createFFmpegTranscoder = (
  config?: Partial<TranscodeConfig>,
  urls?: { core?: string; wasm?: string }
): FFmpegTranscoder => {
  return new FFmpegTranscoder(config, urls);
};
