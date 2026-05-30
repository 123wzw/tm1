import type { Task, ProgressUpdate, ProgressData } from '@video-workflow/ui';

export type WorkflowStep = 'idle' | 'uploading' | 'uploaded' | 'transcoding' | 'completed' | 'failed';

export interface TranscodeConfig {
  outputFormat: 'webm' | 'mp4' | 'gif';
  videoCodec?: 'libvpx-vp9' | 'libx264';
  audioCodec?: 'libopus' | 'aac';
  quality?: number;
  resolution?: {
    width?: number;
    height?: number;
  };
  bitrate?: {
    video?: string;
    audio?: string;
  };
}

export interface TranscodeProgress {
  phase: 'loading' | 'processing' | 'writing' | 'complete';
  frame: number;
  fps: number;
  quality: number;
  size: number;
  time: string;
  bitrate: string;
  speed: string;
  progress: number;
}

export interface WorkflowState {
  task: Task | null;
  currentStep: WorkflowStep;
  uploadProgress: number;
  transcodeProgress: TranscodeProgress | null;
  error: string | null;
  outputUrl: string | null;
  isResumable: boolean;
}

export interface WorkflowConfig {
  apiBaseUrl: string;
  userId: string;
  transcodeConfig?: Partial<TranscodeConfig>;
  ffmpegCoreUrl?: string;
  ffmpegWasmUrl?: string;
}

export interface WorkflowEvent {
  type: 'task_created' | 'upload_started' | 'upload_progress' | 'upload_completed' |
        'transcode_started' | 'transcode_progress' | 'transcode_completed' |
        'workflow_completed' | 'failed' | 'cancelled';
  data?: any;
  timestamp: number;
}

export interface SSEMessage {
  event: 'progress' | 'task' | 'error' | 'keepalive';
  data: any;
}

export interface GraphQLClientConfig {
  endpoint: string;
  userId: string;
}

export interface CreateTaskInput {
  original_filename: string;
  original_size: number;
  output_format: string;
  callback_url?: string;
}

export interface ListTasksInput {
  user_id?: string;
  status?: string;
  limit?: number;
  offset?: number;
}

export interface CursorPaginationInput {
  first?: number;
  after?: string;
  last?: number;
  before?: string;
  user_id?: string;
  status?: string;
  createdAfter?: string;
  createdBefore?: string;
}

export interface TaskEdge {
  cursor: string;
  node: Task;
}

export interface PageInfo {
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  startCursor: string | null;
  endCursor: string | null;
}

export interface TaskConnection {
  edges: TaskEdge[];
  pageInfo: PageInfo;
  totalCount: number;
}
