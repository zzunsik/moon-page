//! 64KB 표본의 감지와 디코드 시간. 결과는 `docs/perf/`에 조건과 함께 적는다.
//! 실행: `cargo bench -p moon-text --bench encoding`

#[path = "../tests/common/mod.rs"]
mod common;

use std::hint::black_box;
use std::io::Cursor;
use std::time::Duration;

use criterion::{Criterion, Throughput, criterion_group, criterion_main};
use encoding_rs::{EUC_KR, Encoding, UTF_8, UTF_16LE};
use moon_text::encoding::{SAMPLE_LEN, decode, detect};

fn samples() -> [(&'static str, &'static Encoding, Vec<u8>); 3] {
    let text = common::novel(24, 200);
    let mut samples = [
        ("utf8", UTF_8, text.clone().into_bytes()),
        ("utf16le_nobom", UTF_16LE, common::utf16le(&text)),
        // chardetng까지 가는 가장 느린 길이다.
        ("cp949", EUC_KR, common::encode(EUC_KR, &text)),
    ];
    for (name, _, bytes) in &mut samples {
        assert!(bytes.len() > SAMPLE_LEN, "{name} 시료가 64KB보다 작다");
        bytes.truncate(SAMPLE_LEN);
    }
    samples
}

fn bench(c: &mut Criterion) {
    let samples = samples();

    let mut group = c.benchmark_group("detect_64kb");
    group.throughput(Throughput::Bytes(SAMPLE_LEN as u64));
    for (name, encoding, head) in &samples {
        // 시료가 의도한 길로 가는지 먼저 본다.
        let found = detect(head, &mut Cursor::new(head)).expect("시료를 감지하지 못했다");
        assert_eq!(found.encoding, *encoding, "{name}");
        group.bench_function(*name, |b| {
            b.iter(|| detect(black_box(head), &mut Cursor::new(head)));
        });
    }
    group.finish();

    let mut group = c.benchmark_group("decode_64kb");
    group.throughput(Throughput::Bytes(SAMPLE_LEN as u64));
    for (name, encoding, head) in &samples {
        group.bench_function(*name, |b| b.iter(|| decode(encoding, black_box(head))));
    }
    group.finish();
}

criterion_group! {
    name = benches;
    // 한 항목이 수 ms 이하라 기본값(8초)보다 짧게 재도 표본 100개가 찬다.
    config = Criterion::default()
        .warm_up_time(Duration::from_secs(1))
        .measurement_time(Duration::from_secs(3));
    targets = bench
}
criterion_main!(benches);
