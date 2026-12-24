//! 창의 자리와 크기를 기억했다가 다음에 그대로 연다(docs/architecture.md 6.6절).
//!
//! 창은 숨긴 채로 만들고(`tauri.conf.json`의 `visible`), 자리와 크기를 맞추고 고른 테마의 바탕색을 칠한 뒤에
//! 보인다. 창이 바뀌면 잠잠해진 뒤에 저장하고, 끝날 때 한 번 더 저장한다. Windows를 끄거나 앱이 갑자기
//! 끝나도 남는다.

use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::Duration;

use moon_library::store::{Settings, StoreError, WindowState};
use tauri::{
    AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize, Webview, WebviewWindow, Window,
    WindowEvent,
};

use crate::library::Library;
use crate::{backdrop, os, perf};

/// 저장한 상태를 기다리는 상한. 저장소를 여는 일이 길어져도(스키마 올리기 등) 창은 뜬다.
const WAIT: Duration = Duration::from_millis(500);
/// 창이 이만큼 가만히 있으면 저장한다.
///
/// 창을 최대화하면 옮겨졌다는 알림이 최대화했다는 것보다 먼저 온다. 바로 읽으면 최대화한 자리를 보통
/// 창의 자리로 잘못 안다.
const QUIET: Duration = Duration::from_millis(300);

/// `tauri.conf.json`의 가장 작은 창.
const MIN_SIZE: (f64, f64) = (800.0, 600.0);
/// 화면 끝에 붙인 창은 보이지 않는 테두리만큼 화면을 벗어난다. 이만큼은 벗어난 것으로 보지 않는다.
const EDGE: f64 = 16.0;
/// 제목 표시줄이 이만큼 보여야 마우스로 잡아 옮길 수 있다.
const TITLE_BAR: (f64, f64) = (120.0, 32.0);

/// 앱이 도는 동안 아는 창 상태.
pub struct WindowMemory {
    changed: Sender<()>,
    states: Mutex<States>,
}

/// 창을 보이기 전에는 둘 다 `None`이다.
#[derive(Default)]
struct States {
    now: Option<WindowState>,
    /// 저장된 것으로 치는 상태. 처음에는 창을 연 직후의 것이다. 모니터를 잠시 뺀 채로 켰다 꺼도
    /// 사용자가 창을 바꾸지 않았으면 전에 저장한 자리가 남는다.
    saved: Option<WindowState>,
}

/// 창을 보이기 전에 저장소에서 읽는 것. 읽지 못한 것은 처음 켰을 때의 값이다.
#[derive(Debug, Default, PartialEq)]
struct Saved {
    window: Option<WindowState>,
    settings: Settings,
}

