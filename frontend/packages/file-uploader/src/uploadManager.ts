import { ChunkedUploader } from './chunkedUploader';
import { indexedDBManager } from './indexedDB';
import type { UploadConfig, UploadSession, UploadProgress, UploadEvent } from './types';
import type { Task } from '@video-workflow/ui';

export class UploadManager {
  private uploaders: Map<string, ChunkedUploader> = new Map();
  private config: UploadConfig;

  constructor(config: UploadConfig) {
    this.config = config;
  }

  createUploader(config?: Partial<UploadConfig>): ChunkedUploader {
    const mergedConfig = { ...this.config, ...config };
    return new ChunkedUploader(mergedConfig);
  }

  async uploadFile(
    file: File,
    options?: {
      onProgress?: (progress: UploadProgress) => void;
      onComplete?: (task: Task) => void;
      onError?: (error: string) => void;
      taskId?: string;
      callbackUrl?: string;
    }
  ): Promise<Task> {
    const uploader = this.createUploader();
    const session = await uploader.initializeUpload(file, options?.taskId);
    this.uploaders.set(session.id, uploader);

    if (options?.onProgress) {
      uploader.addEventListener((event: UploadEvent) => {
        if (event.type === 'progress') {
          options.onProgress!(event.progress);
        }
      });
    }

    try {
      const task = await uploader.startUpload();
      options?.onComplete?.(task);
      return task;
    } catch (error) {
      options?.onError?.((error as Error).message);
      throw error;
    } finally {
      this.uploaders.delete(session.id);
    }
  }

  async resumeUpload(
    sessionId: string,
    options?: {
      onProgress?: (progress: UploadProgress) => void;
      onComplete?: (task: Task) => void;
      onError?: (error: string) => void;
    }
  ): Promise<Task | null> {
    await indexedDBManager.init();
    const session = await indexedDBManager.getSession(sessionId);

    if (!session) {
      throw new Error('Upload session not found');
    }

    if (session.status === 'completed') {
      return null;
    }

    const uploader = this.createUploader();
    
    if (options?.onProgress) {
      uploader.addEventListener((event: UploadEvent) => {
        if (event.type === 'progress') {
          options.onProgress!(event.progress);
        }
      });
    }

    this.uploaders.set(sessionId, uploader);

    try {
      const task = await uploader.startUpload(session.taskId);
      options?.onComplete?.(task);
      return task;
    } catch (error) {
      options?.onError?.((error as Error).message);
      throw error;
    } finally {
      this.uploaders.delete(sessionId);
    }
  }

  async getIncompleteSessions(): Promise<UploadSession[]> {
    await indexedDBManager.init();
    const sessions = await indexedDBManager.getAllSessions();
    return sessions.filter((s) => s.status !== 'completed' && s.status !== 'failed');
  }

  async cleanupOldSessions(maxAgeMs?: number): Promise<void> {
    await indexedDBManager.init();
    await indexedDBManager.cleanupOldSessions(maxAgeMs);
  }

  cancelAll(): void {
    this.uploaders.forEach((uploader) => uploader.cancel());
    this.uploaders.clear();
  }

  getUploader(sessionId: string): ChunkedUploader | undefined {
    return this.uploaders.get(sessionId);
  }
}

export const createUploadManager = (config: UploadConfig): UploadManager => {
  return new UploadManager(config);
};
