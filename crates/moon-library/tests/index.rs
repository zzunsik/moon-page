//! 뒤에서 만드는 장 색인: 조각 읽기를 막지 않기, 취소, 진행률, 저장(docs/architecture.md 2.5절).

use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::{self, Cursor, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, Sender};
use std::time::{Duration, Instant};

use moon_library::index::{Progress, build_index};
use moon_library::jobs::{JobGroup, JobHandle, JobRunner};
use moon_library::store::{Cache, IndexKey};
use moon_text::chapter::{Entry, RULES_VERSION, Toc, TocKind};
use moon_text::encoding::{detect, read_head};
use moon_text::scan::{BLOCK_LEN, Format};
use moon_text::segment::Segments;
use rusqlite::Connection;
use tempfile::TempDir;

/// 막힌 시험이 끝없이 기다리지 않게 하는 시간. 통과할 때는 이만큼 기다리지 않는다.
const STUCK: Duration = Duration::from_secs(30);

/// 블록이 `blocks`개를 조금 넘는 지어낸 책.
fn write_book(dir: &TempDir, blocks: usize) -> PathBuf {
    let mut text = String::new();
    let mut chapter = 0;
    while text.len() <= blocks * BLOCK_LEN {
        chapter += 1;
        write!(text, "제{chapter}화\n\n").unwrap();
        for line in 0..120 {
            write!(
                text,
                "{chapter}번째 밤의 {line}번째 등불이 천천히 꺼졌다.\n\n"
            )
            .unwrap();
        }
    }
    let path = dir.path().join("book.txt");
    fs::write(&path, text).unwrap();
    path
}

fn format_of(path: &Path) -> Format {
    let mut file = File::open(path).unwrap();
    let head = read_head(&mut file).unwrap();
    let found = detect(&head, &mut file).unwrap();
    Format::read(&mut file, found.encoding, found.bom_len).unwrap()
}

/// 블록을 읽기 전마다 알리고, 허락을 받아야 읽는 파일.
struct Gated {
    file: File,
    position: u64,
    entered: Sender<u64>,
    permits: Receiver<()>,
}

impl Read for Gated {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        // 색인은 블록 경계를 넘겨 읽지 않으므로 블록마다 한 번씩 여기에 온다.
        if self.position.is_multiple_of(BLOCK_LEN as u64) {
            let _ = self.entered.send(self.position / BLOCK_LEN as u64);
            // 보내는 쪽을 버리면 끝까지 허락한 것이다.
            if self.permits.recv_timeout(STUCK) == Err(mpsc::RecvTimeoutError::Timeout) {
                return Err(io::ErrorKind::TimedOut.into());
            }
        }
        let read = self.file.read(buffer)?;
        self.position += read as u64;
        Ok(read)
    }
}

impl Seek for Gated {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        self.position = self.file.seek(to)?;
        Ok(self.position)
    }
}

/// 뒤에서 도는 색인과 그것을 붙잡는 손잡이.
struct Running {
    result: JobHandle<io::Result<Option<Toc>>>,
    /// 읽으려는 블록의 번호.
    entered: Receiver<u64>,
    permits: Sender<()>,
    /// 색인이 받은 바이트 수.
    received: Receiver<usize>,
}

fn start_gated(group: &JobGroup, path: &Path, format: Format) -> Running {
    let (entered_sender, entered) = mpsc::channel();
    let (permits, permits_receiver) = mpsc::channel();
    let (received_sender, received) = mpsc::channel();
    let mut file = Gated {
        file: File::open(path).unwrap(),
        position: 0,
        entered: entered_sender,
        permits: permits_receiver,
    };
    let result = group.spawn(move |cancel| {
        build_index(
            &mut file,
            format,
            cancel,
            |bytes| received_sender.send(bytes.len()).unwrap(),
            |_| {},
        )
    });
    Running {
        result,
        entered,
        permits,
        received,
    }
}

impl Running {
    fn wait_for_block(&self, block: u64) {
        assert_eq!(self.entered.recv_timeout(STUCK), Ok(block));
    }

    /// 막지 않고 끝까지 돌린다.
    fn finish(self) -> Option<Toc> {
        drop(self.permits);
        self.result.join().unwrap().unwrap()
    }
}

