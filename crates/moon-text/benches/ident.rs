//! 전체 해시와 보조 해시 시간(NF-PERF-09). 결과는 `docs/perf/`에 조건과 함께 적는다.
//! 실행: `cargo bench -p moon-text --bench ident`
//!
//! 파일은 돌 때 만들고 끝나면 지운다. 방금 만든 파일이라 디스크 캐시가 데워진 상태다.

use std::fs::{self, File};
use std::io::Read;
use std::path::Path;
use std::time::Duration;

use criterion::{BenchmarkId, Criterion, Throughput, criterion_group, criterion_main};
use moon_text::encoding::SAMPLE_LEN;
use moon_text::ident::{Digest, FileHasher, aux_hash};
use moon_text::scan::BLOCK_LEN;

/// 색인처럼 1MB씩 읽으며 해시한다.
fn hash_file(path: &Path) -> Digest {
    let mut file = File::open(path).expect("시험 파일을 열지 못했다");
    let mut buffer = vec![0; BLOCK_LEN];
    let mut hasher = FileHasher::default();
    loop {
        let read = file.read(&mut buffer).expect("시험 파일을 읽지 못했다");
        if read == 0 {
            return hasher.finish();
        }
        hasher.update(&buffer[..read]);
    }
}

fn bench(c: &mut Criterion) {
    // 내용은 해시 시간에 영향을 주지 않는다. 0이 아닌 값이면 된다.
    let bytes: Vec<u8> = (0..100_000_000_u32).map(|n| (n % 251) as u8).collect();

    let mut group = c.benchmark_group("full_hash");
    for megabytes in [1, 20, 100] {
        let name = format!("ident-{megabytes}.bin");
        let path = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
        fs::write(&path, &bytes[..megabytes * 1_000_000]).expect("시험 파일을 쓰지 못했다");
        group.throughput(Throughput::Bytes(megabytes as u64 * 1_000_000));
        group.bench_function(BenchmarkId::from_parameter(format!("{megabytes}MB")), |b| {
            b.iter(|| hash_file(&path));
        });
        let _ = fs::remove_file(&path);
    }
    group.finish();

    c.bench_function("aux_hash", |b| b.iter(|| aux_hash(&bytes[..SAMPLE_LEN])));
}

criterion_group! {
    name = benches;
    config = Criterion::default()
        .warm_up_time(Duration::from_millis(500))
        .measurement_time(Duration::from_secs(2));
    targets = bench
}
criterion_main!(benches);
