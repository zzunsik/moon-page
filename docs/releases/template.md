{{CHANGES}}

## 설치

Windows 11(x64)용입니다. Windows 10에서도 돌아가도록 만들지만 시험하지는 않습니다.

1. 아래 **Assets**에서 `{{INSTALLER}}`를 받아 실행합니다. `Source code`는 설치 파일이 아닙니다.
2. "Windows의 PC 보호" 창이 뜨면 아래 방법으로 파일을 확인한 뒤 **추가 정보** → **실행**을 누릅니다.
3. 앞 버전을 쓰고 있으면 지우지 않고 그대로 설치해도 됩니다. 서재, 읽던 곳, 북마크, 설정은 남습니다. 앞 버전을 제거할지 묻는 화면이 나오면 골라져 있는 **설치하기 전에 제거하기**를 그대로 두고 넘어갑니다. 이어서 뜨는 지우는 화면에서 **애플리케이션 데이터 삭제하기**는 켜지 않습니다. 켜면 서재와 읽던 곳까지 지워집니다. **제거하지 않기**를 골라도 됩니다.

경고가 뜨는 까닭: 설치 파일에 유료 인증서로 만드는 코드 서명이 없어, Windows가 만든 사람을 확인하지 못합니다. Windows 11의 스마트 앱 컨트롤이 켜져 있으면 실행이 막힐 수 있습니다.

## 받은 파일 확인

설치 파일을 받은 폴더에서 PowerShell을 엽니다. 탐색기에서 폴더의 빈 곳을 오른쪽 클릭하고 **터미널에서 열기**를 누르면 됩니다. 아래 명령으로 구한 해시를 그 밑의 값과 견줍니다. 대문자와 소문자는 달라도 됩니다. 글자가 다르면 실행하지 말고 지우세요.

```powershell
Get-FileHash {{INSTALLER}}
```

SHA-256: `{{SHA256}}`

[GitHub CLI](https://cli.github.com)로 이 저장소의 릴리스 워크플로가 만든 파일인지도 확인할 수 있습니다. GitHub 계정이 필요하고, 처음 한 번 `gh auth login`으로 로그인해야 합니다.

```powershell
gh attestation verify {{INSTALLER}} -R zzunsik/moon-page --signer-workflow zzunsik/moon-page/.github/workflows/release.yml
```
