use actix_web::{web, HttpResponse};
use async_graphql::http::{playground_source, GraphQLPlaygroundConfig};

use crate::{
    app_state::AppState,
    handlers::{callback, files, health, tasks, transcode, upload},
    sse,
};

async fn graphql_playground() -> HttpResponse {
    HttpResponse::Ok()
        .content_type("text/html; charset=utf-8")
        .body(playground_source(GraphQLPlaygroundConfig::new("/api/graphql")))
}

async fn graphql_handler(
    state: web::Data<AppState>,
    req: async_graphql_actix_web::GraphQLRequest,
) -> async_graphql_actix_web::GraphQLResponse {
    let schema = state.schema().clone();
    async_graphql_actix_web::GraphQLResponse(schema.execute(req.into_inner()).await.into())
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(web::resource("/health").route(web::get().to(|| async { "ok" })));

    cfg.service(
        web::scope("/api")
            .configure(health::register)
            .configure(tasks::register)
            .configure(upload::register)
            .configure(transcode::register)
            .configure(callback::register)
            .configure(files::register)
            .configure(sse::register)
            .service(
                web::resource("/graphql")
                    .route(web::post().to(graphql_handler))
                    .route(web::get().to(graphql_playground)),
            ),
    );

    cfg.service(
        actix_files::Files::new("/uploads", "./uploads")
            .show_files_listing()
            .use_last_modified(true),
    );
}
