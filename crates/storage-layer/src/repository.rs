use base64::engine::{general_purpose::STANDARD, Engine as _};
use chrono::{DateTime, Utc};
use serde_json::json;
use sqlx::{PgPool, QueryBuilder};
use uuid::Uuid;

use crate::{
    error::{StorageError, StorageResult},
    models::{
        CreateTaskRequest, FileChunk, ProgressData, Task, TaskEvent, TaskHistory, TaskStatus,
    },
};

#[derive(Debug, Clone)]
pub struct TaskCursor {
    pub created_at: DateTime<Utc>,
    pub id: Uuid,
}

impl TaskCursor {
    pub fn encode(&self) -> String {
        let s = format!("{}|{}", self.created_at.to_rfc3339(), self.id);
        STANDARD.encode(s)
    }

    pub fn decode(encoded: &str) -> StorageResult<Self> {
        let decoded = STANDARD.decode(encoded).map_err(|_| {
            StorageError::InvalidInput("Invalid cursor encoding".to_string())
        })?;
        let s = String::from_utf8_lossy(&decoded);
        let parts: Vec<&str> = s.split('|').collect();
        if parts.len() != 2 {
            return Err(StorageError::InvalidInput("Invalid cursor format".to_string()));
        }

        let created_at = DateTime::parse_from_rfc3339(parts[0])
            .map_err(|_| StorageError::InvalidInput("Invalid cursor timestamp".to_string()))?
            .with_timezone(&Utc);

        let id = Uuid::parse_str(parts[1])
            .map_err(|_| StorageError::InvalidInput("Invalid cursor ID".to_string()))?;

        Ok(Self { created_at, id })
    }
}

#[derive(Debug, Clone)]
pub struct PaginatedTasks {
    pub tasks: Vec<Task>,
    pub has_next_page: bool,
    pub has_previous_page: bool,
    pub start_cursor: Option<String>,
    pub end_cursor: Option<String>,
    pub total_count: i64,
}

#[derive(Debug, Clone)]
pub struct TaskListFilters {
    pub user_id: Option<String>,
    pub status: Option<TaskStatus>,
    pub created_after: Option<DateTime<Utc>>,
    pub created_before: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone)]
pub struct TaskRepository {
    pool: PgPool,
}

