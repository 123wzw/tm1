import type { UploadSession, StoredChunk, FileChunk } from './types';

const DB_NAME = 'video-workflow-uploader';
const DB_VERSION = 2;
const SESSIONS_STORE = 'upload_sessions';
const CHUNKS_STORE = 'file_chunks';

type LegacySessionV1 = {
  id: string;
  fileHash: string;
  fileName: string;
  fileSize: number;
  totalChunks: number;
  chunkSize?: number;
  chunks?: any[];
  uploadedBytes?: number;
  status?: string;
  createdAt?: number;
  updatedAt?: number;
  taskId?: string;
};

type LegacyChunkV1 = {
  sessionId: string;
  chunkIndex: number;
  data?: ArrayBuffer;
  blob?: Blob;
  createdAt?: number;
};

class IndexedDBManager {
  private db: IDBDatabase | null = null;
  private initPromise: Promise<void> | null = null;

  async init(): Promise<void> {
    if (this.db) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = () => {
        this.initPromise = null;
        reject(new Error('Failed to open IndexedDB'));
      };

      request.onsuccess = () => {
        this.db = request.result;
        resolve();
      };

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        const oldVersion = event.oldVersion || 0;

        if (oldVersion < 1) {
          this.createStoresV1(db);
        }

        if (oldVersion < 2) {
          this.migrateToV2(db, event);
        }
      };
    });

    return this.initPromise;
  }

  private createStoresV1(db: IDBDatabase): void {
    if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
      const sessionsStore = db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
      sessionsStore.createIndex('fileHash', 'fileHash', { unique: false });
      sessionsStore.createIndex('createdAt', 'createdAt', { unique: false });
    }

    if (!db.objectStoreNames.contains(CHUNKS_STORE)) {
      const chunksStore = db.createObjectStore(CHUNKS_STORE, {
        keyPath: ['sessionId', 'chunkIndex'],
      });
      chunksStore.createIndex('sessionId', 'sessionId', { unique: false });
      chunksStore.createIndex('createdAt', 'createdAt', { unique: false });
    }
  }

  private migrateToV2(db: IDBDatabase, event: IDBVersionChangeEvent): void {
    const transaction = (event.target as IDBOpenDBRequest).transaction;
    if (!transaction) return;

    const sessionsStore = transaction.objectStore(SESSIONS_STORE);
    const chunksStore = transaction.objectStore(CHUNKS_STORE);

    const sessionsCursor = sessionsStore.openCursor();
    sessionsCursor.onsuccess = (e) => {
      const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
      if (cursor) {
        const session = cursor.value as LegacySessionV1;
        const migratedSession = this.migrateSessionV1toV2(session);
        if (migratedSession) {
          cursor.update(migratedSession);
        } else {
          cursor.delete();
        }
        cursor.continue();
      }
    };

    const chunksCursor = chunksStore.openCursor();
    chunksCursor.onsuccess = (e) => {
      const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
      if (cursor) {
        const chunk = cursor.value as LegacyChunkV1;
        const migratedChunk = this.migrateChunkV1toV2(chunk);
        if (migratedChunk) {
          cursor.update(migratedChunk);
        } else {
          cursor.delete();
        }
        cursor.continue();
      }
    };
  }

  private migrateSessionV1toV2(legacy: LegacySessionV1): UploadSession | null {
    try {
      const defaultChunks: FileChunk[] = [];
      for (let i = 0; i < legacy.totalChunks; i++) {
        defaultChunks.push({
          index: i,
          start: i * (legacy.chunkSize || 5 * 1024 * 1024),
          end: Math.min((i + 1) * (legacy.chunkSize || 5 * 1024 * 1024), legacy.fileSize),
          size: Math.min(legacy.chunkSize || 5 * 1024 * 1024, legacy.fileSize - i * (legacy.chunkSize || 5 * 1024 * 1024)),
          uploaded: false,
          uploading: false,
        });
      }

      return {
        id: legacy.id,
        fileHash: legacy.fileHash,
        fileName: legacy.fileName,
        fileSize: legacy.fileSize,
        totalChunks: legacy.totalChunks,
        chunkSize: legacy.chunkSize || 5 * 1024 * 1024,
        chunks: legacy.chunks?.map((c, i) => ({
          index: i,
          start: c.start || i * (legacy.chunkSize || 5 * 1024 * 1024),
          end: c.end || Math.min((i + 1) * (legacy.chunkSize || 5 * 1024 * 1024), legacy.fileSize),
          size: c.size || (legacy.chunkSize || 5 * 1024 * 1024),
          uploaded: !!c.uploaded,
          uploading: !!c.uploading,
        })) || defaultChunks,
        uploadedBytes: legacy.uploadedBytes || 0,
        status: this.validateStatus(legacy.status),
        createdAt: legacy.createdAt || Date.now(),
        updatedAt: legacy.updatedAt || Date.now(),
        taskId: legacy.taskId,
        schemaVersion: 2,
      };
    } catch (e) {
      console.warn('Failed to migrate session, will be deleted:', e);
      return null;
    }
  }

  private migrateChunkV1toV2(legacy: LegacyChunkV1): StoredChunk | null {
    try {
      if (!legacy.data) {
        return null;
      }

      return {
        sessionId: legacy.sessionId,
        chunkIndex: legacy.chunkIndex,
        data: legacy.data,
        createdAt: legacy.createdAt || Date.now(),
      };
    } catch (e) {
      console.warn('Failed to migrate chunk, will be deleted:', e);
      return null;
    }
  }

  private validateStatus(status?: string): UploadSession['status'] {
    const validStatuses: UploadSession['status'][] = ['idle', 'uploading', 'paused', 'completed', 'failed'];
    if (status && validStatuses.includes(status as any)) {
      return status as UploadSession['status'];
    }
    return 'failed';
  }

  private validateSession(session: unknown): UploadSession {
    if (typeof session !== 'object' || session === null) {
      throw new Error('Invalid session: not an object');
    }

    const s = session as Record<string, unknown>;

    if (typeof s.id !== 'string') throw new Error('Invalid session: id must be string');
    if (typeof s.fileHash !== 'string') throw new Error('Invalid session: fileHash must be string');
    if (typeof s.fileName !== 'string') throw new Error('Invalid session: fileName must be string');
    if (typeof s.fileSize !== 'number') throw new Error('Invalid session: fileSize must be number');
    if (typeof s.totalChunks !== 'number') throw new Error('Invalid session: totalChunks must be number');
    if (typeof s.chunkSize !== 'number') throw new Error('Invalid session: chunkSize must be number');
    if (!Array.isArray(s.chunks)) throw new Error('Invalid session: chunks must be array');
    if (typeof s.uploadedBytes !== 'number') throw new Error('Invalid session: uploadedBytes must be number');

    const validStatuses = ['idle', 'uploading', 'paused', 'completed', 'failed'];
    if (!validStatuses.includes(s.status as string)) {
      throw new Error(`Invalid session: status must be one of ${validStatuses.join(', ')}`);
    }

    return session as UploadSession;
  }

  private validateChunk(chunk: unknown): StoredChunk {
    if (typeof chunk !== 'object' || chunk === null) {
      throw new Error('Invalid chunk: not an object');
    }

    const c = chunk as Record<string, unknown>;

    if (typeof c.sessionId !== 'string') throw new Error('Invalid chunk: sessionId must be string');
    if (typeof c.chunkIndex !== 'number') throw new Error('Invalid chunk: chunkIndex must be number');
    if (!(c.data instanceof ArrayBuffer)) throw new Error('Invalid chunk: data must be ArrayBuffer');

    return chunk as StoredChunk;
  }

  private async ensureInitialized(): Promise<void> {
    if (!this.db) {
      await this.init();
    }
    if (!this.db) {
      throw new Error('IndexedDB not initialized');
    }
  }

  async saveSession(session: UploadSession): Promise<void> {
    await this.ensureInitialized();
    
    try {
      this.validateSession(session);
    } catch (e) {
      console.error('Session validation failed:', e);
      throw new Error(`Invalid session data: ${(e as Error).message}`);
    }

    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction(SESSIONS_STORE, 'readwrite');
      const store = transaction.objectStore(SESSIONS_STORE);
      const request = store.put({ ...session, updatedAt: Date.now(), schemaVersion: 2 });

      request.onsuccess = () => resolve();
      request.onerror = () => reject(new Error('Failed to save session'));
    });
  }

  async getSession(sessionId: string): Promise<UploadSession | null> {
    await this.ensureInitialized();
    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction(SESSIONS_STORE, 'readonly');
      const store = transaction.objectStore(SESSIONS_STORE);
      const request = store.get(sessionId);

      request.onsuccess = () => {
        const result = request.result;
        if (!result) {
          resolve(null);
          return;
        }

        try {
          const session = this.validateSession(result);
          resolve(session);
        } catch (e) {
          console.warn('Got invalid session from DB, returning null:', e);
          resolve(null);
        }
      };
      request.onerror = () => reject(new Error('Failed to get session'));
    });
  }

  async getSessionByHash(fileHash: string): Promise<UploadSession | null> {
    await this.ensureInitialized();
    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction(SESSIONS_STORE, 'readonly');
      const store = transaction.objectStore(SESSIONS_STORE);
      const index = store.index('fileHash');
      const request = index.get(fileHash);

      request.onsuccess = () => {
        const result = request.result;
        if (!result) {
          resolve(null);
          return;
        }

        try {
          const session = this.validateSession(result);
          resolve(session);
        } catch (e) {
          console.warn('Got invalid session from DB, returning null:', e);
          resolve(null);
        }
      };
      request.onerror = () => reject(new Error('Failed to get session by hash'));
    });
  }

  async getAllSessions(): Promise<UploadSession[]> {
    await this.ensureInitialized();
    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction(SESSIONS_STORE, 'readonly');
      const store = transaction.objectStore(SESSIONS_STORE);
      const request = store.getAll();

      request.onsuccess = () => {
        const results = request.result || [];
        const validSessions: UploadSession[] = [];
        
        for (const result of results) {
          try {
            const session = this.validateSession(result);
            validSessions.push(session);
          } catch (e) {
            console.warn('Skipping invalid session:', e);
          }
        }
        
        resolve(validSessions);
      };
      request.onerror = () => reject(new Error('Failed to get all sessions'));
    });
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.ensureInitialized();
    await this.deleteChunksForSession(sessionId);

    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction(SESSIONS_STORE, 'readwrite');
      const store = transaction.objectStore(SESSIONS_STORE);
      const request = store.delete(sessionId);

      request.onsuccess = () => resolve();
      request.onerror = () => reject(new Error('Failed to delete session'));
    });
  }

  async saveChunk(chunk: StoredChunk): Promise<void> {
    await this.ensureInitialized();

    try {
      this.validateChunk(chunk);
    } catch (e) {
      console.error('Chunk validation failed:', e);
      throw new Error(`Invalid chunk data: ${(e as Error).message}`);
    }

    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction(CHUNKS_STORE, 'readwrite');
      const store = transaction.objectStore(CHUNKS_STORE);
      const request = store.put({ ...chunk, createdAt: chunk.createdAt || Date.now() });

      request.onsuccess = () => resolve();
      request.onerror = () => reject(new Error('Failed to save chunk'));
    });
  }

  async getChunk(sessionId: string, chunkIndex: number): Promise<StoredChunk | null> {
    await this.ensureInitialized();
    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction(CHUNKS_STORE, 'readonly');
      const store = transaction.objectStore(CHUNKS_STORE);
      const request = store.get([sessionId, chunkIndex]);

      request.onsuccess = () => {
        const result = request.result;
        if (!result) {
          resolve(null);
          return;
        }

        try {
          const chunk = this.validateChunk(result);
          resolve(chunk);
        } catch (e) {
          console.warn('Got invalid chunk from DB, returning null:', e);
          resolve(null);
        }
      };
      request.onerror = () => reject(new Error('Failed to get chunk'));
    });
  }

  async deleteChunk(sessionId: string, chunkIndex: number): Promise<void> {
    await this.ensureInitialized();
    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction(CHUNKS_STORE, 'readwrite');
      const store = transaction.objectStore(CHUNKS_STORE);
      const request = store.delete([sessionId, chunkIndex]);

      request.onsuccess = () => resolve();
      request.onerror = () => reject(new Error('Failed to delete chunk'));
    });
  }

  async getChunksForSession(sessionId: string): Promise<StoredChunk[]> {
    await this.ensureInitialized();
    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction(CHUNKS_STORE, 'readonly');
      const store = transaction.objectStore(CHUNKS_STORE);
      const index = store.index('sessionId');
      const request = index.getAll(IDBKeyRange.only(sessionId));

      request.onsuccess = () => {
        const results = request.result || [];
        const validChunks: StoredChunk[] = [];
        
        for (const result of results) {
          try {
            const chunk = this.validateChunk(result);
            validChunks.push(chunk);
          } catch (e) {
            console.warn('Skipping invalid chunk:', e);
          }
        }
        
        resolve(validChunks);
      };
      request.onerror = () => reject(new Error('Failed to get chunks for session'));
    });
  }

  async deleteChunksForSession(sessionId: string): Promise<void> {
    await this.ensureInitialized();
    const chunks = await this.getChunksForSession(sessionId);

    for (const chunk of chunks) {
      await new Promise<void>((resolve, reject) => {
        const transaction = this.db!.transaction(CHUNKS_STORE, 'readwrite');
        const store = transaction.objectStore(CHUNKS_STORE);
        const request = store.delete([sessionId, chunk.chunkIndex]);

        request.onsuccess = () => resolve();
        request.onerror = () => reject(new Error('Failed to delete chunk'));
      });
    }
  }

  async cleanupOldSessions(maxAgeMs: number = 7 * 24 * 60 * 60 * 1000): Promise<void> {
    const sessions = await this.getAllSessions();
    const now = Date.now();

    for (const session of sessions) {
      if (now - session.updatedAt > maxAgeMs) {
        await this.deleteSession(session.id);
      }
    }
  }

  async clearAll(): Promise<void> {
    await this.ensureInitialized();
    
    await new Promise<void>((resolve, reject) => {
      const transaction = this.db!.transaction([SESSIONS_STORE, CHUNKS_STORE], 'readwrite');
      const sessionsStore = transaction.objectStore(SESSIONS_STORE);
      const chunksStore = transaction.objectStore(CHUNKS_STORE);
      
      const clearSessions = sessionsStore.clear();
      const clearChunks = chunksStore.clear();
      
      let completed = 0;
      const checkComplete = () => {
        completed++;
        if (completed === 2) resolve();
      };
      
      clearSessions.onsuccess = checkComplete;
      clearSessions.onerror = () => reject(new Error('Failed to clear sessions'));
      clearChunks.onsuccess = checkComplete;
      clearChunks.onerror = () => reject(new Error('Failed to clear chunks'));
    });
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
      this.initPromise = null;
    }
  }
}

