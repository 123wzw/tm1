use async_graphql::{Enum, SimpleObject};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Enum, Serialize, Deserialize)]
#[graphql(rename_items = "snake_case")]
pub enum TaskStatusGql {
    Pending,
    Uploading,
    Uploaded,
    Transcoding,
    Completed,
    Failed,
    Cancelled,
}

impl From<storage_layer::TaskStatus> for TaskStatusGql {
    fn from(status: storage_layer::TaskStatus) -> Self {
        match status {
            storage_layer::TaskStatus::Pending => Self::Pending,
            storage_layer::TaskStatus::Uploading => Self::Uploading,
            storage_layer::TaskStatus::Uploaded => Self::Uploaded,
            storage_layer::TaskStatus::Transcoding => Self::Transcoding,
            storage_layer::TaskStatus::Completed => Self::Completed,
            storage_layer::TaskStatus::Failed => Self::Failed,
            storage_layer::TaskStatus::Cancelled => Self::Cancelled,
        }
    }
}

#[derive(Debug, Clone, SimpleObject)]
pub struct ProgressDataGql {
    pub current: String,
    pub total: String,
    pub message: Option<String>,
}

#[derive(Debug, Clone, SimpleObject)]
pub struct TaskGql {
    pub id: Uuid,
    pub user_id: String,
    pub original_filename: String,
    pub original_size: String,
    pub output_format: String,
    pub status: TaskStatusGql,
    pub progress: i32,
    pub progress_data: Option<ProgressDataGql>,
    pub source_url: Option<String>,
    pub output_url: Option<String>,
    pub error_message: Option<String>,
    pub callback_url: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub completed_at: Option<DateTime<Utc>>,
}

impl From<storage_layer::Task> for TaskGql {
    fn from(task: storage_layer::Task) -> Self {
        let progress_data = task.progress_data.as_ref().and_then(|v| {
            serde_json::from_value::<storage_layer::ProgressData>(v.clone()).ok()
        }).map(|pd| ProgressDataGql {
            current: pd.current.to_string(),
            total: pd.total.to_string(),
            message: pd.message,
        });

        Self {
            id: task.id,
            user_id: task.user_id,
            original_filename: task.original_filename,
            original_size: task.original_size.to_string(),
            output_format: task.output_format,
            status: task.status.into(),
            progress: task.progress,
            progress_data,
            source_url: task.source_url,
            output_url: task.output_url,
            error_message: task.error_message,
            callback_url: task.callback_url,
            created_at: task.created_at,
            updated_at: task.updated_at,
            completed_at: task.completed_at,
        }
    }
}

#[derive(Debug, Clone, SimpleObject)]
pub struct TaskHistoryGql {
    pub id: Uuid,
    pub task_id: Uuid,
    pub event: String,
    pub status: TaskStatusGql,
    pub progress: i32,
    pub message: Option<String>,
    pub created_at: DateTime<Utc>,
}

impl From<storage_layer::TaskHistory> for TaskHistoryGql {
    fn from(history: storage_layer::TaskHistory) -> Self {
        let event_str = serde_json::to_string(&history.event)
            .unwrap_or_else(|_| "unknown".to_string())
            .trim_matches('"')
            .to_string();

        Self {
            id: history.id,
            task_id: history.task_id,
            event: event_str,
            status: history.status.into(),
            progress: history.progress,
            message: history.message,
            created_at: history.created_at,
        }
    }
}

#[derive(Debug, Clone, SimpleObject)]
pub struct TaskListGql {
    pub tasks: Vec<TaskGql>,
    pub total: i32,
    pub limit: i32,
    pub offset: i32,
}

#[derive(Debug, Clone, SimpleObject)]
pub struct PageInfoGql {
    pub has_next_page: bool,
    pub has_previous_page: bool,
    pub start_cursor: Option<String>,
    pub end_cursor: Option<String>,
}

#[derive(Debug, Clone, SimpleObject)]
pub struct TaskEdgeGql {
    pub cursor: String,
    pub node: TaskGql,
}

#[derive(Debug, Clone, SimpleObject)]
pub struct TaskConnectionGql {
    pub edges: Vec<TaskEdgeGql>,
    pub page_info: PageInfoGql,
    pub total_count: i64,
}
