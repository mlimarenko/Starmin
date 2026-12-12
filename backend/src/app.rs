//! Application state and the HTTP router.

use std::path::Path;
use std::sync::Arc;

use axum::Router;
use axum::extract::{MatchedPath, OriginalUri, Request, State};
use axum::http::{
    HeaderValue, StatusCode,
    header::{CACHE_CONTROL, CONTENT_SECURITY_POLICY, HOST, ORIGIN, X_CONTENT_TYPE_OPTIONS},
};
use axum::middleware::{self, Next};
use axum::response::{Html, IntoResponse, Redirect, Response};
use axum::routing::get;
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tower_http::classify::ServerErrorsFailureClass;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::set_header::SetResponseHeader;
use tower_http::trace::TraceLayer;

use opentelemetry::trace::TraceContextExt as _;
use tracing_opentelemetry::OpenTelemetrySpanExt as _;

use crate::auth::local::LoginLimiter;
use crate::auth::sso::Sso;
use crate::auth::user::UserAuth;
use crate::config::{BasePath, Settings, SurfaceSettings, USER_PAGES, UserSettings, read_secret};
use crate::directory::Directory;
use crate::error::{AppError, ServerFailure};
use crate::jmap::JmapTransport;
use crate::metrics::{Metrics, MetricsSource};
use crate::routes;
use crate::stalwart::Stalwart;

pub(crate) struct AdminState {
    pub(crate) settings: Settings,
    pub(crate) db: PgPool,
    pub(crate) stalwart: Stalwart,
    pub(crate) directory: Directory,
    pub(crate) metrics: Arc<dyn MetricsSource>,
    pub(crate) local_admin: Option<LocalAdmin>,
    pub(crate) sso: Option<Sso>,
    pub(crate) login_limiter: LoginLimiter,
}

/// User handlers receive only this projection, never the administrative state.
pub(crate) struct UserState {
    pub(crate) settings: UserSettings,
    pub(crate) db: PgPool,
    pub(crate) jmap: JmapTransport,
    pub(crate) auth: Option<UserAuth>,
}

impl UserState {
    pub(crate) fn new(
        settings: UserSettings,
        db: PgPool,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        let jmap = JmapTransport::new(&settings.upstream)?;
        let auth = settings
            .auth
            .as_ref()
            .map(|cfg| UserAuth::new(cfg, &settings.server.public_origin, &settings.base_path))
            .transpose()?;
        Ok(Self {
            settings,
            db,
            jmap,
            auth,
        })
    }
}

pub(crate) struct LocalAdmin {
    pub(crate) username: String,
    pub(crate) password_hash: String,
}

impl AdminState {
    pub(crate) async fn new(settings: Settings) -> Result<Self, Box<dyn std::error::Error>> {
        let db_cfg = &settings.database;
        let db = PgPoolOptions::new()
            .max_connections(10)
            .connect_with(
                PgConnectOptions::new()
                    .host(&db_cfg.host)
                    .port(db_cfg.port)
                    .database(&db_cfg.name)
                    .username(&db_cfg.user)
                    .password(&read_secret(&db_cfg.password_file)?),
            )
            .await?;
        sqlx::migrate!("./migrations").run(&db).await?;
        let local_admin = match &settings.auth.local_admin {
            Some(cfg) => Some(LocalAdmin {
                username: cfg.username.clone(),
                password_hash: read_secret(&cfg.password_hash_file)?,
            }),
            None => None,
        };
        let sso = settings
            .auth
            .oidc
            .as_ref()
            .map(|cfg| {
                Sso::new(
                    cfg,
                    &settings.server.admin.public_origin,
                    &settings.server.admin_base_path,
                )
            })
            .transpose()?;
        if local_admin.is_none() && sso.is_none() {
            return Err(
                "neither a local administrator nor SSO is configured: nobody could sign in".into(),
            );
        }
        crate::auth::reconcile_local_admin(
            &db,
            local_admin.as_ref().map(|admin| admin.username.as_str()),
        )
        .await?;
        let stalwart = Stalwart::new(&settings.stalwart)?;
        let metrics = Arc::new(Metrics::new(
            &settings.stalwart.metrics,
            &settings.stalwart,
            stalwart.clone(),
        )?);
        Ok(Self {
            stalwart,
            directory: Directory::default(),
            metrics,
            local_admin,
            sso,
            login_limiter: LoginLimiter::default(),
            db,
            settings,
        })
    }
}

#[derive(Clone, Copy)]
enum Surface {
    Admin,
    User,
}

pub(crate) fn router(state: Arc<AdminState>) -> Router {
    let server = &state.settings.server;
    mount(
        routes::api(state.clone()),
        &server.admin,
        &server.admin_base_path,
        Surface::Admin,
    )
    .with_state(state)
}

pub(crate) fn user_router(state: Arc<UserState>) -> Router {
    mount(
        routes::user_api(),
        &state.settings.server,
        &state.settings.base_path,
        Surface::User,
    )
    .with_state(state)
}

/// The UI and its API share a prefix, but each router retains its own state type.
fn mount<S: Clone + Send + Sync + 'static>(
    mut app: Router<S>,
    settings: &SurfaceSettings,
    base: &BasePath,
    surface: Surface,
) -> Router<S> {
    // An empty static root means this SPA is served elsewhere.
    if let Some(dir) = settings
        .static_dir
        .as_ref()
        .filter(|d| !d.as_os_str().is_empty())
    {
        app = app.fallback_service(static_ui(dir, base, surface));
    }
    let app = if base.prefix().is_empty() {
        app
    } else {
        let entry = base.path("/");
        let canonical = entry.clone();
        Router::new()
            .route(
                base.prefix(),
                get(move |OriginalUri(uri): OriginalUri| async move {
                    let location = match uri.query() {
                        Some(query) => format!("{canonical}?{query}"),
                        None => canonical,
                    };
                    Redirect::permanent(&location)
                }),
            )
            .nest(&entry, app)
    };
    let (span, delegated_api_path) = match surface {
        Surface::Admin => ("http_request", Some(base.path("/api/v1/"))),
        Surface::User => ("user_http_request", None),
    };
    app.layer(middleware::from_fn_with_state(
        OriginBoundary {
            surface: settings.clone(),
            delegated_api_path,
        },
        origin_boundary,
    ))
    .layer(trace_layer(span))
}

