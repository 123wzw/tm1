import React, { useState, useEffect } from 'react';
import { Button, ProgressBar, StatusBadge, formatBytes } from '@video-workflow/ui';
import { useWorkflow } from '../hooks/useWorkflow';
import type { WorkflowConfig } from '../types';

export interface WorkflowPanelProps {
  config: WorkflowConfig;
  callbackUrl?: string;
  className?: string;
}

const stepLabels: Record<string, string> = {
  idle: '等待上传',
  uploading: '上传中',
  uploaded: '上传完成',
  transcoding: '转码中',
  completed: '完成',
  failed: '失败',
};

export const WorkflowPanel: React.FC<WorkflowPanelProps> = ({
  config,
  callbackUrl,
  className = '',
}) => {
  const {
    task,
    currentStep,
    uploadProgress,
    transcodeProgress,
    error,
    outputUrl,
    startWorkflow,
    resumeWorkflow,
    cancelWorkflow,
    reset,
    getResumableSessions,
  } = useWorkflow(config);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [resumableSessions, setResumableSessions] = useState<any[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    const checkResumable = async () => {
      if (currentStep === 'idle') {
        const sessions = await getResumableSessions();
        setResumableSessions(sessions);
      }
    };
    checkResumable();
  }, [currentStep, getResumableSessions]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file && (file.type === 'video/mp4' || file.name.toLowerCase().endsWith('.mp4'))) {
      setSelectedFile(file);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSelectedFile(file);
    }
  };

  const handleStart = async () => {
    if (!selectedFile) return;
    try {
      await startWorkflow(selectedFile, callbackUrl);
    } catch (e: any) {
      console.error('Workflow failed:', e);
    }
  };

  const handleResume = async (session: any) => {
    try {
      await resumeWorkflow(session.taskId);
    } catch (e: any) {
      console.error('Resume failed:', e);
    }
  };

  const renderUploadSection = () => {
    if (currentStep !== 'idle') return null;

    return (
      <div className="space-y-4">
        {resumableSessions.length > 0 && (
          <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
            <h3 className="text-sm font-medium text-yellow-800 mb-2">发现未完成的任务</h3>
            {resumableSessions.slice(0, 3).map((session) => (
              <div
                key={session.id}
                className="flex items-center justify-between p-3 bg-white rounded mt-2"
              >
                <div className="flex-1">
                  <p className="text-sm font-medium">{session.fileName}</p>
                  <p className="text-xs text-gray-500">
                    {formatBytes(session.uploadedBytes)} / {formatBytes(session.fileSize)}
                  </p>
                  <ProgressBar progress={session.percentComplete} size="sm" className="mt-1" />
                </div>
                <Button
                  size="sm"
                  onClick={() => handleResume(session)}
                  className="ml-4"
                >
                  继续
                </Button>
              </div>
            ))}
          </div>
        )}

        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors ${
            isDragging
              ? 'border-blue-500 bg-blue-50'
              : 'border-gray-300 hover:border-gray-400'
          }`}
        >
          {selectedFile ? (
            <div>
              <p className="font-medium">{selectedFile.name}</p>
              <p className="text-sm text-gray-500">{formatBytes(selectedFile.size)}</p>
              <button
                onClick={() => setSelectedFile(null)}
                className="mt-2 text-sm text-red-500 hover:underline"
              >
                移除
              </button>
            </div>
          ) : (
            <div>
              <input
                type="file"
                accept="video/mp4,.mp4"
                onChange={handleFileSelect}
                className="hidden"
                id="file-input"
              />
              <label
                htmlFor="file-input"
                className="cursor-pointer"
              >
                <p className="text-gray-600">拖拽 MP4 文件到此处</p>
                <p className="text-sm text-gray-400 mt-1">或点击选择文件</p>
              </label>
            </div>
          )}
        </div>

        {selectedFile && (
          <Button onClick={handleStart} fullWidth>
            开始处理
          </Button>
        )}
      </div>
    );
  };

  const renderProgressSection = () => {
    if (currentStep === 'idle' || currentStep === 'completed') return null;

    return (
      <div className="space-y-4">
        {task && (
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">任务: {task.original_filename}</span>
            <StatusBadge status={task.status} />
          </div>
        )}

        {currentStep === 'uploading' && (
          <div>
            <div className="flex items-center justify-between text-sm mb-1">
              <span>上传进度</span>
              <span>{uploadProgress.toFixed(1)}%</span>
            </div>
            <ProgressBar progress={uploadProgress} />
          </div>
        )}

        {currentStep === 'transcoding' && transcodeProgress && (
          <div>
            <div className="flex items-center justify-between text-sm mb-1">
              <span>转码进度 ({transcodeProgress.phase})</span>
              <span>{transcodeProgress.progress.toFixed(1)}%</span>
            </div>
            <ProgressBar progress={transcodeProgress.progress} color="purple" />
            {transcodeProgress.fps > 0 && (
              <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-gray-500">
                <div>FPS: {transcodeProgress.fps.toFixed(0)}</div>
                <div>帧: {transcodeProgress.frame}</div>
                <div>大小: {formatBytes(transcodeProgress.size)}</div>
                <div>速度: {transcodeProgress.speed}</div>
              </div>
            )}
          </div>
        )}

        {(currentStep === 'uploading' || currentStep === 'transcoding') && (
          <Button variant="danger" onClick={cancelWorkflow} fullWidth>
            取消任务
          </Button>
        )}
      </div>
    );
  };

  const renderCompleteSection = () => {
    if (currentStep !== 'completed' || !outputUrl) return null;

    return (
      <div className="space-y-4">
        <div className="p-4 bg-green-50 border border-green-200 rounded-lg text-center">
          <p className="text-green-700 font-medium">处理完成！</p>
        </div>

        <video
          src={outputUrl}
          controls
          className="w-full rounded-lg"
        />

        <div className="flex gap-2">
          <a
            href={outputUrl}
            download={`${task?.original_filename?.replace('.mp4', '') || 'output'}.webm`}
            className="flex-1"
          >
            <Button fullWidth>下载文件</Button>
          </a>
          <Button variant="secondary" onClick={reset}>
            新任务
          </Button>
        </div>
      </div>
    );
  };

  const renderErrorSection = () => {
    if (!error) return null;

    return (
      <div className="space-y-4">
        <div className="p-4 bg-red-50 border border-red-200 rounded-lg">
          <h3 className="text-sm font-medium text-red-800 mb-1">处理失败</h3>
          <p className="text-sm text-red-600">{error}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={reset} className="flex-1">
            重新开始
          </Button>
          {selectedFile && (
            <Button onClick={handleStart} className="flex-1">
              重试
            </Button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className={`bg-white rounded-xl shadow-lg p-6 ${className}`}>
      <div className="mb-6">
        <h2 className="text-xl font-bold text-gray-800">视频转码工作流</h2>
        <p className="text-sm text-gray-500 mt-1">
          当前状态: <span className="font-medium text-gray-700">{stepLabels[currentStep]}</span>
        </p>
      </div>

      {renderErrorSection()}
      {renderUploadSection()}
      {renderProgressSection()}
      {renderCompleteSection()}
    </div>
  );
};
