use std::sync::Arc;

use async_graphql::{Context, Object, Result};
use uuid::Uuid;

use crate::{app_state::AppState, graphql::types::*, error::ApiError};

#[derive(Default)]
pub struct Mutation;

#[Object]
impl Mutation {
    async fn create_task(
        &self,
        ctx: &Context<'_>,
        user_id: String,
        original_filename: String,
        original_size: String,
        output_format: Option<String>,
        callback_url: Option<String>,
    ) -> Result<TaskGql> {
        let state = ctx.data::<Arc<AppState>>()?;

        let original_size = original_size
            .parse::<i64>()
            .map_err(|e| ApiError::BadRequest(format!("Invalid file size: {}", e)))?;

        let req = storage_layer::CreateTaskRequest {
            user_id,
            original_filename,
            original_size,
            output_format: output_format.unwrap_or_else(|| "webm".to_string()),
            callback_url,
        };

        let task = state.workflow_engine().create_task(req).await?;
        Ok(task.into())
    }

    async fn cancel_task(
        &self,
        ctx: &Context<'_>,
        task_id: Uuid,
    ) -> Result<TaskGql> {
        let state = ctx.data::<Arc<AppState>>()?;
        let task = state.workflow_engine().cancel_task(task_id).await?;
        Ok(task.into())
    }

    async fn start_transcode(
        &self,
        ctx: &Context<'_>,
        task_id: Uuid,
    ) -> Result<TaskGql> {
        let state = ctx.data::<Arc<AppState>>()?;
        let task = state.workflow_engine().start_transcode(task_id).await?;
        Ok(task.into())
    }

    async fn complete_task(
        &self,
        ctx: &Context<'_>,
        task_id: Uuid,
        output_url: String,
    ) -> Result<TaskGql> {
        let state = ctx.data::<Arc<AppState>>()?;
        let task = state.workflow_engine().complete_task(task_id, &output_url).await?;
        Ok(task.into())
    }

    async fn fail_task(
        &self,
        ctx: &Context<'_>,
        task_id: Uuid,
        error_message: String,
    ) -> Result<TaskGql> {
        let state = ctx.data::<Arc<AppState>>()?;
        let task = state.workflow_engine().fail_task(task_id, &error_message).await?;
        Ok(task.into())
    }
}
