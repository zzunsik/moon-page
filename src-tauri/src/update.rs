//! 업데이트 확인(APP-02). 앱이 네트워크를 쓰는 유일한 곳이다(docs/architecture.md 7.5절).
//!
//! 하루에 한 번 GitHub에 가장 새 릴리스를 묻는다. 사용자가 켜기로 답하기 전이나 끈 뒤에는 요청하지 않는다.
#![allow(clippy::disallowed_methods, clippy::disallowed_types)]

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use moon_library::store::{Store, StoreError, UpdateCheck};
use semver::Version;
use serde::Deserialize;
use ureq::Agent;
use ureq::config::ConfigBuilder;
use ureq::typestate::AgentScope;

use crate::app_version;
use crate::ipc::{AppError, AppEvent, ErrorCode, UpdateStatus};
use crate::library::Library;

const LATEST_RELEASE_URL: &str = "https://api.github.com/repos/zzunsik/moon-page/releases/latest";
const TIMEOUT: Duration = Duration::from_secs(10);
/// 시작할 때 확인하는 간격(초).
const INTERVAL: i64 = 24 * 60 * 60;
/// 응답의 최대 크기. 버전만 쓰지만 릴리스 노트도 함께 온다.
const MAX_BODY: u64 = 1024 * 1024;

/// 시작할 때 부른다. 웹뷰에 알릴 것이 있으면 돌려준다. 실패는 로그에만 남긴다.
pub fn at_start(library: &Library) -> Option<AppEvent> {
    at_start_with(library, &agent(), unix_now(), app_version())
}

/// 간격과 상관없이 바로 확인한다. 꺼져 있거나 아직 답하지 않았으면 요청하지 않는다.
pub fn check_now(library: &Library) -> Result<UpdateStatus, AppError> {
    check_now_with(library, &agent(), unix_now(), app_version())
}

fn at_start_with(library: &Library, agent: &Agent, now: i64, current: &str) -> Option<AppEvent> {
    // 저장소를 열지 못한 오류는 Library가 로그에 남긴다.
    match library.with(|store| next_step(store, now, true)).ok()? {
        Step::Ask => Some(AppEvent::AskUpdateCheck),
        Step::Skip => None,
        Step::Request => match latest(agent, current) {
            Ok(UpdateStatus::Available { version }) => Some(AppEvent::UpdateAvailable { version }),
            _ => None,
        },
    }
}

fn check_now_with(
    library: &Library,
    agent: &Agent,
    now: i64,
    current: &str,
) -> Result<UpdateStatus, AppError> {
    match library.with(|store| next_step(store, now, false))? {
        Step::Ask | Step::Skip => Ok(UpdateStatus::Off),
        Step::Request => latest(agent, current),
    }
}

enum Step {
    /// 확인할지 사용자에게 묻는다.
    Ask,
    Skip,
    Request,
}

/// 요청해도 되는지 정하고, 된다면 확인한 시각을 먼저 남긴다.
///
/// 요청이 실패해도 그날은 다시 하지 않는다. 앱을 켤 때마다 요청하면 하루 한 번을 넘는다.
fn next_step(store: &mut Store, now: i64, daily: bool) -> Result<Step, StoreError> {
    let last = match store.update_check()? {
        UpdateCheck::Unanswered => return Ok(Step::Ask),
        UpdateCheck::Off => return Ok(Step::Skip),
        UpdateCheck::On { last } => last,
    };
    // 마지막 확인이 미래면 시계를 되돌린 것이다. 그때까지 기다리지 않고 확인한다.
    if daily && last.is_some_and(|last| (0..INTERVAL).contains(&now.saturating_sub(last))) {
        return Ok(Step::Skip);
    }
    store.record_update_check(now)?;
    Ok(Step::Request)
}

