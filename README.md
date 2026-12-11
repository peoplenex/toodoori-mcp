# @peoplenexteam/toodoori-mcp

LLM(Claude 등)이 toodoori 할 일 관리를 수행하도록, 기존 `/api/v1`를 감싸는 **얇은 stdio MCP 서버**입니다.
인가 로직을 새로 만들지 않고 PAT를 달아 toodoori 서버의 가드 체인을 그대로 거칩니다.

MCP가 처음이라면 **[docs/HOW-MCP-WORKS.md](docs/HOW-MCP-WORKS.md)** 를 먼저 보세요. 동작 원리와 설계 배경을 설명합니다.

## 환경변수

- `TOODOORI_PAT` (필수): 개인 액세스 토큰 `tdr_pat_...`. toodoori 설정 → PAT 발급에서 생성.
- `TOODOORI_API_BASE`: API 베이스 URL. **`https://api.toodoori.com` 로 지정하세요.** 미지정 시 로컬 개발용 `http://localhost:3100`으로 향해, 운영 사용자는 모든 도구 호출이 실패합니다.
- `TOODOORI_TIMEOUT_MS`: 요청 하나의 제한 시간(기본 30000). 큰 내보내기에서 끊기면 늘리세요.
- `TOODOORI_MAX_RETRIES`: 일시 오류(네트워크·429·5xx) 재시도 횟수(기본 2).
- `TOODOORI_TOOLSETS`: 등록할 도구군을 쉼표로 지정. 미지정 시 계정이 쓸 수 있는 전부.
  값: `core`, `retrospectives`, `workspace`, `attachments`, `statistics`, `automations`, `exports`, `moments`.
- `TOODOORI_UPLOAD_ROOTS`: 파일 업로드를 허용할 디렉터리를 콜론으로 구분. 미지정 시 경로 제한 없음(자격 증명 경로 차단은 항상 적용).
- `TOODOORI_DISABLE_UPDATE_CHECK=1`: 새 버전 확인을 끕니다.
- `TOODOORI_REGISTRY_URL`: 버전 확인에 쓸 npm 레지스트리(기본 `https://registry.npmjs.org`). 사내 레지스트리를 쓸 때 지정합니다.

## 업데이트 안내

서버가 뜰 때 npm 레지스트리에서 최신 버전을 확인하고, 지금 버전보다 새 것이 있으면 알려줍니다.

- stderr 로그에 한 줄, 그리고 **그 세션의 첫 도구 응답에 한 번** 안내가 붙습니다(매 응답이 아닙니다).
- 결과는 6시간 캐시합니다. 확인은 3초 안에 끝내며, 실패하거나 네트워크가 막혀 있으면 조용히 넘어갑니다. 서버 기동을 막지 않습니다.
- 새 버전을 받으려면 클라이언트를 재시작하세요. `npx`가 캐시를 재사용해 그대로면 설정의 args를
  `"@peoplenexteam/toodoori-mcp@latest"`로 바꾸거나 npx 캐시를 비우면 됩니다.
- 끄려면 `TOODOORI_DISABLE_UPDATE_CHECK=1`.

## 설치 (npx)

별도 클론/빌드 없이 `npx`로 실행합니다.

1. **PAT 발급**: toodoori.com 로그인 → 마이페이지 → 액세스 토큰 → 필요한 스코프만 골라 발급. 토큰은 **1회만 표시**되니 안전히 보관(`tdr_pat_...`).
2. **MCP 클라이언트 등록** (아래 도구별)

### Claude Desktop

`claude_desktop_config.json`에 추가하고 `tdr_pat_...`만 본인 토큰으로 교체:

```jsonc
{
  "mcpServers": {
    "toodoori": {
      "command": "npx",
      "args": ["-y", "@peoplenexteam/toodoori-mcp"],
      "env": {
        "TOODOORI_PAT": "tdr_pat_...",
        "TOODOORI_API_BASE": "https://api.toodoori.com"
      }
    }
  }
}
```

이 설정 파일은 사용자 홈 폴더(`~/Library/Application Support/Claude/`)에 있어 코드 저장소(git)에 올라가지 않습니다. 토큰은 평문 저장되니 최소 권한·짧은 만료로 발급하고 유출 시 폐기/회전하세요.

### Claude Code

> 주의: 토큰을 `--env`로 직접 넣으면 **현재 프로젝트에만** 등록되고, 토큰이 파일에 남아 **실수로 git에 올라갈 수 있습니다.** 토큰은 셸 환경변수로 두고 **사용자 스코프**로 등록하세요.

```bash
# 1) 셸 프로필(~/.zshrc 등)에 토큰을 export
export TOODOORI_PAT="tdr_pat_..."
export TOODOORI_API_BASE="https://api.toodoori.com"

# 2) 사용자 스코프로 등록, 토큰을 명령에 넣지 않음(모든 프로젝트에서 사용)
claude mcp add --scope user toodoori -- npx -y @peoplenexteam/toodoori-mcp
```