impl WindowMemory {
    fn with<T>(&self, work: impl FnOnce(&mut States) -> T) -> T {
        work(&mut self.states.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

impl States {
    fn unsaved(&self) -> Option<WindowState> {
        self.now.filter(|_| self.now != self.saved)
    }
}

/// 창을 만든 뒤에 부른다. 저장한 상태를 읽어 창을 맞추고 보인다. 기다리지 않고 돌아온다.
pub fn start(app: &AppHandle) {
    let (changed, changes) = mpsc::channel();
    app.manage(WindowMemory {
        changed,
        states: Mutex::default(),
    });
    let worker = app.clone();
    let started = thread::Builder::new()
        .name("moon-window".to_owned())
        .spawn(move || {
            let saved = load(&worker);
            on_main_thread(&worker, move |app| open(app, saved));
            keep_saving(&worker, &changes);
        });
    // 스레드가 없으면 기억하지 못할 뿐이고 창은 보여야 한다.
    if started.is_err() {
        log::error!("창 상태를 저장할 스레드를 만들지 못했다");
        open(app, Saved::default());
    }
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let Some(memory) = window.try_state::<WindowMemory>() else {
        return;
    };
    match event {
        WindowEvent::Moved(_)
        | WindowEvent::Resized(_)
        | WindowEvent::ScaleFactorChanged { .. } => {
            let _ = memory.changed.send(());
        }
        // 닫히고 나면 볼 창이 없다.
        WindowEvent::CloseRequested { .. } => remember(window.app_handle()),
        _ => {}
    }
}

/// 마지막 상태를 저장한다. 읽던 위치를 쓴 뒤, 저장소를 닫기 전에 부른다.
pub fn save(app: &AppHandle) {
    let (Some(memory), Some(library)) = (
        app.try_state::<WindowMemory>(),
        app.try_state::<Arc<Library>>(),
    ) else {
        return;
    };
    if memory.with(|states| states.unsaved()).is_none() {
        return;
    }
    // 실패는 저장소가 로그에 남긴다. 저장소를 쥔 뒤에 읽어야 끝낼 때의 저장을 옛 값이 덮지 않는다.
    let _ = library.with(|store| {
        let Some(state) = memory.with(|states| states.unsaved()) else {
            return Ok(());
        };
        store.save_window_state(&state)?;
        memory.with(|states| states.saved = Some(state));
        Ok(())
    });
}

/// 창을 보이기 전에 읽을 것을 읽는다. 저장소가 늦게 열리면 기다리지 않는다.
fn load(app: &AppHandle) -> Saved {
    let Some(library) = app.try_state::<Arc<Library>>() else {
        return Saved::default();
    };
    let library = Arc::clone(&library);
    within(WAIT, move || read(&library)).unwrap_or_else(|| {
        log::warn!("저장소가 늦게 열려 창을 기본 크기와 바탕색으로 연다");
        Saved::default()
    })
}

/// 저장소를 열지 못한 것과 깨진 테마 값은 저장소와 `settings_get`이 로그에 남긴다.
fn read(library: &Library) -> Saved {
    let window = library.with(|store| match store.window_state() {
        Err(StoreError::InvalidSetting) => {
            log::warn!("깨진 설정 값이라 쓰지 않는다: window.state");
            Ok(None)
        }
        other => other,
    });
    let settings = library.with(|store| store.settings());
    Saved {
        window: window.ok().flatten(),
        settings: settings.map(|loaded| loaded.settings).unwrap_or_default(),
    }
}

/// `work`를 다른 스레드에서 하고 `limit`까지 기다린다. 넘기면 `None`이고 `work`는 계속 돈다.
fn within<T: Send + 'static>(
    limit: Duration,
    work: impl FnOnce() -> T + Send + 'static,
) -> Option<T> {
    let (sender, result) = mpsc::channel();
    tauri::async_runtime::spawn_blocking(move || {
        // 늦으면 받을 곳이 없다.
        let _ = sender.send(work());
    });
    result.recv_timeout(limit).ok()
}

/// 메인 스레드에서 하고 끝나기를 기다린다. 앱이 끝나는 중이면 `None`이다.
fn on_main_thread<T: Send + 'static>(
    app: &AppHandle,
    work: impl FnOnce(&AppHandle) -> T + Send + 'static,
) -> Option<T> {
    let (sender, result) = mpsc::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = sender.send(work(&handle));
    })
    .ok()?;
    result.recv().ok()
}

/// 창을 맞추고 칠한 뒤 보인다. 웹뷰의 화면을 기다리지 않으므로 웹뷰가 실패해도 창은 뜬다. 창 조작이 바로
/// 끝나도록 메인 스레드에서 부른다.
fn open(app: &AppHandle, saved: Saved) {
    let Some(window) = app.get_webview_window(os::MAIN_WINDOW) else {
        return;
    };
    backdrop::paint(&window, &saved.settings);
    let state = arrange(&window, saved.window);
    if backdrop::show_window(&window).is_err() {
        log::error!("창을 보이지 못했다");
    }
    // 숨긴 채로 만든 창은 초점을 받지 못했다. 웹뷰를 숨긴 동안 창이 받은 초점은 웹뷰로 넘어가지 않았다.
    let _ = window.set_focus();
    let _ = AsRef::<Webview>::as_ref(&window).set_focus();
    perf::mark("window_shown");

    let opened = state.map(|state| observe(&window, state));
    app.state::<WindowMemory>().with(|states| {
        *states = States {
            now: opened,
            saved: opened,
        };
    });
}

