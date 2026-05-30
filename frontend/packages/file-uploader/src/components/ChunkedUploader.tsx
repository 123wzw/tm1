import React, { useState, useEffect, useCallback } from 'react';
import { FileUpload, ProgressBar, Button, StatusBadge } from '@video-workflow/ui';
import { useChunkedUpload } from '../hooks/useChunkedUpload';
import type { UploadConfig, UploadSession } from '../types';

export interface ChunkedUploaderProps {
  config: UploadConfig;
  onComplete?: (task: any) => void;
  onError?: (error: string) => void;
  existingSession?: UploadSession;
  className?: string;
}

export const ChunkedUploaderComponent: React.FC<ChunkedUploaderProps> = ({
  config,
  onComplete,
  onError,
  className = '',
}) => {
  const {
    session,
    progress,
    status,
    error,
    startUpload,
    pauseUpload,
    resumeUpload,
    cancelUpload,
    reset,
  } = useChunkedUpload(config);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [incompleteSessions, setIncompleteSessions] = useState<UploadSession[]>([]);

  useEffect(() => {
    const checkResumable = async () => {
      try {
        const { indexedDBManager } = await import('../indexedDB');
        await indexedDBManager.init();
        const sessions = await indexedDBManager.getAllSessions();
        const incomplete = sessions.filter(
          (s) => s.status !== 'completed' && s.status !== 'failed'
        );
        setIncompleteSessions(incomplete);
      } catch (e) {
        console.error('Failed to check resumable uploads:', e);
      }
    };

    checkResumable();
  }, []);

  const handleFileSelect = useCallback(
    async (file: File) => {
      setSelectedFile(file);
      try {
        const task = await startUpload(file);
        if (task && onComplete) {
          onComplete(task);
        }
      } catch (e) {
        if (onError) {
          onError((e as Error).message);
        }
      }
    },
    [startUpload, onComplete, onError]
  );

  const handleResumeSession = useCallback(
    async (sessionToResume: UploadSession) => {
      try {
        const { createApiClient } = await import('../apiClient');
        const apiClient = createApiClient({
          apiBaseUrl: config.apiBaseUrl,
          userId: config.userId,
        });

        const file = new File([], sessionToResume.fileName, {
          type: 'video/mp4',
        });
        Object.defineProperty(file, 'size', { value: sessionToResume.fileSize });

        const task = await startUpload(file, sessionToResume.taskId);
        if (task && onComplete) {
          onComplete(task);
        }
      } catch (e) {
        if (onError) {
          onError((e as Error).message);
        }
      }
    },
    [startUpload, config, onComplete, onError]
  );

  const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  };

  const isUploading = status === 'uploading' || status === 'initializing';
  const isPaused = status === 'paused';
  const isCompleted = status === 'completed';
  const isFailed = status === 'failed';

  return (
    <div className={`space-y-4 ${className}`}>
      {incompleteSessions.length > 0 && status === 'idle' && (
        <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
          <h3 className="text-sm font-medium text-yellow-800 mb-2">
            发现未完成的上传任务
          </h3>
          {incompleteSessions.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between p-2 bg-white rounded mt-2"
            >
              <div>
                <p className="text-sm font-medium text-gray-900">{s.fileName}</p>
                <p className="text-xs text-gray-500">
                  {formatBytes(s.uploadedBytes)} / {formatBytes(s.fileSize)} (
                  {((s.uploadedBytes / s.fileSize) * 100).toFixed(1)}%)
                </p>
              </div>
              <Button size="sm" onClick={() => handleResumeSession(s)}>
                继续上传
              </Button>
            </div>
          ))}
        </div>
      )}

      {!isUploading && !isPaused && !isCompleted && (
        <FileUpload
          onFileSelect={handleFileSelect}
          accept="video/mp4"
          disabled={isUploading}
        />
      )}

      {(isUploading || isPaused || isCompleted) && session && (
        <div className="p-4 bg-white border border-gray-200 rounded-lg">
          <div className="flex items-center justify-between mb-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-900 truncate">
                {session.fileName}
              </p>
              <div className="flex items-center gap-2 mt-1">
                <StatusBadge
                  status={
                    status === 'initializing' ? 'uploading' : status === 'paused' ? 'pending' : status
                  }
                />
                <span className="text-xs text-gray-500">
                  {formatBytes(session.fileSize)}
                </span>
              </div>
            </div>
          </div>

          {progress && (isUploading || isPaused) && (
            <div className="mb-3">
              <ProgressBar
                progress={progress.progress}
                current={progress.uploadedBytes}
                total={progress.totalBytes}
                showLabel
              />
            </div>
          )}

          {isCompleted && (
            <div className="p-3 bg-green-50 border border-green-200 rounded text-sm text-green-700">
              上传完成！
            </div>
          )}

          {isFailed && error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded text-sm text-red-700 mb-3">
              {error}
            </div>
          )}

          <div className="flex gap-2">
            {isUploading && (
              <Button variant="secondary" onClick={pauseUpload}>
                暂停
              </Button>
            )}
            {isPaused && (
              <Button onClick={resumeUpload}>继续</Button>
            )}
            {(isUploading || isPaused) && (
              <Button variant="danger" onClick={cancelUpload}>
                取消
              </Button>
            )}
            {(isCompleted || isFailed) && (
              <Button onClick={reset}>重新上传</Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
