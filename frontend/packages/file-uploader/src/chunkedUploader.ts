import { indexedDBManager, computeFileHash } from './indexedDB';
import { createApiClient } from './apiClient';
import type {
  UploadConfig,
  UploadSession,
  UploadProgress,
  UploadEvent,
  UploadEventListener,
  FileChunk,
  UploadSession as UploadSessionType,
} from './types';
import type { Task } from '@video-workflow/ui';

const DEFAULT_CHUNK_SIZE = 5 * 1024 * 1024;
const DEFAULT_MAX_CONCURRENT = 3;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_RETRY_DELAY = 1000;
const STREAM_HIGH_WATER_MARK = 3;

interface ChunkData {
  index: number;
  blob: Blob;
  arrayBuffer?: ArrayBuffer;
}

class ChunkStreamReader {
  private file: File;
  private chunkSize: number;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private currentBuffer: Uint8Array = new Uint8Array(0);
  private chunkIndex: number = 0;
  private totalChunks: number;
  private isDone: boolean = false;
  private pendingChunks: ChunkData[] = [];
  private maxPending: number = STREAM_HIGH_WATER_MARK;
  private readPromise: Promise<ChunkData | null> | null = null;

  constructor(file: File, chunkSize: number) {
    this.file = file;
    this.chunkSize = chunkSize;
    this.totalChunks = Math.ceil(file.size / chunkSize);
  }

  private async ensureReader(): Promise<ReadableStreamDefaultReader<Uint8Array>> {
    if (!this.reader) {
      const stream = this.file.stream();
      this.reader = stream.getReader();
    }
    return this.reader;
  }

  private async readNextBytes(): Promise<{ value: Uint8Array | undefined; done: boolean }> {
    const reader = await this.ensureReader();
    return await reader.read();
  }

  async readNextChunk(): Promise<ChunkData | null> {
    if (this.isDone && this.pendingChunks.length === 0) {
      return null;
    }

    if (this.pendingChunks.length > 0) {
      return this.pendingChunks.shift()!;
    }

    while (!this.isDone) {
      const { value, done } = await this.readNextBytes();
      
      if (done) {
        this.isDone = true;
        break;
      }

      if (value && value.length > 0) {
        const newBuffer = new Uint8Array(this.currentBuffer.length + value.length);
        newBuffer.set(this.currentBuffer, 0);
        newBuffer.set(value, this.currentBuffer.length);
        this.currentBuffer = newBuffer;
      }

      while (this.currentBuffer.length >= this.chunkSize) {
        const chunkData = this.currentBuffer.slice(0, this.chunkSize);
        this.currentBuffer = this.currentBuffer.slice(this.chunkSize);
        
        const blob = new Blob([chunkData], { type: this.file.type });
        const chunk: ChunkData = {
          index: this.chunkIndex++,
          blob,
        };
        
        this.pendingChunks.push(chunk);
        
        if (this.pendingChunks.length >= this.maxPending) {
          return this.pendingChunks.shift()!;
        }
      }
    }

    if (this.currentBuffer.length > 0) {
      const blob = new Blob([this.currentBuffer], { type: this.file.type });
      const chunk: ChunkData = {
        index: this.chunkIndex++,
        blob,
      };
      this.currentBuffer = new Uint8Array(0);
      this.pendingChunks.push(chunk);
    }

    return this.pendingChunks.shift() || null;
  }

  async getChunkData(chunkIndex: number): Promise<ArrayBuffer> {
    const pending = this.pendingChunks.find(c => c.index === chunkIndex);
    if (pending?.arrayBuffer) {
      return pending.arrayBuffer;
    }

    const blob = pending?.blob || this.file.slice(
      chunkIndex * this.chunkSize,
      Math.min((chunkIndex + 1) * this.chunkSize, this.file.size)
    );

    const arrayBuffer = await blob.arrayBuffer();
    
    if (pending) {
      pending.arrayBuffer = arrayBuffer;
    }

    return arrayBuffer;
  }

