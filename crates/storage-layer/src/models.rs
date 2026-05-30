use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[sqlx(type_name = "task_status", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum TaskStatus {
    Pending,
    Uploading,
    Uploaded,
    Transcoding,
    Completed,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[sqlx(type_name = "task_event", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum TaskEvent {
    Created,
    UploadStarted,
    UploadProgress,
    UploadCompleted,
    TranscodeStarted,
    TranscodeProgress,
    TranscodeCompleted,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProgressData {
    pub current: u64,
    pub total: u64,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Task {
    pub id: Uuid,
    pub user_id: String,
    pub original_filename: String,
    pub original_size: i64,
    pub output_format: String,
    pub status: TaskStatus,
    pub progress: i32,
    pub progress_data: Option<serde_json::Value>,
    pub source_url: Option<String>,
    pub output_url: Option<String>,
    pub error_message: Option<String>,
    pub callback_url: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub completed_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct TaskHistory {
    pub id: Uuid,
    pub task_id: Uuid,
    pub event: TaskEvent,
    pub status: TaskStatus,
    pub progress: i32,
    pub message: Option<String>,
    pub metadata: Option<serde_json::Value>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct FileChunk {
    pub task_id: Uuid,
    pub chunk_index: i32,
    pub total_chunks: i32,
    pub chunk_size: i64,
    pub uploaded: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateTaskRequest {
    pub user_id: String,
    pub original_filename: String,
    pub original_size: i64,
    pub output_format: String,
    pub callback_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateTaskProgressRequest {
    pub progress: i32,
    pub progress_data: Option<ProgressData>,
    pub message: Option<String>,
}
