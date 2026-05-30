use chrono::Utc;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use storage_layer::Task;
use uuid::Uuid;

use crate::error::{WorkflowError, WorkflowResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CallbackPayload {
    pub task_id: Uuid,
    pub user_id: String,
    pub status: String,
    pub progress: i32,
    pub original_filename: String,
    pub output_url: Option<String>,
    pub source_url: Option<String>,
    pub error_message: Option<String>,
    pub completed_at: Option<String>,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CallbackResponse {
    pub success: bool,
    pub message: Option<String>,
}

#[derive(Clone)]
pub struct CallbackService {
    http_client: Client,
    max_retries: u32,
    retry_delay: std::time::Duration,
}

impl CallbackService {
    pub fn new() -> Self {
        Self {
            http_client: Client::builder()
                .timeout(std::time::Duration::from_secs(30))
                .build()
                .expect("Failed to create HTTP client"),
            max_retries: 3,
            retry_delay: std::time::Duration::from_secs(5),
        }
    }

    pub fn with_retry_config(mut self, max_retries: u32, retry_delay_seconds: u64) -> Self {
        self.max_retries = max_retries;
        self.retry_delay = std::time::Duration::from_secs(retry_delay_seconds);
        self
    }

    fn build_payload(task: &Task) -> CallbackPayload {
        CallbackPayload {
            task_id: task.id,
            user_id: task.user_id.clone(),
            status: serde_json::to_string(&task.status)
                .unwrap_or_else(|_| "unknown".to_string())
                .trim_matches('"')
                .to_string(),
            progress: task.progress,
            original_filename: task.original_filename.clone(),
            output_url: task.output_url.clone(),
            source_url: task.source_url.clone(),
            error_message: task.error_message.clone(),
            completed_at: task.completed_at.map(|dt| dt.to_rfc3339()),
            timestamp: Utc::now().to_rfc3339(),
        }
    }

    pub async fn notify_completion(&self, task: &Task) -> WorkflowResult<()> {
        let callback_url = match &task.callback_url {
            Some(url) if !url.is_empty() => url.clone(),
            _ => {
                tracing::debug!(task_id = %task.id, "No callback URL configured, skipping");
                return Ok(());
            }
        };

        let payload = Self::build_payload(task);

        tracing::info!(
            task_id = %task.id,
            callback_url = %callback_url,
            "Sending completion callback"
        );

        let mut last_error = None;

        for attempt in 1..=self.max_retries {
            match self
                .http_client
                .post(&callback_url)
                .json(&payload)
                .send()
                .await
            {
                Ok(response) => {
                    if response.status().is_success() {
                        match response.json::<CallbackResponse>().await {
                            Ok(cb_resp) if cb_resp.success => {
                                tracing::info!(
                                    task_id = %task.id,
                                    attempt = attempt,
                                    "Callback delivered successfully"
                                );
                                return Ok(());
                            }
                            Ok(cb_resp) => {
                                tracing::warn!(
                                    task_id = %task.id,
                                    attempt = attempt,
                                    message = ?cb_resp.message,
                                    "Callback returned failure"
                                );
                                last_error = Some(format!(
                                    "Callback returned failure: {:?}",
                                    cb_resp.message
                                ));
                            }
                            Err(e) => {
                                tracing::warn!(
                                    task_id = %task.id,
                                    attempt = attempt,
                                    error = %e,
                                    "Failed to parse callback response"
                                );
                                last_error = Some(format!("Failed to parse response: {}", e));
                            }
                        }
                    } else {
                        let status = response.status();
                        let body = response.text().await.unwrap_or_default();
                        tracing::warn!(
                            task_id = %task.id,
                            attempt = attempt,
                            status = %status,
                            body = %body,
                            "Callback returned non-success status"
                        );
                        last_error = Some(format!(
                            "Callback returned status {}: {}",
                            status, body
                        ));
                    }
                }
                Err(e) => {
                    tracing::warn!(
                        task_id = %task.id,
                        attempt = attempt,
                        error = %e,
                        "Callback request failed"
                    );
                    last_error = Some(format!("Request failed: {}", e));
                }
            }

            if attempt < self.max_retries {
                tokio::time::sleep(self.retry_delay).await;
            }
        }

        Err(WorkflowError::Callback(last_error.unwrap_or_else(|| {
            "Failed to deliver callback after all retries".to_string()
        })))
    }
}

impl Default for CallbackService {
    fn default() -> Self {
        Self::new()
    }
}
