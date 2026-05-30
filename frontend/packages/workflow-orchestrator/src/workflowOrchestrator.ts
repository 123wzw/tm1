import type { Task } from '@video-workflow/ui';
import type { UploadSession } from '@video-workflow/file-uploader';
import { UploadManager } from '@video-workflow/file-uploader';
import { FFmpegTranscoder } from './ffmpegTranscoder';
import { SSEClient } from './sseClient';
import { GraphQLClient } from './graphqlClient';
import type {
  WorkflowConfig,
  WorkflowState,
  WorkflowStep,
  WorkflowEvent,
  TranscodeProgress,
  TranscodeConfig,
} from './types';

export type WorkflowStateListener = (state: WorkflowState) => void;
export type WorkflowEventListener = (event: WorkflowEvent) => void;

export class WorkflowOrchestrator {
  private config: WorkflowConfig;
  private gqlClient: GraphQLClient;
  private sseClient: SSEClient;
  private ffmpegTranscoder: FFmpegTranscoder;
  private uploadManager: UploadManager;

  private state: WorkflowState;
  private stateListeners: Set<WorkflowStateListener> = new Set();
  private eventListeners: Set<WorkflowEventListener> = new Set();

  private currentFile: File | null = null;
  private currentSession: UploadSession | null = null;

  constructor(config: WorkflowConfig) {
    this.config = config;
    this.gqlClient = new GraphQLClient({
      endpoint: `${config.apiBaseUrl}/api/graphql`,
      userId: config.userId,
    });
    this.sseClient = new SSEClient(config.apiBaseUrl, {
      onHeartbeatTimeout: async (taskId) => {
        await this.handleHeartbeatTimeout(taskId);
      },
    });
    this.ffmpegTranscoder = new FFmpegTranscoder(config.transcodeConfig, {
      core: config.ffmpegCoreUrl,
      wasm: config.ffmpegWasmUrl,
    });
    this.uploadManager = new UploadManager({
      apiBaseUrl: config.apiBaseUrl,
      userId: config.userId,
    });

    this.state = {
      task: null,
      currentStep: 'idle',
      uploadProgress: 0,
      transcodeProgress: null,
      error: null,
      outputUrl: null,
      isResumable: false,
    };

    this.setupEventListeners();
  }

  private setupEventListeners(): void {
    this.sseClient.addListener((event) => {
      if (event.type === 'progress' && event.data) {
        const progressData = event.data as any;
        if (progressData && 'progress' in progressData) {
          this.updateState({
            uploadProgress: (progressData as any).progress,
          });
        }
      } else if (event.type === 'task' && event.data) {
        const task = event.data as Task;
        this.updateState({
          task,
          currentStep: this.mapTaskStatusToStep(task.status),
        });
      } else if (event.type === 'error' && event.data) {
        this.updateState({
          error: event.data as string,
        });
      }
    });
  }

  private mapTaskStatusToStep(status: string): WorkflowStep {
    const map: Record<string, WorkflowStep> = {
      pending: 'idle',
      uploading: 'uploading',
      uploaded: 'uploaded',
      transcoding: 'transcoding',
      completed: 'completed',
      failed: 'failed',
      cancelled: 'failed',
    };
    return map[status.toLowerCase()] || 'idle';
  }

  private async handleHeartbeatTimeout(taskId: string): Promise<void> {
    try {
      const task = await this.gqlClient.getTask(taskId);
      if (task) {
        this.updateState({
          task,
          currentStep: this.mapTaskStatusToStep(task.status),
        });
        if (task.progress > this.state.uploadProgress) {
          this.updateState({ uploadProgress: task.progress });
        }
      }
    } catch (e) {
      console.warn('Heartbeat poll failed:', e);
    }
  }

  private updateState(partial: Partial<WorkflowState>): void {
    this.state = { ...this.state, ...partial };
    this.notifyStateListeners();
  }

