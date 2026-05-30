use std::path::Path;

use actix_web::{post, put, web, HttpRequest, HttpResponse, Responder};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    app_state::AppState,
    error::{ApiError, ApiResult},
    middleware::auth::get_user_id_from_req,
};

#[derive(Deserialize)]
struct InitUploadRequest {
    task_id: Uuid,
    total_chunks: i32,
    file_hash: String,
}

#[derive(Serialize)]
struct InitUploadResponse {
    task_id: Uuid,
    chunk_size: usize,
    missing_chunks: Vec<i32>,
    upload_url: String,
}

#[derive(Serialize)]
struct ChunkUploadResponse {
    chunk_index: i32,
    uploaded: bool,
    uploaded_bytes: u64,
    total_bytes: u64,
}

#[derive(Serialize)]
struct CompleteUploadResponse {
    task_id: Uuid,
    source_url: String,
    task: storage_layer::Task,
}

#[derive(Deserialize)]
struct UploadQuery {
    chunk_index: i32,
    total_chunks: i32,
    chunk_size: i64,
}

#[post("/init")]
async fn init_upload(
    state: web::Data<AppState>,
    req: HttpRequest,
    payload: web::Json<InitUploadRequest>,
) -> ApiResult<impl Responder> {
    let _user_id = get_user_id_from_req(&req);
    let task_id = payload.task_id;

    let _task = state.workflow_engine().get_task(task_id).await?;
    let missing_chunks = state
        .workflow_engine()
        .get_missing_chunks(task_id, payload.total_chunks)
        .await?;

    let _task = state.workflow_engine().start_upload(task_id).await?;

    let upload_dir = Path::new(&state.config().upload_dir);
    std::fs::create_dir_all(upload_dir)?;
    let task_dir = upload_dir.join(task_id.to_string());
    std::fs::create_dir_all(&task_dir)?;

    Ok(HttpResponse::Ok().json(InitUploadResponse {
        task_id,
        chunk_size: state.config().chunk_size,
        missing_chunks,
        upload_url: format!("/api/upload/chunk/{}", task_id),
    }))
}

#[put("/chunk/{task_id}")]
async fn upload_chunk(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<Uuid>,
    query: web::Query<UploadQuery>,
    body: web::Bytes,
) -> ApiResult<impl Responder> {
    let _user_id = get_user_id_from_req(&req);
    let task_id = path.into_inner();

    let chunk_index = query.chunk_index;
    let total_chunks = query.total_chunks;
    let chunk_size = query.chunk_size;

    let upload_dir = Path::new(&state.config().upload_dir);
    let task_dir = upload_dir.join(task_id.to_string());
    let chunk_path = task_dir.join(format!("chunk_{:08}.part", chunk_index));

    std::fs::write(&chunk_path, &body)?;

    state
        .workflow_engine()
        .record_chunk(task_id, chunk_index, total_chunks, chunk_size)
        .await?;

    let missing_chunks = state
        .workflow_engine()
        .get_missing_chunks(task_id, total_chunks)
        .await?;

    let uploaded_count = (total_chunks as usize) - missing_chunks.len();
    let uploaded_bytes = (uploaded_count as u64) * (chunk_size as u64);
    let total_bytes = (total_chunks as u64) * (chunk_size as u64);

    let _task = state
        .workflow_engine()
        .update_upload_progress(task_id, uploaded_bytes, total_bytes)
        .await?;

    Ok(HttpResponse::Ok().json(ChunkUploadResponse {
        chunk_index,
        uploaded: true,
        uploaded_bytes,
        total_bytes,
    }))
}

#[post("/complete/{task_id}")]
async fn complete_upload(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<Uuid>,
) -> ApiResult<impl Responder> {
    let _user_id = get_user_id_from_req(&req);
    let task_id = path.into_inner();

    let upload_dir = Path::new(&state.config().upload_dir);
    let task_dir = upload_dir.join(task_id.to_string());

    let mut chunk_files: Vec<_> = std::fs::read_dir(&task_dir)?
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().and_then(|s| s.to_str()) == Some("part"))
        .collect();

    chunk_files.sort_by_key(|e| e.file_name());

    if chunk_files.is_empty() {
        return Err(ApiError::BadRequest("No chunks found for task".to_string()));
    }

    let output_file = task_dir.join("source.mp4");
    let mut output = std::fs::File::create(&output_file)?;

    for chunk in &chunk_files {
        let mut chunk_file = std::fs::File::open(chunk.path())?;
        std::io::copy(&mut chunk_file, &mut output)?;
    }

    let source_url = format!(
        "/uploads/{}/source.mp4",
        task_id
    );

    let task = state
        .workflow_engine()
        .complete_upload(task_id, &source_url)
        .await?;

    for chunk in chunk_files {
        let _ = std::fs::remove_file(chunk.path());
    }

    Ok(HttpResponse::Ok().json(CompleteUploadResponse {
        task_id,
        source_url,
        task,
    }))
}

pub fn register(cfg: &mut actix_web::web::ServiceConfig) {
    cfg.service(
        web::scope("/upload")
            .service(init_upload)
            .service(upload_chunk)
            .service(complete_upload),
    );
}
