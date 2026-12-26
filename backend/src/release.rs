//! Compare the running build with the newest stable public GitHub release.
//!
//! Both listeners share one monitor. The first request asks GitHub and the
//! result, including a failed lookup, is reused for six hours, so page views
//! never turn into repeated timeouts. The request carries no installation
//! data.

use std::future::Future;
use std::pin::Pin;
use std::time::{Duration, Instant};

use semver::Version;
use serde::Serialize;
use tokio::sync::Mutex;
use utoipa::ToSchema;

pub(crate) const PUBLIC_REPOSITORY: &str = "mlimarenko/Starmin";
pub(crate) const RELEASE_CHECK_INTERVAL: Duration = Duration::from_hours(6);
pub(crate) const RELEASE_CHECK_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ReleaseStatus {
    Current,
    UpdateAvailable,
    Unavailable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub(crate) struct ReleaseUpdate {
    pub(crate) current_version: String,
    #[schema(required = true)]
    pub(crate) latest_version: Option<String>,
    pub(crate) status: ReleaseStatus,
}

type ReleaseFuture<'a> = Pin<Box<dyn Future<Output = Result<Option<String>, String>> + Send + 'a>>;

trait ReleaseSource: Send + Sync {
    fn latest_tag(&self) -> ReleaseFuture<'_>;
}

struct GitHubRelease {
    client: reqwest::Client,
    url: String,
}

impl GitHubRelease {
    fn build(repository: &str) -> Option<Self> {
        let client = reqwest::Client::builder()
            .timeout(RELEASE_CHECK_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .user_agent("starmin")
            .build()
            .ok()?;
        Some(Self {
            client,
            url: format!("https://api.github.com/repos/{repository}/releases/latest"),
        })
    }
}

impl ReleaseSource for GitHubRelease {
    fn latest_tag(&self) -> ReleaseFuture<'_> {
        Box::pin(async move {
            let response = self
                .client
                .get(&self.url)
                .header(reqwest::header::ACCEPT, "application/vnd.github+json")
                .send()
                .await
                .map_err(|error| error.to_string())?
                .error_for_status()
                .map_err(|error| error.to_string())?;
            let payload = response
                .json::<serde_json::Value>()
                .await
                .map_err(|error| error.to_string())?;
            release_tag(&payload)
        })
    }
}

/// Read the public tag of a published stable release.
fn release_tag(payload: &serde_json::Value) -> Result<Option<String>, String> {
    let release = payload
        .as_object()
        .ok_or_else(|| "release feed is not an object".to_owned())?;
    if release.get("draft").and_then(serde_json::Value::as_bool) == Some(true)
        || release
            .get("prerelease")
            .and_then(serde_json::Value::as_bool)
            == Some(true)
    {
        return Ok(None);
    }
    release
        .get("tag_name")
        .and_then(serde_json::Value::as_str)
        .map(|tag| Some(tag.to_owned()))
        .ok_or_else(|| "release has no tag_name".to_owned())
}

struct Cached {
    checked_at: Instant,
    current_version: String,
    update: ReleaseUpdate,
}

pub(crate) struct ReleaseMonitor {
    source: Option<Box<dyn ReleaseSource>>,
    interval: Duration,
    cached: Mutex<Option<Cached>>,
}

impl ReleaseMonitor {
    pub(crate) fn new() -> Self {
        Self {
            source: GitHubRelease::build(PUBLIC_REPOSITORY)
                .map(|source| Box::new(source) as Box<dyn ReleaseSource>),
            interval: RELEASE_CHECK_INTERVAL,
            cached: Mutex::new(None),
        }
    }

    #[cfg(test)]
    fn with_source(source: Box<dyn ReleaseSource>, interval: Duration) -> Self {
        Self {
            source: Some(source),
            interval,
            cached: Mutex::new(None),
        }
    }

    pub(crate) async fn snapshot(&self, current_version: &str) -> ReleaseUpdate {
        let mut cached = self.cached.lock().await;
        if let Some(entry) = cached.as_ref()
            && entry.current_version == current_version
            && entry.checked_at.elapsed() < self.interval
        {
            return entry.update.clone();
        }
        let update = self.fetch(current_version).await;
        *cached = Some(Cached {
            checked_at: Instant::now(),
            current_version: current_version.to_owned(),
            update: update.clone(),
        });
        update
    }

    async fn fetch(&self, current_version: &str) -> ReleaseUpdate {
        let unavailable = || ReleaseUpdate {
            current_version: current_version.to_owned(),
            latest_version: None,
            status: ReleaseStatus::Unavailable,
        };
        let Some(current) = release_core(current_version) else {
            return unavailable();
        };
        let Some(source) = self.source.as_ref() else {
            return unavailable();
        };
        let Ok(Some(tag)) = source.latest_tag().await else {
            return unavailable();
        };
        let Some(latest) = stable_version(&tag) else {
            return unavailable();
        };
        let status = if latest > current {
            ReleaseStatus::UpdateAvailable
        } else {
            ReleaseStatus::Current
        };
        ReleaseUpdate {
            current_version: current_version.to_owned(),
            latest_version: Some(latest.to_string()),
            status,
        }
    }
}

#[cfg(test)]
pub(crate) fn test_monitor(tag: Option<&str>) -> ReleaseMonitor {
    struct FixedRelease(Result<Option<String>, String>);

    impl ReleaseSource for FixedRelease {
        fn latest_tag(&self) -> ReleaseFuture<'_> {
            let result = self.0.clone();
            Box::pin(async move { result })
        }
    }

    ReleaseMonitor::with_source(
        Box::new(FixedRelease(Ok(tag.map(str::to_owned)))),
        RELEASE_CHECK_INTERVAL,
    )
}

