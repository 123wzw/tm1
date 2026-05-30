use std::sync::Arc;

use async_graphql::{Context, Object, Result};
use chrono::{DateTime, Utc};
use uuid::Uuid;

use crate::{app_state::AppState, graphql::types::*};

#[derive(Default)]
pub struct Query;

#[Object]
impl Query {
    async fn task(
        &self,
        ctx: &Context<'_>,
        id: Uuid,
    ) -> Result<Option<TaskGql>> {
        let state = ctx.data::<Arc<AppState>>()?;
        let task = state.workflow_engine().get_task(id).await?;
        Ok(Some(task.into()))
    }

    async fn tasks(
        &self,
        ctx: &Context<'_>,
        user_id: Option<String>,
        status: Option<TaskStatusGql>,
        limit: Option<i64>,
        offset: Option<i64>,
    ) -> Result<TaskListGql> {
        let state = ctx.data::<Arc<AppState>>()?;
        let limit = limit.unwrap_or(20).min(100);
        let offset = offset.unwrap_or(0);

        let status_rust = status.map(|s| match s {
            TaskStatusGql::Pending => storage_layer::TaskStatus::Pending,
            TaskStatusGql::Uploading => storage_layer::TaskStatus::Uploading,
            TaskStatusGql::Uploaded => storage_layer::TaskStatus::Uploaded,
            TaskStatusGql::Transcoding => storage_layer::TaskStatus::Transcoding,
            TaskStatusGql::Completed => storage_layer::TaskStatus::Completed,
            TaskStatusGql::Failed => storage_layer::TaskStatus::Failed,
            TaskStatusGql::Cancelled => storage_layer::TaskStatus::Cancelled,
        });

        let tasks = state
            .workflow_engine()
            .list_tasks(user_id.as_deref(), status_rust, limit, offset)
            .await?;

        let tasks_gql: Vec<TaskGql> = tasks.into_iter().map(|t| t.into()).collect();

        Ok(TaskListGql {
            total: tasks_gql.len() as i32,
            tasks: tasks_gql,
            limit: limit as i32,
            offset: offset as i32,
        })
    }

    async fn tasks_connection(
        &self,
        ctx: &Context<'_>,
        user_id: Option<String>,
        status: Option<TaskStatusGql>,
        first: Option<i64>,
        after: Option<String>,
        last: Option<i64>,
        before: Option<String>,
        created_after: Option<DateTime<Utc>>,
        created_before: Option<DateTime<Utc>>,
    ) -> Result<TaskConnectionGql> {
        let state = ctx.data::<Arc<AppState>>()?;

        let status_rust = status.map(|s| match s {
            TaskStatusGql::Pending => storage_layer::TaskStatus::Pending,
            TaskStatusGql::Uploading => storage_layer::TaskStatus::Uploading,
            TaskStatusGql::Uploaded => storage_layer::TaskStatus::Uploaded,
            TaskStatusGql::Transcoding => storage_layer::TaskStatus::Transcoding,
            TaskStatusGql::Completed => storage_layer::TaskStatus::Completed,
            TaskStatusGql::Failed => storage_layer::TaskStatus::Failed,
            TaskStatusGql::Cancelled => storage_layer::TaskStatus::Cancelled,
        });

        let result = state
            .workflow_engine()
            .list_tasks_paginated(
                user_id.as_deref(),
                status_rust,
                first,
                after,
                last,
                before,
                created_after,
                created_before,
            )
            .await?;

        let edges: Vec<TaskEdgeGql> = result
            .tasks
            .into_iter()
            .enumerate()
            .map(|(_, task)| {
                let cursor = storage_layer::TaskCursor {
                    created_at: task.created_at,
                    id: task.id,
                }
                .encode();

                TaskEdgeGql {
                    cursor,
                    node: task.into(),
                }
            })
            .collect();

        let page_info = PageInfoGql {
            has_next_page: result.has_next_page,
            has_previous_page: result.has_previous_page,
            start_cursor: result.start_cursor,
            end_cursor: result.end_cursor,
        };

        Ok(TaskConnectionGql {
            edges,
            page_info,
            total_count: result.total_count,
        })
    }

    async fn task_history(
        &self,
        ctx: &Context<'_>,
        task_id: Uuid,
    ) -> Result<Vec<TaskHistoryGql>> {
        let state = ctx.data::<Arc<AppState>>()?;
        let history = state
            .workflow_engine()
            .task_repo()
            .get_task_history(task_id)
            .await?;

        Ok(history.into_iter().map(|h| h.into()).collect())
    }

    async fn health(&self) -> Result<String> {
        Ok("ok".to_string())
    }
}
