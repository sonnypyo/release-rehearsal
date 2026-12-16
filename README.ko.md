# Release Rehearsal

**내가 받은 파일이 GitHub에 올라온 파일과 같은지 확인하세요.** [릴리스 검사기](https://sonnypyo.github.io/release-rehearsal/)에 공개 릴리스 주소를 붙여 넣으면 브라우저에서 파일의 SHA-256을 대조합니다. 선택한 파일은 기기 밖으로 전송되지 않습니다.

## 설치 없이 확인하기

1. [v0.1.2 배포 파일](https://github.com/sonnypyo/release-rehearsal/releases/download/v0.1.2/release-rehearsal-0.1.2.tgz)을 다운로드합니다. 압축은 그대로 두세요.
2. [해당 버전 검사 화면](https://sonnypyo.github.io/release-rehearsal/#release=sonnypyo/release-rehearsal@v0.1.2)에서 **Choose file**을 누릅니다. 파일명과 크기, SHA-256이 일치해야 통과합니다.
3. 내 공개 프로젝트의 최신 버전은 `owner/repo`로, 특정 버전은 GitHub 릴리스 주소로 조회합니다. **Copy Markdown**으로 README에 붙일 버전별 링크를 만드세요. 이 링크에는 파일이나 개인 검사 결과가 담기지 않습니다.

조회한 저장소와 태그는 GitHub 공개 API로 전달됩니다. 공개 정보만 입력하세요. 첨부 파일은 최대 100개까지 표시하며 GitHub에서 SHA-256을 제공하는 파일을 한 번에 하나씩 128 MiB까지 대조합니다. 해시가 일치해도 배포자의 신뢰성까지 보장하지는 않습니다. API 요청이 제한되면 **Recorded example**에서 caniglass의 이전 실행 결과를 볼 수 있습니다.

## 시작하기

Node.js 22 이상에서 실행합니다. CLI는 전체 첨부 파일을 비로그인 상태로 내려받아 검증합니다. 패키지 설치와 실행은 신뢰할 수 있는 검사 설정을 명시한 경우에만 진행합니다.

```sh
git clone --depth 1 --branch v0.1.2 https://github.com/sonnypyo/release-rehearsal.git
cd release-rehearsal
node cli.js check sonnypyo/caniglass --version 2.0.0
```

결과를 가공할 때는 `--format json`, GitHub에는 `--format markdown`을 사용합니다. 종료 코드 0은 성공, 1은 검사 실패, 2는 입력 또는 설정 오류입니다.

HTTP 오류가 발생하면 메타데이터 요청과 개별 파일 다운로드 중 어디서 실패했는지 표시합니다. HTTP 429 또는 요청 제한이 명시된 403일 때 검사 전체에서 한 번만 재시도합니다. GitHub가 안내한 대기 시간이 120초를 넘거나 일반적인 접근 거부가 발생하면 즉시 실패로 처리합니다.

체크섬 목록 파일도 원본 바이트로 대조합니다. GitHub에 등록된 목록 해시와 다르면 패키지를 받기 전에 멈춥니다. 목록 해시가 없는 과거 릴리스는 JSON에서 `manifest.verified`가 false로 표시됩니다.

## 설치 후 실행 확인

직접 검토한 [검사 설정](examples/caniglass.json)과 일회용 Linux Docker 환경이 필요합니다. 저장소, 버전 태그, 파일별 SHA-256을 확인한 뒤 아래 명령을 실행하세요.

```sh
node cli.js check sonnypyo/caniglass --version 2.0.0 --trusted-plan examples/caniglass.json
```

npm은 설치 스크립트를 끄고 공개 의존성을 내려받을 수 있습니다. Python은 추가 의존성을 설치하지 않습니다. 설치 후 두 환경 모두 네트워크를 끄고 화면과 마이크 조건으로 기기 3개를 반환하는지 확인합니다. 컨테이너에도 한계가 있어 출처를 신뢰할 수 없는 코드와 외부 PR의 설정은 실행하지 마세요.

[영문 문서와 GitHub Action 예시](README.md) · [기여 안내](CONTRIBUTING.md) · [MIT](LICENSE)
