//! Opt-in issue reporting for typed HTTP server failures, not a log or trace exporter.

use std::fs::File;
use std::io::Read as _;
use std::net::SocketAddr;
use std::num::NonZeroU64;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::extract::{Request, State};
use axum::middleware::{self, Next};
use axum::response::Response;
use hickory_resolver::{TokioResolver, config::LookupIpStrategy};
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::header::{CONTENT_TYPE, HeaderValue};
use tokio::sync::mpsc;
use tokio::time::Instant;
use url::{Host, Origin, Url};

use crate::config::ErrorReportingSettings;
use crate::error::ServerFailure;

const QUEUE_CAPACITY: usize = 8;
const SEND_INTERVAL: Duration = Duration::from_secs(5);
const SEND_TIMEOUT: Duration = Duration::from_secs(2);
const MAX_DSN_BYTES: u64 = 2048;
const MAX_ENVELOPE_BYTES: usize = 512;

#[derive(Clone)]
pub(crate) struct Reporter(mpsc::Sender<Report>);

struct Report {
    failure: ServerFailure,
    trace: Option<opentelemetry::trace::SpanContext>,
}

impl Reporter {
    pub(crate) fn start(settings: &ErrorReportingSettings) -> Option<Self> {
        let path = settings.dsn_file.as_deref()?;
        let mesh_origin = if let Some(value) = settings.mesh_origin.as_deref() {
            let Some(origin) = parse_mesh_origin(value) else {
                tracing::warn!("error reporting disabled: invalid error_reporting.mesh_origin");
                return None;
            };
            Some(origin)
        } else {
            None
        };
        if let Some(transport) = Transport::from_file(path, mesh_origin.as_ref()) {
            let (sender, receiver) = mpsc::channel(QUEUE_CAPACITY);
            tokio::spawn(transport.run(receiver));
            Some(Self(sender))
        } else {
            tracing::warn!(
                "error reporting disabled: could not initialize error_reporting.dsn_file"
            );
            None
        }
    }
}

pub(crate) fn layer(router: Router, reporter: Option<&Reporter>) -> Router {
    match reporter {
        Some(reporter) => router.layer(middleware::from_fn_with_state(reporter.clone(), report)),
        None => router,
    }
}

async fn report(State(reporter): State<Reporter>, request: Request, next: Next) -> Response {
    let response = next.run(request).await;
    if response.status().is_server_error()
        && let Some(failure) = response.extensions().get::<ServerFailure>()
    {
        let trace = response
            .extensions()
            .get::<opentelemetry::trace::SpanContext>()
            .filter(|trace| trace.is_valid())
            .cloned();
        let _ = reporter.0.try_send(Report {
            failure: *failure,
            trace,
        });
    }
    response
}

struct Transport {
    http: reqwest::Client,
    destination: Url,
    auth: HeaderValue,
}

impl Transport {
    fn from_file(path: &Path, mesh_origin: Option<&Origin>) -> Option<Self> {
        if !path.metadata().ok()?.is_file() {
            return None;
        }
        let mut dsn = String::new();
        File::open(path)
            .ok()?
            .take(MAX_DSN_BYTES + 1)
            .read_to_string(&mut dsn)
            .ok()?;
        if u64::try_from(dsn.len()).ok()? > MAX_DSN_BYTES {
            return None;
        }
        Self::from_dsn(dsn.trim_end_matches(['\r', '\n']), mesh_origin)
    }

    fn from_dsn(dsn: &str, mesh_origin: Option<&Origin>) -> Option<Self> {
        let (destination, auth) = envelope_destination(dsn, mesh_origin)?;
        let mut dns = TokioResolver::builder_tokio().ok()?;
        let options = dns.options_mut();
        options.ip_strategy = LookupIpStrategy::Ipv4AndIpv6;
        options.timeout = SEND_TIMEOUT;
        options.attempts = 1;
        let http = reqwest::Client::builder()
            .dns_resolver(Arc::new(AsyncDns(Arc::new(dns.build().ok()?))))
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .connection_verbose(false)
            .timeout(SEND_TIMEOUT)
            .build()
            .ok()?;
        Some(Self {
            http,
            destination,
            auth,
        })
    }

    async fn run(self, mut receiver: mpsc::Receiver<Report>) {
        let mut next_send = Instant::now();
        while let Some(report) = receiver.recv().await {
            tokio::time::sleep_until(next_send).await;
            next_send = Instant::now() + SEND_INTERVAL;
            self.send(report).await;
        }
    }

    async fn send(&self, report: Report) {
        let body = envelope(report);
        if body.len() <= MAX_ENVELOPE_BYTES {
            // Only the worker awaits delivery. Dropping the response avoids reading receiver data.
            let _ = self
                .http
                .post(self.destination.clone())
                .header(CONTENT_TYPE, "application/x-sentry-envelope")
                .header("x-sentry-auth", self.auth.clone())
                .body(body)
                .send()
                .await;
        }
    }
}

