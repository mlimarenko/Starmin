//! Public release update check shared by both listeners.

use std::sync::Arc;

use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use utoipa::OpenApi;

use crate::app::{AdminState, UserState};
use crate::release::{ReleaseMonitor, ReleaseStatus, ReleaseUpdate};

pub(crate) fn router() -> Router<Arc<AdminState>> {
    Router::new().route("/release-update", get(release_update))
}

pub(crate) fn user_router() -> Router<Arc<UserState>> {
    Router::new().route("/release-update", get(user_release_update))
}

#[derive(OpenApi)]
#[openapi(
    paths(release_update),
    components(schemas(ReleaseUpdate, ReleaseStatus))
)]
pub(crate) struct Api;

#[derive(OpenApi)]
#[openapi(
    paths(user_release_update),
    components(schemas(ReleaseUpdate, ReleaseStatus))
)]
pub(crate) struct UserApi;

/// Compare the running build with the newest stable public release.
#[utoipa::path(
    get,
    path = "/api/v1/release-update",
    operation_id = "release_update",
    tag = "release",
    responses((status = 200, body = ReleaseUpdate))
)]
async fn release_update(State(state): State<Arc<AdminState>>) -> Json<ReleaseUpdate> {
    Json(snapshot(&state.release).await)
}

/// Compare the running build with the newest stable public release.
#[utoipa::path(
    get,
    path = "/api/v1/release-update",
    operation_id = "user_release_update",
    tag = "release",
    responses((status = 200, body = ReleaseUpdate))
)]
async fn user_release_update(State(state): State<Arc<UserState>>) -> Json<ReleaseUpdate> {
    Json(snapshot(&state.release).await)
}

async fn snapshot(monitor: &ReleaseMonitor) -> ReleaseUpdate {
    monitor.snapshot(env!("CARGO_PKG_VERSION")).await
}

#[cfg(test)]
mod tests {
    use axum::body::to_bytes;
    use axum::http::{Method, Request, StatusCode};
    use tower::ServiceExt as _;

    use super::*;

    fn admin_state(release: Arc<ReleaseMonitor>) -> Arc<AdminState> {
        let settings = crate::config::test_settings();
        let stalwart = crate::stalwart::Stalwart::new(&settings.stalwart).unwrap();
        let metrics = Arc::new(
            crate::metrics::Metrics::new(
                &settings.stalwart.metrics,
                &settings.stalwart,
                stalwart.clone(),
            )
            .unwrap(),
        );
        Arc::new(AdminState {
            settings,
            db: sqlx::postgres::PgPoolOptions::new()
                .connect_lazy_with(sqlx::postgres::PgConnectOptions::new()),
            stalwart,
            directory: crate::directory::Directory::default(),
            metrics,
            local_admin: None,
            sso: None,
            login_limiter: crate::auth::local::LoginLimiter::default(),
            release,
        })
    }

    fn user_state(release: Arc<ReleaseMonitor>) -> Arc<UserState> {
        let upstream = crate::config::JmapSettings {
            base_url: "http://127.0.0.1:9".parse().unwrap(),
            connect_to: None,
        };
        let settings = crate::config::UserSettings {
            base_path: crate::config::BasePath::default(),
            rules: crate::config::RulesSettings::default(),
            server: crate::config::SurfaceSettings {
                bind: "127.0.0.1:0".parse().unwrap(),
                public_origin: "https://example.org".parse().unwrap(),
                static_dir: None,
                trusted_proxies: vec![],
            },
            upstream: upstream.clone(),
            auth: None,
        };
        Arc::new(UserState {
            settings,
            db: sqlx::postgres::PgPoolOptions::new()
                .connect_lazy_with(sqlx::postgres::PgConnectOptions::new()),
            jmap: crate::jmap::JmapTransport::for_test_http(&upstream).unwrap(),
            auth: None,
            release,
        })
    }

    async fn get(router: axum::Router, host: &str) -> (StatusCode, serde_json::Value) {
        let response = router
            .oneshot(
                Request::builder()
                    .method(Method::GET)
                    .uri("/api/v1/release-update")
                    .header("host", host)
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let body = to_bytes(response.into_body(), 64 * 1024).await.unwrap();
        (status, serde_json::from_slice(&body).unwrap())
    }

    #[tokio::test]
    async fn both_listeners_serve_the_release_update_shape() {
        let current = env!("CARGO_PKG_VERSION");
        for (tag, expected_status, expected_latest) in [
            (
                Some(format!("v{current}")),
                ReleaseStatus::Current,
                Some(current.to_owned()),
            ),
            (
                Some("v99.0.0".to_owned()),
                ReleaseStatus::UpdateAvailable,
                Some("99.0.0".to_owned()),
            ),
            (None, ReleaseStatus::Unavailable, None),
        ] {
            let admin = crate::app::router(admin_state(Arc::new(crate::release::test_monitor(
                tag.as_deref(),
            ))));
            let (status, body) = get(admin, "localhost:8080").await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(
                body,
                serde_json::json!({
                    "current_version": current,
                    "latest_version": expected_latest,
                    "status": expected_status,
                })
            );

            let user = crate::app::user_router(user_state(Arc::new(crate::release::test_monitor(
                tag.as_deref(),
            ))));
            let (status, body) = get(user, "example.org").await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(
                body,
                serde_json::json!({
                    "current_version": current,
                    "latest_version": expected_latest,
                    "status": expected_status,
                })
            );
        }
    }

    #[tokio::test]
    async fn both_listeners_share_one_monitor_cache() {
        let monitor = Arc::new(crate::release::test_monitor(Some("v99.0.0")));
        let admin = crate::app::router(admin_state(Arc::clone(&monitor)));
        let user = crate::app::user_router(user_state(Arc::clone(&monitor)));
        let (_, first) = get(admin, "localhost:8080").await;
        let (_, second) = get(user, "example.org").await;
        assert_eq!(first["status"], "update_available");
        assert_eq!(second, first);
    }
}
