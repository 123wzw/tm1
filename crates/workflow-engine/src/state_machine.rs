use serde::{Deserialize, Serialize};
use storage_layer::{Task, TaskEvent, TaskStatus};
use uuid::Uuid;

use crate::error::{WorkflowError, WorkflowResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StateTransition {
    pub task_id: Uuid,
    pub from: TaskStatus,
    pub to: TaskStatus,
    pub event: TaskEvent,
    pub timestamp: chrono::DateTime<chrono::Utc>,
}

pub struct WorkflowStateMachine;

impl WorkflowStateMachine {
    pub fn allowed_transitions(current: TaskStatus) -> Vec<TaskStatus> {
        match current {
            TaskStatus::Pending => vec![TaskStatus::Uploading, TaskStatus::Cancelled],
            TaskStatus::Uploading => vec![
                TaskStatus::Uploaded,
                TaskStatus::Failed,
                TaskStatus::Cancelled,
            ],
            TaskStatus::Uploaded => vec![
                TaskStatus::Transcoding,
                TaskStatus::Failed,
                TaskStatus::Cancelled,
            ],
            TaskStatus::Transcoding => vec![
                TaskStatus::Completed,
                TaskStatus::Failed,
                TaskStatus::Cancelled,
            ],
            TaskStatus::Completed | TaskStatus::Failed | TaskStatus::Cancelled => vec![],
        }
    }

    pub fn can_transition(from: TaskStatus, to: TaskStatus) -> bool {
        Self::allowed_transitions(from).contains(&to)
    }

    pub fn event_for_transition(from: TaskStatus, to: TaskStatus) -> WorkflowResult<TaskEvent> {
        match (from, to) {
            (TaskStatus::Pending, TaskStatus::Uploading) => Ok(TaskEvent::UploadStarted),
            (TaskStatus::Uploading, TaskStatus::Uploaded) => Ok(TaskEvent::UploadCompleted),
            (TaskStatus::Uploaded, TaskStatus::Transcoding) => Ok(TaskEvent::TranscodeStarted),
            (TaskStatus::Transcoding, TaskStatus::Completed) => Ok(TaskEvent::TranscodeCompleted),
            (_, TaskStatus::Failed) => Ok(TaskEvent::Failed),
            (_, TaskStatus::Cancelled) => Ok(TaskEvent::Cancelled),
            _ => Err(WorkflowError::InvalidTransition { from, to }),
        }
    }

    pub fn validate_transition(task: &Task, new_status: TaskStatus) -> WorkflowResult<()> {
        if !Self::can_transition(task.status, new_status) {
            return Err(WorkflowError::InvalidTransition {
                from: task.status,
                to: new_status,
            });
        }
        Ok(())
    }

    pub fn is_terminal(status: TaskStatus) -> bool {
        matches!(
            status,
            TaskStatus::Completed | TaskStatus::Failed | TaskStatus::Cancelled
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_allowed_transitions_from_pending() {
        let allowed = WorkflowStateMachine::allowed_transitions(TaskStatus::Pending);
        assert!(allowed.contains(&TaskStatus::Uploading));
        assert!(allowed.contains(&TaskStatus::Cancelled));
        assert_eq!(allowed.len(), 2);
    }

    #[test]
    fn test_terminal_states() {
        assert!(WorkflowStateMachine::is_terminal(TaskStatus::Completed));
        assert!(WorkflowStateMachine::is_terminal(TaskStatus::Failed));
        assert!(WorkflowStateMachine::is_terminal(TaskStatus::Cancelled));
        assert!(!WorkflowStateMachine::is_terminal(TaskStatus::Pending));
    }

    #[test]
    fn test_invalid_transition() {
        assert!(!WorkflowStateMachine::can_transition(
            TaskStatus::Completed,
            TaskStatus::Uploading
        ));
        assert!(!WorkflowStateMachine::can_transition(
            TaskStatus::Pending,
            TaskStatus::Completed
        ));
    }
}
