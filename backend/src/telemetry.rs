//! Best-effort OTLP/HTTP export of Starmin's structured traces and logs.
//!
//! Export is opt-in through the standard OpenTelemetry variables:
//! `OTEL_TRACES_EXPORTER=otlp` / `OTEL_LOGS_EXPORTER=otlp` and either the exact
//! signal endpoint or a base `OTEL_EXPORTER_OTLP_ENDPOINT`. External origins
//! must use HTTPS; an in-cluster `.svc` collector may use plain HTTP. Missing,
//! malformed or unsupported configuration leaves stdout logging unchanged.

use std::collections::HashMap;
use std::env;
use std::time::Duration;

use opentelemetry::KeyValue;
use opentelemetry::metrics::{Counter, Gauge, MeterProvider as _};
use opentelemetry::trace::TracerProvider as _;
use opentelemetry_appender_tracing::layer::OpenTelemetryTracingBridge;
use opentelemetry_otlp::WithExportConfig;
use opentelemetry_sdk::Resource;
use opentelemetry_sdk::logs::SdkLoggerProvider;
use opentelemetry_sdk::metrics::{PeriodicReader, SdkMeterProvider};
use opentelemetry_sdk::trace::SdkTracerProvider;
use tracing_subscriber::Layer;
use tracing_subscriber::filter::EnvFilter;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

static LOG_PROVIDER: std::sync::OnceLock<SdkLoggerProvider> = std::sync::OnceLock::new();
static TRACER_PROVIDER: std::sync::OnceLock<SdkTracerProvider> = std::sync::OnceLock::new();
static METER_PROVIDER: std::sync::OnceLock<SdkMeterProvider> = std::sync::OnceLock::new();
static STALWART_METRICS: std::sync::OnceLock<Option<StalwartMetrics>> = std::sync::OnceLock::new();

struct StalwartMetrics {
    counters: Gauge<f64>,
    gauges: Gauge<f64>,
    source: Gauge<f64>,
    upstream: Counter<u64>,
}

fn configured_endpoint(
    values: &HashMap<String, String>,
    exporter_env: &str,
    signal_endpoint_env: &str,
    signal_path: &str,
) -> Option<String> {
    if !values
        .get(exporter_env)
        .is_some_and(|value| value.trim().eq_ignore_ascii_case("otlp"))
    {
        return None;
    }
    let endpoint = values
        .get(signal_endpoint_env)
        .filter(|value| !value.trim().is_empty())
        .cloned()
        .or_else(|| {
            values
                .get("OTEL_EXPORTER_OTLP_ENDPOINT")
                .filter(|value| !value.trim().is_empty())
                .map(|base| format!("{}{signal_path}", base.trim_end_matches('/')))
        })?;
    let parsed = url::Url::parse(&endpoint).ok()?;
    let host = parsed.host_str()?.to_ascii_lowercase();
    let labels: Vec<&str> = host.split('.').collect();
    let cluster_host = host == "localhost" || labels.contains(&"svc");
    if parsed.scheme() != "https" && !(parsed.scheme() == "http" && cluster_host) {
        return None;
    }
    Some(endpoint)
}

fn service_name(values: &HashMap<String, String>) -> String {
    values
        .get("OTEL_SERVICE_NAME")
        .filter(|value| !value.trim().is_empty())
        .cloned()
        .unwrap_or_else(|| "starmin".to_string())
}

fn resource(values: &HashMap<String, String>) -> Resource {
    Resource::builder()
        .with_service_name(service_name(values))
        .build()
}

fn log_provider() -> Option<&'static SdkLoggerProvider> {
    if let Some(provider) = LOG_PROVIDER.get() {
        return Some(provider);
    }
    let values: HashMap<String, String> = env::vars().collect();
    let endpoint = configured_endpoint(
        &values,
        "OTEL_LOGS_EXPORTER",
        "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
        "/v1/logs",
    )?;
    let exporter = opentelemetry_otlp::LogExporter::builder()
        .with_http()
        .with_endpoint(endpoint)
        .build()
        .ok()?;
    let provider = SdkLoggerProvider::builder()
        .with_resource(resource(&values))
        .with_batch_exporter(exporter)
        .build();
    let _ = LOG_PROVIDER.set(provider);
    LOG_PROVIDER.get()
}

