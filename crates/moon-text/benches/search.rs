//! 50MB 책에서 찾는 시간(NF-PERF-10). 결과는 `docs/perf/`에 조건과 함께 적는다.
//! 실행: `cargo bench -p moon-text --bench search`
//!
//! 시험 파일은 돌 때 만들고 끝나면 지운다. 방금 만든 파일이라 디스크 캐시가 데워진 상태다.

#[path = "../tests/common/mod.rs"]
mod common;

use std::fs::{self, File};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::time::Duration;

use criterion::{
    BenchmarkId, Criterion, SamplingMode, Throughput, criterion_group, criterion_main,
};
use encoding_rs::{EUC_KR, Encoding, UTF_8};
use moon_text::scan::Format;
use moon_text::search::{Query, Step, search};

const LEN: usize = 50_000_000;
/// 책의 맨 끝에만 있는 말. 여기까지 가면 책을 다 본 것이다.
const LAST: &str = "맨끝에만있는말";

struct Book {
    encoding: &'static Encoding,
    path: PathBuf,
    len: u64,
}

impl Drop for Book {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

/// 문장마다 문단 하나인 지어낸 책. 크기는 UTF-8 기준이다.
fn book(encoding: &'static Encoding) -> Book {
    let mut rng = common::Rng::new(40);
    let mut text = String::with_capacity(LEN + 1_000);
    while text.len() < LEN {
        text.push_str(&common::sentence(&mut rng));
        text.push_str("\n\n");
    }
    text.push_str(LAST);
    let file_name = format!("search-{}.txt", encoding.name());
    let path = Path::new(env!("CARGO_TARGET_TMPDIR")).join(file_name);
    let bytes = common::encode(encoding, &text);
    fs::write(&path, &bytes).expect("시험 파일을 쓰지 못했다");
    Book {
        encoding,
        path,
        len: bytes.len() as u64,
    }
}

/// 첫 결과까지 찾고 멈춘다. 결과의 원본 바이트를 돌려준다.
fn first(book: &Book, query: &Query) -> Option<u64> {
    let mut file = File::open(&book.path).expect("시험 파일을 열지 못했다");
    let format = Format::read(&mut file, book.encoding, 0).expect("문단 형태를 판정하지 못했다");
    let mut found = None;
    search(&mut file, format, query, |step| match step {
        Step::Read(_) => ControlFlow::Continue(()),
        Step::Hit(hit) => {
            found = Some(hit.byte);
            ControlFlow::Break(())
        }
    })
    .expect("찾지 못했다");
    found
}

fn bench(c: &mut Criterion) {
    let books = [UTF_8, EUC_KR].map(book);
    let mut group = c.benchmark_group("search_50MB");
    // 끝까지 찾으면 한 번에 1초 안팎이라 표본마다 한 번씩만 돌린다.
    group.sample_size(10).sampling_mode(SamplingMode::Flat);
    for (name, text) in [("first_hit", "다"), ("whole_book", LAST)] {
        let query = Query::new(text).expect("받는 검색어다");
        for book in &books {
            let byte = first(book, &query).expect("결과가 있다");
            assert_eq!(name == "whole_book", byte > book.len / 2);
            if name == "whole_book" {
                group.throughput(Throughput::Bytes(book.len));
            }
            group.bench_function(BenchmarkId::new(name, book.encoding.name()), |b| {
                b.iter(|| first(book, &query));
            });
        }
    }
    group.finish();
}

criterion_group! {
    name = benches;
    config = Criterion::default()
        .warm_up_time(Duration::from_millis(500))
        .measurement_time(Duration::from_secs(2));
    targets = bench
}
criterion_main!(benches);