impl TaskRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }

    pub fn pool(&self) -> &PgPool {
        &self.pool
    }

    pub async fn create_task(&self, req: CreateTaskRequest) -> StorageResult<Task> {
        let task_id = Uuid::new_v4();
        let now = Utc::now();

        let mut tx = self.pool.begin().await?;

        let task: Task = sqlx::query_as::<_, Task>(
            r#"
            INSERT INTO tasks (
                id, user_id, original_filename, original_size,
                output_format, status, progress, callback_url,
                created_at, updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
            RETURNING *
            "#,
        )
        .bind(task_id)
        .bind(&req.user_id)
        .bind(&req.original_filename)
        .bind(req.original_size)
        .bind(&req.output_format)
        .bind(TaskStatus::Pending)
        .bind(0)
        .bind(&req.callback_url)
        .bind(now)
        .fetch_one(&mut *tx)
        .await?;

        sqlx::query(
            r#"
            INSERT INTO task_history (
                task_id, event, status, progress, message, metadata, created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7)
            "#,
        )
        .bind(task_id)
        .bind(TaskEvent::Created)
        .bind(TaskStatus::Pending)
        .bind(0)
        .bind(Some("Task created successfully"))
        .bind(Some(json!({
            "filename": req.original_filename,
            "size": req.original_size,
            "format": req.output_format
        })))
        .bind(now)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;

        Ok(task)
    }

    pub async fn get_task(&self, task_id: Uuid) -> StorageResult<Task> {
        sqlx::query_as::<_, Task>(
            r#"
            SELECT * FROM tasks WHERE id = $1
            "#,
        )
        .bind(task_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| match e {
            sqlx::Error::RowNotFound => {
                StorageError::NotFound(format!("Task {} not found", task_id))
            }
            _ => e.into(),
        })
    }

    pub async fn list_tasks(
        &self,
        user_id: Option<&str>,
        status: Option<TaskStatus>,
        limit: i64,
        offset: i64,
    ) -> StorageResult<Vec<Task>> {
        let mut query = QueryBuilder::new("SELECT * FROM tasks WHERE 1=1 ");

        if let Some(uid) = user_id {
            query.push(" AND user_id = ");
            query.push_bind(uid);
        }

        if let Some(s) = status {
            query.push(" AND status = ");
            query.push_bind(s);
        }

        query.push(" ORDER BY created_at DESC LIMIT ");
        query.push_bind(limit);
        query.push(" OFFSET ");
        query.push_bind(offset);

        query
            .build_query_as::<Task>()
            .fetch_all(&self.pool)
            .await
            .map_err(Into::into)
    }

    pub async fn list_tasks_paginated(
        &self,
        filters: TaskListFilters,
        first: Option<i64>,
        after: Option<String>,
        last: Option<i64>,
        before: Option<String>,
    ) -> StorageResult<PaginatedTasks> {
        let limit = first.or(last).unwrap_or(20).min(100);
        let fetch_limit = limit + 1;

        let mut query = QueryBuilder::new("SELECT * FROM tasks WHERE 1=1 ");

        if let Some(uid) = &filters.user_id {
            query.push(" AND user_id = ");
            query.push_bind(uid);
        }

        if let Some(s) = filters.status {
            query.push(" AND status = ");
            query.push_bind(s);
        }

        if let Some(after) = &after {
            let cursor = TaskCursor::decode(after)?;
            query.push(" AND (created_at < ");
            query.push_bind(cursor.created_at);
            query.push(" OR (created_at = ");
            query.push_bind(cursor.created_at);
            query.push(" AND id < ");
            query.push_bind(cursor.id);
            query.push("))");
        }

        if let Some(before) = &before {
            let cursor = TaskCursor::decode(before)?;
            query.push(" AND (created_at > ");
            query.push_bind(cursor.created_at);
            query.push(" OR (created_at = ");
            query.push_bind(cursor.created_at);
            query.push(" AND id > ");
            query.push_bind(cursor.id);
            query.push("))");
        }

        if let Some(after_dt) = filters.created_after {
            query.push(" AND created_at >= ");
            query.push_bind(after_dt);
        }

        if let Some(before_dt) = filters.created_before {
            query.push(" AND created_at <= ");
            query.push_bind(before_dt);
        }

        if last.is_some() {
            query.push(" ORDER BY created_at ASC, id ASC LIMIT ");
        } else {
            query.push(" ORDER BY created_at DESC, id DESC LIMIT ");
        }
        query.push_bind(fetch_limit);

        let mut tasks: Vec<Task> = query
            .build_query_as::<Task>()
            .fetch_all(&self.pool)
            .await?;

        if last.is_some() {
            tasks.reverse();
        }

        let has_next_page = tasks.len() > limit as usize;
        let has_previous_page = before.is_some() && has_next_page;

        if tasks.len() > limit as usize {
            tasks.truncate(limit as usize);
        }

        let (start_cursor, end_cursor) = if !tasks.is_empty() {
            let first_task = tasks.first().unwrap();
            let last_task = tasks.last().unwrap();

            let start = TaskCursor {
                created_at: first_task.created_at,
                id: first_task.id,
            }.encode();

            let end = TaskCursor {
                created_at: last_task.created_at,
                id: last_task.id,
            }.encode();

            (Some(start), Some(end))
        } else {
            (None, None)
        };

        let total_count = self.count_tasks(&filters).await?;

        Ok(PaginatedTasks {
            tasks,
            has_next_page,
            has_previous_page,
            start_cursor,
            end_cursor,
            total_count,
        })
    }

    pub async fn count_tasks(&self, filters: &TaskListFilters) -> StorageResult<i64> {
        let mut query = QueryBuilder::new("SELECT COUNT(*) FROM tasks WHERE 1=1 ");

        if let Some(uid) = &filters.user_id {
            query.push(" AND user_id = ");
            query.push_bind(uid);
        }

        if let Some(s) = filters.status {
            query.push(" AND status = ");
            query.push_bind(s);
        }

        if let Some(after_dt) = filters.created_after {
            query.push(" AND created_at >= ");
            query.push_bind(after_dt);
        }

        if let Some(before_dt) = filters.created_before {
            query.push(" AND created_at <= ");
            query.push_bind(before_dt);
        }

        let count: i64 = query
            .build_query_scalar()
            .fetch_one(&self.pool)
            .await?;

        Ok(count)
    }

    pub async fn update_task_status(
        &self,
        task_id: Uuid,
        status: TaskStatus,
        event: TaskEvent,
        message: Option<&str>,
        metadata: Option<serde_json::Value>,
    ) -> StorageResult<Task> {
        let mut tx = self.pool.begin().await?;

        let task: Task = sqlx::query_as::<_, Task>(
            r#"
            UPDATE tasks
            SET status = $1, updated_at = NOW()
            WHERE id = $2
            RETURNING *
            "#,
        )
        .bind(status)
        .bind(task_id)
        .fetch_one(&mut *tx)
        .await?;

        sqlx::query(
            r#"
            INSERT INTO task_history (
                task_id, event, status, progress, message, metadata, created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, NOW())
            "#,
        )
        .bind(task_id)
        .bind(event)
        .bind(status)
        .bind(task.progress)
        .bind(message)
        .bind(metadata)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;

        Ok(task)
    }

    pub async fn update_task_progress(
        &self,
        task_id: Uuid,
        progress: i32,
        progress_data: Option<ProgressData>,
        event: TaskEvent,
        message: Option<&str>,
    ) -> StorageResult<Task> {
        let progress_json = progress_data.map(|pd| json!(pd));

        let mut tx = self.pool.begin().await?;

        let task: Task = sqlx::query_as::<_, Task>(
            r#"
            UPDATE tasks
            SET progress = $1, progress_data = $2, updated_at = NOW()
            WHERE id = $3
            RETURNING *
            "#,
        )
        .bind(progress)
        .bind(&progress_json)
        .bind(task_id)
        .fetch_one(&mut *tx)
        .await?;

        sqlx::query(
            r#"
            INSERT INTO task_history (
                task_id, event, status, progress, message, metadata, created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, NOW())
            "#,
        )
        .bind(task_id)
        .bind(event)
        .bind(task.status)
        .bind(progress)
        .bind(message)
        .bind(&progress_json)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;

        Ok(task)
    }

    pub async fn complete_task(
        &self,
        task_id: Uuid,
        output_url: &str,
    ) -> StorageResult<Task> {
        let mut tx = self.pool.begin().await?;

        let task: Task = sqlx::query_as::<_, Task>(
            r#"
            UPDATE tasks
            SET status = $1, progress = 100, output_url = $2,
                updated_at = NOW(), completed_at = NOW()
            WHERE id = $3
            RETURNING *
            "#,
        )
        .bind(TaskStatus::Completed)
        .bind(output_url)
        .bind(task_id)
        .fetch_one(&mut *tx)
        .await?;

        sqlx::query(
            r#"
            INSERT INTO task_history (
                task_id, event, status, progress, message, created_at
            ) VALUES ($1, $2, $3, 100, $4, NOW())
            "#,
        )
        .bind(task_id)
        .bind(TaskEvent::TranscodeCompleted)
        .bind(TaskStatus::Completed)
        .bind(Some("Task completed successfully"))
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;

        Ok(task)
    }

    pub async fn fail_task(
        &self,
        task_id: Uuid,
        error_message: &str,
    ) -> StorageResult<Task> {
        let mut tx = self.pool.begin().await?;

        let task: Task = sqlx::query_as::<_, Task>(
            r#"
            UPDATE tasks
            SET status = $1, error_message = $2, updated_at = NOW()
            WHERE id = $3
            RETURNING *
            "#,
        )
        .bind(TaskStatus::Failed)
        .bind(error_message)
        .bind(task_id)
        .fetch_one(&mut *tx)
        .await?;

        sqlx::query(
            r#"
            INSERT INTO task_history (
                task_id, event, status, progress, message, created_at
            ) VALUES ($1, $2, $3, $4, $5, NOW())
            "#,
        )
        .bind(task_id)
        .bind(TaskEvent::Failed)
        .bind(TaskStatus::Failed)
        .bind(task.progress)
        .bind(Some(error_message))
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;

        Ok(task)
    }

    pub async fn update_source_url(
        &self,
        task_id: Uuid,
        source_url: &str,
    ) -> StorageResult<Task> {
        sqlx::query_as::<_, Task>(
            r#"
            UPDATE tasks
            SET source_url = $1, updated_at = NOW()
            WHERE id = $2
            RETURNING *
            "#,
        )
        .bind(source_url)
        .bind(task_id)
        .fetch_one(&self.pool)
        .await
        .map_err(Into::into)
    }

    pub async fn get_task_history(&self, task_id: Uuid) -> StorageResult<Vec<TaskHistory>> {
        sqlx::query_as::<_, TaskHistory>(
            r#"
            SELECT * FROM task_history
            WHERE task_id = $1
            ORDER BY created_at DESC
            "#,
        )
        .bind(task_id)
        .fetch_all(&self.pool)
        .await
        .map_err(Into::into)
    }

    pub async fn record_chunk_upload(
        &self,
        task_id: Uuid,
        chunk_index: i32,
        total_chunks: i32,
        chunk_size: i64,
    ) -> StorageResult<()> {
        sqlx::query(
            r#"
            INSERT INTO file_chunks (
                task_id, chunk_index, total_chunks, chunk_size, uploaded, uploaded_at
            ) VALUES ($1, $2, $3, $4, TRUE, NOW())
            ON CONFLICT (task_id, chunk_index) DO UPDATE
            SET uploaded = TRUE, uploaded_at = NOW()
            "#,
        )
        .bind(task_id)
        .bind(chunk_index)
        .bind(total_chunks)
        .bind(chunk_size)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    pub async fn get_uploaded_chunks(&self, task_id: Uuid) -> StorageResult<Vec<FileChunk>> {
        sqlx::query_as::<_, FileChunk>(
            r#"
            SELECT task_id, chunk_index, total_chunks, chunk_size, uploaded
            FROM file_chunks
            WHERE task_id = $1 AND uploaded = TRUE
            ORDER BY chunk_index
            "#,
        )
        .bind(task_id)
        .fetch_all(&self.pool)
        .await
        .map_err(Into::into)
    }

    pub async fn get_missing_chunks(
        &self,
        task_id: Uuid,
        total_chunks: i32,
    ) -> StorageResult<Vec<i32>> {
        let all_chunks: Vec<i32> = (0..total_chunks).collect();

        let uploaded: Vec<i32> = sqlx::query_scalar::<_, i32>(
            r#"
            SELECT chunk_index
            FROM file_chunks
            WHERE task_id = $1 AND uploaded = TRUE
            ORDER BY chunk_index
            "#,
        )
        .bind(task_id)
        .fetch_all(&self.pool)
        .await?;

        let missing: Vec<i32> = all_chunks
            .into_iter()
            .filter(|c| !uploaded.contains(c))
            .collect();

        Ok(missing)
    }

    pub async fn cleanup_chunks(&self, task_id: Uuid) -> StorageResult<()> {
        sqlx::query(
            r#"
            DELETE FROM file_chunks WHERE task_id = $1
            "#,
        )
        .bind(task_id)
        .execute(&self.pool)
        .await?;

        Ok(())
    }
}
