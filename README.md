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
| Ctrl 또는 ⌘ + Enter | 실행 |
| Ctrl 또는 ⌘ + / | 현재 줄 또는 선택한 줄의 주석 전환 |
| Alt + ↑ / ↓ | 줄 이동 |
| Shift + Alt + ↑ / ↓ | 줄 복제 |
| `(`, `{`, `"` | 짝 완성 또는 선택한 코드 감싸기 |
| 빈 블록 안에서 Enter | 새 줄과 들여쓰기 추가 |

실행 중이나 입력 대기 중에 **중지**를 누르면 실행을 끝냅니다. 긴 출력은 웹 콘솔에 최근 약 10만 자까지 표시합니다.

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
- `memoryLimit`은 실행 환경의 문자열 상한을 바이트로 지정합니다. 기본값은 64 MiB입니다.
- `signal`에 `AbortSignal`을 넘겨 반복 실행을 멈출 수 있습니다. 입력 대기 중인 콜백은 같은 신호로 대기를 취소할 수 있게 구현하세요.