/// Parse a stable public release tag. Internal builds keep their raw label.
fn stable_version(value: &str) -> Option<Version> {
    let trimmed = value.trim();
    let tag = trimmed.strip_prefix('v').unwrap_or(trimmed);
    if tag.contains('!') {
        return None;
    }
    let version = Version::parse(tag).ok()?;
    if !version.pre.is_empty() || !version.build.is_empty() {
        return None;
    }
    Some(version)
}

/// Compare a release candidate by the public version it is built from.
fn release_core(value: &str) -> Option<Version> {
    let normalized = value.trim();
    // A short numeric git label is not a version.
    if !normalized.contains('.') {
        return None;
    }
    let tag = normalized.strip_prefix('v').unwrap_or(normalized);
    let version = Version::parse(tag).ok()?;
    Some(Version::new(version.major, version.minor, version.patch))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;

    struct StubSource {
        calls: Arc<AtomicUsize>,
        result: Result<Option<String>, String>,
    }

    impl ReleaseSource for StubSource {
        fn latest_tag(&self) -> ReleaseFuture<'_> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            let result = self.result.clone();
            Box::pin(async move { result })
        }
    }

    fn stub_source(tag: &str) -> (Box<StubSource>, Arc<AtomicUsize>) {
        let calls = Arc::new(AtomicUsize::new(0));
        let source = Box::new(StubSource {
            calls: Arc::clone(&calls),
            result: Ok(Some(tag.to_owned())),
        });
        (source, calls)
    }

    fn failing_source(
        result: Result<Option<String>, String>,
    ) -> (Box<StubSource>, Arc<AtomicUsize>) {
        let calls = Arc::new(AtomicUsize::new(0));
        let source = Box::new(StubSource {
            calls: Arc::clone(&calls),
            result,
        });
        (source, calls)
    }

    #[test]
    fn only_stable_public_tags_compare() {
        assert_eq!(stable_version("v0.0.2").unwrap().to_string(), "0.0.2");
        assert_eq!(stable_version(" 0.0.2 ").unwrap().to_string(), "0.0.2");
        for value in [
            "",
            "dev",
            "4a50153f1",
            "1234567",
            "v0.0.2-rc.1",
            "v0.0.2+build.7",
            "release-0.0.2",
            "v1!0.0.1",
        ] {
            assert!(stable_version(value).is_none(), "{value}");
        }
    }

    #[test]
    fn release_candidates_compare_by_their_public_core() {
        assert_eq!(
            release_core("v0.0.3-rc.30586").unwrap().to_string(),
            "0.0.3"
        );
        assert_eq!(release_core("0.0.2+build.7").unwrap().to_string(), "0.0.2");
        for value in ["", "dev", "4a50153f1", "1234567"] {
            assert!(release_core(value).is_none(), "{value}");
        }
    }

    #[test]
    fn only_published_stable_releases_provide_a_tag() {
        assert_eq!(
            release_tag(&serde_json::json!({"tag_name": "v0.0.3"})).unwrap(),
            Some("v0.0.3".to_owned())
        );
        assert_eq!(
            release_tag(&serde_json::json!({"tag_name": "v0.0.3", "draft": true})).unwrap(),
            None
        );
        assert_eq!(
            release_tag(&serde_json::json!({"tag_name": "v0.0.3", "prerelease": true})).unwrap(),
            None
        );
        assert!(release_tag(&serde_json::json!({"name": "missing tag"})).is_err());
        assert!(release_tag(&serde_json::json!([])).is_err());
    }

    #[tokio::test]
    async fn newer_public_release_is_an_update_and_the_snapshot_is_reused() {
        let (source, calls) = stub_source("v0.0.3");
        let monitor = ReleaseMonitor::with_source(source, RELEASE_CHECK_INTERVAL);
        let first = monitor.snapshot("0.0.2").await;
        let second = monitor.snapshot("0.0.2").await;
        assert_eq!(first.status, ReleaseStatus::UpdateAvailable);
        assert_eq!(first.latest_version.as_deref(), Some("0.0.3"));
        assert_eq!(first.current_version, "0.0.2");
        assert_eq!(second, first);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn current_version_at_the_latest_release_is_current() {
        let (source, calls) = stub_source("v0.0.3");
        let monitor = ReleaseMonitor::with_source(source, RELEASE_CHECK_INTERVAL);
        let snapshot = monitor.snapshot("0.0.3").await;
        assert_eq!(snapshot.status, ReleaseStatus::Current);
        assert_eq!(snapshot.latest_version.as_deref(), Some("0.0.3"));
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn unpublished_or_unstable_release_tag_is_unavailable() {
        for tag in ["v1!0.0.1", "v0!0.0.4", "v0.0.3-rc.1"] {
            let (source, _) = stub_source(tag);
            let monitor = ReleaseMonitor::with_source(source, RELEASE_CHECK_INTERVAL);
            let snapshot = monitor.snapshot("0.0.3").await;
            assert_eq!(snapshot.status, ReleaseStatus::Unavailable, "{tag}");
            assert!(snapshot.latest_version.is_none(), "{tag}");
        }
    }

    #[tokio::test]
    async fn release_candidate_follows_the_next_public_release() {
        let (source, _) = stub_source("v0.0.3");
        let monitor = ReleaseMonitor::with_source(source, RELEASE_CHECK_INTERVAL);
        let snapshot = monitor.snapshot("0.0.2-rc.30586").await;
        assert_eq!(snapshot.status, ReleaseStatus::UpdateAvailable);
        assert_eq!(snapshot.latest_version.as_deref(), Some("0.0.3"));
    }

    #[tokio::test]
    async fn release_candidate_after_the_latest_release_is_current() {
        let (source, _) = stub_source("v0.0.2");
        let monitor = ReleaseMonitor::with_source(source, RELEASE_CHECK_INTERVAL);
        let snapshot = monitor.snapshot("0.0.3-rc.30586").await;
        assert_eq!(snapshot.status, ReleaseStatus::Current);
    }

    #[tokio::test]
    async fn internal_builds_are_unavailable_without_fetching() {
        let (source, calls) = stub_source("v0.0.3");
        let monitor = ReleaseMonitor::with_source(source, RELEASE_CHECK_INTERVAL);
        let snapshot = monitor.snapshot("4a50153f1").await;
        assert_eq!(snapshot.status, ReleaseStatus::Unavailable);
        assert_eq!(snapshot.current_version, "4a50153f1");
        assert!(snapshot.latest_version.is_none());
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn failed_or_empty_release_feed_is_unavailable_and_cached() {
        for failure in [
            Err("offline".to_owned()),
            Ok(None),
            Ok(Some("main".to_owned())),
        ] {
            let (source, calls) = failing_source(failure);
            let monitor = ReleaseMonitor::with_source(source, RELEASE_CHECK_INTERVAL);
            let first = monitor.snapshot("0.0.2").await;
            let second = monitor.snapshot("0.0.2").await;
            assert_eq!(first.status, ReleaseStatus::Unavailable);
            assert_eq!(second, first);
            assert!(first.latest_version.is_none());
            assert_eq!(calls.load(Ordering::SeqCst), 1);
        }
    }

    #[tokio::test]
    async fn cached_snapshot_expires_after_the_interval() {
        let (source, calls) = stub_source("v0.0.3");
        let monitor = ReleaseMonitor::with_source(source, Duration::from_millis(20));
        assert_eq!(
            monitor.snapshot("0.0.2").await.status,
            ReleaseStatus::UpdateAvailable
        );
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        tokio::time::sleep(Duration::from_millis(30)).await;
        assert_eq!(
            monitor.snapshot("0.0.2").await.status,
            ReleaseStatus::UpdateAvailable
        );
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }
}
