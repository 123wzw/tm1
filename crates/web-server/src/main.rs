mod config;
mod error;
mod handlers;
mod graphql;
mod middleware;
mod routes;
mod sse;
mod app_state;

use std::sync::Arc;

use actix_cors::Cors;
use actix_web::{middleware::Logger, web, App, HttpServer};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

use crate::{app_state::AppState, config::Config};

#[actix_web::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "web_server=info,workflow_engine=info,storage_layer=info,tower_http=debug,axum::rejection=trace".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let config = Config::from_env()?;

    let db_pool = storage_layer::DatabasePool::new(&config.database_url).await?;
    db_pool.run_migrations().await?;
    tracing::info!("Database migrations completed");

    let task_repo = storage_layer::TaskRepository::new(db_pool.pool().clone());
    let progress_publisher =
        workflow_engine::ProgressPublisher::new(&config.redis_url)?;
    let callback_service = workflow_engine::CallbackService::new()
        .with_retry_config(3, 5);

    let workflow_engine =
        workflow_engine::WorkflowEngine::new(task_repo, progress_publisher, callback_service);

    let schema = graphql::create_schema();

    let app_state = Arc::new(AppState {
        workflow_engine,
        config: config.clone(),
        schema,
    });

    let bind_addr = format!("{}:{}", config.host, config.port);
    tracing::info!("Server starting on {}", bind_addr);

    HttpServer::new(move || {
        let cors = Cors::default()
            .allowed_origin_fn(|origin, _req_head| {
                origin.as_bytes().starts_with(b"http://localhost")
                    || origin.as_bytes().starts_with(b"http://127.0.0.1")
                    || origin.as_bytes().starts_with(b"https://")
            })
            .allowed_methods(vec!["GET", "POST", "PUT", "DELETE", "OPTIONS"])
            .allowed_headers(vec!["Content-Type", "Authorization", "X-User-ID"])
            .expose_headers(vec!["Content-Disposition"])
            .supports_credentials()
            .max_age(3600);

        App::new()
            .app_data(web::Data::from(app_state.clone()))
            .wrap(Logger::default())
            .wrap(cors)
            .wrap(middleware::request_id::RequestIdMiddleware)
            .wrap(middleware::auth::AuthMiddleware)
            .configure(routes::configure)
    })
    .bind(&bind_addr)?
    .run()
    .await?;

    Ok(())
}
