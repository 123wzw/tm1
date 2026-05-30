import { useState, useEffect, useCallback, useRef } from 'react';
import type { Task } from '@video-workflow/ui';
import type { UploadSession } from '@video-workflow/file-uploader';
import { WorkflowOrchestrator } from '../workflowOrchestrator';
import type { WorkflowConfig, WorkflowState, WorkflowEvent, TranscodeConfig } from '../types';

export interface UseWorkflowReturn extends WorkflowState {
  startWorkflow: (file: File, callbackUrl?: string) => Promise<void>;
  resumeWorkflow: (taskId: string) => Promise<void>;
  cancelWorkflow: () => Promise<void>;
  reset: () => void;
  getResumableSessions: () => Promise<UploadSession[]>;
  getTaskHistory: (taskId: string) => Promise<any[]>;
  listTasks: (input?: any) => Promise<{ tasks: Task[]; total: number }>;
  listTasksPaginated: (input?: any) => Promise<any>;
  updateTranscodeConfig: (config: Partial<TranscodeConfig>) => void;
  lastEvent: WorkflowEvent | null;
}

export const useWorkflow = (config: WorkflowConfig): UseWorkflowReturn => {
  const orchestratorRef = useRef<WorkflowOrchestrator | null>(null);
  const [state, setState] = useState<WorkflowState>({
    task: null,
    currentStep: 'idle',
    uploadProgress: 0,
    transcodeProgress: null,
    error: null,
    outputUrl: null,
    isResumable: false,
  });
  const [lastEvent, setLastEvent] = useState<WorkflowEvent | null>(null);

  useEffect(() => {
    orchestratorRef.current = new WorkflowOrchestrator(config);

    const stateListener = (newState: WorkflowState) => {
      setState(newState);
    };

    const eventListener = (event: WorkflowEvent) => {
      setLastEvent(event);
    };

    orchestratorRef.current.addStateListener(stateListener);
    orchestratorRef.current.addEventListener(eventListener);

    return () => {
      if (orchestratorRef.current) {
        orchestratorRef.current.removeStateListener(stateListener);
        orchestratorRef.current.removeEventListener(eventListener);
        orchestratorRef.current.dispose();
      }
    };
  }, [config.apiBaseUrl, config.userId]);

  const startWorkflow = useCallback(async (file: File, callbackUrl?: string) => {
    if (!orchestratorRef.current) {
      throw new Error('Workflow orchestrator not initialized');
    }
    await orchestratorRef.current.startWorkflow(file, callbackUrl);
  }, []);

  const resumeWorkflow = useCallback(async (taskId: string) => {
    if (!orchestratorRef.current) {
      throw new Error('Workflow orchestrator not initialized');
    }
    await orchestratorRef.current.resumeWorkflow(taskId);
  }, []);

  const cancelWorkflow = useCallback(async () => {
    if (!orchestratorRef.current) {
      throw new Error('Workflow orchestrator not initialized');
    }
    await orchestratorRef.current.cancelWorkflow();
  }, []);

  const reset = useCallback(() => {
    if (orchestratorRef.current) {
      orchestratorRef.current.reset();
    }
    setLastEvent(null);
  }, []);

  const getResumableSessions = useCallback(async () => {
    if (!orchestratorRef.current) {
      return [];
    }
    return orchestratorRef.current.getResumableSessions();
  }, []);

  const getTaskHistory = useCallback(async (taskId: string) => {
    if (!orchestratorRef.current) {
      return [];
    }
    return orchestratorRef.current.getTaskHistory(taskId);
  }, []);

  const listTasks = useCallback(async (input?: any) => {
    if (!orchestratorRef.current) {
      return { tasks: [], total: 0 };
    }
    return orchestratorRef.current.listTasks(input);
  }, []);

  const listTasksPaginated = useCallback(async (input?: any) => {
    if (!orchestratorRef.current) {
      return { edges: [], pageInfo: { hasNextPage: false, hasPreviousPage: false, startCursor: null, endCursor: null }, totalCount: 0 };
    }
    return orchestratorRef.current.listTasksPaginated(input);
  }, []);

  const updateTranscodeConfig = useCallback((config: Partial<TranscodeConfig>) => {
    if (orchestratorRef.current) {
      orchestratorRef.current.updateTranscodeConfig(config);
    }
  }, []);

  return {
    ...state,
    startWorkflow,
    resumeWorkflow,
    cancelWorkflow,
    reset,
    getResumableSessions,
    getTaskHistory,
    listTasks,
    listTasksPaginated,
    updateTranscodeConfig,
    lastEvent,
  };
};