  private notifyStateListeners(): void {
    this.stateListeners.forEach((listener) => listener(this.state));
  }

  private emitEvent(type: WorkflowEvent['type'], data?: any): void {
    const event: WorkflowEvent = {
      type,
      data,
      timestamp: Date.now(),
    };
    this.eventListeners.forEach((listener) => listener(event));
  }

  getState(): WorkflowState {
    return { ...this.state };
  }

  addStateListener(listener: WorkflowStateListener): void {
    this.stateListeners.add(listener);
    listener(this.state);
  }

  removeStateListener(listener: WorkflowStateListener): void {
    this.stateListeners.delete(listener);
  }

  addEventListener(listener: WorkflowEventListener): void {
    this.eventListeners.add(listener);
  }

  removeEventListener(listener: WorkflowEventListener): void {
    this.eventListeners.delete(listener);
  }

  async startWorkflow(file: File, callbackUrl?: string): Promise<void> {
    try {
      this.currentFile = file;
      this.updateState({
        currentStep: 'idle',
        uploadProgress: 0,
        transcodeProgress: null,
        error: null,
        outputUrl: null,
      });

      const task = await this.gqlClient.createTask({
        original_filename: file.name,
        original_size: file.size,
        output_format: this.config.transcodeConfig?.outputFormat || 'webm',
        callback_url: callbackUrl,
      });

      this.updateState({ task });
      this.emitEvent('task_created', task);

      await this.sseClient.connect(task.id);

      await this.uploadAndTranscode(task, file);
    } catch (e: any) {
      const errorMessage = e?.message || String(e);
      this.updateState({
        error: errorMessage,
        currentStep: 'failed',
      });
      this.emitEvent('failed', { error: errorMessage });
      throw e;
    }
  }

  private async uploadAndTranscode(task: Task, file: File): Promise<void> {
    try {
      this.updateState({ currentStep: 'uploading' });
      this.emitEvent('upload_started', { taskId: task.id });

      this.currentSession = await this.uploadManager.addUpload(file, {
        taskId: task.id,
        onProgress: (progress) => {
          this.updateState({ uploadProgress: progress.percent });
          this.emitEvent('upload_progress', progress);
        },
        onComplete: async (session) => {
          this.updateState({ uploadProgress: 100 });
          this.emitEvent('upload_completed', session);
        },
        onError: (error) => {
          throw new Error(error);
        },
      });

      await this.uploadManager.startUpload(this.currentSession.id);

      this.updateState({ currentStep: 'uploaded' });

      await this.runTranscode(task, file);
    } catch (e: any) {
      if (this.state.task) {
        await this.gqlClient.cancelTask(this.state.task.id);
      }
      throw e;
    }
  }

  private async runTranscode(task: Task, file: File): Promise<void> {
    this.updateState({ currentStep: 'transcoding' });
    this.emitEvent('transcode_started', { taskId: task.id });

    await this.gqlClient.startTranscode(task.id);

    if (!this.ffmpegTranscoder.isLoaded()) {
      await this.ffmpegTranscoder.load();
    }

    let lastProgressUpdate = 0;
    const progressThrottleMs = 1000;

    const outputBlob = await this.ffmpegTranscoder.transcode(
      file,
      `${task.id}.${this.config.transcodeConfig?.outputFormat || 'webm'}`,
      (progress) => {
        this.updateState({ transcodeProgress: progress });
        this.emitEvent('transcode_progress', progress);

        const now = Date.now();
        if (now - lastProgressUpdate > progressThrottleMs) {
          lastProgressUpdate = now;
          this.gqlClient.updateTranscodeProgress(task.id, progress.progress, progress).catch(() => {});
        }
      }
    );

    const outputUrl = URL.createObjectURL(outputBlob);
    this.updateState({ outputUrl });

    await this.gqlClient.completeTask(task.id, outputUrl);

    this.updateState({ currentStep: 'completed' });
    this.emitEvent('transcode_completed', { outputUrl, size: outputBlob.size });
    this.emitEvent('workflow_completed', {
      taskId: task.id,
      outputUrl,
      outputSize: outputBlob.size,
    });

    if (this.currentSession) {
      await this.uploadManager.cleanupSession(this.currentSession.id);
    }
  }

