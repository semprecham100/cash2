# 개인자산 관리시스템

구글 스프레드시트(Apps Script)를 DB/API로, GitHub Pages를 웹 호스팅으로 사용하는 개인자산 관리 웹앱입니다.

## 주요 기능

| 기능 | 설명 |
|---|---|
| 회원가입 / 로그인 | 가입하면 '승인 대기' 상태가 되고, **관리자가 승인해야 로그인**할 수 있습니다. |
| 회원 관리 (관리자) | 승인 · 거절 · 접근 차단 · 관리자 권한 부여 · 계정 삭제. 승인 대기 인원은 메뉴에 숫자로 표시됩니다. |
| 대시보드 | 월별 수입 · 지출 · 순수익(저축률) · 순자산 KPI와 전월 대비 증감 |
| 전월 대비 분석 | 지출·수입·저축률·순자산 변화, 가장 많이 늘어난/줄어든 지출 항목을 문장으로 자동 요약 |
| 원형그래프 | 이번 달 지출 구성, 자산 구성 (도넛 차트, 항목별 비율) |
| 추이 그래프 | 최근 6개월 수입·지출 막대그래프, 순자산 꺾은선그래프 |
| 항목별 비교표 | 지출/자산 항목별 전월 · 이번 달 · 증감 · 증감률 |
| 수입·지출 | 내역 추가 · 수정 · 삭제 (카테고리 직접 입력 가능) |
| 자산 현황 | 월별 자산/부채 잔액 기록, '전월 자산 불러오기'로 지난달 목록 복사 |

> **첫 번째로 가입한 사람이 자동으로 관리자**가 되며 바로 로그인할 수 있습니다. 본인이 먼저 가입하세요.

## 폴더 구조

```
├── index.html            # 웹 화면 (GitHub Pages 진입점)
├── css/style.css         # 스타일 (라이트/다크 모드)
├── js/config.js          # ★ Apps Script 웹 앱 URL 설정
├── js/api.js             # 백엔드 호출
├── js/app.js             # 화면 로직, 차트, 분석
└── apps-script/Code.gs   # 구글 Apps Script 백엔드 (GitHub에는 참고용으로만 올라감)
```

## 설치 방법

### 1. 구글 스프레드시트 + Apps Script (백엔드)

1. [Google Sheets](https://sheets.google.com)에서 새 스프레드시트를 만듭니다. (이름 예: `개인자산DB`)
2. 메뉴 **확장 프로그램 → Apps Script** 를 엽니다.
3. 기본 `Code.gs` 내용을 모두 지우고 이 저장소의 [apps-script/Code.gs](apps-script/Code.gs) 내용을 붙여넣은 뒤 저장합니다.
4. (선택) 상단 함수 선택에서 `setup` 을 고르고 **실행** → 권한 승인. 시트 4개(Users, Sessions, Transactions, Assets)가 만들어집니다. 생략해도 첫 요청 때 자동 생성됩니다.
5. 오른쪽 위 **배포 → 새 배포**
   - 유형: **웹 앱**
   - 실행 사용자: **나**
   - 액세스 권한: **모든 사용자** (로그인은 앱 자체에서 처리하므로 이렇게 설정해야 합니다)
6. **배포**를 누르고 나오는 **웹 앱 URL** (`https://script.google.com/macros/s/.../exec`)을 복사합니다.

> Code.gs를 수정한 경우 **배포 → 배포 관리 → 수정(연필) → 버전: 새 버전 → 배포**를 해야 반영됩니다. (URL은 그대로 유지)

### 2. 웹 설정

[js/config.js](js/config.js)의 `API_URL` 에 위에서 복사한 URL을 넣습니다.

```js
window.APP_CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycb.../exec',
};
```

### 3. GitHub Pages 배포

```bash
git init
git add .
git commit -m "개인자산 관리시스템"
git branch -M main
git remote add origin https://github.com/<계정>/<저장소>.git
git push -u origin main
```

GitHub 저장소 → **Settings → Pages** → Source: `Deploy from a branch`, Branch: `main` / `(root)` → Save.
1~2분 후 `https://<계정>.github.io/<저장소>/` 에서 접속할 수 있습니다.

### 4. 처음 사용하기

1. 사이트에서 **회원가입** → 첫 가입자는 관리자로 바로 승인됨 → 로그인
2. 다른 사람이 가입하면 상단 **회원 관리** 메뉴에 숫자가 표시됨 → **승인**
3. **자산 현황**에서 이번 달 자산/부채 잔액 입력, **수입·지출**에서 내역 입력
4. **대시보드**에서 월을 바꿔 가며 분석 확인. 다음 달에는 '전월 자산 불러오기' 후 금액만 수정하면 됩니다.

## 데이터 구조 (스프레드시트 시트)

| 시트 | 열 |
|---|---|
| Users | id, email, name, pwHash, salt, role(admin/user), status(pending/approved/rejected), createdAt, approvedAt |
| Sessions | token, userId, expiresAt |
| Transactions | id, userId, date(YYYY-MM-DD), type(income/expense), category, amount, memo, createdAt |
| Assets | id, userId, month(YYYY-MM), category, name, amount, memo, createdAt |

- 자산 분류가 `부채`인 항목은 순자산 계산 시 차감됩니다.
- 시트의 열 순서·이름을 바꾸면 동작하지 않습니다. 열을 추가하려면 `Code.gs`의 `SHEETS` 도 같이 수정하세요.

## 보안 참고

- 비밀번호는 솔트 + SHA-256 반복 해시로 저장되며 평문은 저장되지 않습니다.
- 같은 이메일로 5회 연속 로그인 실패 시 10분간 잠깁니다.
- 로그인 세션은 7일간 유지됩니다 (`CONFIG.SESSION_DAYS`).
- 각 사용자는 본인 데이터만 조회·수정할 수 있고, 회원 관리 기능은 관리자만 호출할 수 있습니다 (서버에서 검사).
- **스프레드시트 파일 자체는 다른 사람과 공유하지 마세요.** 시트에 접근할 수 있는 사람은 모든 데이터를 볼 수 있습니다.
- GitHub에 올라가는 `config.js`의 API URL은 공개되지만, 로그인 없이는 데이터에 접근할 수 없습니다.
