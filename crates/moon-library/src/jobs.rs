//! 뒤 작업 실행. 작업의 패닉은 그 작업만 실패시킨다(docs/architecture.md 2.5절, 8.3절).
//!
//! 취소할 수 있는 작업은 [`JobGroup`]에 맡긴다.

use std::io;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;

/// 동시에 도는 뒤 작업 수.
const WORKERS: usize = 2;

type Job = Box<dyn FnOnce() + Send>;

/// 작업이 패닉으로 끝났다. 내용은 패닉 훅이 로그에 남긴다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("작업이 패닉으로 끝났다")]
pub struct JobPanicked;

/// 뒤 작업을 작업 스레드에서 맡긴 순서대로 시작한다.
pub struct JobRunner {
    queue: Sender<Job>,
}

impl JobRunner {
    /// 작업 스레드를 띄운다.
    ///
    /// # Errors
    ///
    /// 운영체제가 스레드를 만들지 못하면 실패한다.
    pub fn new() -> io::Result<Self> {
        let (queue, jobs) = mpsc::channel::<Job>();
        let jobs = Arc::new(Mutex::new(jobs));
        for _ in 0..WORKERS {
            let jobs = Arc::clone(&jobs);
            thread::Builder::new()
                .name("moon-job".to_owned())
                .spawn(move || work(&jobs))?;
        }
        Ok(Self { queue })
    }

    /// 작업을 맡긴다. 결과는 돌려받은 [`JobHandle`]로 기다린다. 핸들을 버려도 작업은 돈다.
    pub fn spawn<T: Send + 'static>(
        &self,
        job: impl FnOnce() -> T + Send + 'static,
    ) -> JobHandle<T> {
        enqueue(&self.queue, job)
    }

    /// 함께 취소할 작업의 묶음을 만든다. 책을 열 때 하나 만들어 그 책의 작업을 모두 맡긴다.
    #[must_use]
    pub fn group(&self) -> JobGroup {
        JobGroup {
            queue: self.queue.clone(),
            cancel: Cancel::default(),
        }
    }
}

/// 함께 취소되는 작업들. 버리면 아직 끝나지 않은 작업이 모두 취소된다.
///
/// 취소는 표시만 한다. 작업이 블록마다 [`Cancel::is_cancelled`]를 보고 스스로 멈춘다.
/// 대기 중이던 작업도 시작은 하므로 처음에도 본다.
pub struct JobGroup {
    queue: Sender<Job>,
    cancel: Cancel,
}

/// 작업이 보는 취소 표시.
#[derive(Debug, Clone, Default)]
pub struct Cancel(Arc<AtomicBool>);

impl Cancel {
    /// 멈춰야 하는지 본다.
    #[must_use]
    pub fn is_cancelled(&self) -> bool {
        // 표시 하나만 주고받고 다른 값의 순서에 기대지 않는다.
        self.0.load(Ordering::Relaxed)
    }
}

impl JobGroup {
    /// 이 묶음의 작업으로 맡긴다. 순서와 결과는 [`JobRunner::spawn`]과 같다.
    pub fn spawn<T: Send + 'static>(
        &self,
        job: impl FnOnce(&Cancel) -> T + Send + 'static,
    ) -> JobHandle<T> {
        let cancel = self.cancel.clone();
        enqueue(&self.queue, move || job(&cancel))
    }
}

impl Drop for JobGroup {
    fn drop(&mut self) {
        self.cancel.0.store(true, Ordering::Relaxed);
    }
}

fn enqueue<T: Send + 'static>(
    queue: &Sender<Job>,
    job: impl FnOnce() -> T + Send + 'static,
) -> JobHandle<T> {
    let (sender, result) = mpsc::channel();
    // 패닉한 작업이 쥐던 값은 함께 버려진다. 나눠 쓰는 값은 Mutex가 오염(poison)으로 알린다.
    let job = move || {
        let outcome = catch_unwind(AssertUnwindSafe(job)).map_err(|_| JobPanicked);
        // 핸들을 버렸으면 받을 곳이 없다.
        let _ = sender.send(outcome);
    };
    // 작업 스레드는 실행기가 있는 동안 끝나지 않는다. 끝났더라도 join이 실패로 알린다.
    let _ = queue.send(Box::new(job));
    JobHandle { result }
}

fn work(jobs: &Mutex<Receiver<Job>>) {
    loop {
        // 잠금은 작업을 꺼낼 때만 잡는다. `while let`에 넣으면 작업이 도는 동안에도 쥔다.
        let next = jobs.lock().unwrap_or_else(PoisonError::into_inner).recv();
        let Ok(job) = next else { return };
        job();
    }
}

/// 맡긴 작업 하나.
pub struct JobHandle<T> {
    result: Receiver<Result<T, JobPanicked>>,
}

impl<T> JobHandle<T> {
    /// 작업이 끝날 때까지 기다린다.
    ///
    /// # Errors
    ///
    /// 작업이 패닉했으면 [`JobPanicked`]를 돌려준다.
    pub fn join(self) -> Result<T, JobPanicked> {
        self.result.recv().unwrap_or(Err(JobPanicked))
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;
    use std::time::Duration;

    use super::{JobPanicked, JobRunner, WORKERS};

    #[test]
    fn panicking_job_fails_alone() {
        let runner = JobRunner::new().unwrap();
        // 작업 스레드보다 많이 패닉해, 패닉이 스레드를 끝내면 뒤 작업이 돌지 못하게 한다.
        for _ in 0..=WORKERS {
            let failed = runner.spawn(|| -> u32 { panic!("시험용 패닉") });
            assert_eq!(
                failed.join(),
                Err(JobPanicked),
                "패닉한 작업은 실패로 끝난다"
            );
        }
        assert_eq!(
            runner.spawn(|| 7).join(),
            Ok(7),
            "패닉 뒤에 맡긴 작업은 끝까지 돈다"
        );
    }

    #[test]
    fn jobs_run_at_the_same_time() {
        let runner = JobRunner::new().unwrap();
        let (release, blocked) = mpsc::channel::<()>();
        let slow = runner.spawn(move || blocked.recv_timeout(Duration::from_secs(10)).is_ok());

        assert_eq!(
            runner.spawn(|| 7).join(),
            Ok(7),
            "한 작업이 오래 걸려도 다른 작업이 돈다"
        );
        release.send(()).unwrap();
        assert_eq!(slow.join(), Ok(true), "먼저 맡긴 작업이 아직 돌고 있었다");
    }
}