#[test]
fn saved_position_opens_before_the_index_reads_anything() {
    let dir = tempfile::tempdir().unwrap();
    let path = write_book(&dir, 3);
    let format = format_of(&path);
    let runner = JobRunner::new().unwrap();
    let group = runner.group();
    let index = start_gated(&group, &path, format);
    index.wait_for_block(0);

    // 색인은 첫 블록을 기다리는 중이다.
    let saved = fs::metadata(&path).unwrap().len() / 2;
    let mut file = File::open(&path).unwrap();
    let segment = Segments::new(&mut file, format, None)
        .unwrap()
        .at(saved)
        .unwrap();

    assert!(segment.range.contains(&saved));
    assert!(segment.place_of(saved).is_some());
    assert_eq!(segment.chapter, None, "색인 전에는 장을 모른다");
    assert!(index.received.try_recv().is_err(), "색인이 먼저 읽었다");
    assert!(index.finish().is_some());
}

#[test]
fn segments_keep_coming_while_both_workers_are_indexing() {
    let dir = tempfile::tempdir().unwrap();
    let path = write_book(&dir, 3);
    let format = format_of(&path);
    let runner = JobRunner::new().unwrap();
    let group = runner.group();
    // 작업 스레드 둘이 모두 색인 중이다. 조각 읽기가 작업 대기열이나 색인을 기다리면 여기서 막힌다.
    let indexes = [0, 1].map(|_| start_gated(&group, &path, format));

    let mut file = File::open(&path).unwrap();
    let mut segments = Segments::new(&mut file, format, None).unwrap();
    let mut from = 0;
    for block in 0..4 {
        for index in &indexes {
            index.wait_for_block(block);
        }
        // 두 색인이 이 블록에서 멈춰 있는 동안 두 번 넘긴다.
        for _ in 0..2 {
            let segment = segments.next(from).unwrap().expect("책이 남아 있다");
            assert_eq!(segment.range.start, from);
            from = segment.range.end;
        }
        for index in &indexes {
            index.permits.send(()).unwrap();
        }
    }
    let [first, second] = indexes.map(|index| index.finish().expect("취소하지 않았다"));
    assert_eq!(first.kind, TocKind::Chapters);
    assert_eq!(first, second);
}

#[test]
fn closing_a_book_stops_its_index_within_a_block() {
    let dir = tempfile::tempdir().unwrap();
    let path = write_book(&dir, 6);
    let format = format_of(&path);
    let runner = JobRunner::new().unwrap();
    let (closed, open) = (runner.group(), runner.group());
    let cancelled = start_gated(&closed, &path, format);
    let other = start_gated(&open, &path, format);
    // 작업 스레드가 둘 다 바빠 시작하지 못한 작업도 취소된다.
    let waiting = start_gated(&closed, &path, format);
    for block in 0..2 {
        cancelled.wait_for_block(block);
        cancelled.permits.send(()).unwrap();
    }
    cancelled.wait_for_block(2);

    drop(closed);

    let Running {
        result,
        entered,
        permits,
        received,
    } = cancelled;
    drop(permits);
    assert_eq!(result.join().unwrap().unwrap(), None);
    assert_eq!(entered.try_iter().count(), 0, "취소한 뒤 새 블록을 읽었다");
    let received: Vec<usize> = received.try_iter().collect();
    assert_eq!(received, [BLOCK_LEN; 2], "취소한 뒤 읽은 블록을 처리했다");

    assert!(
        waiting.entered.recv_timeout(STUCK).is_err(),
        "취소한 작업이 파일을 읽었다"
    );
    assert_eq!(waiting.finish(), None);
    assert!(other.finish().is_some(), "다른 책의 색인까지 멈췄다");
}

#[test]
fn whole_file_passes_through_the_hash_slot() {
    let dir = tempfile::tempdir().unwrap();
    let path = write_book(&dir, 2);
    let format = format_of(&path);
    let runner = JobRunner::new().unwrap();
    let mut file = File::open(&path).unwrap();
    let hashed = runner.group().spawn(|_| ()).join();
    assert_eq!(hashed, Ok(()), "묶음을 버려도 실행기는 돈다");

    let group = runner.group();
    let job = group.spawn(move |cancel| {
        let mut hash = blake3::Hasher::new();
        let on_bytes = |bytes: &[u8]| {
            hash.update(bytes);
        };
        build_index(&mut file, format, cancel, on_bytes, |_| {}).unwrap();
        hash.finalize()
    });
    assert_eq!(
        job.join().unwrap(),
        blake3::hash(&fs::read(&path).unwrap()),
        "색인을 만들며 구한 해시가 파일 해시와 다르다"
    );
}