fn tracer_provider() -> Option<&'static SdkTracerProvider> {
    if let Some(provider) = TRACER_PROVIDER.get() {
        return Some(provider);
    }
    let values: HashMap<String, String> = env::vars().collect();
    let endpoint = configured_endpoint(
        &values,
        "OTEL_TRACES_EXPORTER",
        "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
        "/v1/traces",
    )?;
    let exporter = opentelemetry_otlp::SpanExporter::builder()
        .with_http()
        .with_endpoint(endpoint)
        .build()
        .ok()?;
    let provider = SdkTracerProvider::builder()
        .with_resource(resource(&values))
        .with_batch_exporter(exporter)
        .build();
    let _ = TRACER_PROVIDER.set(provider);
    TRACER_PROVIDER.get()
}

fn metric_provider() -> Option<&'static SdkMeterProvider> {
    if let Some(provider) = METER_PROVIDER.get() {
        return Some(provider);
    }
    let values: HashMap<String, String> = env::vars().collect();
    let endpoint = configured_endpoint(
        &values,
        "OTEL_METRICS_EXPORTER",
        "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT",
        "/v1/metrics",
    )?;
    let exporter = opentelemetry_otlp::MetricExporter::builder()
        .with_http()
        .with_endpoint(endpoint)
        .build()
        .ok()?;
    let reader = PeriodicReader::builder(exporter)
        .with_interval(Duration::from_secs(15))
        .build();
    let provider = SdkMeterProvider::builder()
        .with_resource(resource(&values))
        .with_reader(reader)
        .build();
    let _ = METER_PROVIDER.set(provider);
    METER_PROVIDER.get()
}

fn stalwart_metrics() -> Option<&'static StalwartMetrics> {
    STALWART_METRICS
        .get_or_init(|| {
            let provider = metric_provider()?;
            let meter = provider.meter("starmin");
            Some(StalwartMetrics {
                counters: meter
                    .f64_gauge("starmin.stalwart.counter")
                    .with_description("Stalwart Prometheus counter value")
                    .build(),
                gauges: meter
                    .f64_gauge("starmin.stalwart.gauge")
                    .with_description("Stalwart Prometheus gauge value")
                    .build(),
                source: meter
                    .f64_gauge("starmin.stalwart.source")
                    .with_description("1 when the Stalwart metrics source is healthy, 0 otherwise")
                    .build(),
                upstream: meter
                    .u64_counter("starmin.upstream.operation")
                    .with_description("Upstream JMAP and DAV operations by bounded outcome")
                    .build(),
            })
        })
        .as_ref()
}

/// Record one Stalwart metrics snapshot through OTLP.
pub(crate) fn record_stalwart_metrics(snapshot: &crate::metrics::MetricsSnapshot) {
    let Some(metrics) = stalwart_metrics() else {
        return;
    };
    let state = snapshot.source_state.as_str().to_owned();
    for (name, value) in &snapshot.counters {
        metrics.counters.record(
            *value,
            &[
                KeyValue::new("name", name.clone()),
                KeyValue::new("source_state", state.clone()),
            ],
        );
    }
    for (name, value) in &snapshot.gauges {
        metrics.gauges.record(
            *value,
            &[
                KeyValue::new("name", name.clone()),
                KeyValue::new("source_state", state.clone()),
            ],
        );
    }
    metrics.source.record(
        if snapshot.source_state.is_ok() {
            1.0
        } else {
            0.0
        },
        &[KeyValue::new("source_state", state)],
    );
}

/// Record one upstream operation outcome through OTLP. Operation and class come from closed
/// sets, so the cardinality stays bounded; no request or response data becomes an attribute.
pub(crate) fn record_upstream_operation(operation: &str, class: &str) {
    #[cfg(test)]
    UPSTREAM_RECORDS.with(|records| records.set(records.get() + 1));
    let Some(metrics) = stalwart_metrics() else {
        return;
    };
    metrics.upstream.add(
        1,
        &[
            KeyValue::new("operation", operation.to_owned()),
            KeyValue::new("class", class.to_owned()),
        ],
    );
}

