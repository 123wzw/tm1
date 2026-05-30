use std::time::Duration;

use sqlx::{postgres::PgPoolOptions, PgPool};

use crate::error::{StorageError, StorageResult};

#[derive(Debug, Clone)]
pub struct DatabasePool {
    pool: PgPool,
}

impl DatabasePool {
    pub async fn new(database_url: &str) -> StorageResult<Self> {
        let pool = PgPoolOptions::new()
            .max_connections(20)
            .min_connections(5)
            .acquire_timeout(Duration::from_secs(30))
            .connect(database_url)
            .await
            .map_err(|e| StorageError::Connection(e.to_string()))?;

        Ok(Self { pool })
    }

    pub fn pool(&self) -> &PgPool {
        &self.pool
    }

    pub async fn run_migrations(&self) -> StorageResult<()> {
        sqlx::query(
            r#"
            DO $$ BEGIN
                CREATE TYPE task_status AS ENUM (
                    'pending', 'uploading', 'uploaded',
                    'transcoding', 'completed', 'failed', 'cancelled'
                );
            EXCEPTION
                WHEN duplicate_object THEN null;
            END $$;
            "#
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            DO $$ BEGIN
                CREATE TYPE task_event AS ENUM (
                    'created', 'upload_started', 'upload_progress',
                    'upload_completed', 'transcode_started', 'transcode_progress',
                    'transcode_completed', 'failed', 'cancelled'
                );
            EXCEPTION
                WHEN duplicate_object THEN null;
            END $$;
            "#
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS tasks (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                user_id VARCHAR(255) NOT NULL,
                original_filename VARCHAR(512) NOT NULL,
                original_size BIGINT NOT NULL,
                output_format VARCHAR(32) NOT NULL DEFAULT 'webm',
                status task_status NOT NULL DEFAULT 'pending',
                progress INTEGER NOT NULL DEFAULT 0,
                progress_data JSONB,
                source_url VARCHAR(1024),
                output_url VARCHAR(1024),
                error_message TEXT,
                callback_url VARCHAR(1024),
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                completed_at TIMESTAMPTZ
            );
            "#
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS task_history (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                event task_event NOT NULL,
                status task_status NOT NULL,
                progress INTEGER NOT NULL DEFAULT 0,
                message TEXT,
                metadata JSONB,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            "#
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS file_chunks (
                task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                chunk_index INTEGER NOT NULL,
                total_chunks INTEGER NOT NULL,
                chunk_size BIGINT NOT NULL,
                uploaded BOOLEAN NOT NULL DEFAULT FALSE,
                uploaded_at TIMESTAMPTZ,
                PRIMARY KEY (task_id, chunk_index)
            );
            "#
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE INDEX IF NOT EXISTS idx_tasks_user_id ON tasks(user_id);
            "#
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
            "#
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks(created_at DESC);
            "#
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            r#"
            CREATE INDEX IF NOT EXISTS idx_task_history_task_id ON task_history(task_id, created_at DESC);
            "#
        )
        .execute(&self.pool)
        .await?;

        Ok(())
    }
}

impl std::ops::Deref for DatabasePool {
    type Target = PgPool;

    fn deref(&self) -> &Self::Target {
        &self.pool
    }
}
