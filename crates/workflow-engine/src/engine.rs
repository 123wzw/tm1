use storage_layer::{
    CreateTaskRequest, ProgressData, Task, TaskEvent, TaskRepository, TaskStatus, UpdateTaskProgressRequest,
};
use uuid::Uuid;

use crate::{
    callback::CallbackService,
    error::{WorkflowError, WorkflowResult},
    progress::ProgressPublisher,
    state_machine::WorkflowStateMachine,
};

#[derive(Clone)]
pub struct WorkflowEngine {
    task_repo: TaskRepository,
    progress_publisher: ProgressPublisher,
    callback_service: CallbackService,
}

impl WorkflowEngine {
    pub fn new(
        task_repo: TaskRepository,
        progress_publisher: ProgressPublisher,
        callback_service: CallbackService,
    ) -> Self {
        Self {
            task_repo,
            progress_publisher,
            callback_service,
        }
    }

    pub fn task_repo(&self) -> &TaskRepository {
        &self.task_repo
    }

    pub fn progress_publisher(&self) -> &ProgressPublisher {
        &self.progress_publisher
    }

    pub fn callback_service(&self) -> &CallbackService {
        &self.callback_service
    }

    pub async fn create_task(&self, req: CreateTaskRequest) -> WorkflowResult<Task> {
        if req.original_filename.is_empty() {
            return Err(WorkflowError::InvalidInput(
                "Original filename cannot be empty".to_string(),
            ));
        }
        if req.original_size <= 0 {
            return Err(WorkflowError::InvalidInput(
                "Original file size must be positive".to_string(),
            ));
        }
        if req.user_id.is_empty() {
            return Err(WorkflowError::InvalidInput(
                "User ID cannot be empty".to_string(),
            ));
        }

        let task = self.task_repo.create_task(req).await?;

        self.progress_publisher
            .publish_task_update(&task, TaskEvent::Created, Some("Task created"))
            .await?;

        Ok(task)
    }

    pub async fn get_task(&self, task_id: Uuid) -> WorkflowResult<Task> {
        let task = self.task_repo.get_task(task_id).await?;
        Ok(task)
    }

    pub async fn list_tasks(
        &self,
        user_id: Option<&str>,
        status: Option<TaskStatus>,
        limit: i64,
        offset: i64,
    ) -> WorkflowResult<Vec<Task>> {
        let tasks = self
            .task_repo
            .list_tasks(user_id, status, limit, offset)
            .await?;
        Ok(tasks)
    }

    pub async fn list_tasks_paginated(
        &self,
        user_id: Option<&str>,
        status: Option<TaskStatus>,
        first: Option<i64>,
        after: Option<String>,
        last: Option<i64>,
        before: Option<String>,
        created_after: Option<chrono::DateTime<chrono::Utc>>,
        created_before: Option<chrono::DateTime<chrono::Utc>>,
    ) -> WorkflowResult<storage_layer::PaginatedTasks> {
        let filters = storage_layer::TaskListFilters {
            user_id: user_id.map(|s| s.to_string()),
            status,
            created_after,
            created_before,
        };

        let result = self
            .task_repo
            .list_tasks_paginated(filters, first, after, last, before)
            .await?;
        Ok(result)
    }

    pub async fn start_upload(&self, task_id: Uuid) -> WorkflowResult<Task> {
        let task = self.task_repo.get_task(task_id).await?;
        WorkflowStateMachine::validate_transition(&task, TaskStatus::Uploading)?;

        let task = self
            .task_repo
            .update_task_status(
                task_id,
                TaskStatus::Uploading,
                TaskEvent::UploadStarted,
                Some("File upload started"),
                None,
            )
            .await?;

        self.progress_publisher
            .publish_task_update(&task, TaskEvent::UploadStarted, Some("Upload started"))
            .await?;

        Ok(task)
    }

    pub async fn update_upload_progress(
        &self,
        task_id: Uuid,
        uploaded_bytes: u64,
        total_bytes: u64,
    ) -> WorkflowResult<Task> {
        let task = self.task_repo.get_task(task_id).await?;

        if task.status != TaskStatus::Uploading {
            return Err(WorkflowError::InvalidTransition {
                from: task.status,
                to: TaskStatus::Uploading,
            });
        }

        let progress = if total_bytes > 0 {
            ((uploaded_bytes as f64 / total_bytes as f64) * 100.0) as i32
        } else {
            0
        };
        let progress = progress.min(99);

        let progress_data = ProgressData {
            current: uploaded_bytes,
            total: total_bytes,
            message: Some("Uploading...".to_string()),
        };

        let task = self
            .task_repo
            .update_task_progress(
                task_id,
                progress,
                Some(progress_data),
                TaskEvent::UploadProgress,
                Some("Upload in progress"),
            )
            .await?;

        self.progress_publisher
            .publish_task_update(&task, TaskEvent::UploadProgress, None)
            .await?;

        Ok(task)
    }

