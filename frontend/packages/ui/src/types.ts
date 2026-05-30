export type TaskStatus =
  | 'pending'
  | 'uploading'
  | 'uploaded'
  | 'transcoding'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type TaskEvent =
  | 'created'
  | 'upload_started'
  | 'upload_progress'
  | 'upload_completed'
  | 'transcode_started'
  | 'transcode_progress'
  | 'transcode_completed'
  | 'failed'
  | 'cancelled';

export interface ProgressData {
  current: number;
  total: number;
  message?: string;
}

export interface Task {
  id: string;
  user_id: string;
  original_filename: string;
  original_size: number;
  output_format: string;
  status: TaskStatus;
  progress: number;
  progress_data?: ProgressData;
  source_url?: string;
  output_url?: string;
  error_message?: string;
  callback_url?: string;
  created_at: string;
  updated_at: string;
  completed_at?: string;
}

export interface TaskHistory {
  id: string;
  task_id: string;
  event: TaskEvent;
  status: TaskStatus;
  progress: number;
  message?: string;
  created_at: string;
}

export interface ProgressUpdate {
  task_id: string;
  status: TaskStatus;
  progress: number;
  progress_data?: ProgressData;
  event: TaskEvent;
  message?: string;
  timestamp: string;
}

export const STATUS_COLORS: Record<TaskStatus, string> = {
  pending: 'bg-gray-100 text-gray-800',
  uploading: 'bg-blue-100 text-blue-800',
  uploaded: 'bg-cyan-100 text-cyan-800',
  transcoding: 'bg-yellow-100 text-yellow-800',
  completed: 'bg-green-100 text-green-800',
  failed: 'bg-red-100 text-red-800',
  cancelled: 'bg-orange-100 text-orange-800',
};

export const STATUS_LABELS: Record<TaskStatus, string> = {
  pending: '待处理',
  uploading: '上传中',
  uploaded: '已上传',
  transcoding: '转码中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};