/// Server span for one request. `MatchedPath` collapses path parameters to the
/// route template; `spanmetrics` turns the standard HTTP attributes into RED
/// metrics, and an unknown route stays one bounded label instead of every path.
fn request_span(
    request: &axum::http::Request<axum::body::Body>,
    name: &'static str,
) -> tracing::Span {
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .map_or("unmatched", MatchedPath::as_str);
    let span = tracing::info_span!(
        "request",
        "otel.name" = name,
        "otel.kind" = "server",
        "http.request.method" = %request.method(),
        "http.route" = %route,
        "http.response.status_code" = tracing::field::Empty,
        "starmin.probe.ready" = tracing::field::Empty,
        "trace_id" = tracing::field::Empty,
        method = %request.method(),
    );
    // The trace identifier belongs to the active span, never to request content. Correlating
    // the span with its own error events is safe and keeps every other character out.
    if let Some(trace_id) = trace_id(&span) {
        span.record("trace_id", trace_id.as_str());
    }
    span
}

fn trace_id(span: &tracing::Span) -> Option<String> {
    let context = span.context();
    let span_ref = context.span();
    let span_context = span_ref.span_context();
    span_context
        .is_valid()
        .then(|| span_context.trace_id().to_string())
}

/// A bounded classification of the HTTP outcome, never the message or the path.
fn outcome(status: StatusCode) -> &'static str {
    if status.is_server_error() {
        "server_error"
    } else if status.is_client_error() {
        "client_error"
    } else if status.is_redirection() {
        "redirect"
    } else {
        "success"
    }
}

fn record_response(response: &Response, latency: std::time::Duration, span: &tracing::Span) {
    let status = response.status();
    span.record("http.response.status_code", i64::from(status.as_u16()));
    let probe = response.extensions().get::<routes::ProbeResult>().copied();
    if let Some(probe) = probe {
        span.record("starmin.probe.ready", probe.ready());
    }
    let outcome = outcome(status);
    let latency_ms = u64::try_from(latency.as_millis()).unwrap_or(u64::MAX);
    if status.is_server_error() {
        span.context()
            .span()
            .set_status(opentelemetry::trace::Status::error("HTTP server error"));
        if let Some(failure) = response.extensions().get::<ServerFailure>() {
            tracing::error!(parent: span, latency_ms, status = status.as_u16(), outcome,
                failure = failure.code(), "server failure response");
        } else {
            tracing::error!(parent: span, latency_ms, status = status.as_u16(), outcome,
                "unexpected server error response");
        }
    } else if let Some(failure) = response.extensions().get::<routes::mcp::ToolFailure>() {
        span.context()
            .span()
            .set_status(opentelemetry::trace::Status::error("Tool server failure"));
        tracing::error!(parent: span, latency_ms, status = status.as_u16(),
            outcome = "tool_server_error", failure = failure.0.code(), "tool server failure");
    } else if let Some(probe) = probe.filter(|probe| !probe.ready()) {
        span.context()
            .span()
            .set_status(opentelemetry::trace::Status::error("Probe not ready"));
        tracing::warn!(parent: span, latency_ms, status = status.as_u16(),
            dependency = probe.failed_dependency(), "probe not ready");
    } else if status.is_client_error() || status.is_redirection() {
        tracing::info!(
            parent: span,
            latency_ms,
            status = status.as_u16(),
            outcome,
            "finished processing request"
        );
    } else {
        // A successful probe is routine; its span is still exported and sampled.
        tracing::debug!(
            parent: span,
            latency_ms,
            status = status.as_u16(),
            outcome,
            "finished processing request"
        );
    }
}

fn record_transport_failure(
    failure: ServerErrorsFailureClass,
    _latency: std::time::Duration,
    span: &tracing::Span,
) {
    if matches!(failure, ServerErrorsFailureClass::Error(_)) {
        tracing::error!(parent: span, outcome = "transport_error", "HTTP transport failure");
    }
}

pub(crate) fn trace_layer(
    name: &'static str,
) -> TraceLayer<
    tower_http::classify::SharedClassifier<tower_http::classify::ServerErrorsAsFailures>,
    impl FnMut(&axum::http::Request<axum::body::Body>) -> tracing::Span + Clone,
    (),
    fn(&Response, std::time::Duration, &tracing::Span),
    tower_http::trace::DefaultOnBodyChunk,
    (),
    fn(ServerErrorsFailureClass, std::time::Duration, &tracing::Span),
> {
    TraceLayer::new_for_http()
        .make_span_with(move |request: &axum::http::Request<axum::body::Body>| {
            request_span(request, name)
        })
        .on_request(())
        .on_response(record_response as fn(&Response, std::time::Duration, &tracing::Span))
        .on_eos(())
        .on_failure(
            record_transport_failure
                as fn(ServerErrorsFailureClass, std::time::Duration, &tracing::Span),
        )
}

#[derive(Clone)]
enum StaticFiles {
    Directory(ServeDir),
    File(ServeFile),
}

fn static_files(
    service: StaticFiles,
) -> impl tower::Service<
    Request,
    Response = Response,
    Error = std::convert::Infallible,
    Future: Send + 'static,
> + Clone
+ Send
+ 'static {
    tower::service_fn(move |request: Request| {
        let mut service = service.clone();
        async move {
            let result = match &mut service {
                StaticFiles::Directory(service) => service.try_call(request).await,
                StaticFiles::File(service) => service.try_call(request).await,
            };
            let response = match result {
                Ok(response) => response.map(axum::body::Body::new),
                Err(error) => static_error_status(&error).into_response(),
            };
            Ok::<_, std::convert::Infallible>(response)
        }
    })
}

fn static_error_status(error: &std::io::Error) -> StatusCode {
    if matches!(
        error.kind(),
        std::io::ErrorKind::NotFound | std::io::ErrorKind::PermissionDenied
    ) || error.raw_os_error() == Some(20)
    {
        StatusCode::NOT_FOUND
    } else {
        StatusCode::INTERNAL_SERVER_ERROR
    }
}

#[derive(Clone)]
struct OriginBoundary {
    surface: SurfaceSettings,
    delegated_api_path: Option<String>,
}

async fn origin_boundary(
    State(boundary): State<OriginBoundary>,
    request: Request,
    next: Next,
) -> Response {
    let settings = boundary.surface;
    let expected = settings.public_origin.authority();
    let host = request
        .headers()
        .get(HOST)
        .and_then(|value| value.to_str().ok());
    if host != Some(expected)
        || request.headers().get_all(HOST).iter().count() != 1
        || request.headers().get_all(ORIGIN).iter().count() > 1
    {
        return AppError::Forbidden.into_response();
    }
    if let Some(origin) = request.headers().get(ORIGIN) {
        if origin.to_str().ok()
            != Some(
                settings
                    .public_origin
                    .origin()
                    .ascii_serialization()
                    .as_str(),
            )
        {
            return AppError::Forbidden.into_response();
        }
    } else if !(matches!(
        *request.method(),
        axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
    ) || (boundary
        .delegated_api_path
        .as_deref()
        .is_some_and(|path| request.uri().path().starts_with(path))
        && request
            .headers()
            .contains_key(axum::http::header::AUTHORIZATION)))
    {
        return AppError::Forbidden.into_response();
    }
    // An absent Origin is allowed only for administrative API credentials. Every such
    // route verifies Bearer authority or rejects Authorization (browser-only handlers).
    // It never relaxes the personal-cookie surface or accepts a mismatched Origin.
    let mut response = next.run(request).await;
    response.headers_mut().append(
        CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("frame-ancestors 'none'"),
    );
    response
        .headers_mut()
        .insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    response
}

