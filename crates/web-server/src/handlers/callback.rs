use actix_web::{post, web, HttpRequest, HttpResponse, Responder};
use serde::{Deserialize, Serialize};

use crate::{
    error::ApiResult,
    middleware::auth::get_user_id_from_req,
};

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct WebhookPayload {
    pub task_id: uuid::Uuid,
    pub event: String,
    pub timestamp: String,
    pub data: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize)]
pub struct WebhookResponse {
    pub received: bool,
    pub message: String,
}

#[post("/webhook")]
async fn receive_webhook(
    req: HttpRequest,
    payload: web::Json<WebhookPayload>,
) -> ApiResult<impl Responder> {
    let user_id = get_user_id_from_req(&req);

    tracing::info!(
        user_id = %user_id,
        task_id = %payload.task_id,
        event = %payload.event,
        "Received external webhook"
    );

    Ok(HttpResponse::Ok().json(WebhookResponse {
        received: true,
        message: format!("Webhook received for task {}", payload.task_id),
    }))
}

pub fn register(cfg: &mut actix_web::web::ServiceConfig) {
    cfg.service(web::scope("/callback").service(receive_webhook));
}
