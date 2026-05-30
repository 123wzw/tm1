use std::env;

use anyhow::{Context, Result};

#[derive(Debug, Clone)]
pub struct Config {
    pub host: String,
    pub port: u16,
    pub database_url: String,
    pub redis_url: String,
    pub max_upload_size: usize,
    pub chunk_size: usize,
    pub upload_dir: String,
}

impl Config {
    pub fn from_env() -> Result<Self> {
        let host = env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
        let port = env::var("PORT")
            .unwrap_or_else(|_| "8080".to_string())
            .parse::<u16>()
            .context("Invalid PORT")?;

        let database_url = env::var("DATABASE_URL")
            .unwrap_or_else(|_| "postgres://workflow:workflow_pass@localhost:5432/workflow_db".to_string());

        let redis_url = env::var("REDIS_URL")
            .unwrap_or_else(|_| "redis://localhost:6379".to_string());

        let max_upload_size = env::var("MAX_UPLOAD_SIZE")
            .unwrap_or_else(|_| (1024 * 1024 * 500).to_string())
            .parse::<usize>()
            .context("Invalid MAX_UPLOAD_SIZE")?;

        let chunk_size = env::var("CHUNK_SIZE")
            .unwrap_or_else(|_| (1024 * 1024 * 5).to_string())
            .parse::<usize>()
            .context("Invalid CHUNK_SIZE")?;

        let upload_dir = env::var("UPLOAD_DIR")
            .unwrap_or_else(|_| "./uploads".to_string());

        Ok(Self {
            host,
            port,
            database_url,
            redis_url,
            max_upload_size,
            chunk_size,
            upload_dir,
        })
    }
}
