{{CHANGES}}

## 설치

Windows 11(x64)용입니다. Windows 10에서도 돌아가도록 만들지만 시험하지는 않습니다.

1. 아래 **Assets**에서 `{{INSTALLER}}`를 받아 실행합니다. `Source code`는 설치 파일이 아닙니다.
2. "Windows의 PC 보호" 창이 뜨면 아래 방법으로 파일을 확인한 뒤 **추가 정보** → **실행**을 누릅니다.
3. 앞 버전을 쓰고 있으면 지우지 않고 그대로 설치해도 됩니다. 서재, 읽던 곳, 북마크, 설정은 남습니다.

경고가 뜨는 까닭: 설치 파일에 유료 인증서로 만드는 코드 서명이 없어, Windows가 만든 사람을 확인하지 못합니다. Windows 11의 스마트 앱 컨트롤이 켜져 있으면 실행이 막힐 수 있습니다.

## 받은 파일 확인

PowerShell에서 해시를 구해 아래 값과 견줍니다. 다르면 실행하지 말고 지우세요.

```powershell
Get-FileHash {{INSTALLER}}
```

SHA-256: `{{SHA256}}`

[GitHub CLI](https://cli.github.com)가 있으면 이 저장소의 릴리스 워크플로가 만든 파일인지도 확인할 수 있습니다.

```powershell
gh attestation verify {{INSTALLER}} -R zzunsik/moon-page --signer-workflow zzunsik/moon-page/.github/workflows/release.yml
```