export const indexedDBManager = new IndexedDBManager();

export async function computeFileHash(file: File): Promise<string> {
  const chunkSize = 1024 * 1024;
  const totalChunks = Math.ceil(file.size / chunkSize);
  const sampleChunks = Math.min(totalChunks, 5);
  
  const hashParts: string[] = [];

  for (let i = 0; i < sampleChunks; i++) {
    const sampleIndex = Math.floor(i * (totalChunks / sampleChunks));
    const start = sampleIndex * chunkSize;
    const end = Math.min(start + chunkSize, file.size);
    const chunk = file.slice(start, end);
    const buffer = await chunk.arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', buffer);
    hashParts.push(
      Array.from(new Uint8Array(hash))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
    );
  }

  return `${file.name}-${file.size}-${hashParts.join('-')}`;
}

export async function streamFileHash(file: File, onProgress?: (progress: number) => void): Promise<string> {
  const chunkSize = 1024 * 1024;
  const totalChunks = Math.ceil(file.size / chunkSize);
  const hashParts: string[] = [];

  for (let i = 0; i < totalChunks; i++) {
    const start = i * chunkSize;
    const end = Math.min(start + chunkSize, file.size);
    const chunk = file.slice(start, end);
    const buffer = await chunk.arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', buffer);
    hashParts.push(
      Array.from(new Uint8Array(hash))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
    );

    if (onProgress) {
      onProgress(((i + 1) / totalChunks) * 100);
    }

    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return `${file.name}-${file.size}-${hashParts.join('-')}`;
}
