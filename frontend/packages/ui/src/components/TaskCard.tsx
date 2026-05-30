import React from 'react';
import { Task } from '../types';
import { StatusBadge } from './StatusBadge';
import { ProgressBar } from './ProgressBar';
import { Button } from './Button';

export interface TaskCardProps {
  task: Task;
  onCancel?: (taskId: string) => void;
  onView?: (taskId: string) => void;
  className?: string;
}

export const TaskCard: React.FC<TaskCardProps> = ({ task, onCancel, onView, className = '' }) => {
  const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  };

  const formatDate = (dateStr: string): string => {
    return new Date(dateStr).toLocaleString('zh-CN');
  };

  const isActive = ['uploading', 'transcoding'].includes(task.status);
  const isTerminal = ['completed', 'failed', 'cancelled'].includes(task.status);

  return (
    <div className={`bg-white rounded-lg shadow border border-gray-200 overflow-hidden ${className}`}>
      <div className="p-4">
        <div className="flex items-start justify-between mb-3">
          <div className="flex-1 min-w-0">
            <h3 className="text-lg font-medium text-gray-900 truncate" title={task.original_filename}>
              {task.original_filename}
            </h3>
            <div className="flex items-center gap-2 mt-1">
              <StatusBadge status={task.status} />
              <span className="text-xs text-gray-500">
                {formatBytes(task.original_size)}
              </span>
            </div>
          </div>
          {!isTerminal && onCancel && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onCancel(task.id)}
              disabled={task.status === 'cancelled'}
            >
              取消
            </Button>
          )}
        </div>

        {isActive && (
          <div className="mb-3">
            <ProgressBar
              progress={task.progress}
              current={task.progress_data?.current}
              total={task.progress_data?.total}
              showLabel={!!task.progress_data}
            />
          </div>
        )}

        {task.error_message && (
          <div className="mb-3 p-2 bg-red-50 border border-red-200 rounded">
            <p className="text-sm text-red-600">{task.error_message}</p>
          </div>
        )}

        <div className="flex items-center justify-between text-xs text-gray-500">
          <span>创建于 {formatDate(task.created_at)}</span>
          {onView && (
            <Button variant="ghost" size="sm" onClick={() => onView(task.id)}>
              查看详情
            </Button>
          )}
        </div>

        {task.output_url && (
          <div className="mt-3 pt-3 border-t border-gray-100">
            <a
              href={task.output_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center text-sm text-blue-600 hover:text-blue-800"
            >
              <svg className="w-4 h-4 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              下载转码结果
            </a>
          </div>
        )}
      </div>
    </div>
  );
};
