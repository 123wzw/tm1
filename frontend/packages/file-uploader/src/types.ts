import type { Task, ProgressData } from '@video-workflow/ui';

export interface FileChunk {
  index: number;
  start: number;
  end: number;
  size: number;
  uploaded: boolean;
  uploading: boolean;
  error?: string;
}

export interface UploadSession {
  id: string;
  fileHash: string;
  fileName: string;
  fileSize: number;
  totalChunks: number;
  chunkSize: number;
  chunks: FileChunk[];
  uploadedBytes: number;
  status: 'idle' | 'uploading' | 'paused' | 'completed' | 'failed';
  createdAt: number;
  updatedAt: number;
  taskId?: string;
  schemaVersion?: number;
}

export interface UploadProgress {
  taskId?: string;
  uploadedBytes: number;
  totalBytes: number;
  progress: number;
  status: UploadSession['status'];
  currentChunk?: number;
  totalChunks: number;
}

export interface UploadConfig {
  chunkSize?: number;
  maxConcurrentUploads?: number;
  maxRetries?: number;
  retryDelay?: number;
  apiBaseUrl: string;
  userId: string;
}

export interface StoredChunk {
  sessionId: string;
  chunkIndex: number;
  data: ArrayBuffer;
  createdAt: number;
}

export interface ApiClient {
  createTask: (file: File, callbackUrl?: string) => Promise<Task>;
  initUpload: (taskId: string, totalChunks: number, fileHash: string) => Promise<{
    task_id: string;
    chunk_size: number;
    missing_chunks: number[];
    upload_url: string;
  }>;
  uploadChunk: (
    taskId: string,
    chunkIndex: number,
    totalChunks: number,
    chunkSize: number,
    data: Blob
  ) => Promise<{
    chunk_index: number;
    uploaded: boolean;
    uploaded_bytes: number;
    total_bytes: number;
  }>;
  completeUpload: (taskId: string) => Promise<{
    task_id: string;
    source_url: string;
    task: Task;
  }>;
  getMissingChunks: (taskId: string, totalChunks: number) => Promise<number[]>;
}

export type UploadEvent =
  | { type: 'start'; session: UploadSession }
  | { type: 'progress'; progress: UploadProgress }
  | { type: 'chunkComplete'; chunkIndex: number; progress: UploadProgress }
  | { type: 'chunkError'; chunkIndex: number; error: string }
  | { type: 'completed'; task: Task }
  | { type: 'failed'; error: string }
  | { type: 'paused' }
  | { type: 'resumed' };

export interface UploadEventListener {
  (event: UploadEvent): void;
}