    pub async fn complete_upload(&self, task_id: Uuid, source_url: &str) -> WorkflowResult<Task> {
        let task = self.task_repo.get_task(task_id).await?;
        WorkflowStateMachine::validate_transition(&task, TaskStatus::Uploaded)?;

        self.task_repo.update_source_url(task_id, source_url).await?;

        let task = self
            .task_repo
            .update_task_status(
                task_id,
                TaskStatus::Uploaded,
                TaskEvent::UploadCompleted,
                Some("File upload completed"),
                None,
            )
            .await?;

        self.progress_publisher
            .publish_task_update(&task, TaskEvent::UploadCompleted, Some("Upload completed"))
            .await?;

        Ok(task)
    }

    pub async fn start_transcode(&self, task_id: Uuid) -> WorkflowResult<Task> {
        let task = self.task_repo.get_task(task_id).await?;
        WorkflowStateMachine::validate_transition(&task, TaskStatus::Transcoding)?;

        let task = self
            .task_repo
            .update_task_status(
                task_id,
                TaskStatus::Transcoding,
                TaskEvent::TranscodeStarted,
                Some("Transcoding started"),
                None,
            )
            .await?;

        self.progress_publisher
            .publish_task_update(&task, TaskEvent::TranscodeStarted, Some("Transcoding started"))
            .await?;

        Ok(task)
    }

    pub async fn update_transcode_progress(
        &self,
        task_id: Uuid,
        req: UpdateTaskProgressRequest,
    ) -> WorkflowResult<Task> {
        let task = self.task_repo.get_task(task_id).await?;

        if task.status != TaskStatus::Transcoding {
            return Err(WorkflowError::InvalidTransition {
                from: task.status,
                to: TaskStatus::Transcoding,
            });
        }

        let progress = req.progress.min(99);

        let task = self
            .task_repo
            .update_task_progress(
                task_id,
                progress,
                req.progress_data,
                TaskEvent::TranscodeProgress,
                req.message.as_deref(),
            )
            .await?;

        self.progress_publisher
            .publish_task_update(&task, TaskEvent::TranscodeProgress, None)
            .await?;

        Ok(task)
    }

    pub async fn complete_task(&self, task_id: Uuid, output_url: &str) -> WorkflowResult<Task> {
        let task = self.task_repo.get_task(task_id).await?;
        WorkflowStateMachine::validate_transition(&task, TaskStatus::Completed)?;

        let task = self.task_repo.complete_task(task_id, output_url).await?;

        self.progress_publisher
            .publish_task_update(&task, TaskEvent::TranscodeCompleted, Some("Task completed"))
            .await?;

        self.progress_publisher.cleanup(task_id).await.ok();
        self.task_repo.cleanup_chunks(task_id).await.ok();

        let callback_service = self.callback_service.clone();
        let task_clone = task.clone();
        tokio::spawn(async move {
            if let Err(e) = callback_service.notify_completion(&task_clone).await {
                tracing::error!(
                    task_id = %task_clone.id,
                    error = %e,
                    "Failed to send completion callback"
                );
            }
        });

        Ok(task)
    }

    pub async fn fail_task(&self, task_id: Uuid, error_message: &str) -> WorkflowResult<Task> {
        let task = self.task_repo.get_task(task_id).await?;

        if WorkflowStateMachine::is_terminal(task.status) {
            return Err(WorkflowError::InvalidTransition {
                from: task.status,
                to: TaskStatus::Failed,
            });
        }

        let task = self
            .task_repo
            .fail_task(task_id, error_message)
            .await?;

        self.progress_publisher
            .publish_task_update(&task, TaskEvent::Failed, Some(error_message))
            .await?;

        self.progress_publisher.cleanup(task_id).await.ok();

        let callback_service = self.callback_service.clone();
        let task_clone = task.clone();
        tokio::spawn(async move {
            if let Err(e) = callback_service.notify_completion(&task_clone).await {
                tracing::error!(
                    task_id = %task_clone.id,
                    error = %e,
                    "Failed to send failure callback"
                );
            }
        });

        Ok(task)
    }

    pub async fn cancel_task(&self, task_id: Uuid) -> WorkflowResult<Task> {
        let task = self.task_repo.get_task(task_id).await?;

        if WorkflowStateMachine::is_terminal(task.status) {
            return Err(WorkflowError::InvalidTransition {
                from: task.status,
                to: TaskStatus::Cancelled,
            });
        }

        let task = self
            .task_repo
            .update_task_status(
                task_id,
                TaskStatus::Cancelled,
                TaskEvent::Cancelled,
                Some("Task cancelled by user"),
                None,
            )
            .await?;

        self.progress_publisher
            .publish_task_update(&task, TaskEvent::Cancelled, Some("Task cancelled"))
            .await?;

        self.progress_publisher.cleanup(task_id).await.ok();

        Ok(task)
    }

    pub async fn record_chunk(
        &self,
        task_id: Uuid,
        chunk_index: i32,
        total_chunks: i32,
        chunk_size: i64,
    ) -> WorkflowResult<()> {
        self.task_repo
            .record_chunk_upload(task_id, chunk_index, total_chunks, chunk_size)
            .await?;
        Ok(())
    }

    pub async fn get_missing_chunks(
        &self,
        task_id: Uuid,
        total_chunks: i32,
    ) -> WorkflowResult<Vec<i32>> {
        let missing = self
            .task_repo
            .get_missing_chunks(task_id, total_chunks)
            .await?;
        Ok(missing)
    }
}
