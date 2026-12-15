# French Fry Simulator

FFS v0.1 인터프리터와 브라우저 플레이그라운드입니다.

- [플레이그라운드](https://f990bum.github.io/ffs/)
- [FFS 문법](./specification.md)

로컬에서 사이트를 열려면 저장소에서 정적 웹 서버를 실행하세요. Python이 설치되어 있다면 `python -m http.server 8000`을 실행한 뒤 브라우저에서 `http://localhost:8000/`에 접속하면 됩니다.

인터프리터 모듈의 `run(source, { read, write })`는 먼저 전체 소스를 검사하고 실행합니다. `read(prompt, remaining, check)`는 한 줄의 입력을 반환하거나 EOF에서 `null`을 반환합니다. 입력을 읽는 동안 `check(bytes)`로 남은 문자열 예산을 검사할 수 있습니다. `write(text)`는 줄바꿈을 포함한 콘솔 출력을 받습니다. 두 함수는 비동기로 구현할 수 있습니다.

```sh
node --test test.mjs
```

