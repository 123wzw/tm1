import type { ProgressUpdate, Task } from '@video-workflow/ui';
import type { SSEMessage } from './types';

export type SSEEventType = 'progress' | 'task' | 'error' | 'heartbeat' | 'open' | 'close';

export interface SSEEvent {
  type: SSEEventType;
  data?: ProgressUpdate | Task | string;
}

export type SSEListener = (event: SSEEvent) => void;

const HEARTBEAT_TIMEOUT_MS = 10000;
const HEARTBEAT_CHECK_INTERVAL_MS = 2000;

export interface SSEClientDeps {
  onHeartbeatTimeout: (taskId: string) => void;
}

export class SSEClient {
  private eventSource: EventSource | null = null;
  private baseUrl: string;
  private taskId: string | null = null;
  private listeners: Set<SSEListener> = new Set();
  private reconnectAttempts: number = 0;
  private maxReconnectAttempts: number = 5;
  private reconnectDelay: number = 1000;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private lastMessageTime: number = 0;
  private heartbeatCheckInterval: ReturnType<typeof setInterval> | null = null;
  private deps: SSEClientDeps | null = null;

  constructor(baseUrl: string, deps?: SSEClientDeps) {
    this.baseUrl = baseUrl;
    this.deps = deps || null;
  }

  addListener(listener: SSEListener): void {
    this.listeners.add(listener);
  }

  removeListener(listener: SSEListener): void {
    this.listeners.delete(listener);
  }

  private emit(event: SSEEvent): void {
    this.listeners.forEach((listener) => listener(event));
  }

  async connect(taskId: string): Promise<void> {
    this.taskId = taskId;
    this.reconnectAttempts = 0;
    this.lastMessageTime = Date.now();
    await this.establishConnection();
    this.startHeartbeatCheck();
  }

  private startHeartbeatCheck(): void {
    this.stopHeartbeatCheck();

    this.heartbeatCheckInterval = setInterval(() => {
      const elapsed = Date.now() - this.lastMessageTime;
      if (elapsed > HEARTBEAT_TIMEOUT_MS && this.taskId) {
        console.warn(
          `[SSE] No message received for ${elapsed}ms (threshold: ${HEARTBEAT_TIMEOUT_MS}ms), triggering heartbeat timeout`
        );
        this.emit({ type: 'heartbeat', data: 'timeout' });

        if (this.deps?.onHeartbeatTimeout && this.taskId) {
          this.deps.onHeartbeatTimeout(this.taskId);
        }

        this.lastMessageTime = Date.now();
      }
    }, HEARTBEAT_CHECK_INTERVAL_MS);
  }

  private stopHeartbeatCheck(): void {
    if (this.heartbeatCheckInterval) {
      clearInterval(this.heartbeatCheckInterval);
      this.heartbeatCheckInterval = null;
    }
  }

  private async establishConnection(): Promise<void> {
    if (!this.taskId) {
      throw new Error('Task ID not set. Call connect(taskId) first.');
    }

    this.close();

    const url = `${this.baseUrl}/api/sse/${this.taskId}`;

    return new Promise((resolve, reject) => {
      try {
        this.eventSource = new EventSource(url, { withCredentials: false });

        this.eventSource.onopen = () => {
          this.reconnectAttempts = 0;
          this.lastMessageTime = Date.now();
          this.emit({ type: 'open' });
          resolve();
        };

        this.eventSource.onerror = () => {
          if (this.eventSource?.readyState === EventSource.CLOSED) {
            this.handleReconnect();
          }
          this.emit({ type: 'error', data: 'SSE connection error' });
        };

        this.eventSource.addEventListener('progress', (event: any) => {
          this.lastMessageTime = Date.now();
          try {
            const progress = JSON.parse(event.data) as ProgressUpdate;
            this.emit({ type: 'progress', data: progress });
          } catch (e) {
            console.error('Failed to parse progress event:', e);
          }
        });

        this.eventSource.addEventListener('task', (event: any) => {
          this.lastMessageTime = Date.now();
          try {
            const task = JSON.parse(event.data) as Task;
            this.emit({ type: 'task', data: task });
          } catch (e) {
            console.error('Failed to parse task event:', e);
          }
        });

        this.eventSource.addEventListener('error', (event: any) => {
          this.lastMessageTime = Date.now();
          try {
            const data = event.data ? JSON.parse(event.data) : 'Unknown error';
            this.emit({ type: 'error', data: typeof data === 'string' ? data : JSON.stringify(data) });
          } catch (e) {
            this.emit({ type: 'error', data: 'SSE error event' });
          }
        });

      } catch (e) {
        reject(e);
      }
    });
  }

  private handleReconnect(): void {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.emit({ type: 'error', data: 'Max reconnection attempts reached' });
      this.emit({ type: 'close' });
      this.stopHeartbeatCheck();
      return;
    }

    this.reconnectAttempts++;
    const delay = this.reconnectDelay * Math.pow(2, this.reconnectAttempts - 1);

    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
    }

    this.reconnectTimeout = setTimeout(() => {
      if (this.taskId) {
        this.establishConnection().catch((e) => {
          console.error('Reconnection failed:', e);
          this.handleReconnect();
        });
      }
    }, delay);
  }

  close(): void {
    this.stopHeartbeatCheck();

    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
      this.emit({ type: 'close' });
    }
  }

  isConnected(): boolean {
    return this.eventSource?.readyState === EventSource.OPEN;
  }

  getLastMessageTime(): number {
    return this.lastMessageTime;
  }

  getCurrentTaskId(): string | null {
    return this.taskId;
  }
}

export const createSSEClient = (baseUrl: string, deps?: SSEClientDeps): SSEClient => {
  return new SSEClient(baseUrl, deps);
};