/// 창을 저장한 자리와 크기로 맞춘다. 저장한 것이 없으면 처음 자리에서 화면에 맞춘다.
fn arrange(window: &WebviewWindow, saved: Option<WindowState>) -> Option<WindowState> {
    let position = window.outer_position().ok()?;
    let (inner, outer) = (window.inner_size().ok()?, window.outer_size().ok()?);
    let scale = window.scale_factor().ok()?;
    let mut state = saved.unwrap_or(WindowState {
        x: position.x,
        y: position.y,
        width: f64::from(inner.width) / scale,
        height: f64::from(inner.height) / scale,
        maximized: false,
    });
    let frame = (
        f64::from(outer.width.saturating_sub(inner.width)) / scale,
        f64::from(outer.height.saturating_sub(inner.height)) / scale,
    );

    // 모니터를 알 수 없으면 창을 건드리지 않는다.
    let place = place(&state, frame, &screens(window))?;
    let at = PhysicalPosition::new(place.x, place.y);
    let size = PhysicalSize::new(place.width, place.height);
    if at != position || size != inner {
        // 배율이 다른 모니터로 옮기면 창이 스스로 크기를 바꾼다. 옮긴 뒤에 크기를 정하고 자리를 다시 잡는다.
        let moved = window
            .set_position(at)
            .and_then(|()| window.set_size(size))
            .and_then(|()| window.set_position(at));
        if moved.is_err() {
            log::warn!("창을 저장한 자리로 옮기지 못했다");
        }
    }
    // 숨긴 창은 보일 때 최대화된다. 자리를 옮기면 최대화가 풀리므로 마지막에 한다.
    if state.maximized && window.maximize().is_err() {
        log::warn!("창을 최대화하지 못했다");
    }
    (state.x, state.y) = (place.x, place.y);
    state.width = f64::from(place.width) / place.scale;
    state.height = f64::from(place.height) / place.scale;
    Some(state)
}

/// 창이 바뀌고 잠잠해질 때마다 저장한다. 앱이 끝날 때까지 돈다.
fn keep_saving(app: &AppHandle, changes: &Receiver<()>) {
    while changes.recv().is_ok() {
        while changes.recv_timeout(QUIET).is_ok() {}
        if on_main_thread(app, remember).is_none() {
            return;
        }
        save(app);
    }
}

/// 지금 창의 상태를 기억한다. 메인 스레드에서 부른다.
fn remember(app: &AppHandle) {
    let Some(window) = app.get_webview_window(os::MAIN_WINDOW) else {
        return;
    };
    let memory = app.state::<WindowMemory>();
    // 창에 묻는 동안 알림이 이어서 올 수 있어 잠그지 않는다.
    if let Some(last) = memory.with(|states| states.now) {
        let now = observe(&window, last);
        memory.with(|states| states.now = Some(now));
    }
}

/// 창의 지금 상태. 최소화했거나 전체 화면이면 `last` 그대로다. 다음에는 그 앞의 창으로 연다.
fn observe(window: &WebviewWindow, last: WindowState) -> WindowState {
    let read = || -> tauri::Result<WindowState> {
        if window.is_minimized()? || window.is_fullscreen()? {
            return Ok(last);
        }
        if window.is_maximized()? {
            let screen = window.current_monitor()?.map(|monitor| screen(&monitor));
            let last = screen.map_or(last, |screen| on_screen(last, &screen));
            return Ok(WindowState {
                maximized: true,
                ..last
            });
        }
        let (position, size) = (window.outer_position()?, window.inner_size()?);
        let scale = window.scale_factor()?;
        Ok(WindowState {
            x: position.x,
            y: position.y,
            width: f64::from(size.width) / scale,
            height: f64::from(size.height) / scale,
            maximized: false,
        })
    };
    read().unwrap_or(last)
}

/// 창을 놓을 수 있는 화면 하나. 작업 표시줄을 뺀 영역이고 단위는 실제 픽셀이다.
#[derive(Debug, Clone, Copy)]
struct Screen {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale: f64,
}

/// 창을 놓을 자리와, 테두리를 뺀 크기. 단위는 실제 픽셀이다.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Place {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    /// 놓을 화면의 배율.
    scale: f64,
}

