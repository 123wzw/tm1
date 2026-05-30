import { useState, useEffect, useRef, useCallback } from 'react';
import { ChunkedUploader } from '../chunkedUploader';
import type { UploadConfig, UploadProgress, UploadSession } from '../types';
import type { Task } from '@video-workflow/ui';

interface UseChunkedUploadState {
  session: UploadSession | null;
  progress: UploadProgress | null;
  status: 'idle' | 'initializing' | 'uploading' | 'paused' | 'completed' | 'failed';
  error: string | null;
  isResumable: boolean;
}

interface UseChunkedUploadResult extends UseChunkedUploadState {
  startUpload: (file: File, taskId?: string) => Promise<Task | null>;
  pauseUpload: () => void;
  resumeUpload: () => void;
  cancelUpload: () => void;
  reset: () => void;
}

export function useChunkedUpload(config: UploadConfig): UseChunkedUploadResult {
  const uploaderRef = useRef<ChunkedUploader | null>(null);
  const [state, setState] = useState<UseChunkedUploadState>({
    session: null,
    progress: null,
    status: 'idle',
    error: null,
    isResumable: false,
  });

  useEffect(() => {
    const uploader = new ChunkedUploader(config);
    uploaderRef.current = uploader;

    const handleEvent = (event: any) => {
      switch (event.type) {
        case 'start':
          setState((prev) => ({
            ...prev,
            session: event.session,
            status: 'initializing',
            error: null,
          }));
          break;
        case 'progress':
          setState((prev) => ({
            ...prev,
            progress: event.progress,
            status: event.progress.status,
          }));
          break;
        case 'chunkComplete':
          setState((prev) => ({
            ...prev,
            progress: event.progress,
          }));
          break;
        case 'chunkError':
          break;
        case 'completed':
          setState((prev) => ({
            ...prev,
            status: 'completed',
            session: uploaderRef.current?.getSession() || null,
          }));
          break;
        case 'failed':
          setState((prev) => ({
            ...prev,
            status: 'failed',
            error: event.error,
          }));
          break;
        case 'paused':
          setState((prev) => ({
            ...prev,
            status: 'paused',
          }));
          break;
        case 'resumed':
          setState((prev) => ({
            ...prev,
            status: 'uploading',
            isResumable: true,
          }));
          break;
      }
    };

    uploader.addEventListener(handleEvent);

    return () => {
      uploader.removeEventListener(handleEvent);
      uploader.cancel();
    };
  }, [config]);

  const startUpload = useCallback(
    async (file: File, taskId?: string): Promise<Task | null> => {
      if (!uploaderRef.current) return null;

      setState((prev) => ({ ...prev, status: 'initializing', error: null }));

      try {
        await uploaderRef.current.initializeUpload(file, taskId);
        const task = await uploaderRef.current.startUpload();
        return task;
      } catch (error) {
        setState((prev) => ({
          ...prev,
          status: 'failed',
          error: (error as Error).message,
        }));
        throw error;
      }
    },
    []
  );

  const pauseUpload = useCallback(() => {
    uploaderRef.current?.pause();
  }, []);

  const resumeUpload = useCallback(() => {
    uploaderRef.current?.resume();
  }, []);

  const cancelUpload = useCallback(() => {
    uploaderRef.current?.cancel();
    setState((prev) => ({
      ...prev,
      status: 'idle',
      session: null,
      progress: null,
      error: null,
    }));
  }, []);

  const reset = useCallback(() => {
    uploaderRef.current?.cancel();
    setState({
      session: null,
      progress: null,
      status: 'idle',
      error: null,
      isResumable: false,
    });
  }, []);

  return {
    ...state,
    startUpload,
    pauseUpload,
    resumeUpload,
    cancelUpload,
    reset,
  };
}
