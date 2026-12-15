## Challenge API

### 개요
- Challenge API는 챌린지 기능을 관리하는 NestJS 기반 REST API입니다.
- 단일 EC2 환경에서 **API 개발부터 CI/CD 파이프라인 구성, 서버 배포까지의 전체 흐름을 경험**하는 것을 목표로 개발했습니다.
- CI/CD 자동화, 마이그레이션 실행 전략, 헬스 체크 기반 배포 검증 등 **운영 관점에서의 의사결정과 구조 설계**에 중점을 두었습니다.
- 서버는 2025.12.30에 종료했고, 이후 2026.09에 Claude Code로 리팩토링과 부하 테스트를 진행하며 동시성으로 인한 데이터 유실과 랭킹 조회 성능 문제를 실측 기반으로 해결했습니다.

### 주요 문제 해결

| 문제 | 원인 | 해결 | 결과 |
| --- | --- | --- | --- |
| 동시 기록 갱신 시 데이터 유실 | 락 없는 read-modify-write | 원자적 증분 (`col = col + ?`) | 유실 90~95% → **0건** |
| 중복 참가·중복 가입 | check-then-act 경쟁 상태 | 복합 유니크 인덱스 + 제약 위반 → 409 변환 | 동시 요청 E2E에서 매번 201 / 409 |
| 랭킹 조회 지연 | offset 스캔 비용 | 상위 100위 제한 + 본인 순위 API 분리 | p95 **1.75s → 473ms**, 처리량 **52 → 189 req/s** |

#### 1. 동시 기록 갱신 시 데이터 유실 (Lost Update)

- **문제**: 기록 갱신이 `findOne` → 메모리에서 합산 → `save()` 전체 덮어쓰기 구조라, 동시 요청이 서로의 결과를 덮어쓸 수 있음
- **재현**: 같은 참가 기록에 동시 `PATCH +1` 20건을 보내는 k6 시나리오 → 결과값 1~2, **20건 중 18~19건 유실**
- **해결**
  - 원자적 증분 / 비관적 락 / 낙관적 락을 비교하고, 락 대기·재시도 없이 유실을 막는 `repository.increment()`(SQL `col = col + ?`) 선택
  - 완료 판정은 증분 후 다시 조회한 값으로 하고, 상태 컬럼만 `update()`해 증분 결과를 덮어쓰지 않도록 변경
  - 코드 리뷰에서 포기·재참가 경로(`updateStatus()`)도 엔티티 전체를 `save()`해 증분 결과를 옛 값으로 되돌릴 수 있음을 발견하고 같은 원칙으로 수정
- **결과**: 같은 조건 재측정에서 유실 0건, 완료 임계값을 동시에 넘는 경우도 정상 처리
- 상세: [worklog_2026-09-15.md](/anything/worklog_2026-09-15.md), 스크립트: [concurrent_update.js](/anything/loadtest/concurrent_update.js)

#### 2. 중복 참가·중복 가입 (Check-then-Act)

- **문제**: "이미 참가했는지 조회 → 없으면 저장" 구조라, 동시 요청이 모두 조회를 통과하면 중복 데이터가 생김 (회원가입 이메일도 같은 구조)
- **해결**
  - 애플리케이션 조회 대신 DB가 최종 판단하도록 `(user, challenge)` 복합 유니크 인덱스 추가
  - 저장 시 `QueryFailedError` 중 해당 인덱스 위반(`ER_DUP_ENTRY` + 인덱스명)만 골라 기존과 같은 `409 Conflict`로 변환해 API 계약 유지
  - 인덱스 이름 변경 마이그레이션을 `DROP` + `CREATE` 두 단계 대신 단일 `ALTER TABLE ... RENAME INDEX`로 바꿔 원자성 확보 (MariaDB DDL은 암묵적 커밋)
- **결과**: `Promise.all` 동시 요청 E2E 테스트에서 반복 실행 시 매번 201 / 409로 정확히 갈림
- **알려진 한계**: soft-delete와 유니크 인덱스가 함께 있으면 참가 취소 후 재참가가 막힐 수 있음 → 참가 취소 기능을 만들 때 생성 컬럼 또는 `restore()` 방식으로 해결 예정

#### 3. 랭킹 조회 성능 개선

- **문제**: 참가 데이터 10만 건, 100 VU 부하에서 랭킹 조회 p95 1.75s (목표 500ms)
- **원인 분석**
  - slow query log와 EXPLAIN으로 정렬(filesort)은 문제가 아니고, 뒤 페이지로 갈수록 offset 스캔 비용이 선형으로 늘어나는 것을 확인 (offset 0: 0.07ms → offset 40,000: 42.8ms)
  - "기본 커넥션 풀(10)이 병목"이라는 가설을 풀 100으로 실험해 검증 → p95 2.1s로 **오히려 악화**. 병목은 풀 대기가 아니라 DB의 동시 스캔 처리 한계로 결론, 가설 기각 후 원복
- **해결**
  - 랭킹 목록은 상위 100위까지만 조회하고, 본인 순위는 별도 API(`GET /participation/challenge/:challengeId/rank/me`)로 분리
  - 처음에는 본인 순위를 목록 응답에 합쳤으나, 모든 요청에 COUNT 쿼리가 추가돼 개선이 없음을 재측정으로 확인하고 분리하는 쪽으로 설계 변경
  - 구현 중 `andWhere()`의 OR 조건 괄호 누락으로 챌린지 필터가 깨져 테이블 전체를 스캔하던 버그를 slow query log의 `Rows_examined`로 발견해 수정
- **결과**

  | 지표 | 개선 전 | 개선 후 |
  | --- | --- | --- |
  | HTTP p95 | 1.75s | **473ms** |
  | 처리량 | 52.4 req/s | **189.3 req/s** (약 3.6배) |