/// 연결된 화면. 주 모니터가 처음이다.
fn screens(window: &WebviewWindow) -> Vec<Screen> {
    let primary = window.primary_monitor().ok().flatten();
    let all = window.available_monitors().unwrap_or_default();
    primary.iter().chain(&all).map(screen).collect()
}

fn screen(monitor: &Monitor) -> Screen {
    let area = monitor.work_area();
    Screen {
        x: f64::from(area.position.x),
        y: f64::from(area.position.y),
        width: f64::from(area.size.width),
        height: f64::from(area.size.height),
        scale: monitor.scale_factor(),
    }
}

/// `state`의 창을 어디에 놓을지. `frame`은 배율로 나눈 테두리의 너비와 높이다.
///
/// 제목 표시줄을 잡을 수 있으면 저장한 자리 그대로다. 잡을 수 없으면 가장 많이 겹친 화면 안으로
/// 옮기고, 어느 화면과도 겹치지 않으면 주 모니터 가운데에 둔다. 화면보다 크면 줄인다.
fn place(state: &WindowState, frame: (f64, f64), screens: &[Screen]) -> Option<Place> {
    let (x, y) = (f64::from(state.x), f64::from(state.y));
    let outer = |scale: f64| {
        let size = (state.width.max(MIN_SIZE.0), state.height.max(MIN_SIZE.1));
        ((size.0 + frame.0) * scale, (size.1 + frame.1) * scale)
    };
    // 창에서 이 화면에 놓인 몫. 배율이 높은 화면에서는 창도 커지므로 넓이로 견주지 않는다.
    let covered = |screen: &Screen| {
        let (width, height) = outer(screen.scale);
        overlap(x, width, screen.x, screen.width) / width
            * (overlap(y, height, screen.y, screen.height) / height)
    };

    let mut home = screens.first()?;
    for screen in screens {
        if covered(screen) > covered(home) {
            home = screen;
        }
    }
    let scale = home.scale;
    let (width, height) = outer(scale);
    let fits = |side: f64, limit: f64| side <= limit + EDGE * scale;
    let whole = fits(width, home.width) && fits(height, home.height);
    // 창은 가장 작은 크기 아래로 줄지 않는다.
    let shrink = |side: f64, limit: f64, min: f64| {
        if fits(side, limit) {
            side
        } else {
            limit.max(min * scale)
        }
    };
    let width = shrink(width, home.width, MIN_SIZE.0 + frame.0);
    let height = shrink(height, home.height, MIN_SIZE.1 + frame.1);

    let (x, y) = if covered(home) <= 0.0 {
        (
            center(width, home.x, home.width),
            center(height, home.y, home.height),
        )
    } else if whole && screens.iter().any(|screen| can_grab(x, y, width, screen)) {
        (x, y)
    } else {
        (
            inside(x, width, home.x, home.width),
            inside(y, height, home.y, home.height),
        )
    };
    Some(Place {
        x: x.round() as i32,
        y: y.round() as i32,
        width: (width - frame.0 * scale).round() as u32,
        height: (height - frame.1 * scale).round() as u32,
        scale,
    })
}

/// 두 구간이 겹친 길이.
fn overlap(a: f64, a_length: f64, b: f64, b_length: f64) -> f64 {
    ((a + a_length).min(b + b_length) - a.max(b)).max(0.0)
}

fn center(side: f64, start: f64, length: f64) -> f64 {
    start + ((length - side) / 2.0).max(0.0)
}

fn inside(at: f64, side: f64, start: f64, length: f64) -> f64 {
    at.min(start + length - side).max(start)
}

/// 이 화면에서 제목 표시줄을 잡을 수 있는지.
fn can_grab(x: f64, y: f64, width: f64, screen: &Screen) -> bool {
    let (grip, title_bar) = (TITLE_BAR.0 * screen.scale, TITLE_BAR.1 * screen.scale);
    overlap(x, width, screen.x, screen.width) >= grip
        && y >= screen.y - EDGE * screen.scale
        && y + title_bar <= screen.y + screen.height
}