fn static_ui(dir: &Path, base: &BasePath, surface: Surface) -> Router {
    const BASE_TAG: &str = "<base data-starmin href=\"/\"";
    let file = dir.join("index.html");
    let base_tag = format!("<base data-starmin href=\"{}\"", base.path("/"));
    let index = get(move || async move {
        let html = match tokio::fs::read_to_string(file).await {
            Ok(html) => html,
            Err(error) => return static_error_status(&error).into_response(),
        };
        if !html.contains(BASE_TAG) {
            return AppError::internal("SPA base tag is missing").into_response();
        }
        Html(html.replacen(BASE_TAG, &base_tag, 1)).into_response()
    });
    let index =
        SetResponseHeader::overriding(index, CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    let mut app = Router::new()
        .route_service("/", index.clone())
        .route_service("/index.html", index.clone())
        .route_service(
            "/favicon.svg",
            static_files(StaticFiles::File(ServeFile::new(dir.join("favicon.svg")))),
        )
        // A deleted bundle must be a 404, never an HTML response to a module request.
        .nest_service(
            "/assets",
            static_files(StaticFiles::Directory(ServeDir::new(dir.join("assets")))),
        );
    match surface {
        Surface::Admin => app.fallback_service(index),
        Surface::User => {
            // Never serve personal HTML for unknown, administrative or native protocol routes.
            for path in USER_PAGES {
                app = app.route_service(path, index.clone());
            }
            app
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    use axum::body::{Body, to_bytes};
    use axum::http::{Method, Request, StatusCode};
    use tower::ServiceExt as _;

    use super::*;

    const INDEX: &str = r#"<!doctype html><base data-starmin href="/"><script src="./assets/app-current.js"></script>"#;
    const BUNDLE: &str = "export const revision = 'current';";
    const FAVICON: &str = "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>";
    static NEXT_FIXTURE: AtomicU64 = AtomicU64::new(0);

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!(
                "starmin-static-{}-{}",
                std::process::id(),
                NEXT_FIXTURE.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir(&dir).unwrap();
            std::fs::create_dir(dir.join("assets")).unwrap();
            std::fs::write(dir.join("index.html"), INDEX).unwrap();
            std::fs::write(dir.join("assets/app-current.js"), BUNDLE).unwrap();
            std::fs::write(dir.join("favicon.svg"), FAVICON).unwrap();
            std::fs::write(dir.join("password"), "test-password").unwrap();
            Self(dir)
        }

        fn app(&self, with_ui: bool) -> Router {
            self.mounted_app(with_ui, "/")
        }

        fn mounted_app(&self, with_ui: bool, base: &str) -> Router {
            self.mounted_app_on(with_ui, base, "http://localhost:8080")
        }

        fn mounted_app_on(&self, with_ui: bool, base: &str, origin: &str) -> Router {
            let mut settings: Settings = config::Config::builder()
                .add_source(config::File::from_str(
                    include_str!("../config/default.toml"),
                    config::FileFormat::Toml,
                ))
                .build()
                .unwrap()
                .try_deserialize()
                .unwrap();
            settings.server.admin.static_dir = with_ui.then(|| self.0.clone());
            settings.server.admin_base_path = BasePath::try_from(base.to_owned()).unwrap();
            settings.server.admin.public_origin = origin.parse().unwrap();
            settings.stalwart.password_file = self.0.join("password");
            let state = Arc::new(AdminState {
                stalwart: Stalwart::new(&settings.stalwart).unwrap(),
                db: PgPoolOptions::new().connect_lazy_with(PgConnectOptions::new()),
                directory: Directory::default(),
                metrics: Arc::new(
                    Metrics::new(
                        &settings.stalwart.metrics,
                        &settings.stalwart,
                        Stalwart::new(&settings.stalwart).unwrap(),
                    )
                    .unwrap(),
                ),
                local_admin: None,
                sso: None,
                login_limiter: LoginLimiter::default(),
                settings,
            });
            router(state)
        }

        async fn request(&self, method: Method, path: &str) -> axum::response::Response {
            static_ui(&self.0, &BasePath::default(), Surface::Admin)
                .oneshot(
                    Request::builder()
                        .header(HOST, "localhost:8080")
                        .header(ORIGIN, "http://localhost:8080")
                        .method(method)
                        .uri(path)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).unwrap();
        }
    }

    #[tokio::test]
    async fn html_entry_points_require_revalidation() {
        let fixture = Fixture::new();
        for path in ["/", "/index.html", "/queue", "/mailboxes/abc", "/lists/abc"] {
            let response = fixture.request(Method::GET, path).await;
            assert_eq!(response.status(), StatusCode::OK, "{path}");
            assert_eq!(response.headers()[CACHE_CONTROL], "no-cache", "{path}");
            assert_eq!(
                to_bytes(response.into_body(), 1024).await.unwrap(),
                INDEX,
                "{path}"
            );
        }
        let response = fixture.request(Method::HEAD, "/queue").await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[CACHE_CONTROL], "no-cache");
        assert!(
            to_bytes(response.into_body(), 1024)
                .await
                .unwrap()
                .is_empty()
        );
    }

    #[tokio::test]
    async fn missing_assets_do_not_fall_back_to_html() {
        let fixture = Fixture::new();
        for path in [
            "/assets/missing.js",
            "/assets/missing.css",
            "/assets/missing.txt",
        ] {
            let response = fixture.request(Method::GET, path).await;
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
            assert_ne!(
                to_bytes(response.into_body(), 1024).await.unwrap(),
                INDEX,
                "{path}"
            );
        }
    }

    #[tokio::test]
    async fn current_assets_are_served_as_javascript() {
        let fixture = Fixture::new();
        let response = fixture.request(Method::GET, "/assets/app-current.js").await;
        assert_eq!(response.status(), StatusCode::OK);
        assert!(
            response.headers()[axum::http::header::CONTENT_TYPE]
                .to_str()
                .unwrap()
                .contains("javascript")
        );
        assert_eq!(to_bytes(response.into_body(), 1024).await.unwrap(), BUNDLE);
    }

    #[tokio::test]
    async fn unknown_api_routes_are_json_with_or_without_the_ui() {
        let fixture = Fixture::new();
        for with_ui in [true, false] {
            let app = fixture.app(with_ui);
            for path in [
                "/api",
                "/api/",
                "/api/v1",
                "/api/v1/",
                "/api/v1/missing",
                "/api/v1/accounts/abc/sieve",
                "/api/v2/missing",
            ] {
                for method in [Method::GET, Method::POST, Method::HEAD] {
                    let response = app
                        .clone()
                        .oneshot(
                            Request::builder()
                                .header(HOST, "localhost:8080")
                                .header(ORIGIN, "http://localhost:8080")
                                .method(method.clone())
                                .uri(path)
                                .body(Body::empty())
                                .unwrap(),
                        )
                        .await
                        .unwrap();
                    assert_eq!(response.status(), StatusCode::NOT_FOUND, "{method} {path}");
                    assert_eq!(
                        response.headers()[axum::http::header::CONTENT_TYPE],
                        "application/json"
                    );
                    let body = to_bytes(response.into_body(), 1024).await.unwrap();
                    if method == Method::HEAD {
                        assert!(body.is_empty());
                    } else {
                        let error: serde_json::Value = serde_json::from_slice(&body).unwrap();
                        assert_eq!(
                            error,
                            serde_json::json!({
                                "code": "not_found", "message": "API route not found"
                            })
                        );
                    }
                }
            }
        }
    }

    #[tokio::test]
    async fn the_api_namespace_preserves_known_routes_and_similarly_named_ui_routes() {
        let fixture = Fixture::new();
        let app = fixture.app(true);
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .header(HOST, "localhost:8080")
                    .header(ORIGIN, "http://localhost:8080")
                    .uri("/api/v1/auth/config")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()[axum::http::header::CONTENT_TYPE],
            "application/json"
        );
        for path in ["/apiary", "/apiculture", "/api-v1", "/queue"] {
            let response = app
                .clone()
                .oneshot(
                    Request::builder()
                        .header(HOST, "localhost:8080")
                        .header(ORIGIN, "http://localhost:8080")
                        .uri(path)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK, "{path}");
            assert_eq!(response.headers()[CACHE_CONTROL], "no-cache", "{path}");
            assert_eq!(
                to_bytes(response.into_body(), 1024).await.unwrap(),
                INDEX,
                "{path}"
            );
        }
    }

    #[tokio::test]
    async fn admin_can_only_be_reached_at_the_configured_mount() {
        let fixture = Fixture::new();
        let app = fixture.mounted_app(true, "/admin");
        let request = |path: &str, host: &str, origin: Option<&str>, method: Method| {
            let mut request = Request::builder()
                .header(HOST, host)
                .uri(path)
                .method(method);
            if let Some(origin) = origin {
                request = request.header(ORIGIN, origin);
            }
            app.clone().oneshot(request.body(Body::empty()).unwrap())
        };
        let host = "localhost:8080";
        for path in [
            "/",
            "/api/v1/auth/config",
            "/assets/app-current.js",
            "/admin-extra/",
        ] {
            let response = request(path, host, None, Method::GET).await.unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
        }
        let entry = request("/admin?one=1", host, None, Method::GET)
            .await
            .unwrap();
        assert_eq!(entry.status(), StatusCode::PERMANENT_REDIRECT);
        assert_eq!(
            entry.headers()[axum::http::header::LOCATION],
            "/admin/?one=1"
        );
        let page = request("/admin/mailboxes/example", host, None, Method::GET)
            .await
            .unwrap();
        assert_eq!(page.status(), StatusCode::OK);
        let html = to_bytes(page.into_body(), 1024).await.unwrap();
        assert!(
            std::str::from_utf8(&html)
                .unwrap()
                .contains(r#"<base data-starmin href="/admin/">"#)
        );

        for (path, status) in [
            ("/admin/assets/app-current.js", StatusCode::OK),
            ("/admin/assets/missing.js", StatusCode::NOT_FOUND),
            ("/admin/api/v1/auth/config", StatusCode::OK),
            ("/admin/api/v1/nonexistent", StatusCode::NOT_FOUND),
            ("/admin/api/v1/docs/", StatusCode::OK),
        ] {
            assert_eq!(
                request(path, host, None, Method::GET)
                    .await
                    .unwrap()
                    .status(),
                status,
                "{path}"
            );
        }
        let docs = request("/admin/api/v1/docs", host, None, Method::GET)
            .await
            .unwrap();
        assert_eq!(
            docs.headers()[axum::http::header::LOCATION],
            "/admin/api/v1/docs/"
        );
        let spec = request("/admin/api/v1/openapi.json", host, None, Method::GET)
            .await
            .unwrap();
        let spec: serde_json::Value =
            serde_json::from_slice(&to_bytes(spec.into_body(), 1024 * 1024).await.unwrap())
                .unwrap();
        assert_eq!(spec["servers"][0]["url"], "/admin");
        for (host, origin) in [
            ("account.example.org", None),
            (host, Some("https://account.example.org")),
        ] {
            let response = request("/admin/api/v1/auth/config", host, origin, Method::GET)
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::FORBIDDEN);
        }
        let mutation = request("/admin/api/v1/auth/logout", host, None, Method::POST)
            .await
            .unwrap();
        assert_eq!(mutation.status(), StatusCode::FORBIDDEN);
        let user = user_fixture(&fixture.0);
        let response = user
            .oneshot(
                Request::builder()
                    .header(HOST, "localhost:8081")
                    .uri("/admin/")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    fn user_fixture(dir: &Path) -> Router {
        user_fixture_on(dir, "http://localhost:8081", "/")
    }

    fn user_fixture_on(dir: &Path, origin: &str, base: &str) -> Router {
        let settings: Settings = config::Config::builder()
            .add_source(config::File::from_str(
                include_str!("../config/default.toml"),
                config::FileFormat::Toml,
            ))
            .build()
            .unwrap()
            .try_deserialize()
            .unwrap();
        let mut server = settings.server.user;
        server.static_dir = Some(dir.to_owned());
        server.public_origin = origin.parse().unwrap();
        let state = UserState::new(
            UserSettings {
                server,
                base_path: BasePath::try_from(base.to_owned()).unwrap(),
                upstream: settings.user.upstream,
                auth: None,
                rules: settings.rules,
            },
            PgPoolOptions::new().connect_lazy_with(PgConnectOptions::new()),
        )
        .unwrap();
        user_router(Arc::new(state))
    }

    #[tokio::test]
    async fn webmail_mount_covers_the_spa_assets_api_and_callback_only() {
        let fixture = Fixture::new();
        let app = user_fixture_on(&fixture.0, "http://localhost:8081", "/apps/inbox");
        let get = |path: &str| {
            app.clone().oneshot(
                Request::builder()
                    .header(HOST, "localhost:8081")
                    .extension(axum::extract::ConnectInfo(std::net::SocketAddr::from((
                        [127, 0, 0, 1],
                        1234,
                    ))))
                    .uri(path)
                    .body(Body::empty())
                    .unwrap(),
            )
        };
        let entry = get("/apps/inbox?view=mail").await.unwrap();
        assert_eq!(entry.status(), StatusCode::PERMANENT_REDIRECT);
        assert_eq!(
            entry.headers()[axum::http::header::LOCATION],
            "/apps/inbox/?view=mail"
        );
        for path in [
            "/apps/inbox/",
            "/apps/inbox/sign-in",
            "/apps/inbox/contacts",
        ] {
            let response = get(path).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK, "{path}");
            let html = to_bytes(response.into_body(), 1024).await.unwrap();
            assert_eq!(html, INDEX.replace("href=\"/\"", "href=\"/apps/inbox/\""));
        }
        for (path, status) in [
            ("/apps/inbox/assets/app-current.js", StatusCode::OK),
            ("/apps/inbox/favicon.svg", StatusCode::OK),
            ("/apps/inbox/api/v1/auth/config", StatusCode::OK),
            ("/apps/inbox/api/v1/auth/me", StatusCode::UNAUTHORIZED),
            ("/apps/inbox/api/v1/accounts", StatusCode::NOT_FOUND),
            ("/apps/inbox/assets/missing.js", StatusCode::NOT_FOUND),
            ("/apps/inbox/login", StatusCode::NOT_FOUND),
            ("/apps/inbox/queue", StatusCode::NOT_FOUND),
            ("/apps/inbox-extra/", StatusCode::NOT_FOUND),
            ("/", StatusCode::NOT_FOUND),
            ("/assets/app-current.js", StatusCode::NOT_FOUND),
            ("/api/v1/auth/config", StatusCode::NOT_FOUND),
            ("/sign-in", StatusCode::NOT_FOUND),
        ] {
            assert_eq!(get(path).await.unwrap().status(), status, "{path}");
        }
        let callback = get("/apps/inbox/api/v1/auth/sso/callback?error=denied")
            .await
            .unwrap();
        assert_eq!(callback.status(), StatusCode::SEE_OTHER);
        assert_eq!(
            callback.headers()[axum::http::header::LOCATION],
            "/apps/inbox/sign-in?error=auth.required"
        );
    }

    #[tokio::test]
    async fn a_shared_origin_still_uses_separate_routers_and_cookie_names() {
        use axum::http::header::COOKIE;

        const ORIGIN_URL: &str = "https://mail.example.com";
        let admin_root = Fixture::new();
        let personal_root = Fixture::new();
        let personal_html = format!("{INDEX}Personal webmail");
        std::fs::write(personal_root.0.join("index.html"), &personal_html).unwrap();
        let admin = admin_root.mounted_app_on(true, "/starmin", ORIGIN_URL);
        let personal = user_fixture_on(&personal_root.0, ORIGIN_URL, "/");

        for (router, path, cookie, status) in [
            (&admin, "/", "", StatusCode::NOT_FOUND),
            (&admin, "/starmin/", "", StatusCode::OK),
            (
                &admin,
                "/starmin/api/v1/auth/me",
                "__Host-starmin_mail_session=personal",
                StatusCode::UNAUTHORIZED,
            ),
            (&personal, "/", "", StatusCode::OK),
            (&personal, "/starmin/", "", StatusCode::NOT_FOUND),
            (
                &personal,
                "/api/v1/admin/domains",
                "__Host-starmin_session=operator",
                StatusCode::NOT_FOUND,
            ),
            (
                &personal,
                "/api/v1/auth/me",
                "__Host-starmin_session=operator",
                StatusCode::UNAUTHORIZED,
            ),
            (&personal, "/login", "", StatusCode::NOT_FOUND),
            (&personal, "/jmap/session", "", StatusCode::NOT_FOUND),
        ] {
            let response = router
                .clone()
                .oneshot(
                    Request::builder()
                        .header(HOST, "mail.example.com")
                        .header(ORIGIN, ORIGIN_URL)
                        .header(COOKIE, cookie)
                        .uri(path)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), status, "{path}");
            assert_eq!(
                response.headers()[CONTENT_SECURITY_POLICY],
                "frame-ancestors 'none'"
            );
            assert_eq!(response.headers()[X_CONTENT_TYPE_OPTIONS], "nosniff");
            if status == StatusCode::OK {
                let body = to_bytes(response.into_body(), 1024).await.unwrap();
                if path == "/" {
                    assert_eq!(body, personal_html);
                } else {
                    assert!(
                        std::str::from_utf8(&body)
                            .unwrap()
                            .contains(r#"href="/starmin/""#)
                    );
                }
            }
        }
    }

    #[tokio::test]
    async fn personal_port_denies_every_administrative_section() {
        let fixture = Fixture::new();
        let app = user_fixture(&fixture.0);
        // Enumerate the owning admin schema rather than maintain a second path inventory.
        let document = serde_json::to_value(routes::openapi()).unwrap();
        for path in document["paths"].as_object().unwrap().keys() {
            if path == "/api/v1/health" || path.starts_with("/api/v1/auth/") {
                continue;
            }
            // The public brand document is deliberately shared with the personal listener as a
            // read-only route; its own test covers the reads. Every other administrative section
            // must not exist there, and the shared route must refuse every mutating method.
            if path == "/api/v1/branding" || path == "/api/v1/branding/favicon" {
                continue;
            }
            let path = path
                .replace("{id}", "foreign")
                .replace("{message_id}", "foreign")
                .replace("{blob_id}", "foreign")
                .replace("{kind}", "spam");
            for method in [
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::PATCH,
                Method::DELETE,
            ] {
                let response = app
                    .clone()
                    .oneshot(
                        Request::builder()
                            .method(method)
                            .uri(&path)
                            .header(HOST, "localhost:8081")
                            .header(ORIGIN, "http://localhost:8081")
                            .header(
                                axum::http::header::COOKIE,
                                "__Host-starmin_session=transplanted",
                            )
                            .body(Body::empty())
                            .unwrap(),
                    )
                    .await
                    .unwrap();
                assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
            }
        }
        for path in ["/api/v1/branding", "/api/v1/branding/favicon"] {
            for method in [Method::POST, Method::PUT, Method::PATCH, Method::DELETE] {
                let response = app
                    .clone()
                    .oneshot(
                        Request::builder()
                            .method(method.clone())
                            .uri(path)
                            .header(HOST, "localhost:8081")
                            .header(ORIGIN, "http://localhost:8081")
                            .body(Body::empty())
                            .unwrap(),
                    )
                    .await
                    .unwrap();
                assert_eq!(
                    response.status(),
                    StatusCode::METHOD_NOT_ALLOWED,
                    "{method} {path}"
                );
            }
        }
    }

    #[tokio::test]
    async fn only_admin_delegation_may_omit_the_browser_origin() {
        let fixture = Fixture::new();
        let admin = fixture.app(false);
        for path in ["/api/v1/mcp", "/api/v1/accounts", "/api/v1/auth/logout"] {
            let response = admin
                .clone()
                .oneshot(
                    Request::builder()
                        .method(Method::POST)
                        .uri(path)
                        .header(HOST, "localhost:8080")
                        .header(axum::http::header::AUTHORIZATION, "Bearer malformed")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            // The actual credential verifier (or browser-only rejection) must run;
            // a header is never itself sufficient to authenticate an operation.
            assert_eq!(response.status(), StatusCode::UNAUTHORIZED, "{path}");
        }
        let response = admin
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/v1/auth/logout")
                    .header(HOST, "localhost:8080")
                    .header(
                        axum::http::header::COOKIE,
                        "__Host-starmin_session=transplanted",
                    )
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        let response = user_fixture(&fixture.0)
            .oneshot(
                Request::builder()
                    .method(Method::PUT)
                    .uri("/api/v1/preferences")
                    .header(HOST, "localhost:8081")
                    .header(axum::http::header::AUTHORIZATION, "Bearer malformed")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn delegated_requests_cannot_bypass_origin_or_host_validation() {
        let fixture = Fixture::new();
        let app = fixture.app(false);
        for (host, origins) in [
            ("localhost:8081", vec![]),
            ("localhost:8080", vec!["https://foreign.example.com"]),
            (
                "localhost:8080",
                vec!["http://localhost:8080", "https://foreign.example.com"],
            ),
        ] {
            let mut request = Request::builder()
                .method(Method::POST)
                .uri("/api/v1/mcp")
                .header(HOST, host)
                .header(axum::http::header::AUTHORIZATION, "Bearer malformed");
            for origin in origins {
                request = request.header(ORIGIN, origin);
            }
            let response = app
                .clone()
                .oneshot(request.body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::FORBIDDEN);
        }
    }

    #[tokio::test]
    async fn user_spa_has_no_admin_or_native_oauth_fallback() {
        let fixture = Fixture::new();
        let app = user_fixture(&fixture.0);
        for path in [
            "/mailboxes",
            "/queue",
            "/access",
            "/tokens",
            "/api/v1/openapi.json",
            "/api/v1/docs",
            "/api/v1/docs/",
            "/api/v1/docs/swagger-ui.css",
            "/audit",
            "/branding",
            "/spam",
            "/login",
            "/auth/token",
            "/.well-known/openid-configuration",
            "/jmap/",
            "/dav/",
            "/account/",
            "/assets/admin-missing.js",
            "/robots.txt",
        ] {
            let response = app
                .clone()
                .oneshot(
                    Request::builder()
                        .uri(path)
                        .header(HOST, "localhost:8081")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
            assert_ne!(
                to_bytes(response.into_body(), 1024).await.unwrap(),
                INDEX,
                "{path}"
            );
        }
        for path in [
            "/",
            "/sign-in",
            "/mail",
            "/contacts",
            "/calendar",
            "/favicon.svg",
        ] {
            let response = app
                .clone()
                .oneshot(
                    Request::builder()
                        .uri(path)
                        .header(HOST, "localhost:8081")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK, "{path}");
        }
    }

    #[tokio::test]
    async fn personal_origin_and_transplanted_cookie_fail_closed() {
        let fixture = Fixture::new();
        let app = user_fixture(&fixture.0);
        for (host, origin) in [
            ("localhost:8080", "http://localhost:8081"),
            ("localhost:8081", "http://localhost:8080"),
            ("other.example.com", "http://localhost:8081"),
        ] {
            let response = app
                .clone()
                .oneshot(
                    Request::builder()
                        .uri("/api/v1/auth/config")
                        .header(HOST, host)
                        .header(ORIGIN, origin)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::FORBIDDEN);
        }
        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/v1/auth/me")
                    .header(HOST, "localhost:8081")
                    .header(
                        axum::http::header::COOKIE,
                        "__Host-starmin_session=transplanted",
                    )
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }

    #[derive(Clone)]
    struct Buffer(Arc<std::sync::Mutex<Vec<u8>>>);

    impl std::io::Write for Buffer {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    fn captured_subscriber() -> (
        Box<dyn tracing::Subscriber + Send + Sync>,
        Arc<std::sync::Mutex<Vec<u8>>>,
    ) {
        let buffer = Arc::new(std::sync::Mutex::new(Vec::new()));
        let writer = {
            let buffer = Arc::clone(&buffer);
            move || Buffer(Arc::clone(&buffer))
        };
        let subscriber = tracing_subscriber::fmt()
            .json()
            .with_max_level(tracing::Level::TRACE)
            .with_writer(writer)
            .finish();
        (Box::new(subscriber), buffer)
    }

    fn captured_events(buffer: &Arc<std::sync::Mutex<Vec<u8>>>) -> Vec<serde_json::Value> {
        String::from_utf8(buffer.lock().unwrap().clone())
            .unwrap()
            .lines()
            .filter(|line| !line.is_empty())
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    }

    fn trace_fixture() -> Router {
        Router::new()
            .route("/health", get(|| async { StatusCode::OK }))
            .route(
                "/health-failure",
                get(|| async { StatusCode::SERVICE_UNAVAILABLE }),
            )
            .route("/ok", get(|| async { StatusCode::OK }))
            .route("/client-error", get(|| async { StatusCode::BAD_REQUEST }))
            .route(
                "/unexpected",
                get(|| async { StatusCode::INTERNAL_SERVER_ERROR }),
            )
            .route(
                "/typed",
                get(|| async {
                    let mut response = StatusCode::BAD_GATEWAY.into_response();
                    response.extensions_mut().insert(ServerFailure::Upstream);
                    response
                }),
            )
            .route(
                "/app-error/{id}",
                get(|| async { AppError::internal("fixture failure") }),
            )
            .layer(trace_layer("fixture"))
    }

    async fn send(app: &Router, path: &str) -> Response {
        app.clone()
            .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
            .await
            .unwrap()
    }

    fn event_with_route<'a>(
        events: &'a [serde_json::Value],
        message: &str,
        route: &str,
    ) -> &'a serde_json::Value {
        events
            .iter()
            .find(|event| {
                event["fields"]["message"] == message && event["spans"][0]["http.route"] == route
            })
            .unwrap_or_else(|| panic!("missing {message} for {route}: {events:?}"))
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn asset_io_failure_has_one_sanitized_completion_on_both_surfaces() {
        assert_eq!(
            static_error_status(&std::io::Error::from(std::io::ErrorKind::PermissionDenied)),
            StatusCode::NOT_FOUND
        );
        let fixture = Fixture::new();
        std::os::unix::fs::symlink("loop", fixture.0.join("assets/loop")).unwrap();
        for (app, host) in [
            (fixture.app(true), "localhost:8080"),
            (user_fixture(&fixture.0), "localhost:8081"),
        ] {
            let (subscriber, buffer) = captured_subscriber();
            let guard = tracing::subscriber::set_default(subscriber);
            let response = app
                .clone()
                .oneshot(
                    Request::builder()
                        .header(HOST, host)
                        .uri("/assets/missing.js")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND);
            buffer.lock().unwrap().clear();
            let response = app
                .oneshot(
                    Request::builder()
                        .header(HOST, host)
                        .uri("/assets/loop")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
            assert!(
                to_bytes(response.into_body(), 1024)
                    .await
                    .unwrap()
                    .is_empty()
            );
            drop(guard);
            let events = captured_events(&buffer);
            assert_eq!(
                events
                    .iter()
                    .filter(|event| event["level"] == "ERROR")
                    .count(),
                1,
                "{events:?}"
            );
            assert!(
                events
                    .iter()
                    .any(|event| event["fields"]["message"] == "unexpected server error response")
            );
            let output = String::from_utf8(buffer.lock().unwrap().clone()).unwrap();
            assert!(!output.contains("Too many levels"));
            assert!(!output.contains("/assets/loop"));
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn single_file_io_failure_has_one_sanitized_completion() {
        for (filename, path, user, cache) in [
            ("index.html", "/mail", true, Some("no-cache")),
            ("favicon.svg", "/favicon.svg", true, None),
            ("favicon.svg", "/favicon.svg", false, None),
        ] {
            let fixture = Fixture::new();
            let (app, host) = if user {
                (user_fixture(&fixture.0), "localhost:8081")
            } else {
                (fixture.app(true), "localhost:8080")
            };
            let request = || {
                Request::builder()
                    .header(HOST, host)
                    .uri(path)
                    .body(Body::empty())
                    .unwrap()
            };
            let response = app.clone().oneshot(request()).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(
                response
                    .headers()
                    .get(CACHE_CONTROL)
                    .and_then(|v| v.to_str().ok()),
                cache
            );
            let body = to_bytes(response.into_body(), 1024).await.unwrap();
            assert_eq!(
                body.as_ref(),
                if filename == "index.html" {
                    INDEX.as_bytes()
                } else {
                    FAVICON.as_bytes()
                }
            );
            std::fs::remove_file(fixture.0.join(filename)).unwrap();
            assert_eq!(
                app.clone().oneshot(request()).await.unwrap().status(),
                StatusCode::NOT_FOUND
            );
            std::os::unix::fs::symlink(filename, fixture.0.join(filename)).unwrap();
            let (subscriber, buffer) = captured_subscriber();
            let guard = tracing::subscriber::set_default(subscriber);
            let response = app
                .oneshot(
                    Request::builder()
                        .header(HOST, host)
                        .uri(path)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
            assert!(response.extensions().get::<ServerFailure>().is_none());
            assert_eq!(
                response
                    .headers()
                    .get(CACHE_CONTROL)
                    .and_then(|v| v.to_str().ok()),
                cache
            );
            assert!(
                to_bytes(response.into_body(), 1024)
                    .await
                    .unwrap()
                    .is_empty()
            );
            drop(guard);
            let events = captured_events(&buffer);
            assert_eq!(
                events
                    .iter()
                    .filter(|event| event["level"] == "ERROR")
                    .count(),
                1,
                "{events:?}"
            );
            assert!(
                events
                    .iter()
                    .any(|event| event["fields"]["message"] == "unexpected server error response")
            );
            let output = String::from_utf8(buffer.lock().unwrap().clone()).unwrap();
            assert!(!output.contains("Too many levels"));
            assert!(!output.contains(&fixture.0.to_string_lossy().to_string()));
        }
    }

    #[tokio::test]
    async fn failed_audit_fails_closed_with_one_sanitized_completion() {
        struct Actor;
        impl crate::audit::AuditActor for Actor {
            fn login(&self) -> &str {
                "fixture"
            }
            fn name(&self) -> &str {
                "fixture"
            }
            fn ip(&self) -> Option<&str> {
                None
            }
            fn api_token_id(&self) -> Option<i64> {
                None
            }
        }
        let db = PgPoolOptions::new()
            .acquire_timeout(std::time::Duration::from_millis(50))
            .connect_lazy_with(PgConnectOptions::new().host("127.0.0.1").port(0));
        let app = Router::new()
            .route(
                "/",
                get(move || {
                    let db = db.clone();
                    async move {
                        crate::audit::run(
                            &db,
                            &Actor,
                            "fixture",
                            "private-mailbox",
                            serde_json::json!({}),
                            async { Ok(()) },
                        )
                        .await
                        .map(|()| StatusCode::OK)
                    }
                }),
            )
            .layer(trace_layer("fixture"));
        let (subscriber, buffer) = captured_subscriber();
        let guard = tracing::subscriber::set_default(subscriber);
        let response = send(&app, "/").await;
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
        let body = to_bytes(response.into_body(), 1024).await.unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&body).unwrap()["code"],
            "internal"
        );
        drop(guard);
        let events = captured_events(&buffer);
        assert_eq!(
            events
                .iter()
                .filter(|event| event["level"] == "ERROR")
                .count(),
            1,
            "{events:?}"
        );
        assert_eq!(
            events
                .iter()
                .find(|event| event["level"] == "ERROR")
                .unwrap()["fields"]["failure"],
            "internal"
        );
        assert!(
            !String::from_utf8(buffer.lock().unwrap().clone())
                .unwrap()
                .contains("private-mailbox")
        );
    }

    #[tokio::test]
    async fn degraded_probe_logs_one_safe_dependency_and_ready_probe_is_debug() {
        let app = Router::new()
            .route(
                "/ready",
                get(|| async {
                    (
                        axum::extract::Extension(routes::ProbeResult {
                            database: true,
                            stalwart: Some(true),
                        }),
                        StatusCode::OK,
                    )
                }),
            )
            .route(
                "/database",
                get(|| async {
                    (
                        axum::extract::Extension(routes::ProbeResult {
                            database: false,
                            stalwart: None,
                        }),
                        StatusCode::OK,
                    )
                }),
            )
            .route(
                "/stalwart",
                get(|| async {
                    (
                        axum::extract::Extension(routes::ProbeResult {
                            database: true,
                            stalwart: Some(false),
                        }),
                        StatusCode::OK,
                    )
                }),
            )
            .route(
                "/both",
                get(|| async {
                    (
                        axum::extract::Extension(routes::ProbeResult {
                            database: false,
                            stalwart: Some(false),
                        }),
                        StatusCode::OK,
                    )
                }),
            )
            .layer(trace_layer("fixture"));
        let (subscriber, buffer) = captured_subscriber();
        let guard = tracing::subscriber::set_default(subscriber);
        for path in ["/ready", "/database", "/stalwart", "/both"] {
            assert_eq!(send(&app, path).await.status(), StatusCode::OK);
        }
        drop(guard);
        let events = captured_events(&buffer);
        let ready = event_with_route(&events, "finished processing request", "/ready");
        assert_eq!(ready["level"], "DEBUG");
        for (route, dependency) in [
            ("/database", "database"),
            ("/stalwart", "stalwart"),
            ("/both", "database_and_stalwart"),
        ] {
            let event = event_with_route(&events, "probe not ready", route);
            assert_eq!(event["level"], "WARN");
            assert_eq!(event["fields"]["dependency"], dependency);
            assert_eq!(
                events
                    .iter()
                    .filter(|event| event["spans"][0]["http.route"] == route)
                    .count(),
                1
            );
        }
    }

    #[tokio::test]
    async fn routine_probe_and_success_logs_stay_below_info() {
        let (subscriber, buffer) = captured_subscriber();
        let app = trace_fixture();
        let guard = tracing::subscriber::set_default(subscriber);
        for path in ["/health", "/ok"] {
            assert_eq!(send(&app, path).await.status(), StatusCode::OK, "{path}");
        }
        drop(guard);

        let events = captured_events(&buffer);
        assert!(
            events.iter().all(|event| event["level"] != "INFO"),
            "routine successes must not reach INFO: {events:?}"
        );
        let probe = event_with_route(&events, "finished processing request", "/health");
        assert_eq!(probe["level"], "DEBUG");
        assert_eq!(probe["fields"]["outcome"], "success");
        assert_eq!(probe["fields"]["status"], 200);
        assert_eq!(probe["spans"][0]["name"], "request");
        let ordinary = event_with_route(&events, "finished processing request", "/ok");
        assert_eq!(ordinary["level"], "DEBUG");
    }

    #[tokio::test]
    async fn unexpected_server_errors_differ_from_typed_failures_and_http_outcomes() {
        let (subscriber, buffer) = captured_subscriber();
        let app = trace_fixture();
        let guard = tracing::subscriber::set_default(subscriber);
        for path in ["/health-failure", "/unexpected", "/typed", "/client-error"] {
            let _ = send(&app, path).await;
        }
        drop(guard);

        let events = captured_events(&buffer);
        let health_failure = event_with_route(
            &events,
            "unexpected server error response",
            "/health-failure",
        );
        assert_eq!(health_failure["level"], "ERROR");
        assert_eq!(health_failure["fields"]["outcome"], "server_error");
        assert!(health_failure["fields"].get("failure").is_none());

        let unexpected =
            event_with_route(&events, "unexpected server error response", "/unexpected");
        assert_eq!(unexpected["level"], "ERROR");
        assert_eq!(unexpected["fields"]["outcome"], "server_error");

        let typed = event_with_route(&events, "server failure response", "/typed");
        assert_eq!(typed["level"], "ERROR");
        assert_eq!(typed["fields"]["outcome"], "server_error");
        assert_eq!(typed["fields"]["failure"], "stalwart.unavailable");

        for route in ["/health-failure", "/unexpected", "/typed"] {
            assert_eq!(
                events
                    .iter()
                    .filter(|event| event["spans"][0]["http.route"] == route)
                    .count(),
                1
            );
        }

        let client = event_with_route(&events, "finished processing request", "/client-error");
        assert_eq!(client["level"], "INFO");
        assert_eq!(client["fields"]["outcome"], "client_error");
    }

    #[test]
    fn transport_failure_logs_no_raw_error_or_duplicate_status() {
        let (subscriber, buffer) = captured_subscriber();
        let guard = tracing::subscriber::set_default(subscriber);
        let span = tracing::info_span!("request");
        record_transport_failure(
            ServerErrorsFailureClass::StatusCode(StatusCode::INTERNAL_SERVER_ERROR),
            std::time::Duration::ZERO,
            &span,
        );
        record_transport_failure(
            ServerErrorsFailureClass::Error("private transport detail".into()),
            std::time::Duration::ZERO,
            &span,
        );
        drop(guard);
        let events = captured_events(&buffer);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["fields"]["outcome"], "transport_error");
        assert!(
            !String::from_utf8(buffer.lock().unwrap().clone())
                .unwrap()
                .contains("private transport detail")
        );
    }

    #[tokio::test]
    async fn structured_request_log_records_the_active_trace_id() {
        use opentelemetry::trace::TracerProvider as _;
        use tracing_subscriber::Layer as _;
        use tracing_subscriber::layer::SubscriberExt as _;

        let buffer = Arc::new(std::sync::Mutex::new(Vec::new()));
        let writer = {
            let buffer = Arc::clone(&buffer);
            move || Buffer(Arc::clone(&buffer))
        };
        let provider = opentelemetry_sdk::trace::SdkTracerProvider::builder().build();
        let fmt_layer = tracing_subscriber::fmt::layer()
            .json()
            .with_writer(writer)
            .with_filter(tracing_subscriber::filter::LevelFilter::TRACE);
        let subscriber = tracing_subscriber::registry()
            .with(fmt_layer)
            .with(tracing_opentelemetry::layer().with_tracer(provider.tracer("starmin-test")));
        let guard = tracing::subscriber::set_default(subscriber);
        assert_eq!(
            send(&trace_fixture(), "/health").await.status(),
            StatusCode::OK
        );
        let _ = send(&trace_fixture(), "/unexpected").await;
        let response = send(&trace_fixture(), "/app-error/private-value?secret=hidden").await;
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
        let body = to_bytes(response.into_body(), 1024).await.unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&body).unwrap(),
            serde_json::json!({"code":"internal", "message":"internal error"})
        );
        drop(guard);

        let events = captured_events(&buffer);
        let probe = event_with_route(&events, "finished processing request", "/health");
        let trace_id = probe["spans"][0]["trace_id"]
            .as_str()
            .expect("the request span must carry a trace id");
        assert_eq!(trace_id.len(), 32);
        assert_ne!(trace_id, "00000000000000000000000000000000");

        let error = event_with_route(&events, "unexpected server error response", "/unexpected");
        let error_trace_id = error["spans"][0]["trace_id"]
            .as_str()
            .expect("an error log must carry its active trace id");
        assert_eq!(error_trace_id.len(), 32);
        assert_ne!(error_trace_id, trace_id);

        let app_error = event_with_route(&events, "server failure response", "/app-error/{id}");
        assert_eq!(
            app_error["spans"][0]["trace_id"].as_str().unwrap().len(),
            32
        );
        assert_eq!(app_error["fields"]["failure"], "internal");
        assert_eq!(
            events
                .iter()
                .filter(|event| event["spans"][0]["http.route"] == "/app-error/{id}")
                .count(),
            1
        );
        let output = String::from_utf8(buffer.lock().unwrap().clone()).unwrap();
        assert!(!output.contains("fixture failure"));
        assert!(!output.contains("private-value"));
        assert!(!output.contains("hidden"));
    }
}