#[cfg(test)]
thread_local! {
    static UPSTREAM_RECORDS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[cfg(test)]
pub(crate) fn upstream_records() -> usize {
    UPSTREAM_RECORDS.with(std::cell::Cell::get)
}

/// Install the stdout JSON subscriber and, when configured, the OTLP bridges.
pub(crate) fn init() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into());
    let fmt_layer = tracing_subscriber::fmt::layer()
        .json()
        .with_filter(filter.clone());
    let log_layer = log_provider()
        .map(|provider| OpenTelemetryTracingBridge::new(provider).with_filter(filter.clone()));
    let trace_layer = tracer_provider().map(|provider| {
        tracing_opentelemetry::layer()
            .with_tracer(provider.tracer("starmin"))
            .with_filter(filter)
    });
    tracing_subscriber::registry()
        .with(fmt_layer)
        .with(log_layer)
        .with(trace_layer)
        .init();
}

/// Flush pending OTLP batches before the process exits.
pub(crate) fn shutdown() {
    if let Some(provider) = LOG_PROVIDER.get() {
        let _ = provider.shutdown();
    }
    if let Some(provider) = TRACER_PROVIDER.get() {
        let _ = provider.shutdown();
    }
    if let Some(provider) = METER_PROVIDER.get() {
        let _ = provider.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::configured_endpoint;
    use std::collections::HashMap;

    fn values(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(key, value)| ((*key).to_string(), (*value).to_string()))
            .collect()
    }

    #[test]
    fn disabled_without_explicit_opt_in() {
        let env = values(&[("OTEL_EXPORTER_OTLP_ENDPOINT", "https://otel.example.com")]);
        assert_eq!(
            configured_endpoint(
                &env,
                "OTEL_LOGS_EXPORTER",
                "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
                "/v1/logs"
            ),
            None
        );
    }

    #[test]
    fn accepts_public_https_and_appends_the_signal_path() {
        let env = values(&[
            ("OTEL_TRACES_EXPORTER", "otlp"),
            ("OTEL_EXPORTER_OTLP_ENDPOINT", "https://otel.example.com"),
        ]);
        assert_eq!(
            configured_endpoint(
                &env,
                "OTEL_TRACES_EXPORTER",
                "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
                "/v1/traces"
            )
            .as_deref(),
            Some("https://otel.example.com/v1/traces")
        );
    }

    #[test]
    fn accepts_metrics_endpoint_through_the_standard_variables() {
        let env = values(&[
            ("OTEL_METRICS_EXPORTER", "otlp"),
            ("OTEL_EXPORTER_OTLP_ENDPOINT", "https://otel.example.com"),
        ]);
        assert_eq!(
            configured_endpoint(
                &env,
                "OTEL_METRICS_EXPORTER",
                "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT",
                "/v1/metrics"
            )
            .as_deref(),
            Some("https://otel.example.com/v1/metrics")
        );
    }

    #[test]
    fn accepts_exact_in_cluster_endpoint_and_rejects_external_plain_http() {
        let cluster = values(&[
            ("OTEL_LOGS_EXPORTER", "otlp"),
            (
                "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
                "http://collector.monitoring.svc:4318/v1/logs",
            ),
        ]);
        assert_eq!(
            configured_endpoint(
                &cluster,
                "OTEL_LOGS_EXPORTER",
                "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
                "/v1/logs"
            )
            .as_deref(),
            Some("http://collector.monitoring.svc:4318/v1/logs")
        );
        let external = values(&[
            ("OTEL_LOGS_EXPORTER", "otlp"),
            (
                "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
                "http://otel.example.com/v1/logs",
            ),
        ]);
        assert_eq!(
            configured_endpoint(
                &external,
                "OTEL_LOGS_EXPORTER",
                "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
                "/v1/logs"
            ),
            None
        );
    }
}