- 상세: [load_test_plan.md](/anything/load_test_plan.md), [worklog_2026-09-14.md](/anything/worklog_2026-09-14.md)

### 테스트

- Jest 단위·E2E 테스트 약 180개
- E2E는 트랜잭션 롤백 방식(`test/utils/transactional-data-source.ts`)으로 테스트 간 데이터 격리, 하드코딩 PK 제거
- 버그를 고칠 때마다 회귀 테스트 추가

### Claude Code 작업 방식

- 작업 하나를 **분석 → 계획(승인) → 구현 → 검증 → 커밋·워크로그** 순서로 처리하는 Skill(`.claude/skills/dev-loop`)을 만들어 사용
- 커밋 전 확인은 권한 설정으로, 워크로그 누락은 Hook으로 막아 규칙을 문서가 아니라 도구로 강제
- AI가 코드를 쓰고, 방식 선택(예: 원자적 증분 vs 락)과 설계 변경·병합 판단은 직접 결정. 결정 이유와 시행착오는 [anything/](/anything) 아래 워크로그로 기록

### 기술 스택
| 구분 | 기술 |
| --- | --- |
| Programming Language | Node.js 20.15.1 |
| Framework | NestJS 11.0.6 |
| Database | MariaDB 10.6 |
| ORM | TypeORM |
| Testing | Jest |
| Version Control | Git |
| Cloud | AWS (EC2, RDS, S3, CodeDeploy, Parameter Store) |
| CI/CD | GitHub Actions, CodeDeploy |
| Process Manager | PM2 |
| API | RESTful API |

### 시스템 구성
- EC2 단일 인스턴스 환경
- RDS(MariaDB) 사용
- GitHub Actions → S3 → CodeDeploy 기반 배포

### CI/CD 파이프라인
- **배포 방식**: All-at-Once
- **배포 검증**: `/health` 엔드포인트 기반 상태 확인
- 개인 프로젝트 특성상 단일 서버 환경으로 운영하여 **마이그레이션은 CD 단계에서 실행**하도록 구성
- SCP, CodeDeploy 두가지 방식으로 연습했으며, 이에 대한 내용은 [scp](/anything/cicd_scp.md), [codeDeploy](/anything/cicd_codedeploy.md)에 기재

```text
GitHub Actions
 ├─ Test, Build
 ├─ S3에 빌드 파일 업로드
 └─ CodeDeploy 실행
    ├─ ApplicationStop
    │   └─ PM2 프로세스 중지
    ├─ BeforeInstall
    │   └─ AWS Parameter Store 기반 환경 변수 생성
    ├─ AfterInstall
    │   ├─ 패키지 설치
    │   └─ TypeORM 마이그레이션 실행
    ├─ ApplicationStart
    │   └─ PM2 startOrReload
    └─ ValidateService
        └─ /health 엔드포인트 호출
```

### 주요 구현 기능
- 인증
  - JWT + Passport 기반 인증 처리
  - Access Token 기반 API 보호
- 데이터베이스
  - TypeORM Entity 구성
  - 마이그레이션 파일 기반 스키마 관리
![ERP](/anything/images/db_erp.png)
- API

  | endpoint | method | 설명 |
  | --- | --- | --- |
  | /user | POST | 가입 |
  | /user/login | POST | 로그인 ⇒ auth 모듈에서 인증 처리(JWT, Passoport) |
  | /user/me | GET | 내 정보 조회 |
  | /challenge | POST | 챌린지 생성 |
  | /challenge/:challengeId | PATCH | 챌린지 수정 |
  | /challenge/:challengeId | DELETE | 챌린지 삭제 |
  | /challenge/:challengeId | GET | 챌린지 상세 조회 |
  | /challenge | GET | 챌린지 리스트 조회 |
  | /participation/challenge/:challengeId | POST | 챌린지 참가 |
  | /participation/challenge/:challengeId/giveup | GET | 챌린지 포기 |
  | /participation/challenge/:challengeId | PATCH | 챌린지 기록 업데이트 |
  | /participation/challenge/:challengeId/rank | GET | 챌린지 랭킹 조회 |
  | /participation/challenge/mine | GET | 내 챌린지 조회 |
  | /feed/challenge/:challengeId/feeds | GET | 피드 조회 |
  | /feed/:feedId | GET | 피드 상세 조회 |
  | /feed| POST | 피드 생성 |
  | /feed/:feedId | PATCH | 피드 수정 |
  | /feed/:feedId | DELETE | 피드 삭제 |
- 테스트
  - Jest 기반 서비스 레이어 유닛 테스트
  - E2E 테스트를 통한 API 흐름 검증
- Health Check
  - /health 엔드포인트 제공
  - 배포 성공/실패 판단 기준으로 활용

### 의도적 선택 및 제한 사항
- 마이그레이션 중복 방지 미구현
  - 단일 서버 환경에서 운영하므로, CD 단계에서 1회 실행하는 방식으로 관리
  - 멀티 인스턴스 환경에서 필요한 중복 방지 로직은 범위에서 제외
- Prometheus & Grafana 미적용
  - 단일 EC2 환경에서는 CloudWatch로 기본적인 서버 상태 확인이 가능하다고 판단
- 스웨거 API 문서화
  - 개인 프로젝트라서 스웨거를 사용하지 않고, 리드미에 간략하게 요약

### 회고
- 실무에서 경험은 있었지만 개념적으로 불명확했던 부분들을 공식 문서와 직접 실습을 통해 다시 정리하는 계기가 되었다.
- 생성형 AI를 보조 수단으로 활용하면서, OOP, TypeScript, Shell Script와 같은 기본 개념에 대한 이해가 있어야 AI의 결과를 판단하고 설계에 반영할 수 있다는 점을 체감했다.
