use actix_web::{get, web, HttpResponse, Responder, http::header};
use std::path::Path;
use tokio::fs::File;
use tokio_util::io::ReaderStream;
use uuid::Uuid;

use crate::{
    app_state::AppState,
    error::ApiResult,
};

const STORAGE_DIR: &str = "./uploads";

#[get("/{task_id}/download")]
async fn download_output(
    state: web::Data<AppState>,
    path: web::Path<Uuid>,
) -> ApiResult<impl Responder> {
    let task_id = path.into_inner();
    let task = state.workflow_engine().get_task(task_id).await?;

    let output_url = task.output_url.ok_or_else(|| {
        crate::error::ApiError::NotFound("Output file not available".to_string())
    })?;

    let filename = output_url
        .split('/')
        .last()
        .unwrap_or_else(|| "output.webm");

    let file_path = Path::new(STORAGE_DIR).join(filename);

    if !file_path.exists() {
        return Err(crate::error::ApiError::NotFound(
            "Output file not found".to_string()
        ));
    }

    let file = File::open(&file_path).await.map_err(|e| {
        crate::error::ApiError::Internal(format!("Failed to open file: {}", e))
    })?;

    let metadata = file.metadata().await.map_err(|e| {
        crate::error::ApiError::Internal(format!("Failed to read file metadata: {}", e))
    })?;

    let file_size = metadata.len();
    let stream = ReaderStream::new(file);

    let content_disposition = format!(
        "attachment; filename=\"{}\"",
        task.original_filename.replace(".mp4", ".webm")
    );

    Ok(HttpResponse::Ok()
        .insert_header((header::CONTENT_TYPE, "video/webm"))
        .insert_header((header::CONTENT_LENGTH, file_size.to_string()))
        .insert_header((header::CONTENT_DISPOSITION, content_disposition))
        .insert_header((header::ACCEPT_RANGES, "bytes"))
        .streaming(stream))
}

pub fn register(cfg: &mut actix_web::web::ServiceConfig) {
    cfg.service(
        web::scope("/files")
            .service(download_output),
    );
}