/// GitHub에 가장 새 릴리스를 묻고 `current`와 견준다.
fn latest(agent: &Agent, current: &str) -> Result<UpdateStatus, AppError> {
    let body = agent
        .get(LATEST_RELEASE_URL)
        .call()
        .and_then(|mut response| {
            let status = response.status();
            if !status.is_success() {
                // 다른 주소로 넘기는 응답(3xx)은 따라가지 않는다.
                return Err(ureq::Error::StatusCode(status.as_u16()));
            }
            response
                .body_mut()
                .with_config()
                .limit(MAX_BODY)
                .read_to_string()
        });
    let body = match body {
        Ok(body) => body,
        // 아직 릴리스를 낸 적이 없다.
        Err(ureq::Error::StatusCode(404)) => return Ok(UpdateStatus::UpToDate),
        Err(ureq::Error::StatusCode(status @ (403 | 429))) => {
            log::info!("업데이트 확인이 제한됐다: {status}");
            return Ok(UpdateStatus::RateLimited);
        }
        Err(error) => return Err(failed(&reason(&error))),
    };
    let release: Release =
        serde_json::from_str(&body).map_err(|_| failed("응답을 읽을 수 없다"))?;
    Ok(match newer(&release.tag_name, current) {
        Some(version) => UpdateStatus::Available { version },
        None => UpdateStatus::UpToDate,
    })
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
}

/// 태그가 `current`보다 새 정식 버전이면 그 `major.minor.patch`. 시험판과 버전 모양이 아닌 태그는
/// 알리지 않는다. 빌드 꼬리표(`+…`)는 길이 제한이 없어 화면에 보내지 않는다.
fn newer(tag: &str, current: &str) -> Option<String> {
    let version = Version::parse(tag.strip_prefix('v')?).ok()?;
    let current = Version::parse(current).ok()?;
    (version.pre.is_empty() && version.cmp_precedence(&current).is_gt())
        .then(|| Version::new(version.major, version.minor, version.patch).to_string())
}

fn failed(reason: &str) -> AppError {
    log::warn!("업데이트를 확인하지 못했다: {reason}");
    ErrorCode::NetworkUnavailable.into()
}

/// 로그에 남길 까닭. 오류 문구에는 프록시 주소 같은 값이 섞일 수 있어 종류만 적는다.
fn reason(error: &ureq::Error) -> String {
    match error {
        ureq::Error::StatusCode(status) => format!("상태 {status}"),
        ureq::Error::Io(error) => format!("{:?}", error.kind()),
        ureq::Error::Timeout(_) => "시간 초과".to_owned(),
        ureq::Error::HostNotFound => "주소를 찾지 못함".to_owned(),
        _ => "그 밖의 오류".to_owned(),
    }
}

fn agent() -> Agent {
    config().build().new_agent()
}

/// 앱 이름과 버전 말고는 사용자를 알아볼 값을 보내지 않는다. GitHub API는 `User-Agent`를 요구한다.
fn config() -> ConfigBuilder<AgentScope> {
    Agent::config_builder()
        .user_agent(format!("moon-page/{}", app_version()))
        .timeout_global(Some(TIMEOUT))
        .https_only(true)
        .max_redirects(0)
}

