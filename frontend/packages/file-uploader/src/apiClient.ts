import type { Task } from '@video-workflow/ui';
import type { ApiClient } from './types';

export function createApiClient(config: { apiBaseUrl: string; userId: string }): ApiClient {
  const defaultHeaders = {
    'X-User-ID': config.userId,
    'Content-Type': 'application/json',
  };

  async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
    const response = await fetch(`${config.apiBaseUrl}${url}`, {
      ...options,
      headers: {
        ...defaultHeaders,
        ...options.headers,
      },
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: response.statusText }));
      throw new Error(error.message || `HTTP ${response.status}`);
    }

    return response.json();
  }

  return {
    async createTask(file: File, callbackUrl?: string): Promise<Task> {
      const result = await request<{ task: Task }>('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          original_filename: file.name,
          original_size: file.size,
          output_format: 'webm',
          callback_url: callbackUrl,
        }),
      });
      return result.task;
    },

    async initUpload(taskId: string, totalChunks: number, fileHash: string) {
      return request(`/api/upload/init`, {
        method: 'POST',
        body: JSON.stringify({
          task_id: taskId,
          total_chunks: totalChunks,
          file_hash: fileHash,
        }),
      });
    },

    async uploadChunk(taskId: string, chunkIndex: number, totalChunks: number, chunkSize: number, data: Blob) {
      const params = new URLSearchParams({
        chunk_index: chunkIndex.toString(),
        total_chunks: totalChunks.toString(),
        chunk_size: chunkSize.toString(),
      });

      const response = await fetch(
        `${config.apiBaseUrl}/api/upload/chunk/${taskId}?${params.toString()}`,
        {
          method: 'PUT',
          headers: {
            'X-User-ID': config.userId,
          },
          body: data,
        }
      );

      if (!response.ok) {
        const error = await response.json().catch(() => ({ message: response.statusText }));
        throw new Error(error.message || `HTTP ${response.status}`);
      }

      return response.json();
    },

    async completeUpload(taskId: string) {
      return request<{
        task_id: string;
        source_url: string;
        task: Task;
      }>(`/api/upload/complete/${taskId}`, {
        method: 'POST',
      });
    },

    async getMissingChunks(taskId: string, totalChunks: number): Promise<number[]> {
      const task = await request<{ task: Task }>(`/api/tasks/${taskId}`);
      
      if (task.task.status === 'uploaded' || task.task.status === 'transcoding' || task.task.status === 'completed') {
        return [];
      }

      const initResult = await request<{ missing_chunks: number[] }>(`/api/upload/init`, {
        method: 'POST',
        body: JSON.stringify({
          task_id: taskId,
          total_chunks: totalChunks,
          file_hash: 'resume',
        }),
      });

      return initResult.missing_chunks;
    },
  };
}
