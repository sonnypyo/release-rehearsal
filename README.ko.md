# Release Rehearsal

공개 GitHub 릴리스에서 사용자가 받는 파일을 로그인 없이 내려받고 SHA-256을 검증합니다. [검사 보고서](https://sonnypyo.github.io/release-rehearsal/)에서 실제 결과와 실패 예시를 비교하거나 받은 파일을 브라우저 안에서 대조해 보세요.

## 시작하기

Node.js 22 이상에서 실행합니다. 기본 검사는 패키지 코드를 실행하지 않습니다.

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
