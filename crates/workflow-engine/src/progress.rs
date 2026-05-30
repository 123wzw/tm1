use futures::Stream;
use redis::{aio::MultiplexedConnection, AsyncCommands, Client};
use serde::{Deserialize, Serialize};
use storage_layer::{ProgressData, Task, TaskEvent, TaskStatus};
use tokio_stream::StreamExt;
use uuid::Uuid;

use crate::error::{WorkflowError, WorkflowResult};

const PROGRESS_CHANNEL_PREFIX: &str = "workflow:progress:";
const TASK_STATUS_KEY_PREFIX: &str = "workflow:task:";
const PROGRESS_TTL_SECONDS: u64 = 3600;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProgressUpdate {
    pub task_id: Uuid,
    pub status: TaskStatus,
    pub progress: i32,
    pub progress_data: Option<ProgressData>,
    pub event: TaskEvent,
    pub message: Option<String>,
    pub timestamp: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProgressSnapshot {
    pub task_id: Uuid,
    pub status: TaskStatus,
    pub progress: i32,
    pub progress_data: Option<ProgressData>,
    pub last_updated: chrono::DateTime<chrono::Utc>,
}

#[derive(Clone)]
pub struct ProgressPublisher {
    redis_client: Client,
}

impl ProgressPublisher {
    pub fn new(redis_url: &str) -> WorkflowResult<Self> {
        let client = Client::open(redis_url)
            .map_err(|e| WorkflowError::Internal(format!("Failed to create Redis client: {}", e)))?;
        Ok(Self {
            redis_client: client,
        })
    }

    async fn get_connection(&self) -> WorkflowResult<MultiplexedConnection> {
        self.redis_client
            .get_multiplexed_tokio_connection()
            .await
            .map_err(Into::into)
    }

    pub async fn publish_update(&self, update: &ProgressUpdate) -> WorkflowResult<()> {
        let mut conn = self.get_connection().await?;
        let channel = format!("{}{}", PROGRESS_CHANNEL_PREFIX, update.task_id);
        let payload = serde_json::to_string(update)?;

        conn.publish::<&str, String, ()>(&channel, payload)
            .await?;

        let snapshot_key = format!("{}{}", TASK_STATUS_KEY_PREFIX, update.task_id);
        let snapshot = ProgressSnapshot {
            task_id: update.task_id,
            status: update.status,
            progress: update.progress,
            progress_data: update.progress_data.clone(),
            last_updated: update.timestamp,
        };
        let snapshot_payload = serde_json::to_string(&snapshot)?;

        conn.set_ex::<&str, String, ()>(
            &snapshot_key,
            snapshot_payload,
            PROGRESS_TTL_SECONDS,
        )
        .await?;

        tracing::debug!(
            task_id = %update.task_id,
            progress = update.progress,
            status = ?update.status,
            "Published progress update"
        );

        Ok(())
    }

    pub async fn publish_task_update(&self, task: &Task, event: TaskEvent, message: Option<&str>) -> WorkflowResult<()> {
        let progress_data: Option<ProgressData> = task
            .progress_data
            .as_ref()
            .and_then(|v| serde_json::from_value(v.clone()).ok());

        let update = ProgressUpdate {
            task_id: task.id,
            status: task.status,
            progress: task.progress,
            progress_data,
            event,
            message: message.map(|s| s.to_string()),
            timestamp: chrono::Utc::now(),
        };

        self.publish_update(&update).await
    }

    pub async fn get_snapshot(&self, task_id: Uuid) -> WorkflowResult<Option<ProgressSnapshot>> {
        let mut conn = self.get_connection().await?;
        let key = format!("{}{}", TASK_STATUS_KEY_PREFIX, task_id);

        let payload: Option<String> = conn.get(&key).await?;

        match payload {
            Some(p) => {
                let snapshot: ProgressSnapshot = serde_json::from_str(&p)?;
                Ok(Some(snapshot))
            }
            None => Ok(None),
        }
    }

    pub async fn subscribe(
        &self,
        task_id: Uuid,
    ) -> WorkflowResult<impl Stream<Item = WorkflowResult<ProgressUpdate>> + Unpin> {
        let con = self.redis_client.get_async_connection().await?;
        let mut pubsub = con.into_pubsub();
        let channel = format!("{}{}", PROGRESS_CHANNEL_PREFIX, task_id);
        pubsub.subscribe(channel.clone()).await?;

        let stream = pubsub
            .into_on_message()
            .then(|msg| async move {
                let payload: String = match msg.get_payload() {
                    Ok(p) => p,
                    Err(e) => return Err(WorkflowError::Redis(e)),
                };
                
                match serde_json::from_str::<ProgressUpdate>(&payload) {
                    Ok(update) => Ok(update),
                    Err(e) => Err(WorkflowError::Serialization(e)),
                }
            });

        Ok(Box::pin(stream))
    }

    pub async fn cleanup(&self, task_id: Uuid) -> WorkflowResult<()> {
        let mut conn = self.get_connection().await?;
        let key = format!("{}{}", TASK_STATUS_KEY_PREFIX, task_id);
        let _: () = conn.del(&key).await?;
        Ok(())
    }
}
