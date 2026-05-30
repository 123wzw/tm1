use actix_web::{get, post, web, HttpRequest, HttpResponse, Responder};
use serde::{Deserialize, Serialize};
use storage_layer::{CreateTaskRequest, TaskStatus};
use uuid::Uuid;

use crate::{
    app_state::AppState,
    error::ApiResult,
    middleware::auth::get_user_id_from_req,
};

#[derive(Serialize)]
struct TaskListResponse {
    tasks: Vec<storage_layer::Task>,
    total: i64,
    limit: i64,
    offset: i64,
}

#[derive(Deserialize)]
struct TaskListQuery {
    status: Option<TaskStatus>,
    limit: Option<i64>,
    offset: Option<i64>,
}

#[derive(Deserialize)]
struct CreateTaskPayload {
    pub original_filename: String,
    pub original_size: i64,
    pub output_format: Option<String>,
    pub callback_url: Option<String>,
}

#[derive(Serialize)]
struct CreateTaskResponse {
    task: storage_layer::Task,
}

#[derive(Serialize)]
struct TaskResponse {
    task: storage_layer::Task,
}

#[get("")]
async fn list_tasks(
    state: web::Data<AppState>,
    req: HttpRequest,
    query: web::Query<TaskListQuery>,
) -> ApiResult<impl Responder> {
    let user_id = get_user_id_from_req(&req);
    let limit = query.limit.unwrap_or(20).min(100);
    let offset = query.offset.unwrap_or(0);

    let tasks = state
        .workflow_engine()
        .list_tasks(Some(&user_id), query.status, limit, offset)
        .await?;

    Ok(HttpResponse::Ok().json(TaskListResponse {
        tasks,
        total: 0,
        limit,
        offset,
    }))
}

#[post("")]
async fn create_task(
    state: web::Data<AppState>,
    req: HttpRequest,
    payload: web::Json<CreateTaskPayload>,
) -> ApiResult<impl Responder> {
    let user_id = get_user_id_from_req(&req);

    let create_req = CreateTaskRequest {
        user_id: user_id.clone(),
        original_filename: payload.original_filename.clone(),
        original_size: payload.original_size,
        output_format: payload.output_format.clone().unwrap_or_else(|| "webm".to_string()),
        callback_url: payload.callback_url.clone(),
    };

    let task = state.workflow_engine().create_task(create_req).await?;

    Ok(HttpResponse::Created().json(CreateTaskResponse { task }))
}

#[get("/{task_id}")]
async fn get_task(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<Uuid>,
) -> ApiResult<impl Responder> {
    let _user_id = get_user_id_from_req(&req);
    let task_id = path.into_inner();

    let task = state.workflow_engine().get_task(task_id).await?;

    Ok(HttpResponse::Ok().json(TaskResponse { task }))
}

#[post("/{task_id}/cancel")]
async fn cancel_task(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<Uuid>,
) -> ApiResult<impl Responder> {
    let _user_id = get_user_id_from_req(&req);
    let task_id = path.into_inner();

    let task = state.workflow_engine().cancel_task(task_id).await?;

    Ok(HttpResponse::Ok().json(TaskResponse { task }))
}

#[get("/{task_id}/history")]
async fn get_task_history(
    state: web::Data<AppState>,
    path: web::Path<Uuid>,
) -> ApiResult<impl Responder> {
    let task_id = path.into_inner();

    let history = state
        .workflow_engine()
        .task_repo()
        .get_task_history(task_id)
        .await?;

    #[derive(Serialize)]
    struct HistoryResponse {
        history: Vec<storage_layer::TaskHistory>,
    }

    Ok(HttpResponse::Ok().json(HistoryResponse { history }))
}

pub fn register(cfg: &mut actix_web::web::ServiceConfig) {
    cfg.service(
        web::scope("/tasks")
            .service(list_tasks)
            .service(create_task)
            .service(get_task)
            .service(cancel_task)
            .service(get_task_history),
    );
}