  async resumeWorkflow(taskId: string): Promise<void> {
    const task = await this.gqlClient.getTask(taskId);
    if (!task) {
      throw new Error('Task not found');
    }

    this.updateState({ task });
    await this.sseClient.connect(taskId);

    const sessions = await this.uploadManager.getResumableSessions();
    const sessionForTask = sessions.find((s) => s.taskId === taskId);

    if (sessionForTask && sessionForTask.status !== 'completed') {
      this.currentSession = sessionForTask;
      this.updateState({
        currentStep: 'uploading',
        uploadProgress: sessionForTask.percentComplete,
        isResumable: true,
      });

      this.uploadManager.resumeUpload(sessionForTask.id, {
        onProgress: (progress) => {
          this.updateState({ uploadProgress: progress.percent });
          this.emitEvent('upload_progress', progress);
        },
        onComplete: async () => {
          if (this.currentFile) {
            await this.runTranscode(task, this.currentFile);
          }
        },
        onError: (error) => {
          this.updateState({
            error: error,
            currentStep: 'failed',
          });
        },
      });
    } else if (task.status === 'uploaded' || task.status === 'transcoding') {
      this.updateState({ currentStep: this.mapTaskStatusToStep(task.status) });
    }
  }

  async cancelWorkflow(): Promise<void> {
    if (this.state.task) {
      await this.gqlClient.cancelTask(this.state.task.id);
    }
    if (this.currentSession) {
      this.uploadManager.cancelUpload(this.currentSession.id);
    }
    this.ffmpegTranscoder.terminate();
    this.sseClient.close();

    this.updateState({
      currentStep: 'failed',
      error: 'Workflow cancelled by user',
    });
    this.emitEvent('cancelled');
  }

  async getResumableSessions(): Promise<UploadSession[]> {
    return this.uploadManager.getResumableSessions();
  }

  async getTaskHistory(taskId: string): Promise<any[]> {
    return this.gqlClient.getTaskHistory(taskId);
  }

  async listTasks(input?: any): Promise<{ tasks: Task[]; total: number }> {
    const result = await this.gqlClient.listTasks(input);
    return { tasks: result.tasks, total: result.total };
  }

  async listTasksPaginated(input?: any): Promise<any> {
    return this.gqlClient.listTasksPaginated(input);
  }

  updateTranscodeConfig(config: Partial<TranscodeConfig>): void {
    this.config.transcodeConfig = {
      ...this.config.transcodeConfig,
      ...config,
    };
    this.ffmpegTranscoder = new FFmpegTranscoder(this.config.transcodeConfig, {
      core: this.config.ffmpegCoreUrl,
      wasm: this.config.ffmpegWasmUrl,
    });
  }

  reset(): void {
    this.sseClient.close();
    this.ffmpegTranscoder.terminate();
    if (this.currentSession) {
      this.uploadManager.pauseUpload(this.currentSession.id);
    }
    this.currentFile = null;
    this.currentSession = null;

    this.state = {
      task: null,
      currentStep: 'idle',
      uploadProgress: 0,
      transcodeProgress: null,
      error: null,
      outputUrl: null,
      isResumable: false,
    };
    this.notifyStateListeners();
  }

  dispose(): void {
    this.sseClient.close();
    this.ffmpegTranscoder.terminate();
    this.stateListeners.clear();
    this.eventListeners.clear();
  }
}

export const createWorkflowOrchestrator = (config: WorkflowConfig): WorkflowOrchestrator => {
  return new WorkflowOrchestrator(config);
};
