use actix_web::{
    get, web, HttpRequest, HttpResponse, Responder,
};
use bytes::Bytes;
use futures::stream::StreamExt;
use tokio_stream::wrappers::ReceiverStream;
use uuid::Uuid;

use crate::{app_state::AppState, error::ApiResult, middleware::auth::get_user_id_from_req};

const HEARTBEAT_INTERVAL_SECS: u64 = 5;

#[derive(Debug, Clone, serde::Serialize)]
struct SseMessage {
    event: String,
    data: serde_json::Value,
}

fn sse_format(event: &str, data: &str) -> Bytes {
    let mut buf = Vec::new();
    buf.extend_from_slice(b"event: ");
    buf.extend_from_slice(event.as_bytes());
    buf.push(b'\n');
    buf.extend_from_slice(b"data: ");
    buf.extend_from_slice(data.as_bytes());
    buf.extend_from_slice(b"\n\n");
    Bytes::from(buf)
}

fn heartbeat_frame() -> Bytes {
    let mut buf = Vec::new();
    buf.extend_from_slice(b": heartbeat\n\n");
    Bytes::from(buf)
}

#[get("/{task_id}")]
async fn sse_stream(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<Uuid>,
) -> ApiResult<impl Responder> {
    let _user_id = get_user_id_from_req(&req);
    let task_id = path.into_inner();

    let _task = state.workflow_engine().get_task(task_id).await?;

    let (tx, rx) = tokio::sync::mpsc::channel::<Result<Bytes, std::convert::Infallible>>(32);

    let publisher = state.workflow_engine().progress_publisher().clone();

    let initial_snapshot = publisher.get_snapshot(task_id).await?;
    if let Some(snapshot) = initial_snapshot {
        let initial_msg = SseMessage {
            event: "progress".to_string(),
            data: serde_json::to_value(snapshot)?,
        };
        let data = serde_json::to_string(&initial_msg)?;
        tx.send(Ok(sse_format("progress", &data))).await.ok();
    }

    {
        let task = state.workflow_engine().get_task(task_id).await?;
        let initial_task_msg = SseMessage {
            event: "task".to_string(),
            data: serde_json::to_value(&task)?,
        };
        let task_data = serde_json::to_string(&initial_task_msg)?;
        tx.send(Ok(sse_format("task", &task_data))).await.ok();
    }

    let tx_heartbeat = tx.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(
            std::time::Duration::from_secs(HEARTBEAT_INTERVAL_SECS)
        );
        interval.tick().await;

        loop {
            interval.tick().await;
            if tx_heartbeat.send(Ok(heartbeat_frame())).await.is_err() {
                break;
            }
        }
    });

    let tx_progress = tx.clone();
    tokio::spawn(async move {
        match publisher.subscribe(task_id).await {
            Ok(stream) => {
                let mut stream = Box::pin(stream);

                while let Some(update) = stream.next().await {
                    match update {
                        Ok(progress) => {
                            let msg = SseMessage {
                                event: "progress".to_string(),
                                data: serde_json::to_value(progress).unwrap(),
                            };
                            let data = serde_json::to_string(&msg).unwrap();
                            if tx_progress.send(Ok(sse_format("progress", &data))).await.is_err() {
                                break;
                            }
                        }
                        Err(e) => {
                            tracing::error!(task_id = %task_id, error = %e, "SSE stream error");
                            let error_msg = SseMessage {
                                event: "error".to_string(),
                                data: serde_json::Value::String(e.to_string()),
                            };
                            let data = serde_json::to_string(&error_msg).unwrap();
                            let _ = tx_progress.send(Ok(sse_format("error", &data))).await;
                            break;
                        }
                    }
                }
            }
            Err(e) => {
                tracing::error!(task_id = %task_id, error = %e, "Failed to subscribe to progress updates");
            }
        }

        drop(tx_progress);
        tracing::debug!(task_id = %task_id, "SSE progress stream closed");
    });

    drop(tx);

    let stream = ReceiverStream::new(rx);

    Ok(HttpResponse::Ok()
        .insert_header(("Cache-Control", "no-cache"))
        .insert_header(("X-Accel-Buffering", "no"))
        .insert_header(("Connection", "keep-alive"))
        .content_type("text/event-stream")
        .streaming(stream))
}

pub fn register(cfg: &mut actix_web::web::ServiceConfig) {
    cfg.service(web::scope("/sse").service(sse_stream));
}