등록 정보는 `~/.claude.json`에 저장되며 **토큰은 포함되지 않습니다**(실행 시 셸 환경변수를 상속). 환경변수가 설정된 터미널에서 `claude`를 실행하세요.

> 팀 공유 시: 토큰을 넣은 채 `--scope project`(저장소의 `.mcp.json`)로 등록하지 마세요. 토큰 없는 설정만 커밋하고 각자 셸 환경변수로 토큰을 주입하도록 안내하세요.

## 동작 확인

- **Claude Code**: `claude mcp get toodoori` → `Status: Connected`. 새 세션의 `/mcp`에서도 connected.
- **Claude Desktop**: 입력창의 도구(망치) 아이콘에 toodoori 도구가 보이면 정상.
- **시작 로그**: 서버는 stderr에 한 줄을 남깁니다. 여기에 버전·API 주소·계정·켜진 도구군이 함께 나옵니다.
  ```
  [toodoori-mcp] v0.3.0 connected · API=https://api.toodoori.com · 계정=me@example.com · 도구군=core,retrospectives,...
  ```
- **토큰만 단독 검증**: `curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $TOODOORI_PAT" https://api.toodoori.com/api/v1/projects` → `200`이면 정상(`401`=무효, `403`=스코프 부족).

> 환경변수(`${TOODOORI_PAT}`)는 **클라이언트 실행 시점의 셸 환경**에서 읽힙니다. `~/.zshrc`에 추가한 뒤에는 **새 셸에서 클라이언트를 재시작**해야 적용됩니다(이미 떠 있는 세션에서 `/mcp` 재연결만으로는 안 됨).

## 문제 해결

자주 겪는 증상과 대응:

- **`Failed to reconnect to toodoori: -32000` / 도구가 안 보임** → 대개 PAT가 실행 셸에 없음. `~/.zshrc`에 export 후 **새 셸에서 재시작**. 과거 로컬 경로(`node .../dist/index.js`)로 등록했다면 npx 설정으로 교체.
- **연결은 되는데 호출이 전부 실패, `API 연결 실패(http://localhost:3100)`** → `TOODOORI_API_BASE=https://api.toodoori.com` 누락.
- **호출이 `401 INVALID_TOKEN`** → PAT 만료/회전/오타. 재발급 후 교체.
- **`TIMEOUT`** → 서버가 제때 응답하지 않음. `TOODOORI_TIMEOUT_MS`를 늘리거나 서버 상태를 확인.
- **`403 INSUFFICIENT_SCOPE`** → 토큰에 그 작업의 스코프가 없음. 필요한 스코프를 포함해 재발급(세션 안에서는 해결 불가).
- **`403 UPGRADE_REQUIRED`** → 계정 자격에 없는 기능(첨부·자동화·내보내기·통계). 자격이 없으면 해당 도구는 아예 등록되지 않습니다.
- **토큰이 로그·트랜스크립트에 노출됨** → 즉시 회전하고, Claude Code에선 `${TOODOORI_PAT}` 환경변수 참조 방식을 사용.

증상별 원인·해결, 진단 흐름도, 진단 명령 모음은 **[docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)** 참고.

## 도구 (65개)

계정 자격과 `TOODOORI_TOOLSETS`에 따라 실제 등록 개수는 달라집니다.

- **core (23)**
  - 조회: `list_projects`(대개 부를 일 없음) · `get_project_board` · `get_project_stages` · `search_all_tasks` · `search_tasks` · `get_task` · `get_archive_stats` · `list_labels` · `list_sub_projects` · `get_sub_project`
  - 작업: `create_task` · `update_task` · `move_task` · `move_tasks` · `archive_task` · `archive_tasks` · `unarchive_task` · `unarchive_tasks` · `restore_tasks` · `delete_task`
  - 딸린 것: `create_checklist_item` · `update_checklist_item` · `create_task_note` · `create_label` · `update_task_labels` · `update_sub_project`
- **retrospectives (8)**: `list_retrospectives` · `get_retrospective` · `create_retrospective` · `update_retrospective` · `delete_retrospective` · `export_retrospective` · `attach_file_to_retrospective` · `get_retrospective_attachment_url`
- **workspace (12)**: `get_project_brief` · `update_project_brief` · 하위 프로젝트 노트 4종 · 작업 관계 3종 · 외부 링크 3종
- **attachments (2, 자격 필요)**: `upload_task_attachment` · `read_attachment`
- **statistics (1)**: `get_project_statistics` (kind로 7가지 지표 선택)
- **automations (8, 자격 필요)**: 규칙 목록·상세·생성·수정·토글·삭제·실행·스케줄 일괄 실행
- **exports (6, 자격 필요)**: `export_tasks` · 템플릿 목록·생성·수정·삭제·미리보기
- **moments (2, '지금' 권한 필요)**: `list_moments` · `create_moment`. 글과 남긴 시각만 다룹니다. 체력과 기분은 입력에 없고 결과에도 싣지 않습니다.
  PAT는 `moments:read`(목록), `moments:write`(남기기)가 있어야 하고, AI 앱 연결은 동의 화면에서 '지금 포함'을 고른 연결만 쓸 수 있습니다.

