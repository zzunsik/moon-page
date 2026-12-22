//! `clippy.toml`의 네트워크 금지가 살아 있는지 본다.
//!
//! `#[expect]`는 린트가 울리지 않으면 경고를 낸다. 그래서 금지 목록에서 항목이 빠지면 `npm run clippy`가 실패한다.
//! 아래 함수는 부르지 않는다.
#![allow(dead_code)]

#[expect(clippy::disallowed_types)]
fn std_tcp() -> std::io::Result<std::net::TcpStream> {
    unreachable!()
}

#[expect(clippy::disallowed_types)]
fn std_listener() -> std::io::Result<std::net::TcpListener> {
    unreachable!()
}

#[expect(clippy::disallowed_types)]
fn std_udp() -> std::io::Result<std::net::UdpSocket> {
    unreachable!()
}

#[expect(clippy::disallowed_methods)]
fn std_lookup() -> bool {
    std::net::ToSocketAddrs::to_socket_addrs("localhost:80").is_ok()
}

#[expect(clippy::disallowed_methods)]
fn ureq_get() -> bool {
    ureq::get("http://localhost").call().is_ok()
}

#[expect(clippy::disallowed_types)]
fn ureq_agent() -> Option<ureq::Agent> {
    None
}

#[expect(clippy::disallowed_types)]
fn ureq_request_builder() -> Option<ureq::RequestBuilder<()>> {
    None
}

/// `#[expect]`는 한 번만 울려도 만족하므로 항목마다 따로 단다.
fn ureq_functions() {
    #[expect(clippy::disallowed_methods)]
    let _ = ureq::agent;
    #[expect(clippy::disallowed_methods)]
    let _ = ureq::connect::<&str>;
    #[expect(clippy::disallowed_methods)]
    let _ = ureq::delete::<&str>;
    #[expect(clippy::disallowed_methods)]
    let _ = ureq::head::<&str>;
    #[expect(clippy::disallowed_methods)]
    let _ = ureq::options::<&str>;
    #[expect(clippy::disallowed_methods)]
    let _ = ureq::patch::<&str>;
    #[expect(clippy::disallowed_methods)]
    let _ = ureq::post::<&str>;
    #[expect(clippy::disallowed_methods)]
    let _ = ureq::put::<&str>;
    #[expect(clippy::disallowed_methods)]
    let _ = ureq::trace::<&str>;
}

#[expect(clippy::disallowed_methods)]
fn ureq_run(request: ureq::http::Request<()>) -> bool {
    ureq::run(request).is_ok()
}

#[expect(clippy::disallowed_methods)]
fn ureq_config_new_agent(config: &ureq::config::Config) {
    let _ = config.new_agent();
}

#[expect(clippy::disallowed_methods)]
fn ureq_with_default_agent(request: ureq::http::Request<()>) {
    let _ = ureq::RequestExt::with_default_agent(request);
}
