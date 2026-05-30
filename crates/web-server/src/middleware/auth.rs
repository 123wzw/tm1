use std::{
    future::{ready, Ready},
    pin::Pin,
};

use actix_web::{
    dev::{forward_ready, Service, ServiceRequest, ServiceResponse, Transform},
    Error, HttpMessage,
};
use futures::Future;

#[derive(Debug, Clone)]
pub struct UserIdentity {
    pub user_id: String,
}

pub struct AuthMiddleware;

impl<S, B> Transform<S, ServiceRequest> for AuthMiddleware
where
    S: Service<ServiceRequest, Response = ServiceResponse<B>, Error = Error>,
    S::Future: 'static,
    B: 'static,
{
    type Response = ServiceResponse<B>;
    type Error = Error;
    type Transform = AuthMiddlewareService<S>;
    type InitError = ();
    type Future = Ready<Result<Self::Transform, Self::InitError>>;

    fn new_transform(&self, service: S) -> Self::Future {
        ready(Ok(AuthMiddlewareService { service }))
    }
}

pub struct AuthMiddlewareService<S> {
    service: S,
}

impl<S, B> Service<ServiceRequest> for AuthMiddlewareService<S>
where
    S: Service<ServiceRequest, Response = ServiceResponse<B>, Error = Error>,
    S::Future: 'static,
    B: 'static,
{
    type Response = ServiceResponse<B>;
    type Error = Error;
    type Future = Pin<Box<dyn Future<Output = Result<Self::Response, Self::Error>>>>;

    forward_ready!(service);

    fn call(&self, req: ServiceRequest) -> Self::Future {
        let user_id = req
            .headers()
            .get("X-User-ID")
            .and_then(|h| h.to_str().ok())
            .map(|s| s.to_string())
            .unwrap_or_else(|| "anonymous".to_string());

        req.extensions_mut().insert(UserIdentity { user_id });

        let fut = self.service.call(req);

        Box::pin(async move { fut.await })
    }
}

pub fn get_user_id(req: &ServiceRequest) -> String {
    req.extensions()
        .get::<UserIdentity>()
        .map(|u| u.user_id.clone())
        .unwrap_or_else(|| {
            req.headers()
                .get("X-User-ID")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string())
                .unwrap_or_else(|| "anonymous".to_string())
        })
}

pub fn get_user_id_from_req(req: &actix_web::HttpRequest) -> String {
    req.extensions()
        .get::<UserIdentity>()
        .map(|u| u.user_id.clone())
        .unwrap_or_else(|| {
            req.headers()
                .get("X-User-ID")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string())
                .unwrap_or_else(|| "anonymous".to_string())
        })
}