#[test]
fn progress_is_reported_at_most_ten_times_a_second() {
    // 줄이 길면 블록마다 할 일이 거의 없어, 간격을 지키지 않으면 곧바로 잇달아 알린다.
    let line = [vec![b'a'; BLOCK_LEN / 2], b"\n".to_vec()].concat();
    let bytes = line.repeat(40);
    let total = bytes.len() as u64;
    let mut file = Cursor::new(bytes);
    let format = Format::read(
        &mut file,
        detect(b"a", &mut Cursor::new(b"a")).unwrap().encoding,
        0,
    )
    .unwrap();
    let runner = JobRunner::new().unwrap();
    let group = runner.group();
    let job = group.spawn(move |cancel| {
        let mut reports = Vec::new();
        let on_progress = |one| reports.push((Instant::now(), one));
        build_index(&mut file, format, cancel, |_| {}, on_progress).unwrap();
        reports
    });
    let reports: Vec<(Instant, Progress)> = job.join().unwrap();

    assert_eq!(
        reports[0].1,
        Progress {
            done_bytes: BLOCK_LEN as u64,
            total_bytes: total
        },
        "첫 블록을 읽으면 바로 알린다"
    );
    for pair in reports.windows(2) {
        let gap = pair[1].0 - pair[0].0;
        assert!(
            gap >= Duration::from_millis(100),
            "{gap:?} 만에 다시 알렸다"
        );
        assert!(pair[0].1.done_bytes < pair[1].1.done_bytes);
        assert!(pair[1].1.done_bytes <= total);
    }
}

const KEY: IndexKey<'_> = IndexKey {
    file_id: &[7; 32],
    encoding: "UTF-8",
    unwrap: true,
};

fn toc(kind: TocKind) -> Toc {
    let entry = |offset, title: &str| Entry {
        offset,
        title: title.to_owned(),
    };
    Toc {
        kind,
        entries: vec![
            entry(3, "제1화 등대"),
            entry(70_000, ""),
            entry(u64::from(u32::MAX) + 5, "제2화 🌙"),
        ],
    }
}

#[test]
fn saved_index_is_reused_after_reopening() {
    let dir = tempfile::tempdir().unwrap();
    let cache = Cache::open(dir.path(), RULES_VERSION).unwrap();
    assert_eq!(cache.index(KEY).unwrap(), None);
    cache.save_index(KEY, &toc(TocKind::Parts)).unwrap();
    // 같은 책을 다시 색인하면 새것으로 바꾼다.
    cache.save_index(KEY, &toc(TocKind::Chapters)).unwrap();
    drop(cache);

    let cache = Cache::open(dir.path(), RULES_VERSION).unwrap();
    assert_eq!(cache.index(KEY).unwrap(), Some(toc(TocKind::Chapters)));
    let others = [
        IndexKey {
            file_id: &[8; 32],
            ..KEY
        },
        IndexKey {
            encoding: "EUC-KR",
            ..KEY
        },
        IndexKey {
            unwrap: false,
            ..KEY
        },
    ];
    for other in others {
        assert_eq!(cache.index(other).unwrap(), None, "{other:?}");
    }
    drop(cache);

    let cache = Cache::open(dir.path(), RULES_VERSION + 1).unwrap();
    assert_eq!(cache.index(KEY).unwrap(), None, "옛 규칙의 색인을 썼다");
}

#[test]
fn unreadable_index_is_treated_as_missing() {
    let dir = tempfile::tempdir().unwrap();
    let cache = Cache::open(dir.path(), RULES_VERSION).unwrap();
    let other = Connection::open(dir.path().join("cache.db")).unwrap();
    let broken: [&[u8]; 4] = [
        // 위치가 잘림
        &[1, 0, 0],
        // 제목 길이보다 짧음
        &[1, 0, 0, 0, 0, 0, 0, 0, 9, 0, b'a'],
        // UTF-8이 아닌 제목
        &[1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0xff],
        // 위치가 거꾸로임
        &[2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    ];
    for entries in broken {
        cache.save_index(KEY, &toc(TocKind::Chapters)).unwrap();
        other
            .execute("UPDATE chapter_index SET entries = ?1", [entries])
            .unwrap();
        assert_eq!(cache.index(KEY).unwrap(), None, "{entries:?}");
    }

    // UTF-8이 아닌 종류
    other
        .execute_batch(
            "PRAGMA ignore_check_constraints = ON;
             UPDATE chapter_index SET kind = CAST(x'ff' AS TEXT);",
        )
        .unwrap();
    assert!(matches!(cache.index(KEY), Ok(None)));
    cache.save_index(KEY, &toc(TocKind::Chapters)).unwrap();
    assert_eq!(cache.index(KEY).unwrap(), Some(toc(TocKind::Chapters)));
}
