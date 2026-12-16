# French Fry Simulator

FFS v0.2 인터프리터와 브라우저 플레이그라운드입니다. 한국어 명세 개정 02를 기준으로 구현했습니다.

[플레이그라운드 열기](https://f990bum.github.io/ffs/) · [FFS 문법과 예제](./specification.md)

```ffs
make n set 0
repeat 3 times {
    set n n + 1
    print(f"감자튀김 {n}개는 {1500 * n}원")
}
```

## 편집과 실행

| 키 | 동작 |
| --- | --- |
| Ctrl 또는 ⌘ + Enter | 실행 또는 일시 정지한 위치부터 계속 실행 |
| F10 | 첫 문장 앞에서 멈추기 또는 다음 단계로 진행 |
| Ctrl 또는 ⌘ + G | 편집기에서 원하는 줄 번호로 이동 |
| 줄 번호 클릭 / Shift + 클릭 | 한 줄 선택 / 선택 범위 확장 |
| Ctrl 또는 ⌘ + S | 현재 코드를 `.ffs` 파일로 다운로드 |
| Ctrl 또는 ⌘ + / | 현재 줄 또는 선택한 줄의 주석 전환 |
| Alt + ↑ / ↓ | 줄 이동 |
| Shift + Alt + ↑ / ↓ | 줄 복제 |
| `(`, `{`, `"` | 짝 완성 또는 선택한 코드 감싸기 |
| 빈 블록 안에서 Enter | 새 줄과 들여쓰기 추가 |

왼쪽 줄 번호와 아래쪽 행·열 표시로 현재 위치를 확인할 수 있습니다. 편집 중에 오류가 발견되면 빨간 안내를 눌러 해당 위치로 이동하세요. [VS Code Dark+](https://github.com/microsoft/vscode/blob/main/extensions/theme-defaults/themes/dark_plus.json)를 참고해 일반 텍스트는 흰색에 가깝게, 변수는 하늘색, 함수는 연노랑, 제어문은 보라색으로 표시합니다. 짝이 맞는 괄호는 같은 색입니다.

### 실행 따라가기

**예제 · 최근 코드**에서 **반복과 홀수 찾기**를 선택하고 F10을 눌러 보세요. 노란 줄은 다음에 실행할 문장이고, **변수** 탭은 그 문장을 실행하기 직전의 값과 자료형을 보여 줍니다. F10을 다시 누르면 한 단계 진행하며 바뀐 값이 강조됩니다. 블록을 나가면 지역 변수는 사라지고, 정상 종료하면 전역 변수만 남습니다.

**입력값**에 `ask()`의 답을 한 줄씩 적어 두면 매번 첫 줄부터 사용합니다. **감자튀김 주문 계산기**에서 **예시 채우기**를 누르면 수량 3과 받은 금액 10000으로 실행할 수 있습니다. 미리 적은 답이 떨어지면 콘솔에서 나머지를 물어봅니다. **중지**를 누르면 실행 중이거나 입력 또는 다음 단계를 기다리던 프로그램을 끝냅니다. 콘솔에는 최근 약 10만 자가 표시됩니다.

### 저장과 공유

수정한 프로그램은 이 브라우저에 최근 3개까지 저장됩니다. 같은 프로그램을 계속 편집하면 해당 항목이 갱신됩니다. 새로고침하면 가장 최근 코드를 복원합니다. 브라우저 저장소를 지우면 사라지므로 보관할 코드는 파일로 다운로드하세요.

**링크 공유**는 현재 코드를 주소의 `#code=` 뒤에 넣습니다. 링크를 열면 코드를 불러오며 실행은 직접 시작해야 합니다. 링크를 받은 사람은 코드 전체를 볼 수 있습니다. 별도로 입력한 값과 콘솔 출력은 링크나 자동 저장에 포함되지 않습니다. 주소가 64,000자를 넘으면 파일로 공유하세요.

## 로컬 실행과 테스트

저장소 폴더에서 아래 명령으로 로컬 서버를 띄우고 [플레이그라운드](http://127.0.0.1:8000/)를 엽니다. 이 명령은 Python 3에서 `.mjs` 파일의 콘텐츠 유형을 JavaScript로 지정합니다.

```sh
python -c "from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer; SimpleHTTPRequestHandler.extensions_map['.mjs']='text/javascript'; ThreadingHTTPServer(('127.0.0.1',8000),SimpleHTTPRequestHandler).serve_forever()"
```

Node.js에서 명세 부록 B의 48개 사례와 추가 회귀 테스트를 실행할 수 있습니다.

```sh
node --test test.mjs
```

## 인터프리터 모듈

```js
import { run } from './interpreter.mjs'

const lines = ['3']
await run('make n type int set ask()\nprint(n * 1500)', {
  read: () => lines.shift() ?? null,
  write: text => process.stdout.write(text),
})
```

`compile(source)`는 구문과 정적으로 판별 가능한 오류를 검사합니다. `run(source, io)`는 검사 후 프로그램을 실행합니다. `FFSError`에 오류 이름, 단계(`compile` 또는 `runtime`), 1부터 시작하는 줄과 열이 담깁니다.

- `read(prompt, remaining, check)`는 한 줄을 반환하고 입력이 끝나면 `null`을 반환합니다. 스트리밍 입력은 `check(bytes)`로 남은 문자열 예산을 검사할 수 있습니다.
- `write(text)`는 줄바꿈을 포함한 출력을 받습니다. 두 콜백은 비동기로 구현할 수 있습니다.
- `onStep({ line, column, variables })`을 지정하면 각 문장을 실행하거나 반복 조건을 다시 검사하기 전에 호출됩니다. 반환한 Promise가 완료되면 진행하고, 결과가 `false`이면 이후 단계를 건너뛰고 계속 실행합니다.
- `onFinish(variables)`는 정상 종료 시 전역 변수를 받습니다. 각 변수는 `{ name, type, data }` 형식이며 초기화되지 않은 값의 `data`는 `undefined`입니다.
- `memoryLimit`은 실행 환경의 문자열 상한을 바이트로 지정합니다. 기본값은 64 MiB입니다.
- `signal`에 `AbortSignal`을 넘겨 반복 실행을 멈출 수 있습니다. 입력 대기 중인 콜백은 같은 신호로 대기를 취소할 수 있게 구현하세요.
