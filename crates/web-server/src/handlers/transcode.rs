use actix_web::{post, put, web, HttpRequest, HttpResponse, Responder};
use serde::{Deserialize, Serialize};
use storage_layer::UpdateTaskProgressRequest;
use uuid::Uuid;

use crate::{
    app_state::AppState,
    error::ApiResult,
    middleware::auth::get_user_id_from_req,
};

#[derive(Serialize)]
struct StartTranscodeResponse {
    task_id: Uuid,
    status: storage_layer::TaskStatus,
}

#[derive(Serialize)]
struct TranscodeProgressResponse {
    task_id: Uuid,
    progress: i32,
    status: storage_layer::TaskStatus,
}

#[derive(Deserialize)]
struct CompleteTranscodeRequest {
    output_url: String,
}

#[derive(Serialize)]
struct CompleteTranscodeResponse {
    task_id: Uuid,
    output_url: String,
    task: storage_layer::Task,
}

#[post("/start/{task_id}")]
async fn start_transcode(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<Uuid>,
) -> ApiResult<impl Responder> {
    let _user_id = get_user_id_from_req(&req);
    let task_id = path.into_inner();

    let task = state.workflow_engine().start_transcode(task_id).await?;

    Ok(HttpResponse::Ok().json(StartTranscodeResponse {
        task_id,
        status: task.status,
    }))
}

#[put("/progress/{task_id}")]
async fn update_transcode_progress(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<Uuid>,
    payload: web::Json<UpdateTaskProgressRequest>,
) -> ApiResult<impl Responder> {
    let _user_id = get_user_id_from_req(&req);
    let task_id = path.into_inner();

    let task = state
        .workflow_engine()
        .update_transcode_progress(task_id, payload.into_inner())
        .await?;

    Ok(HttpResponse::Ok().json(TranscodeProgressResponse {
        task_id,
        progress: task.progress,
        status: task.status,
    }))
}

#[post("/complete/{task_id}")]
async fn complete_transcode(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<Uuid>,
    payload: web::Json<CompleteTranscodeRequest>,
) -> ApiResult<impl Responder> {
    let _user_id = get_user_id_from_req(&req);
    let task_id = path.into_inner();

    let task = state
        .workflow_engine()
        .complete_task(task_id, &payload.output_url)
        .await?;

    Ok(HttpResponse::Ok().json(CompleteTranscodeResponse {
        task_id,
        output_url: payload.output_url.clone(),
        task,
    }))
}

pub fn register(cfg: &mut actix_web::web::ServiceConfig) {
    cfg.service(
        web::scope("/transcode")
            .service(start_transcode)
            .service(update_transcode_progress)
            .service(complete_transcode),
    );
}