  releaseChunk(chunkIndex: number): void {
    const idx = this.pendingChunks.findIndex(c => c.index === chunkIndex);
    if (idx !== -1) {
      const chunk = this.pendingChunks[idx];
      chunk.arrayBuffer = undefined;
      (chunk.blob as any) = null;
      this.pendingChunks.splice(idx, 1);
    }
  }

  getTotalChunks(): number {
    return this.totalChunks;
  }

  isStreamDone(): boolean {
    return this.isDone;
  }

  close(): void {
    if (this.reader) {
      this.reader.releaseLock();
      this.reader = null;
    }
    this.pendingChunks = [];
    this.currentBuffer = new Uint8Array(0);
  }
}

export class ChunkedUploader {
  private config: Required<UploadConfig>;
  private session: UploadSessionType | null = null;
  private file: File | null = null;
  private fileHash: string = '';
  private eventListeners: Set<UploadEventListener> = new Set();
  private abortController: AbortController | null = null;
  private activeUploads: number = 0;
  private pendingChunks: number[] = [];
  private streamReader: ChunkStreamReader | null = null;
  private isReadingStream: boolean = false;

  constructor(config: UploadConfig) {
    this.config = {
      chunkSize: DEFAULT_CHUNK_SIZE,
      maxConcurrentUploads: DEFAULT_MAX_CONCURRENT,
      maxRetries: DEFAULT_MAX_RETRIES,
      retryDelay: DEFAULT_RETRY_DELAY,
      ...config,
    };
  }

  addEventListener(listener: UploadEventListener): void {
    this.eventListeners.add(listener);
  }

  removeEventListener(listener: UploadEventListener): void {
    this.eventListeners.delete(listener);
  }

  private emit(event: UploadEvent): void {
    this.eventListeners.forEach((listener) => listener(event));
  }

  private getApiClient() {
    return createApiClient({
      apiBaseUrl: this.config.apiBaseUrl,
      userId: this.config.userId,
    });
  }

  async initializeUpload(file: File, existingTaskId?: string): Promise<UploadSession> {
    this.file = file;
    this.abortController = new AbortController();

    await indexedDBManager.init();
    this.fileHash = await computeFileHash(file);

    let existingSession = await indexedDBManager.getSessionByHash(this.fileHash);
    
    if (existingSession && existingSession.status !== 'completed' && existingSession.status !== 'failed') {
      this.session = existingSession;
      this.emit({ type: 'resumed' });
      return this.session;
    }

    this.streamReader = new ChunkStreamReader(file, this.config.chunkSize);
    const totalChunks = this.streamReader.getTotalChunks();
    const sessionId = existingTaskId || crypto.randomUUID();

    const chunks: FileChunk[] = [];
    for (let i = 0; i < totalChunks; i++) {
      const start = i * this.config.chunkSize;
      const end = Math.min(start + this.config.chunkSize, file.size);
      chunks.push({
        index: i,
        start,
        end,
        size: end - start,
        uploaded: false,
        uploading: false,
      });
    }

    this.session = {
      id: sessionId,
      fileHash: this.fileHash,
      fileName: file.name,
      fileSize: file.size,
      totalChunks,
      chunkSize: this.config.chunkSize,
      chunks,
      uploadedBytes: 0,
      status: 'idle',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      taskId: existingTaskId,
    };

    await indexedDBManager.saveSession(this.session);
    this.emit({ type: 'start', session: this.session });

    return this.session;
  }

