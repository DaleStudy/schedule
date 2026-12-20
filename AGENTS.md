# AGENTS.md

달레 스터디 일정 조율 (https://schedule.dalestudy.com) — 모임 참가자들의 가능한 시간을 모아 최적의 시간을 자동으로 확정하는 사이트.

## Commands

```bash
bun install
bun run dev                 # Dev server on port 3000
bun run build
bun run test                # tsc --noEmit + bun test
bun run cf-typegen          # wrangler.jsonc 변경 후 worker-configuration.d.ts 재생성
bun run db:generate         # 스키마 변경 후 Drizzle 마이그레이션 생성
bun run db:migrate:local    # 로컬 D1 마이그레이션
bun run db:migrate:remote   # 운영 D1 마이그레이션
bun run db:migrate:preview  # 미리보기 D1 마이그레이션 (보통은 PR 때 GitHub Actions 가 한다)
bun run deploy              # 수동 배포 (아래 Deployment 참고, 보통은 쓰지 않는다)
```

## Local setup

- 개발 서버는 시작할 때 Workers AI 바인딩 때문에 Cloudflare 에 원격 연결을 맺는다. `wrangler login` 이 되어 있어야 하고, 자연어 입력은 로컬에서도 실제 Workers AI 를 호출한다(사용량이 과금된다).

## Deployment

- 변경은 브랜치 → PR → 미리보기에서 확인 → squash merge. `main` 에 직접 push 하지 않는다.
- `main` 에 머지되면 GitHub Actions(`.github/workflows/deploy.yml`)가 `bun run build` → `wrangler deploy` 로 배포한다. 마이그레이션은 배포에 포함되지 않으므로 스키마를 바꿨으면 머지 전에 `bun run db:migrate:remote` 를 적용한다. `bun run deploy` 는 Actions 를 쓸 수 없을 때의 수동 fallback 이다.
- **미리보기**: 같은 저장소의 PR 을 열거나 push 하면 `.github/workflows/preview.yml` 이 `bun run db:migrate:preview` → `wrangler preview --name pr-<번호>` 로 `https://pr-<번호>.schedule.dalestudy.com` 을 만들고 PR 에 `preview` 환경 배포로 알린다. 오래된 미리보기는 Cloudflare 가 정리한다.
  - 미리보기는 운영 바인딩을 물려받지 않아서 `wrangler.jsonc` 의 `previews` 블록에 따로 적는다. D1 은 미리보기끼리 함께 쓰는 `schedule-preview` 다 — 운영 일정과 응답을 건드리지 않는 게 목적이다.
  - `d1 migrations apply` 는 `previews` 블록의 D1 을 찾지 못해서, 마이그레이션은 전용 환경 `env.migrate-preview` 로 한다. 배포에는 쓰지 않는다.

## Architecture

**TanStack Start** on **Cloudflare Workers**, D1 + Drizzle, Workers AI, Cron Triggers, daleui + Tailwind CSS.

1. 주최자가 `/new` 에서 일정을 만들면 참여자 공유 링크(`/{eventId}`)와 관리자 링크(`/{eventId}/admin?token=`)를 받는다.
2. 참여자는 `/{eventId}` 에서 이메일과 이름으로 자신을 밝히고, 자연어나 달력 격자로 가능한 시간을 입력한다.
3. 5분마다 도는 cron(`src/server/cron/`)이 응답 기한이 지난 일정을 찾아 최적 시간을 계산하고(`src/lib/optimal-time.ts`) 확정하거나 취소한다.

- 서버 함수는 `createServerFn` + `.validator()` + `.handler()`. 바인딩은 `import { env } from 'cloudflare:workers'` — `env.DB`(D1), `env.AI`(Workers AI).
- 로그인은 없다. 관리 권한은 관리자 토큰을 아는 것뿐이다. 토큰은 일정을 만든 응답과 관리자 링크에만 실리고, 만든 브라우저의 localStorage 에 저장된다(`src/lib/local-events.ts`). 참여자 페이지와 이메일 검색에 쓰는 조회(`src/server/event-queries.ts`)는 관리자 토큰과 주최자 이메일을 돌려주지 않는다 — 공유 링크를 받은 사람이나 이메일만 아는 사람이 관리자가 되면 안 된다. 이 조회에 필드를 더할 때는 테스트(`events.test.ts`)로 막아 둔 것을 지킨다.
- 자연어 입력(`src/server/functions/parse-availability.ts`)은 Workers AI 의 Gemma 모델에 JSON 스키마를 강제해서 시간대 목록을 받는다.

### Time handling

- 날짜는 모두 **UTC ISO 문자열**로 저장한다. `dayjs.utc()` 로 읽고 `.tz(timezone)` 으로 바꾼다.
- 달력 격자의 셀 키는 `"YYYY-MM-DD H:mm"`(시는 0을 채우지 않는다)이다. 한 곳이라도 `HH:mm` 을 쓰면 오전 10시 전 셀이 어긋난다.

## Gotchas

- **D1 파라미터 제한(~100)**: 일괄 insert 는 10개씩 나눈다. `participants.ts` 의 `submitAvailability` 참고.
- **Drizzle 컬럼 참조**: 참여자·슬롯을 조회할 때는 `eq(participants.eventId, ...)` 처럼 그 테이블의 컬럼을 쓴다. `eq(events.id, ...)` 를 써도 둘 다 `text` 라 TypeScript 가 잡지 못한다. `events.test.ts` 가 이를 막는다.
- **NOT NULL 컬럼 추가**: SQLite 는 기본값 없는 NOT NULL 컬럼을 기존 테이블에 추가하지 못한다. 마이그레이션 SQL 에 `DEFAULT ''` 를 넣는다.