fn envelope(report: Report) -> String {
    let event_id = sqlx::types::uuid::Builder::from_random_bytes(rand::random())
        .into_uuid()
        .simple()
        .to_string();
    let code = report.failure.code();
    let header = serde_json::json!({ "event_id": event_id });
    let mut event = serde_json::json!({
        "event_id": event_id,
        "timestamp": chrono::Utc::now().timestamp(),
        "platform": "rust",
        "level": "error",
        "logentry": { "formatted": code },
        "fingerprint": [code],
    });
    if let Some(trace) = report
        .trace
        .filter(opentelemetry::trace::SpanContext::is_valid)
    {
        event["contexts"] = serde_json::json!({"trace": {
            "trace_id": trace.trace_id().to_string(),
            "span_id": trace.span_id().to_string(),
        }});
    }
    let event = event.to_string();
    let item = serde_json::json!({ "type": "event", "length": event.len() });
    let body = format!("{header}\n{item}\n{event}\n");
    body
}

fn parse_mesh_origin(value: &str) -> Option<Origin> {
    let url = Url::parse(value).ok()?;
    let origin = url.origin();
    let authority_only = value.strip_suffix('/').unwrap_or(value);
    (url.scheme() == "http"
        && matches!(url.host(), Some(Host::Domain(_)))
        && url.port() != Some(0)
        && authority_only == origin.ascii_serialization())
    .then_some(origin)
}

fn envelope_destination(dsn: &str, mesh_origin: Option<&Origin>) -> Option<(Url, HeaderValue)> {
    // Reject ambiguous input rather than delivering to a path normalized by the URL parser.
    let (_, raw) = dsn.split_once("://")?;
    let (authority, path) = raw.split_once('/')?;
    if authority.bytes().any(|byte| {
        byte.is_ascii_control() || byte.is_ascii_whitespace() || matches!(byte, b'\\' | b'?' | b'#')
    }) || !path.split('/').all(|segment| {
        !matches!(segment, "" | "." | "..")
            && segment.bytes().all(|byte| {
                byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~')
            })
    }) {
        return None;
    }
    let mut destination = Url::parse(dsn).ok()?;
    let loopback = match destination.host()? {
        Host::Ipv4(ip) => ip.is_loopback(),
        Host::Ipv6(ip) => ip.is_loopback(),
        Host::Domain(_) => false,
    };
    let allowed_origin = match mesh_origin {
        Some(origin) => destination.origin() == *origin,
        None => destination.scheme() == "https" || destination.scheme() == "http" && loopback,
    };
    if !allowed_origin
        || destination.password().is_some()
        || destination.port() == Some(0)
        || destination.query().is_some()
        || destination.fragment().is_some()
    {
        return None;
    }
    let key = destination.username();
    if key.is_empty()
        || key.len() > 128
        || !key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    {
        return None;
    }
    let mut auth =
        HeaderValue::from_str(&format!("Sentry sentry_version=7, sentry_key={key}")).ok()?;
    auth.set_sensitive(true);
    let project = destination.path_segments()?.next_back()?;
    if !project.bytes().all(|b| b.is_ascii_digit()) || project.parse::<NonZeroU64>().is_err() {
        return None;
    }
    let project = project.to_owned();
    destination.set_username("").ok()?;
    destination
        .path_segments_mut()
        .ok()?
        .pop()
        .extend(["api", &project, "envelope", ""]);
    Some((destination, auth))
}

// Keep the OS DNS configuration, but do not leave a blocking getaddrinfo call behind on timeout.
struct AsyncDns(Arc<TokioResolver>);