  async startUpload(taskId?: string): Promise<Task> {
    if (!this.session || !this.file) {
      throw new Error('Upload not initialized. Call initializeUpload first.');
    }

    if (!this.streamReader) {
      this.streamReader = new ChunkStreamReader(this.file, this.config.chunkSize);
    }

    const apiClient = this.getApiClient();

    if (!this.session.taskId) {
      const task = await apiClient.createTask(this.file);
      this.session.taskId = task.id;
      await indexedDBManager.saveSession(this.session);
    }

    const initResult = await apiClient.initUpload(
      this.session.taskId,
      this.session.totalChunks,
      this.fileHash
    );

    this.pendingChunks = initResult.missing_chunks;
    
    for (const chunk of this.session.chunks) {
      if (!this.pendingChunks.includes(chunk.index)) {
        chunk.uploaded = true;
      }
    }

    this.session.uploadedBytes = this.session.chunks
      .filter((c) => c.uploaded)
      .reduce((sum, c) => sum + c.size, 0);
    
    this.session.status = 'uploading';
    await indexedDBManager.saveSession(this.session);

    this.emitProgress();
    this.startStreamReading();

    return new Promise((resolve, reject) => {
      const handleComplete = (event: UploadEvent) => {
        if (event.type === 'completed') {
          this.removeEventListener(handleComplete);
          this.cleanup();
          resolve(event.task);
        } else if (event.type === 'failed') {
          this.removeEventListener(handleComplete);
          this.cleanup();
          reject(new Error(event.error));
        }
      };
      this.addEventListener(handleComplete);
    });
  }

  private async startStreamReading(): Promise<void> {
    if (this.isReadingStream || !this.streamReader) return;
    this.isReadingStream = true;

    try {
      while (!this.streamReader.isStreamDone() && this.pendingChunks.length > 0) {
        if (this.abortController?.signal.aborted) break;

        if (this.activeUploads >= this.config.maxConcurrentUploads) {
          await new Promise(resolve => setTimeout(resolve, 100));
          continue;
        }

        const chunkData = await this.streamReader.readNextChunk();
        if (!chunkData) break;

        if (!this.pendingChunks.includes(chunkData.index)) {
          this.streamReader.releaseChunk(chunkData.index);
          continue;
        }

        this.processChunk(chunkData);
      }
    } catch (e) {
      console.error('Stream reading error:', e);
    } finally {
      this.isReadingStream = false;
    }
  }

  private processChunk(chunkData: ChunkData): void {
    if (!this.session || !this.streamReader) return;

    const chunk = this.session.chunks[chunkData.index];
    if (!chunk || chunk.uploaded || chunk.uploading) {
      this.streamReader.releaseChunk(chunkData.index);
      return;
    }

    chunk.uploading = true;
    this.activeUploads++;
    
    this.uploadChunkWithData(chunkData, chunk)
      .then(() => {
        this.activeUploads--;
        this.streamReader!.releaseChunk(chunkData.index);
        this.processQueue();
        if (!this.isReadingStream) {
          this.startStreamReading();
        }
      })
      .catch(() => {
        this.activeUploads--;
        this.streamReader!.releaseChunk(chunkData.index);
        this.processQueue();
      });
  }

  private cleanup(): void {
    if (this.streamReader) {
      this.streamReader.close();
      this.streamReader = null;
    }
  }

  private emitProgress(): void {
    if (!this.session) return;

    const progress: UploadProgress = {
      taskId: this.session.taskId,
      uploadedBytes: this.session.uploadedBytes,
      totalBytes: this.session.fileSize,
      progress: this.session.fileSize > 0 
        ? (this.session.uploadedBytes / this.session.fileSize) * 100 
        : 0,
      status: this.session.status,
      totalChunks: this.session.totalChunks,
      currentChunk: this.session.chunks.find((c) => c.uploading)?.index,
    };

    this.emit({ type: 'progress', progress });
  }

  private async processQueue(): Promise<void> {
    if (!this.session || !this.file) return;
    if (this.abortController?.signal.aborted) return;

    const allCompleted = this.session.chunks.every((c) => c.uploaded);
    if (allCompleted && this.activeUploads === 0) {
      await this.finalizeUpload();
    }
  }

