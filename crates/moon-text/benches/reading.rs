//! 첫 조각과 장 색인 시간(NF-PERF-04, NF-PERF-05). 결과는 `docs/perf/`에 조건과 함께 적는다.
//! 실행: `cargo bench -p moon-text --bench reading`
//!
//! 시험 파일은 돌 때 만들고 끝나면 지운다. 방금 만든 파일이라 디스크 캐시가 데워진 상태다.

#[path = "../tests/common/mod.rs"]
mod common;

use std::fmt::Write;
use std::fs::{self, File};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::time::Duration;

use criterion::{
    BenchmarkId, Criterion, SamplingMode, Throughput, criterion_group, criterion_main,
};
use encoding_rs::{EUC_KR, Encoding, UTF_8};
use moon_text::chapter::Toc;
use moon_text::encoding::{detect, read_head};
use moon_text::scan::{Format, build_toc};
use moon_text::segment::{Segment, Segments};

const MB: usize = 1_000_000;

struct Book {
    name: String,
    path: PathBuf,
    len: u64,
}

impl Drop for Book {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

/// 장 하나가 약 6KB인 지어낸 책. 크기는 UTF-8 기준이다(docs/formats.md 7.1절).
fn book(encoding: &'static Encoding, megabytes: usize) -> Book {
    let mut rng = common::Rng::new(27);
    let mut text = String::with_capacity(megabytes * MB + 10_000);
    let mut chapter = 0;
    while text.len() < megabytes * MB {
        chapter += 1;
        write!(text, "제{chapter}화\n\n").expect("String에는 늘 쓸 수 있다");
        for _ in 0..60 {
            text.push_str(&common::sentence(&mut rng));
            text.push_str("\n\n");
        }
    }
    let name = format!("{}/{megabytes}MB", encoding.name());
    let file_name = format!("reading-{}-{megabytes}.txt", encoding.name());
    let path = Path::new(env!("CARGO_TARGET_TMPDIR")).join(file_name);
    let bytes = common::encode(encoding, &text);
    fs::write(&path, &bytes).expect("시험 파일을 쓰지 못했다");
    Book {
        name,
        path,
        len: bytes.len() as u64,
    }
}

/// 파일을 열어 인코딩과 문단 형태를 알아낸다.
fn open(path: &Path) -> (File, Format) {
    let mut file = File::open(path).expect("시험 파일을 열지 못했다");
    let head = read_head(&mut file).expect("앞부분을 읽지 못했다");
    let found = detect(&head, &mut file).expect("인코딩을 감지하지 못했다");
    let format = Format::read(&mut file, found.encoding, found.bom_len)
        .expect("문단 형태를 판정하지 못했다");
    (file, format)
}

fn open_at(path: &Path, byte: u64) -> Segment {
    let (mut file, format) = open(path);
    Segments::new(&mut file, format, None)
        .and_then(|mut segments| segments.at(byte))
        .expect("조각을 읽지 못했다")
}

fn index(path: &Path) -> Toc {
    let (mut file, format) = open(path);
    build_toc(&mut file, format, |_| ControlFlow::Continue(()))
        .expect("색인을 만들지 못했다")
        .expect("멈추지 않았다")
}

fn bench(c: &mut Criterion) {
    let encodings = [UTF_8, EUC_KR];

    let books: Vec<Book> = encodings
        .iter()
        .flat_map(|encoding| [10, 50, 100].map(|megabytes| book(encoding, megabytes)))
        .collect();

    for (group, position) in [("open_at_start", 0), ("open_at_saved_position", 2)] {
        let mut group = c.benchmark_group(group);
        for book in books.iter().filter(|book| !book.name.ends_with("50MB")) {
            let byte = book.len * position / 3;
            assert!(!open_at(&book.path, byte).paragraphs.is_empty());
            group.bench_function(BenchmarkId::from_parameter(&book.name), |b| {
                b.iter(|| open_at(&book.path, byte));
            });
        }
        group.finish();
    }

    let mut group = c.benchmark_group("index");
    // 한 번에 1초 안팎이라 표본마다 한 번씩만 돌린다.
    group.sample_size(10).sampling_mode(SamplingMode::Flat);
    for book in books.iter().filter(|book| !book.name.ends_with("10MB")) {
        assert!(index(&book.path).entries.len() > 1_000, "장을 잡지 못했다");
        group.throughput(Throughput::Bytes(book.len));
        group.bench_function(BenchmarkId::from_parameter(&book.name), |b| {
            b.iter(|| index(&book.path));
        });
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