## 프롬프트

클라이언트에서 슬래시 명령처럼 고를 수 있는 흐름 3가지를 제공합니다.

- `today_briefing`: 마감 임박·지난 작업과 진행 중인 작업을 모아 오늘 할 일을 정리
- `write_retrospective`: 기간 내 완료 작업으로 회고 초안을 만들고 확인 후 저장
- `plan_project`: 브리프와 보드를 함께 읽고 쌓인 곳·막힌 곳을 짚기

## 규약

- **projectId는 생략합니다**: 프로젝트는 사용자당 하나라, 도구에 `projectId`를 넘기지 않으면 서버가 알아서 내 프로젝트를 씁니다.
  `list_projects`를 먼저 부를 필요도, 사용자에게 어느 프로젝트인지 물을 필요도 없습니다.
  프로젝트가 여러 개인 계정에서만 `PROJECT_AMBIGUOUS`와 함께 후보를 알려주며 지정을 요구합니다.
- **ID**: `subProjectId`는 인코딩 문자열(목록 도구의 `id`에서만 획득, 파싱 금지).
  종류가 달라도 문자열이 같을 수 있습니다(프로젝트 1과 하위 프로젝트 1이 동일). 반드시 해당 목록 도구가 준 값을 쓰세요.
  `stageId`/`labelId`는 raw 정수, `taskNumber`는 프로젝트별 번호입니다.
- **콘텐츠**: 쓰기는 **markdown 문자열**로 보내고, 읽기도 markdown으로 돌려받습니다.
  목록은 앞 200자만(`contentMode=preview`), 상세는 전문(`full`), 보드는 본문 제외(`none`)가 기본입니다.
- **회고**: 작업 단위 회고는 폐기됐습니다. 계정 단위 회고 도구를 쓰세요.
- **에러**: `{ error, code, status, hint }`를 그대로 반환합니다. `hint`는 다음에 무엇을 하면 되는지 알려줍니다. 4xx는 재시도하지 않습니다.
- **멱등성**: 변경 요청에는 인자에서 만든 멱등성 키가 자동으로 붙습니다. 2분 안의 같은 요청은 한 번으로 합쳐지고, 서버가 이전 응답을 재생하면 `_replayed: true`가 붙습니다.
- **마감일** = `expectedEnd`. "마감 없음"은 `dateField=expectedEnd, dateMatch=null`, "기간 내 또는 없음"은 `dateMatch=rangeOrNull`.

## 라이브러리로 쓰기

stdio 실행과 별개로, 같은 도구 등록부를 `@peoplenexteam/toodoori-mcp/server`에서 불러 쓸 수 있습니다.
toodoori-server의 원격 `/mcp`가 이 방식으로 요청마다 서버를 만듭니다.

```ts
import {
  createToodooriMcpServer,
  probeCapabilities,
  ToodooriClient,
  withSanitizedSchemas,
} from '@peoplenexteam/toodoori-mcp/server';

const client = new ToodooriClient({ apiBase, origin, timeoutMs: 30_000, maxRetries: 2, mode: 'remote', fetch: innerFetch });
const { server } = createToodooriMcpServer({
  client,
  capabilities: await probeCapabilities(client),
  mode: 'remote',
  readOnly,
});
await server.connect(withSanitizedSchemas(transport));
```

- `mode: 'remote'`이면 로컬 파일 입력(`filePath`), 업데이트 알림, 환경변수를 안내하는 오류 문구를 뺍니다.
- `readOnly: true`면 읽기 도구만 등록합니다.
- `toolsets`로 등록할 도구군을 고릅니다. 연결에 '지금' 권한(`moments:read`)이 없으면 `moments`를 빼서 두 도구를 숨길 수 있습니다.
- 서버 인스턴스끼리 나눠 쓰는 상태(프로젝트 선택, 목록 캐시, 알림)가 없습니다.
- `@modelcontextprotocol/sdk`는 이 패키지의 의존성입니다. 부르는 쪽도 같은 범위(`^1.32.0`)로 설치해 한 벌로 맞춥니다.

## 개발

```bash
yarn install
yarn dev          # tsx로 바로 실행
yarn test         # node:test (목 서버 기반)
yarn verify       # 타입 체크 + 린트 + 포맷 검사 + 테스트
yarn build        # dist 생성
```