/// 지금 시각(유닉스 초).
fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|since| i64::try_from(since.as_secs()).ok())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use std::io;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use moon_library::store::UpdateCheck;
    use serde_json::json;
    use tempfile::TempDir;
    use ureq::Agent;
    use ureq::config::Config;
    use ureq::http::Uri;
    use ureq::unversioned::resolver::{ResolvedSocketAddrs, Resolver};
    use ureq::unversioned::transport::{
        Buffers, ConnectionDetails, Connector, LazyBuffers, NextTimeout, Transport,
    };

    use super::{INTERVAL, at_start_with, check_now_with, config, newer};
    use crate::app_version;
    use crate::ipc::{AppError, AppEvent, ErrorCode, UpdateStatus};
    use crate::library::Library;

    const NOW: i64 = 1_800_000_000;
    const CURRENT: &str = "0.2.0";

    /// 네트워크 대신 정한 응답을 주는 가짜 GitHub. 받은 요청을 그대로 모은다.
    #[derive(Debug, Clone)]
    struct FakeGitHub {
        /// `None`이면 연결되지 않는다.
        response: Option<String>,
        requests: Arc<Mutex<Vec<String>>>,
    }

    impl FakeGitHub {
        fn replies(status: u16, headers: &str, body: &str) -> Self {
            let length = body.len();
            Self {
                response: Some(format!(
                    "HTTP/1.1 {status} X\r\nContent-Length: {length}\r\n{headers}\r\n{body}"
                )),
                requests: Arc::default(),
            }
        }

        fn releases(tag: &str) -> Self {
            Self::replies(200, "", &json!({ "tag_name": tag, "body": "" }).to_string())
        }

        fn unreachable() -> Self {
            Self {
                response: None,
                requests: Arc::default(),
            }
        }

        /// 앱과 같은 설정을 쓰고 전송만 바꾼다. 개발자 컴퓨터의 프록시 설정은 쓰지 않는다.
        fn agent(&self) -> Agent {
            let config = config().proxy(None).build();
            Agent::with_parts(config, self.clone(), NoResolver)
        }

        fn requests(&self) -> Vec<String> {
            self.requests.lock().unwrap().clone()
        }
    }

    impl Connector for FakeGitHub {
        type Out = FakeConnection;

        fn connect(
            &self,
            _: &ConnectionDetails,
            _: Option<()>,
        ) -> Result<Option<FakeConnection>, ureq::Error> {
            self.requests.lock().unwrap().push(String::new());
            let Some(response) = &self.response else {
                return Err(io::Error::from(io::ErrorKind::ConnectionRefused).into());
            };
            Ok(Some(FakeConnection {
                requests: Arc::clone(&self.requests),
                response: response.clone().into_bytes(),
                buffers: LazyBuffers::new(64 * 1024, 64 * 1024),
            }))
        }
    }

    struct FakeConnection {
        requests: Arc<Mutex<Vec<String>>>,
        response: Vec<u8>,
        buffers: LazyBuffers,
    }

    impl std::fmt::Debug for FakeConnection {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("FakeConnection")
        }
    }

    impl Transport for FakeConnection {
        fn buffers(&mut self) -> &mut dyn Buffers {
            &mut self.buffers
        }

        fn transmit_output(&mut self, amount: usize, _: NextTimeout) -> Result<(), ureq::Error> {
            let sent = String::from_utf8(self.buffers.output()[..amount].to_vec()).unwrap();
            self.requests
                .lock()
                .unwrap()
                .last_mut()
                .unwrap()
                .push_str(&sent);
            Ok(())
        }

        fn await_input(&mut self, _: NextTimeout) -> Result<bool, ureq::Error> {
            let free = self.buffers.input_append_buf();
            let amount = free.len().min(self.response.len());
            free[..amount].copy_from_slice(&self.response[..amount]);
            self.response.drain(..amount);
            self.buffers.input_appended(amount);
            Ok(amount > 0)
        }

        fn is_open(&mut self) -> bool {
            false
        }

        fn is_tls(&self) -> bool {
            true
        }
    }

    /// 이름 풀이도 네트워크를 쓴다. 가짜 전송은 주소를 보지 않는다.
    #[derive(Debug)]
    struct NoResolver;

    impl Resolver for NoResolver {
        fn resolve(
            &self,
            _: &Uri,
            _: &Config,
            _: NextTimeout,
        ) -> Result<ResolvedSocketAddrs, ureq::Error> {
            let mut addresses = self.empty();
            addresses.push(([127, 0, 0, 1], 443).into());
            Ok(addresses)
        }
    }

    struct App {
        library: Library,
        _data_dir: TempDir,
    }

    /// 업데이트 확인을 켜거나 끈 앱. `None`이면 아직 답하지 않았다.
    fn app(enabled: Option<bool>) -> App {
        let data_dir = tempfile::tempdir().unwrap();
        let library = Library::new(data_dir.path());
        if let Some(enabled) = enabled {
            let patch = json!({ "update.enabled": enabled });
            library
                .with(|store| store.update_settings(patch.as_object().unwrap()))
                .unwrap();
        }
        App {
            library,
            _data_dir: data_dir,
        }
    }

    impl App {
        fn start(&self, github: &FakeGitHub, now: i64) -> Option<AppEvent> {
            at_start_with(&self.library, &github.agent(), now, CURRENT)
        }

        fn check_now(&self, github: &FakeGitHub, now: i64) -> Result<UpdateStatus, AppError> {
            check_now_with(&self.library, &github.agent(), now, CURRENT)
        }
    }

    fn available(version: &str) -> UpdateStatus {
        UpdateStatus::Available {
            version: version.to_owned(),
        }
    }

    #[test]
    fn nothing_is_requested_before_the_answer_or_when_off() {
        for (enabled, event) in [(None, Some(AppEvent::AskUpdateCheck)), (Some(false), None)] {
            let app = app(enabled);
            let github = FakeGitHub::releases("v9.0.0");
            assert_eq!(app.start(&github, NOW), event, "답: {enabled:?}");
            assert_eq!(app.check_now(&github, NOW), Ok(UpdateStatus::Off));
            assert_eq!(github.requests(), [""; 0], "답: {enabled:?}");
        }
    }

    #[test]
    fn turning_it_off_later_stops_requests() {
        let app = app(Some(true));
        let github = FakeGitHub::releases("v9.0.0");
        app.start(&github, NOW);
        assert_eq!(github.requests().len(), 1, "켜져 있었다");

        let off = json!({ "update.enabled": false });
        app.library
            .with(|store| store.update_settings(off.as_object().unwrap()))
            .unwrap();
        assert_eq!(app.start(&github, NOW + 10 * INTERVAL), None);
        assert_eq!(
            app.check_now(&github, NOW + 10 * INTERVAL),
            Ok(UpdateStatus::Off)
        );
        assert_eq!(github.requests().len(), 1, "끈 뒤에 요청했다");
    }

    #[test]
    fn start_requests_once_a_day() {
        let app = app(Some(true));
        let github = FakeGitHub::releases("v0.3.0");
        for (now, requests, why) in [
            (NOW, 1, "확인한 적이 없다"),
            (NOW + 1, 1, "방금 확인했다"),
            (NOW + INTERVAL - 1, 1, "24시간이 되기 전이다"),
            (NOW + INTERVAL, 2, "24시간이 지났다"),
            (NOW + INTERVAL + 1, 2, "간격은 새 확인부터 센다"),
            (NOW - INTERVAL, 3, "시계를 되돌렸다"),
            (NOW - INTERVAL + 1, 3, "되돌린 시계로 방금 확인했다"),
        ] {
            let before = github.requests().len();
            let event = app.start(&github, now);
            assert_eq!(github.requests().len(), requests, "{why}");
            let expected = (requests > before).then(|| AppEvent::UpdateAvailable {
                version: "0.3.0".to_owned(),
            });
            assert_eq!(event, expected, "{why}");
        }
    }

    #[test]
    fn check_now_ignores_the_interval_but_starts_a_new_one() {
        let app = app(Some(true));
        let github = FakeGitHub::releases("v0.3.0");
        for now in [NOW, NOW + 1] {
            assert_eq!(app.check_now(&github, now), Ok(available("0.3.0")));
        }
        assert_eq!(github.requests().len(), 2);

        assert_eq!(app.start(&github, NOW + INTERVAL), None);
        assert_eq!(github.requests().len(), 2, "바로 확인한 지 하루가 안 됐다");
    }

    #[test]
    fn failed_check_is_quiet_at_start_and_not_repeated_that_day() {
        let app = app(Some(true));
        let github = FakeGitHub::unreachable();
        assert_eq!(app.start(&github, NOW), None);
        assert_eq!(app.start(&github, NOW + 1), None);
        assert_eq!(github.requests().len(), 1);
        assert_eq!(
            app.library.with(|store| store.update_check()),
            Ok(UpdateCheck::On { last: Some(NOW) })
        );
    }

    #[test]
    fn requests_give_up_after_ten_seconds() {
        assert_eq!(
            config().build().timeouts().global,
            Some(Duration::from_secs(10))
        );
    }

    #[test]
    fn request_carries_only_the_app_name_and_version() {
        let github = FakeGitHub::releases("v0.3.0");
        app(Some(true)).start(&github, NOW);

        let requests = github.requests();
        let mut lines: Vec<String> = requests[0].lines().map(str::to_lowercase).collect();
        lines[1..].sort();
        assert_eq!(requests.len(), 1);
        assert_eq!(
            lines,
            [
                "get /repos/zzunsik/moon-page/releases/latest http/1.1",
                "",
                "accept: */*",
                "host: api.github.com",
                &format!("user-agent: moon-page/{}", app_version()),
            ]
        );
    }

    #[test]
    fn replies_become_a_status_or_network_unavailable() {
        let unavailable = || Err(AppError::from(ErrorCode::NetworkUnavailable));
        let moved = "Location: https://example.com/\r\n";
        for (github, expected, why) in [
            (
                FakeGitHub::releases("v0.2.1"),
                Ok(available("0.2.1")),
                "새 버전",
            ),
            (
                FakeGitHub::releases("v0.2.0"),
                Ok(UpdateStatus::UpToDate),
                "같은 버전",
            ),
            (
                FakeGitHub::replies(404, "", "{}"),
                Ok(UpdateStatus::UpToDate),
                "릴리스가 없다",
            ),
            (
                FakeGitHub::replies(403, "", "{}"),
                Ok(UpdateStatus::RateLimited),
                "요청 제한",
            ),
            (
                FakeGitHub::replies(429, "", "{}"),
                Ok(UpdateStatus::RateLimited),
                "요청 제한",
            ),
            (
                FakeGitHub::replies(500, "", "{}"),
                unavailable(),
                "서버 오류",
            ),
            (
                FakeGitHub::replies(302, moved, ""),
                unavailable(),
                "다른 주소로 넘긴다",
            ),
            (
                FakeGitHub::replies(200, "", "<html>"),
                unavailable(),
                "JSON이 아니다",
            ),
            (
                FakeGitHub::replies(
                    200,
                    "",
                    &format!(
                        r#"{{"tag_name":"v9.0.0","body":"{}"}}"#,
                        "a".repeat(1024 * 1024)
                    ),
                ),
                unavailable(),
                "너무 크다",
            ),
            (FakeGitHub::unreachable(), unavailable(), "연결되지 않는다"),
        ] {
            assert_eq!(app(Some(true)).check_now(&github, NOW), expected, "{why}");
            assert_eq!(github.requests().len(), 1, "{why}");
        }
    }

    #[test]
    fn only_newer_final_versions_are_announced() {
        for (tag, current, expected) in [
            ("v0.10.0", "0.9.0", Some("0.10.0")),
            ("v1.0.0", "1.0.0-rc.2", Some("1.0.0")),
            ("v0.1.9", "0.2.0", None),
            ("v0.3.0-rc.1", "0.2.0", None),
            ("v0.2.0+build.5", "0.2.0", None),
            ("v0.3.0+build.5", "0.2.0", Some("0.3.0")),
            ("0.3.0", "0.2.0", None),
            ("v0.3", "0.2.0", None),
            ("vnext", "0.2.0", None),
        ] {
            assert_eq!(
                newer(tag, current).as_deref(),
                expected,
                "{tag} ← {current}"
            );
        }
    }
}
