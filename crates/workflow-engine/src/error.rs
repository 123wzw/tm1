use thiserror::Error;
use storage_layer::StorageError;

#[derive(Error, Debug)]
pub enum WorkflowError {
    #[error("Storage error: {0}")]
    Storage(#[from] StorageError),

    #[error("Redis error: {0}")]
    Redis(#[from] redis::RedisError),

    #[error("Invalid state transition: from {from:?} to {to:?}")]
    InvalidTransition {
        from: storage_layer::TaskStatus,
        to: storage_layer::TaskStatus,
    },

    #[error("Task not found: {0}")]
    TaskNotFound(uuid::Uuid),

    #[error("Invalid input: {0}")]
    InvalidInput(String),

    #[error("Callback error: {0}")]
    Callback(String),

    #[error("Serialization error: {0}")]
    Serialization(#[from] serde_json::Error),

    #[error("Internal error: {0}")]
    Internal(String),
}

pub type WorkflowResult<T> = Result<T, WorkflowError>;