  private async uploadChunkWithData(chunkData: ChunkData, chunk: FileChunk): Promise<void> {
    if (!this.session || !this.streamReader) return;
    if (this.abortController?.signal.aborted) return;

    await indexedDBManager.saveSession(this.session);

    const apiClient = this.getApiClient();
    const blob = chunkData.blob;

    let lastError: Error | null = null;

    for (let attempt = 0; attempt < this.config.maxRetries; attempt++) {
      if (this.abortController?.signal.aborted) return;

      try {
        const storedChunk = await indexedDBManager.getChunk(this.session.id, chunkData.index);
        
        if (!storedChunk) {
          const data = await this.streamReader.getChunkData(chunkData.index);
          await indexedDBManager.saveChunk({
            sessionId: this.session!.id,
            chunkIndex: chunkData.index,
            data,
            createdAt: Date.now(),
          });
        }

        const result = await apiClient.uploadChunk(
          this.session.taskId!,
          chunkData.index,
          this.session.totalChunks,
          this.session.chunkSize,
          blob
        );

        chunk.uploaded = true;
        chunk.uploading = false;
        this.session!.uploadedBytes = this.session!.chunks
          .filter((c) => c.uploaded)
          .reduce((sum, c) => sum + c.size, 0);

        await indexedDBManager.saveSession(this.session!);
        await indexedDBManager.deleteChunk(this.session!.id, chunkData.index);

        const progress: UploadProgress = {
          taskId: this.session!.taskId,
          uploadedBytes: this.session!.uploadedBytes,
          totalBytes: this.session!.fileSize,
          progress: (this.session!.uploadedBytes / this.session!.fileSize) * 100,
          status: this.session!.status,
          totalChunks: this.session!.totalChunks,
          currentChunk: chunkData.index,
        };

        this.emit({ type: 'chunkComplete', chunkIndex: chunkData.index, progress });
        this.emitProgress();

        return;
      } catch (error) {
        lastError = error as Error;
        chunk.error = (error as Error).message;
        
        this.emit({ type: 'chunkError', chunkIndex: chunkData.index, error: (error as Error).message });

        if (attempt < this.config.maxRetries - 1) {
          await new Promise((resolve) => setTimeout(resolve, this.config.retryDelay * (attempt + 1)));
        }
      }
    }

    chunk.uploading = false;
    await indexedDBManager.saveSession(this.session);

    this.session!.status = 'failed';
    await indexedDBManager.saveSession(this.session!);
    this.emit({ type: 'failed', error: lastError?.message || 'Upload failed' });
  }

  private async finalizeUpload(): Promise<void> {
    if (!this.session || !this.session.taskId) return;

    try {
      const apiClient = this.getApiClient();
      const result = await apiClient.completeUpload(this.session.taskId);

      this.session.status = 'completed';
      await indexedDBManager.saveSession(this.session);
      await indexedDBManager.deleteSession(this.session.id);

      this.emit({ type: 'completed', task: result.task });
    } catch (error) {
      this.session.status = 'failed';
      await indexedDBManager.saveSession(this.session);
      this.emit({ type: 'failed', error: (error as Error).message });
    }
  }

  pause(): void {
    if (this.session) {
      this.session.status = 'paused';
      this.pendingChunks = [];
      this.cleanup();
      this.emit({ type: 'paused' });
    }
  }

  resume(): void {
    if (this.session && this.session.status === 'paused') {
      this.session.status = 'uploading';
      this.pendingChunks = this.session.chunks
        .filter((c) => !c.uploaded)
        .map((c) => c.index);
      
      if (this.file) {
        this.streamReader = new ChunkStreamReader(this.file, this.config.chunkSize);
      }
      
      this.emit({ type: 'resumed' });
      this.startStreamReading();
    }
  }

  cancel(): void {
    if (this.abortController) {
      this.abortController.abort();
    }
    this.pendingChunks = [];
    this.cleanup();
    
    if (this.session) {
      this.session.status = 'failed';
      this.emit({ type: 'failed', error: 'Upload cancelled' });
    }
  }

  getSession(): UploadSessionType | null {
    return this.session;
  }

  async getIncompleteSessions(): Promise<UploadSessionType[]> {
    await indexedDBManager.init();
    const sessions = await indexedDBManager.getAllSessions();
    return sessions.filter((s) => s.status !== 'completed' && s.status !== 'failed');
  }
}

export const createChunkedUploader = (config: UploadConfig): ChunkedUploader => {
  return new ChunkedUploader(config);
};
