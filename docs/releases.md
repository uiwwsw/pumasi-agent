# Desktop releases

[앱 받기](https://pumasi-agent.vercel.app/download)는 Windows를 Microsoft Store로 연결합니다. macOS와 Linux는 기종에 맞는 파일을 확인하면 직접 열고, 기종이나 파일을 확인할 수 없으면 GitHub Releases의 최신 안정 버전으로 연결합니다.

## 플랫폼별 설치와 업데이트

- macOS는 Apple Silicon과 Intel용 DMG와 ZIP을 제공합니다. DMG의 앱을 응용 프로그램 폴더로 옮기세요. Developer ID 서명과 Apple 공증을 확인한 빌드만 공개합니다. 서명 버전은 GitHub에서 자동 업데이트합니다. 도움말에서 업데이트 채널을 고를 수 있습니다.
- Linux는 x64와 ARM64용 tar.gz를 제공합니다. 압축을 풀고 `pumasi-agent`를 실행하세요. 업데이트할 때는 새 압축 파일을 받으세요.
- Windows는 [Microsoft Store](https://apps.microsoft.com/detail/9N87V24TLQ9M)에서 설치와 업데이트를 관리합니다. 기존 EXE 사용자는 Store 앱을 한 번 설치해야 합니다. Store에서 앱을 찾을 수 없다면 [웹](https://pumasi-agent.vercel.app/app/)에서 사용할 수 있습니다.

## 패키지 검증

1. package.json과 잠금 파일 버전, 변경 기록을 함께 갱신합니다. 같은 소스 커밋에서 macOS와 Linux 두 아키텍처의 파일을 만듭니다.
2. macOS는 키체인 프로필로 두 아키텍처를 서명·공증하고 설치 후 실행합니다. Linux는 실행 권한과 아키텍처, 패키지 내부 경로를 확인합니다.
3. `scripts/publish-release.mjs --verify-only`는 설치 파일 6개와 빌드 정보, macOS 업데이트 피드의 크기와 SHA-512를 확인합니다. 공개 전에 초안의 모든 파일과 SHA-256을 대조합니다. 이미 공개한 버전은 덮어쓰지 않습니다.
4. 수동 Desktop release 워크플로는 검사용 산출물만 생성합니다. Windows의 [Store 패키지 검사](microsoft-store.md)는 별도로 진행합니다.

## 로컬 빌드

`npm ci` 후 대상에 맞는 명령을 사용합니다. 결과는 기본적으로 `distribution/<version>/`에 있습니다.

```sh
npm run package:mac
npm run package -- --linux --x64
npm run package -- --linux --arm64
npm run package:win
```

로컬 서명은 키체인의 APPLE_KEYCHAIN_PROFILE과 APPLE_KEYCHAIN을 사용할 수 있습니다. 인증 정보와 개인 설정은 패키지에 넣지 않습니다. 실제 버전 간 자동 설치는 설치 파일 실행 검사와 별도로 검증해야 합니다.