impl Resolve for AsyncDns {
    fn resolve(&self, name: Name) -> Resolving {
        let dns = Arc::clone(&self.0);
        Box::pin(async move {
            let lookup = dns.lookup_ip(name.as_str()).await?;
            let addresses: Addrs = Box::new(lookup.into_iter().map(|ip| SocketAddr::new(ip, 0)));
            Ok(addresses)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::AppError;
    use axum::{body::Body, http::StatusCode, routing::get};
    use tower::ServiceExt as _;

    #[tokio::test]
    async fn reported_failure_correlates_only_valid_active_trace() {
        use opentelemetry::trace::TraceContextExt as _;
        use opentelemetry::trace::TracerProvider as _;
        use tracing::Instrument as _;
        use tracing_opentelemetry::OpenTelemetrySpanExt as _;
        use tracing_subscriber::layer::SubscriberExt as _;

        let provider = opentelemetry_sdk::trace::SdkTracerProvider::builder().build();
        let subscriber = tracing_subscriber::registry()
            .with(tracing_opentelemetry::layer().with_tracer(provider.tracer("fixture")));
        let guard = tracing::subscriber::set_default(subscriber);
        let (sender, mut receiver) = mpsc::channel(2);
        let app = layer(
            Router::new().route("/", get(|| async { AppError::internal("private cause") })),
            Some(&Reporter(sender)),
        );
        let span = tracing::info_span!("request");
        let context = span.context();
        let expected = context.span().span_context().trace_id().to_string();
        let expected_span = context.span().span_context().span_id().to_string();
        let response = app
            .clone()
            .oneshot(Request::builder().uri("/").body(Body::empty()).unwrap())
            .instrument(span)
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
        let body = envelope(receiver.try_recv().unwrap());
        let event: serde_json::Value = serde_json::from_str(body.lines().nth(2).unwrap()).unwrap();
        assert_eq!(event["contexts"]["trace"]["trace_id"], expected);
        assert_eq!(event["contexts"]["trace"]["span_id"], expected_span);
        assert!(body.len() <= MAX_ENVELOPE_BYTES);
        assert!(!body.contains("private cause"));
        drop(guard);

        let response = app
            .oneshot(Request::builder().uri("/").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
        let body = envelope(receiver.try_recv().unwrap());
        let event: serde_json::Value = serde_json::from_str(body.lines().nth(2).unwrap()).unwrap();
        assert!(event.get("contexts").is_none());
    }

    #[tokio::test]
    async fn degraded_probe_does_not_enter_reporting_queue() {
        let (sender, mut receiver) = mpsc::channel(1);
        let app = layer(
            Router::new().route(
                "/",
                get(|| async {
                    (
                        axum::extract::Extension(crate::routes::ProbeResult {
                            database: false,
                            stalwart: Some(false),
                        }),
                        StatusCode::OK,
                    )
                }),
            ),
            Some(&Reporter(sender)),
        );
        let response = app
            .oneshot(Request::builder().uri("/").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert!(matches!(
            receiver.try_recv(),
            Err(mpsc::error::TryRecvError::Disconnected | mpsc::error::TryRecvError::Empty)
        ));
    }

    #[test]
    fn a_dsn_cannot_redirect_to_a_normalized_project_path() {
        let (destination, auth) =
            envelope_destination("https://fixture@errors.example.org/sentry/42", None).unwrap();
        assert_eq!(
            destination.as_str(),
            "https://errors.example.org/sentry/api/42/envelope/"
        );
        assert!(auth.is_sensitive());
        for dsn in [
            "https://fixture@errors.example.org/sentry/../42",
            "https://fixture@errors.example.org/sentry/%2E%2E/42",
            "https://fixture@errors.example.org/0",
            "http://fixture@errors.example.org/42",
        ] {
            assert!(envelope_destination(dsn, None).is_none());
        }
    }

    #[test]
    fn mesh_reporting_requires_the_configured_origin() {
        let origin = parse_mesh_origin("http://receiver.example.org:8000").unwrap();
        let dsn = "http://fixture@receiver.example.org:8000/42";
        assert!(envelope_destination(dsn, None).is_none());
        let (destination, auth) = envelope_destination(dsn, Some(&origin)).unwrap();
        assert_eq!(
            destination.as_str(),
            "http://receiver.example.org:8000/api/42/envelope/"
        );
        assert!(auth.is_sensitive());
        for dsn in [
            "http://fixture@other.example.org:8000/42",
            "http://fixture@receiver.example.org:8001/42",
            "https://fixture@receiver.example.org:8000/42",
            "http://fixture@127.0.0.1:8000/42",
        ] {
            assert!(envelope_destination(dsn, Some(&origin)).is_none());
        }
        assert!(envelope_destination("http://fixture@127.0.0.1:8000/42", None).is_some());
        for value in [
            "https://receiver.example.org:8000",
            "http://receiver.example.org:0",
            "http://fixture@receiver.example.org:8000",
            "http://receiver.example.org:8000/path/..",
            "http://receiver.example.org:8000/?query",
            "http://receiver.example.org:8000/#fragment",
        ] {
            assert!(parse_mesh_origin(value).is_none());
        }
    }

    #[tokio::test]
    async fn full_queue_does_not_delay_or_change_http_failures() {
        let (sender, mut receiver) = mpsc::channel(1);
        let app = layer(
            Router::new()
                .route(
                    "/unsupported",
                    get(|| async {
                        AppError::Unsupported {
                            code: "fixture.unsupported",
                            message: "not supported".into(),
                        }
                    }),
                )
                .route(
                    "/internal",
                    get(|| async { AppError::internal("synthetic failure") }),
                )
                .route(
                    "/upstream",
                    get(|| async { AppError::upstream("synthetic upstream failure") }),
                ),
            Some(&Reporter(sender)),
        );
        for (path, status) in [
            ("/unsupported", StatusCode::NOT_IMPLEMENTED),
            ("/internal", StatusCode::INTERNAL_SERVER_ERROR),
            ("/upstream", StatusCode::BAD_GATEWAY),
        ] {
            let request = axum::http::Request::builder()
                .uri(path)
                .body(Body::empty())
                .unwrap();
            let response =
                tokio::time::timeout(Duration::from_secs(1), app.clone().oneshot(request))
                    .await
                    .expect("request must not wait for queue space")
                    .unwrap();
            assert_eq!(response.status(), status);
        }
        assert_eq!(receiver.try_recv().unwrap().failure.code(), "internal");
        assert!(matches!(
            receiver.try_recv(),
            Err(mpsc::error::TryRecvError::Empty)
        ));
    }
}