/// 최대화한 창을 다른 화면으로 옮겼으면 최대화하기 전의 자리도 그 화면 가운데로 옮긴다. 그대로 두면
/// 다음에 앞의 화면에서 열린다.
fn on_screen(state: WindowState, screen: &Screen) -> WindowState {
    let (width, height) = (state.width * screen.scale, state.height * screen.scale);
    let (middle_x, middle_y) = (
        f64::from(state.x) + width / 2.0,
        f64::from(state.y) + height / 2.0,
    );
    if overlap(middle_x, 1.0, screen.x, screen.width) > 0.0
        && overlap(middle_y, 1.0, screen.y, screen.height) > 0.0
    {
        return state;
    }
    WindowState {
        x: center(width, screen.x, screen.width).round() as i32,
        y: center(height, screen.y, screen.height).round() as i32,
        ..state
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::thread;
    use std::time::Duration;

    use moon_library::store::{Settings, Theme, WindowState};
    use serde_json::json;

    use super::{Place, Saved, Screen, States, on_screen, place, read, within};
    use crate::library::Library;

    /// Windows 11의 보통 창. 왼쪽, 오른쪽, 아래에 보이지 않는 테두리가 있다.
    const FRAME: (f64, f64) = (16.0, 39.0);

    /// 작업 표시줄이 아래에 있는 1920×1080.
    const MAIN: Screen = Screen {
        x: 0.0,
        y: 0.0,
        width: 1920.0,
        height: 1032.0,
        scale: 1.0,
    };
    /// 주 모니터의 왼쪽에 있는 배율 150%의 4K.
    const LEFT: Screen = Screen {
        x: -3840.0,
        y: 0.0,
        width: 3840.0,
        height: 2088.0,
        scale: 1.5,
    };

    fn window(x: i32, y: i32, width: f64, height: f64) -> WindowState {
        WindowState {
            x,
            y,
            width,
            height,
            maximized: false,
        }
    }

    fn placed(state: WindowState, screens: &[Screen]) -> (i32, i32, u32, u32) {
        let Place {
            x,
            y,
            width,
            height,
            ..
        } = place(&state, FRAME, screens).unwrap();
        (x, y, width, height)
    }

    #[test]
    fn window_that_can_be_grabbed_stays_where_it_was() {
        for (x, y, width, height, what) in [
            (100, 80, 960, 720, "화면 안"),
            (-7, 0, 960, 1000, "왼쪽 절반에 붙인 창. 테두리가 벗어난다"),
            (
                -900,
                80,
                1100,
                720,
                "왼쪽으로 벗어났지만 오른쪽 끝이 보인다",
            ),
            (1790, 80, 960, 720, "오른쪽으로 벗어났지만 왼쪽 끝이 보인다"),
            (100, 990, 960, 720, "제목 표시줄만 보인다"),
        ] {
            let state = window(x, y, f64::from(width), f64::from(height));
            assert_eq!(placed(state, &[MAIN]), (x, y, width, height), "{what}");
        }
        let across = window(-500, 100, 960.0, 720.0);
        assert_eq!(
            placed(across, &[MAIN, LEFT]),
            (-500, 100, 960, 720),
            "두 화면에 걸친 창"
        );
        let mostly_left = window(-1000, 100, 960.0, 720.0);
        assert_eq!(
            placed(mostly_left, &[MAIN, LEFT]),
            (-1000, 100, 1440, 1080),
            "배율이 높은 화면에 더 많이 걸쳤다"
        );
    }

    #[test]
    fn window_that_cannot_be_grabbed_moves_into_its_screen() {
        for (x, y, expected, what) in [
            (-900, 80, (0, 80), "오른쪽 끝이 조금만 보인다"),
            (1850, 80, (944, 80), "왼쪽 끝이 조금만 보인다"),
            (100, -300, (100, 0), "제목 표시줄이 위로 벗어났다"),
            (100, 1010, (100, 273), "제목 표시줄이 작업 표시줄에 가렸다"),
        ] {
            let moved = placed(window(x, y, 960.0, 720.0), &[MAIN]);
            assert_eq!(moved, (expected.0, expected.1, 960, 720), "{what}");
        }
    }

    #[test]
    fn window_of_a_missing_screen_opens_in_the_middle_of_the_primary() {
        let on_left = window(-3000, 200, 960.0, 720.0);
        assert_eq!(placed(on_left, &[MAIN, LEFT]), (-3000, 200, 1440, 1080));
        assert_eq!(placed(on_left, &[MAIN]), (472, 137, 960, 720));
        for far in [i32::MIN, i32::MAX] {
            assert_eq!(
                placed(window(far, far, 960.0, 720.0), &[MAIN]),
                (472, 137, 960, 720),
                "{far}"
            );
        }
        assert_eq!(place(&on_left, FRAME, &[]), None, "모니터를 알 수 없다");
    }

    #[test]
    fn window_keeps_its_visible_size_when_the_scale_changes() {
        let scaled = Screen { scale: 1.5, ..LEFT };
        let state = window(-3000, 200, 1000.0, 700.0);
        assert_eq!(placed(state, &[scaled]), (-3000, 200, 1500, 1050));
        // 다시 저장하는 값이 조금씩 달라지지 않는다.
        for physical in 1200..1300_u32 {
            let state = window(-3000, 200, f64::from(physical) / 1.5, 700.0);
            assert_eq!(placed(state, &[scaled]).2, physical);
        }
    }

    #[test]
    fn window_larger_than_the_screen_shrinks_to_it() {
        let huge = window(-50, -20, 3000.0, 2000.0);
        assert_eq!(placed(huge, &[MAIN]), (0, 0, 1904, 993));
        let wide = window(300, 100, 3000.0, 720.0);
        assert_eq!(placed(wide, &[MAIN]), (0, 100, 1904, 720), "너비만 줄인다");
        let small = Screen {
            width: 768.0 * 2.5,
            height: 400.0 * 2.5,
            scale: 2.5,
            ..MAIN
        };
        assert_eq!(
            placed(window(100, 100, 960.0, 720.0), &[small]),
            (0, 0, 2000, 1500),
            "가장 작은 창보다 작은 화면. 제목 표시줄은 보인다"
        );
    }

    #[test]
    fn maximized_window_moved_to_another_screen_reopens_there() {
        let state = WindowState {
            maximized: true,
            ..window(100, 80, 960.0, 720.0)
        };
        assert_eq!(on_screen(state, &MAIN), state);
        let moved = on_screen(state, &LEFT);
        assert_eq!((moved.x, moved.y), (-2640, 504));
        assert_eq!((moved.width, moved.height), (960.0, 720.0));
        assert_eq!(on_screen(moved, &LEFT), moved);
    }

    #[test]
    fn only_a_changed_window_is_saved() {
        let opened = window(100, 80, 960.0, 720.0);
        let mut states = States::default();
        assert_eq!(states.unsaved(), None, "아직 창을 보이지 않았다");
        states = States {
            now: Some(opened),
            saved: Some(opened),
        };
        assert_eq!(states.unsaved(), None, "창을 건드리지 않았다");
        let moved = window(120, 80, 960.0, 720.0);
        states.now = Some(moved);
        assert_eq!(states.unsaved(), Some(moved));
    }

    #[test]
    fn late_answer_is_not_waited_for() {
        assert_eq!(within(Duration::from_secs(30), || 7), Some(7));
        let late = || {
            thread::sleep(Duration::from_millis(500));
            7
        };
        assert_eq!(within(Duration::from_millis(20), late), None);
    }

    #[test]
    fn window_and_theme_are_read_together_after_restart() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read(&Library::new(dir.path())), Saved::default(), "처음 켬");

        let moved = window(120, 80, 960.0, 720.0);
        let sepia = json!({ "theme.follow_os": false, "theme.name": "sepia" });
        Library::new(dir.path())
            .with(|store| {
                store.save_window_state(&moved)?;
                store.update_settings(sepia.as_object().unwrap())
            })
            .unwrap();

        let saved = read(&Library::new(dir.path()));
        assert_eq!(saved.window, Some(moved));
        assert_eq!(saved.settings.theme_name, Theme::Sepia);
        assert!(!saved.settings.theme_follow_os);
    }

    #[test]
    fn unreadable_store_opens_like_the_first_start() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("library.db"), "SQLite 파일이 아니다").unwrap();
        let saved = read(&Library::new(dir.path()));
        assert_eq!(saved.window, None);
        assert_eq!(saved.settings, Settings::default());
    }
}
