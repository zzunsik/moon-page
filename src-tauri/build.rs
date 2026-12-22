include!("src/ipc/command_names.rs");

fn main() {
    // 앱 명령을 앱 매니페스트에 적어 두면 capabilities에서 명령마다 허용할 수 있다.
    // 여기 적은 명령은 capabilities/default.json에서 허용한 것만 웹뷰가 부를 수 있다.
    let attributes = tauri_build::Attributes::new()
        .app_manifest(tauri_build::AppManifest::new().commands(COMMAND_NAMES));
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
