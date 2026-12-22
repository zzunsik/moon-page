// 웹뷰가 부를 수 있는 앱 명령 이름. `build.rs`가 이 파일을 include!로 읽어 앱 매니페스트에 적는다.
// 명령을 더하면 lib.rs의 generate_handler!, capabilities/default.json, src/lib/ipc/commands.ts도 바꾼다.
pub const COMMAND_NAMES: &[&str] = &[
    "app_info",
    "app_subscribe",
    "app_close_ready",
    "app_copy_problem_report",
    "app_report_ui_error",
    "app_update_check_now",
    "app_open_external",
    "library_list",
    "library_remove",
    "library_relocate",
    "library_update_meta",
    "library_pick_files",
    "reader_open",
    "reader_choose",
    "reader_segment",
    "reader_seek",
    "reader_save_position",
    "reader_close",
    "settings_get",
    "settings_set",
];
