# My Drive Finder - 개발 종합 문서 (GEMINI.md)

## 1. 프로그램 소개 (Overview)
**My Drive Finder**는 사용자의 구글 드라이브(Google Drive) 내 특정 폴더에 존재하는 스프레드시트(`.xlsx`, `.xls`, Google Sheets) 및 CSV 파일의 대용량 데이터를 브라우저 로컬 데이터베이스(IndexedDB)에 안전하게 캐싱하고, 밀리초(ms) 단위의 초고속 전문(Full-text) 복합 검색을 제공하는 **오프라인 최우선(Offline-First) PWA(Progressive Web App)** 반응형 웹 애플리케이션입니다.

### 🌟 핵심 설계 철학
1. **클라이언트 중심 아키텍처 (Zero Server Load)**:
   - 서버는 구글 드라이브 API와의 인증 및 프록시 스트리밍 역할만 수행하며, 데이터의 파싱(Parsing), 인메모리 인덱싱, 검색 및 하이라이팅 연산이 100% 사용자의 브라우저에서 수행됩니다.
2. **오프라인 최우선 환경 (Offline-First)**:
   - 지하철, 비행기 등 네트워크가 끊기거나 불안정한 환경에서도 앱이 0.1초 컷으로 즉시 구동되며, 이미 로컬에 저장된 즐겨찾기 폴더 데이터를 자유롭게 검색할 수 있습니다.
3. **무결점 보안 및 제로 누출 (Zero-Leak Security)**:
   - 엔터프라이즈 수준의 6대 보안 헤더, Zod 기반 입력 유효성 검증, 에러 메시지 위생화(Sanitization), 백엔드 비밀 키 완전 격리를 적용하며, 세션 만료·로그아웃 시에도 오프라인 열람을 위해 로컬 캐시를 보존하고 사용자가 명시적으로 캐시를 초기화할 수 있도록 분리 설계했습니다.
4. **증분 동기화 및 쿼터 보호 (Smart Sync)**:
   - 파일의 최종 수정 시간(`modifiedTime`)을 대조하여 변경된 파일만 선별 다운로드하는 증분 동기화(Incremental Sync)와 30초 쿨다운을 적용해 불필요한 구글 API 쿼터 소모와 네트워크 대역폭을 절약합니다.

---

## 2. 개발 프레임워크 및 기술 스택
- **Core Framework**: Next.js 16 (App Router), React 19, TypeScript 5
- **Build & Bundler**: Next.js with Webpack (`next dev --webpack`, `next build --webpack` 강제 사용 - Serwist PWA 빌드 안정성 보장)
- **Styling & Design**: Tailwind CSS v4 (`@theme` 기반 Material Design 3 컬러 토큰), Next-themes (라이트/다크 플랫 테마 완벽 지원), Google Material Symbols Outlined
- **Authentication**: NextAuth.js v5 (Auth.js Beta), Google OAuth 2.0 Provider
  - 권한 스코프: `openid`, `email`, `profile`, `https://www.googleapis.com/auth/drive.readonly`, `https://www.googleapis.com/auth/drive.file`
- **PWA & Service Worker**: Serwist (`@serwist/next`, `serwist`)
  - 커스텀 `CacheFirst` 및 `StaleWhileRevalidate` 전략, 오프라인 Fallback 및 PDF Range 바이패스
- **State Management & Fetching**: TanStack Query v5 (React Query), Controlled State
- **Local Storage Engine**: `localForage` (IndexedDB 기반 비동기 대용량 스토리지)
- **Data Parsing Engine**:
  - `xlsx` (SheetJS): 엑셀 바이너리 파싱, 워크시트(Sheet)별 다중 분할 및 검색 결과 `.xlsx` 내보내기
  - `papaparse`: 고성능 CSV 텍스트 스트리밍 파싱
- **Validation**: `zod` (API 파라미터 및 쿼리 엄격 검증)

---

## 3. 전체적인 프로그램 구조 및 계층 설계
본 애플리케이션은 서버리스 클라우드 환경과 브라우저의 연산 성능을 최적으로 결합한 4대 계층으로 설계되었습니다.

```
┌────────────────────────────────────────────────────────┐
│               동적 UI 렌더링 계층                       │
│  (Header, SearchBar, SearchResults, FolderCard 등)      │
└───────────────────────────┬────────────────────────────┘
                            │
┌───────────────────────────▼────────────────────────────┐
│              실시간 인메모리 검색 엔진                   │
│   (useSearch: 다중 AND 검색, NOT 필터링, 하이라이팅)     │
└───────────────────────────┬────────────────────────────┐
                            │
┌───────────────────────────▼────────────────────────────┐
│           클라이언트 증분 동기화 및 캐시 엔진          │
│   (useDriveSync, localForage(IndexedDB), SheetJS/Papa) │
└───────────────────────────┬────────────────────────────┘
                            │ (fetchWithSessionRetry)
┌───────────────────────────▼────────────────────────────┐
│            서버 API 중계 레이어 (Next.js Routes)        │
│   (/api/drive/*: OAuth 인증, 포맷 자동변환, 스트리밍)    │
└────────────────────────────────────────────────────────┘
```

1. **서버 API 중계 레이어 (`/api/drive/*`)**:
   - 구글 OAuth Access Token을 활용하여 클라이언트의 요청을 구글 드라이브 API와 중계합니다.
   - 구글 문서, 스프레드시트, 프레젠테이션 파일을 요청 시 표준 MS Office 포맷(`.docx`, `.xlsx`, `.pptx`)으로 자동 변환하여 스트리밍 다운로드합니다.
2. **동기화 및 파싱 엔진 (`useDriveSync`)**:
   - 브라우저의 IndexedDB에 파일 메타데이터와 시트 데이터를 캐싱합니다.
   - 원격 드라이브 파일의 `modifiedTime`을 로컬 메타데이터와 비교하여 **변경된 파일만 다운로드**합니다. 다운로드된 파일은 클라이언트 메모리에서 즉시 엑셀/CSV로 파싱되어 JSON 구조로 캐싱됩니다.
3. **인메모리 검색 엔진 (`useSearch`)**:
   - 수만 건에 이르는 로컬 캐시 레코드를 대상으로 브라우저 메모리 상에서 실시간 필터링을 수행합니다. 공백 단위의 다중 키워드(AND) 및 특정 단어 제외(NOT) 필터링을 밀리초(ms) 단위로 처리합니다.
4. **동적 UI 렌더링 계층**:
   - 검색창 입력과 동시에 결과 테이블이 즉시 갱신되며, 파일 및 시트(`_fileId + _sheetName`) 단위의 아코디언 그룹화 및 마우스 드래그를 통한 컬럼 리사이징(Column Resizing)을 지원합니다.

### 🗄️ 로컬 스토리지 (IndexedDB / localStorage) 키 스키마
| 저장소 | 키 패턴 | 데이터 타입 | 설명 |
| :--- | :--- | :--- | :--- |
| **IndexedDB** (`localForage`) | `driveData_{folderId}` | `CachedRow[]` | 폴더 내 파싱된 전체 시트/행 JSON 배열 데이터 (`_id`, `_fileId`, `_fileName`, `_folderId`, `_sheetName` 포함) |
| **IndexedDB** (`localForage`) | `driveMetadata_{folderId}` | `Record<fileId, modifiedTime>` | 증분 동기화 비교를 위한 파일별 최종 수정 시각 맵 |
| **IndexedDB** (`localForage`) | `lastSync_{folderId}` | `string` (ISO 8601) | 해당 폴더의 마지막 동기화 완료 시각 |
| **IndexedDB** (`localForage`) | `cacheSize_{folderId}` | `number` (Bytes) | 해당 폴더 캐시 데이터의 바이트 단위 용량 |
| **IndexedDB** (`localForage`) | `driveFavorites` | `FavoriteFolder[]` | 즐겨찾기에 등록된 폴더 목록 (`id`, `name`, `fullPath`) |
| **localStorage** | `selectedFolder` | `JSON string` | 마지막으로 선택한 작업 폴더 정보 (`id`, `name`, `fullPath`). 동일 탭 컴포넌트 간 동기화를 위해 `selectedFolderChanged` 커스텀 이벤트 발행 |

---

## 4. 주요 소스 파일별 상세 기능과 역할

### 📁 Configuration & Global Setup
- `.agents/environment.json`: Antigravity 클라우드(Remote Agents) 개발 환경 부팅 시 의존성 자동 설치(`npm ci`) 설정 파일.
- `next.config.ts`: `@serwist/next` PWA 번들러 설정(개발 모드 비활성화) 및 전역 6대 HTTP 보안 헤더(CSP, HSTS 등) 정의.
- `auth.ts`: NextAuth v5 설정, 세션 쿠키 수명(180일) 연장, Access Token 만료 60초 전 조기 갱신 및 에러 세분화(치명적/일시적 분기) 로직.
- `app/manifest.ts`: PWA 설치를 위한 Web App Manifest(`/manifest.webmanifest`) 정의 및 능동 네트워크 핑 엔드포인트 역할.
- `app/globals.css`: Tailwind CSS v4 `@theme` 설정, 라이트/다크 모드용 Material Design 3 컬러 변수, Material Symbols 및 테이블 리사이저 스타일 정의.
- `app/layout.tsx`: 루트 레이아웃. Viewport 줌 고정, PWA 메타데이터(`appleWebApp`), Google Search Console 소유권 확인(`verification.google`), `Inter`·`Plus Jakarta Sans` 웹폰트, Material Symbols(`display=block` + `preconnect`) 및 `QueryProvider > AuthProvider > ThemeProvider` 전역 Provider 결합.
- `app/page.tsx`: 메인 클라이언트 엔트리 페이지. 검색(`search`)/즐겨찾기(`favorites`) 탭 전환, 검색어·제외어 상태 관리, 동기화 필요 여부(`needsSync`) 판정 및 원클릭 동기화 연동, 숨겨진 파일 입력 및 탐색기·폴더선택·업로드 모달 오케스트레이션 담당.
- `app/sw.ts`: Serwist 서비스 워커 (`skipWaiting: true`, `clientsClaim: true`, `navigationPreload: false`). 커스텀 캐싱 전략, 폰트/외부 아바타 분리, PDF Range 요청 바이패스(`shouldBypass`) 및 오프라인 캐시 미스 방어용 `offlineFallbackPlugin`(`handlerDidError`) 포함.

### 📁 Backend API Routes (`app/api/*`)
- `app/api/auth/[...nextauth]/route.ts`: NextAuth 인증 요청 중계 핸들러.
- `app/api/drive/folders/route.ts`: 구글 드라이브 폴더 목록 조회 (`'me' in owners` 필터, `nextPageToken` 기반 최대 20페이지 페이지네이션, 최대 5단계 상위 경로 탐색(`depth < 5`)으로 전체 경로 평탄화 및 알파벳순 정렬, Google API 401 응답 전파).
- `app/api/drive/explore/route.ts`: 특정 폴더(`folderId`, 기본값 `"root"`) 내부의 직계 자식 폴더/파일 목록 동적 조회 (`driveIdSchema` 정규식 Zod 검증, 401 응답 전파, 드라이브 파일 탐색기 연동).
- `app/api/drive/files/route.ts`: 선택 폴더 내의 `.xlsx`, `.xls`, `.csv` 및 구글 시트 파일 목록 메타데이터 조회 (`driveIdSchema` 정규식 Zod 검증, 401 응답 전파).
- `app/api/drive/download/route.ts`: 구글 드라이브 원본/변환 파일(Google Sheets→`.xlsx`, Docs→`.docx`, Slides→`.pptx`)을 클라이언트로 스트리밍 프록시 중계 (`driveIdSchema` 검증, `ReadableStream` `cancel()` 시 업스트림 스트림 정리, 401 응답 전파, `Content-Disposition` 네이티브 다운로드 지원 포함).
- `app/api/drive/upload/route.ts`: 서버 프록시 방식의 파일 업로드 중계 처리 (`driveIdSchema` Zod 검증, `maxDuration = 60`, Google Drive Resumable Upload 2단계 세션 초기화 및 `PUT` 전송, 401 응답 전파).

### 📁 Frontend Hooks & Utilities (`hooks/*`, `lib/*`)
- `hooks/useDriveSync.ts`: 핵심 증분 동기화 훅. `useSyncExternalStore` 기반 폴더별 동기화 진행 상태(`isSyncing`, `syncProgress`) 전역 공유 및 중복 실행 방지, 30초 쿨다운, 목록 조회 15초/다운로드 60초 타임아웃, 동기화 중 오프라인 전환 감지 시 중단, 파일 수정일 비교, 다중 시트 엑셀(`dateNF: "yyyy-mm-dd hh:mm:ss"`)/CSV 파싱, 원격 삭제 파일 로컬 캐시 정리, 빈 폴더·변경 없음 시에도 정상 완료 시각(`lastSyncTime`) 기록, 캐시 용량 산출 및 TanStack Query 캐시 무효화 담당.
- `hooks/useSearch.ts`: 인메모리 텍스트 필터링(데이터 변경 시 행별 검색 문자열 사전 색인 `useMemo`, 공백 기준 다중 AND / 제외어 NOT, `_` 메타데이터 필드 제외) 처리.
- `hooks/useNetworkStatus.ts`: `useSyncExternalStore` 기반 싱글톤 회선 감지 훅. 앱 전역에서 단일 이벤트 리스너 및 15초 주기 타이머만 유지하며, 0초 동기 심검 + Single-Flight `HEAD` no-store 능동 핑(1.2초 타임아웃) 수행.
- `hooks/useFavorites.ts`: 즐겨찾기 폴더(`driveFavorites`) 추가/제거(제거 시 해당 폴더 로컬 캐시 함께 삭제) 및 비즐겨찾기 폴더 포함 전체 로컬 캐시 키 일괄 초기화(`clearAllCache`) 훅.
- `hooks/useSelectedFolder.ts`: 현재 선택된 동기화 대상 폴더의 상태 및 `localStorage` 동기화 훅 (`selectedFolderChanged` 커스텀 이벤트로 동일 탭 컴포넌트 간 상태 반영).
- `lib/driveApi.ts`: Google Drive ID 정규식 Zod 스키마(`driveIdSchema`, `/^[a-zA-Z0-9_-]+$/`) 및 Google API 401 에러 판별 헬퍼(`isGoogleUnauthorizedError`) 모듈.
- `lib/fetchWithSessionRetry.ts`: 401 Unauthorized 수신 시 온라인 상태에서만 `getSession()`을 Single-Flight(`refreshPromise`)로 1회 공유 호출해 세션을 갱신하고 투명하게 자동 재시도하는 공용 Fetch 래퍼 (Direct Google API 호출 시 `Authorization` 헤더 자동 교체, 치명적 만료 시 `isFatalSessionError` 가드 및 `session-expired` 이벤트 발행).
- `lib/config.ts`: 전역 애플리케이션 메타데이터 및 하단 버전 표기(`APP_CONFIG.lastModifiedText`) 상수 관리.

### 📁 Frontend Providers & Components (`components/*`)
- `components/AuthProvider.tsx`: NextAuth `SessionProvider` 래퍼. 오프라인 부팅 시 불필요한 `/api/auth/session` 호출 차단(`session={!isOnline ? null : undefined}`) 및 `refetchInterval={0}`, `refetchOnWindowFocus={false}`, `refetchWhenOffline={false}` 적용.
- `components/QueryProvider.tsx`: React Query `QueryClientProvider` 래퍼. `networkMode: "always"`, 오프라인 시 재시도 즉시 중단(`retry: false`, 온라인 시 최대 2회 미만 재시도) 및 온라인 복구/포커스 시 자동 리페치 설정.
- `components/ThemeProvider.tsx`: `next-themes` 다크/라이트/시스템 테마 프로바이더.
- `components/Header.tsx`: 플랫 스타일 공식 로고/타이틀(`resolvedTheme` 기반 시스템 다크모드 대응, 클릭 시 앱 안내 모달 호출), 오프라인 아이콘(`cloud_off`), 다크모드 토글, 실시간 동기화 상태 배지(11px 미니멀) 및 동기화 버튼, 서비스 워커 강제 업데이트(`handleForceUpdate`), 세션 만료 안내 인앱 모달(`isSessionExpiredOpen`), 프로필 이미지 실패 시 아이콘 Fallback 및 캐시 보존 로그아웃.
- `components/SideNav.tsx` & `components/BottomNav.tsx`: 데스크톱(좌측 고정 사이드바) 및 모바일(하단 고정 네비게이션 바) 반응형 탭 전환 컴포넌트.
- `components/FolderSettingsCard.tsx`: 현재 선택된 폴더 경로 표시, 실시간 동기화 버튼, 즐겨찾기(별) 토글(해제 시 로컬 캐시 삭제 확인창), 마지막 동기화 일시 및 사용 용량 표시.
- `components/SearchBar.tsx`: 검색어 입력, 제외 단어 토글 및 조건부 제외어 입력창, 동기화 기록 부재 시 입력 비활성화(`readOnly`) 및 원클릭 동기화 시작 트리거 연동.
- `components/SearchResults.tsx`: 검색 결과 파일/시트별 아코디언 그룹화(결과 0건 시 미렌더링), 마우스 및 모바일 터치 드래그 컬럼 리사이징 그리드, 키워드 하이라이팅(`HighlightedText`), 필터링 결과 `.xlsx` 내보내기(`handleExport`).
- `components/EmptyState.tsx`: 검색어 입력 전 노출되는 안내 뷰.
- `components/FavoritesView.tsx`: 즐겨찾기 폴더 목록, 개별 폴더 캐시 용량 및 마지막 동기화 시간 표시, 즐겨찾기 제거 확인창, 전체 캐시 합계 표시 및 일괄 초기화, 하단 **구글 드라이브 파일 관리** 영역(수동 업로드/수동 다운로드 버튼, 오프라인 시 자동 비활성화).
- `components/FolderPickerModal.tsx`: Breadcrumbs 전체 경로 표시 및 현재/중간 경로 즉시 선택('선택' 버튼)을 지원하는 폴더 선택 모달.
- `components/FileExplorerModal.tsx`: 구글 드라이브 파일 탐색기 및 3단계 다운로드(일반 Proxy / 브라우저 네이티브 / Google API 다이렉트 — Sheets·Docs·Slides `/export` 자동 분기 포함), 실시간 진행률 게이지 및 `AbortController` 취소 지원 모달.
- `components/FileUploadModal.tsx`: 구글 드라이브 파일 업로더. Vercel 4.5MB 프록시 제한 가드, 프록시 업로드 및 Google API Resumable 다이렉트 업로드, `XMLHttpRequest` 실시간 진행률 게이지 및 `AbortController` 취소 지원.

---

## 5. 핵심 구현 특징 및 아키텍처 참고 사항 (Deep Dive)

### 🚀 1. 하이브리드 능동 회선 감지 (`useNetworkStatus`)
- **0초 심검 (Zero-Latency)**: 마운트 시 `navigator.onLine`을 동기적으로 확인하여 오프라인 상태일 경우 즉시 불필요한 네트워크 통신을 차단합니다.
- **서비스 워커 위조 200 캐시 방어**: 무선랜 연결 상태이지만 실제 인터넷이 안 되는 '가짜 온라인' 및 서비스 워커의 200 캐시 응답을 회피하기 위해, 극소 정적 파일(`/manifest.webmanifest?_t=${Date.now()}`)에 대해 **`HEAD` 메서드 + `cache: "no-store"` + 1.2초 타임아웃** 능동 핑을 수행합니다.
- **전역 싱글톤 모니터링 & 자동 이벤트 바인딩**: `useSyncExternalStore`와 참조 카운트 기반으로 앱 전역에서 단일 15초 주기 타이머와 `window.onfocus`, `window.ononline`, `window.onoffline` 리스너만 유지하며, 동시 핑 요청은 Single-Flight로 병합합니다.

### ⚡ 2. 무한 스피너 폭파 및 0.1초 캐시 개방 (`QueryProvider` & `AuthProvider`)
- React Query의 `networkMode: 'always'` 설정으로 오프라인 상태에서도 로컬 IndexedDB(`localforage`) 조회 쿼리가 일시정지(`paused`)되지 않고 즉시 데이터를 반환하도록 보장합니다.
- `retry` 옵션에서 오프라인 감지 시 즉시 재시도를 중단(`return false`)시켜, 스피너 대기 없이 0.1초 만에 로컬 IndexedDB 캐시 데이터를 열어줍니다.
- 온라인 복구 시 `refetchOnReconnect: true`, `refetchOnWindowFocus: true`로 드라이브 변경 사항을 자동 재동기화하며, NextAuth `SessionProvider`에 `session={!isOnline ? null : undefined}` 및 `refetchWhenOffline={false}`를 부여해 오프라인 부팅 시 세션 갱신 렉을 원천 봉쇄했습니다.

### 🔑 3. Google OAuth 세션 유지 및 만료 처리 고도화 (Session Persistence & Cache Preservation)
- **에러 세분화 분기 (`auth.ts`)**: 토큰 갱신 실패 시 `invalid_grant`, `invalid_client`, `invalid_request` 등 권한이 철회된 치명적 실패일 때만 `RefreshAccessTokenError`를 반환하고, 단순 네트워크 지연 등 일시적 실패는 무시하고 기존 토큰을 보존하여 다음 요청 시 재시도합니다.
- **`fetchWithSessionRetry` 공용 래퍼 (Single-Flight & 오프라인 방어)**:
  - 통신 중 401 Unauthorized 응답을 만나면 온라인(`navigator.onLine`) 상태일 때만 백그라운드에서 `getSession()`을 호출해 세션을 리프레시한 뒤 투명하게 1회 자동 재시도합니다 (병렬 요청 시 `refreshPromise`를 공유하여 중복 호출 차단; Google API 다이렉트 요청에 `Authorization` 헤더가 포함된 경우 갱신된 `accessToken`으로 헤더 자동 교체).
  - 치명적 만료(`RefreshAccessTokenError`) 확인 시 `isFatalSessionError` 플래그를 활성화해 연쇄 `getSession()` 호출을 막고, 강제 로그아웃 대신 커스텀 이벤트(`session-expired`)를 발행하여 인앱 모달을 호출합니다.
- **세션 만료 안내 인앱 모달 (`Header.tsx`)**:
  - 온라인 상태에서 세션 만료가 감지되면 중복 방지 가드(`isHandlingExpiryRef`)를 통해 단 1회만 인앱 모달(`isSessionExpiredOpen`)을 띄웁니다 (오프라인 상태에서는 일절 유보).
  - **[나중에 (조회 유지)]** 선택 시 기존 로컬 캐시 데이터를 계속 검색·열람할 수 있으며, **[다시 로그인]** 선택 시 `resetFatalSessionError()` 후 즉시 Google 재인증을 연결합니다.
- **즐겨찾기 및 로컬 캐시 보존 정책**:
  - 세션이 만료되거나 사용자가 로그아웃하더라도 마지막으로 저장된 즐겨찾기 목록(`driveFavorites`), 선택 폴더(`selectedFolder`), 동기화된 로컬 검색 데이터(`driveData_*`) 및 PWA 오프라인 캐시(`window.caches`)를 삭제하지 않고 보존하여 재로그인 전이나 오프라인에서도 즉시 열람 가능하도록 개선했습니다 (데이터 초기화는 즐겨찾기 탭의 '전체 캐시 초기화'를 통해 수동 제어).
- **사전 갱신 & 장기 쿠키**: 토큰 만료 60초 전부터 사전 갱신(Early Refresh)을 시도하며, 브라우저 세션 쿠키 수명(`maxAge`)을 **180일**로 확장했습니다.

### 📦 4. Serwist 서비스 워커 및 캐싱 무결성 (`sw.ts`)
- **Webpack 빌드 강제 (`package.json`)**: Next.js 16+ Turbopack 환경에서 Serwist가 `public/sw.js`를 생성하지 못하는 결함을 방지하기 위해 `"dev": "next dev --webpack"`, `"build": "next build --webpack"`으로 Webpack 번들러를 고정했습니다.
- **커스텀 캐치올 (Catch-All)**: Serwist 기본 매칭 규칙(`defaultCache`)의 `NetworkOnly` 강제 버그를 차단하고, Next.js RSC(`_rsc`) 및 HTML 문서는 `StaleWhileRevalidate`, 내부 고정 정적 자산(`/_next/static/*`)은 1년 `CacheFirst`를 적용했습니다.
- **외부 리소스 분리 및 0번 응답 방어**: 구글 폰트 및 외부 프로필 이미지 CDN 리소스는 **`StaleWhileRevalidate` (30일 이하)**로 분리하고, **`CacheableResponsePlugin({ statuses: [0, 200] })`**을 적용해 CORS 실패로 인한 Opaque(상태 0) 오류가 캐시에 영구 박제되는 현상을 차단했습니다.
- **오프라인 Fallback 에어백 (`offlineFallbackPlugin`)**: 네트워크 단절 + 캐시 미스 시 `handlerDidError`가 네비게이션 요청은 저장된 루트 HTML(또는 캐시 없음 안내 HTML)로 복구하고, JSON/이미지/JS/CSS 요청에는 빈 안전 응답을 반환해 Uncaught FetchEvent 에러와 런타임 크래시를 방지합니다.
- **PDF 뷰어 바이패스**: PC 크롬/엣지 환경에서 PDF Range(206 Partial Content) 요청이 서비스 워커에 가로채여 렌더링이 중단되는 문제를 막기 위해 `shouldBypass` 필터를 적용했습니다.

### 🛡️ 5. 엔터프라이즈 4단계 아키텍처 보안 하드닝
- **Phase 1 (입력 검증 & 위생화)**: 입력 파라미터가 있는 드라이브 API 라우트(`explore`, `files`, `download`, `upload`)에 `driveIdSchema`(`/^[a-zA-Z0-9_-]+$/`) 기반 `Zod` 스키마 검증(`safeParse`)을 적용하여 Drive API 쿼리 인젝션을 차단하고, Google API 401 응답은 그대로 전파하며 500 에러 시에는 서버 내부 스택 트레이스 대신 `"요청을 처리할 수 없습니다."`로 응답을 위생화(Sanitization)했습니다.
- **Phase 2 (비밀키 Zero-Leak)**: 구글 OAuth 클라이언트 시크릿 등 모든 민감 정보에서 `NEXT_PUBLIC_` 접두사를 완전히 배제하고 서버 환경 변수로 격리했습니다.
- **Phase 3 (수동 캐시 초기화 및 오프라인 캐시 보호)**: 세션 만료나 로그아웃 시에는 사용자의 즐겨찾기와 로컬 검색 캐시를 안전하게 보호하며, 사용자가 직접 데이터를 파기하고자 할 때는 즐겨찾기 탭의 '전체 캐시 초기화'(`clearAllCache`) 및 앱 안내 모달의 '서비스 워커 캐시 초기화'(`handleForceUpdate`)를 통해 명시적으로 삭제할 수 있도록 분리했습니다.
- **Phase 4 (6대 HTTP 보안 헤더)**: `next.config.ts`를 통해 CSP(구글 폰트/아바타/API 도메인 허용망 포함), HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy를 전역 적용했습니다.

### 📂 6. 구글 드라이브 파일 관리 (멀티 모드 수동 다운로더/업로더)
- **즐겨찾기 탭 하단 공식 UI (`FavoritesView`)**: 즐겨찾기 페이지 하단의 **구글 드라이브 파일 관리** 영역에서 **수동 업로드** 및 **수동 다운로드** 버튼을 제공합니다 (오프라인 시 자동 비활성화 및 안내 문구 표출).
  - **수동 다운로드 → 드라이브 파일 탐색기 (`FileExplorerModal`) 오픈**: 모바일 메모리 한계와 Vercel 서버 트래픽 제약을 극복하기 위해 3가지 다운로드 모드를 제공합니다:
    1. *일반 다운로드 (Proxy)*: 서버 경유 ReadableStream 다운로드 (실시간 진행률 게이지 및 취소 지원).
    2. *브라우저 다운로드 (Proxy, 백그라운드)*: `Content-Disposition` 헤더를 통해 브라우저 네이티브 다운로드 매니저로 위임 (대용량 파일 모바일 안정성 확보).
    3. *다이렉트 다운로드 (Google API)*: 클라이언트에서 OAuth Access Token으로 Google Drive API를 직접 호출하여 고속 다운로드 (Google Sheets→`.xlsx`, Docs→`.docx`, Slides→`.pptx` `/export` 자동 변환 지원).
  - **수동 업로드 → 폴더 선택 후 파일 업로더 (`FileUploadModal`) 오픈**: 대상 폴더와 로컬 파일을 선택한 뒤 프록시 방식(Vercel 4.5MB 페이로드 제한 가드 적용) 또는 Google API Resumable 다이렉트 방식으로 실시간 진행률(`XMLHttpRequest`) 및 취소(`AbortController`)와 함께 업로드합니다.

---

## 6. 환경 변수 및 배포 가이드 (Deployment)

로컬 개발(`.env.local`) 및 Vercel 프로덕션 배포 시 아래 3개의 서버 전용 환경 변수가 필수로 설정되어야 합니다 (클라이언트 노출 방지를 위해 `NEXT_PUBLIC_` 접두사 절대 사용 금지):

```env
GOOGLE_CLIENT_ID="your-google-oauth-client-id.apps.googleusercontent.com"
GOOGLE_CLIENT_SECRET="your-google-oauth-client-secret"
AUTH_SECRET="your-nextauth-random-secret-key"
```

### ☁️ Antigravity 클라우드 개발 환경 설정
- 저장소 루트의 `.agents/environment.json`(`{"install": "npm ci"}`)을 통해 새 클라우드(Remote Agents) 세션 시작 시 의존성이 자동 설치됩니다.
- 클라우드 세션에서 서버 실행이 필요한 경우, `.agents/environment.json`에 시크릿을 넣지 말고 Antigravity의 **Project Settings > Environment > Environment variables**에 위 3개 환경 변수를 등록해 사용합니다.

---

## 7. 최근 주요 기능 및 UI/UX 수정 이력 (Changelog)

- **구글 드라이브 파일 관리 UI 공식화 및 버전 업데이트 (`v2.6.12.30`, `FavoritesView`, `page.tsx`, `lib/config.ts`)**:
  - Footer의 `by doohee2` 숨겨진 클릭 링크(이스터에그)를 제거하고 일반 버전 텍스트로 전환.
  - 즐겨찾기 페이지 하단에 **구글 드라이브 파일 관리** 영역을 신설하여 **수동 업로드** 및 **수동 다운로드** 버튼을 제공(오프라인 시 자동 비활성화).
  - 앱 버전을 `v2.6.12.30`으로 업데이트.
- **전반적 안정성·보안·성능 개선 및 Antigravity 클라우드 환경 구성 (`.agents/environment.json`, `lib/driveApi.ts`, `app/api/drive/*`, `hooks/*`, `Header`, `FileExplorerModal`, `layout`, `page`, `package.json`, `GEMINI.md`)**:
  - 클라우드 원격 세션 부팅 시 자동으로 의존성을 설치하도록 `.agents/environment.json`(`{"install": "npm ci"}`) 추가 및 `GEMINI.md` 현행화.
  - Drive API 파라미터 정규식 검증(`driveIdSchema`), 401 응답 전파(`isGoogleUnauthorizedError`), 폴더 목록 페이지네이션(`nextPageToken`), 다운로드 스트림 `cancel()` 정리 적용.
  - `useDriveSync` 상태 전역 공유(`useSyncExternalStore`)·타임아웃 완화(15초/60초)·빈 폴더/변경 없음 시 `lastSyncTime` 기록, `useNetworkStatus` 싱글톤 모니터링 통합, `useSearch` 행별 검색 문자열 사전 색인, `useFavorites` 비즐겨찾기 포함 전체 캐시 정리 적용.
  - `layout.tsx` Manifest 경로 정합성 수정(`/manifest.webmanifest` 자동 연결) 및 `lang="ko"` 적용, `Header.tsx` `resolvedTheme` 시스템 다크모드 대응 및 아이콘 아바타 Fallback 적용, `FileExplorerModal.tsx` Google Docs/Slides 다이렉트 `/export` 분기 추가, `package.json` `lint` 스크립트를 Next.js 16 호환 `eslint`로 수정.
- **오프라인 로컬 캐시 조회 보장 및 즐겨찾기 삭제 보호 (`QueryProvider`, `useDriveSync`, `FavoritesView`, `FolderSettingsCard`)**:
  - `QueryProvider`에 `networkMode: 'always'`를 적용해 오프라인 상태에서도 로컬 IndexedDB(`localforage`) 조회 쿼리가 일시정지되지 않도록 수정하고, `isLoadingLastSync` 확인을 추가해 로딩 중 검색창 비활성화 오판정을 방지.
  - 즐겨찾기 목록의 삭제(X) 버튼(모바일 가시성 개선) 및 메인 폴더 카드의 즐겨찾기 해제(★) 클릭 시 로컬 캐시 삭제 확인창(`confirm`)을 띄워 실수로 캐시가 지워지는 현상을 방지.
- **Google OAuth 세션 만료 인앱 모달 도입 및 로컬 캐시 보호 고도화 (`fetchWithSessionRetry`, `Header`)**:
  - 401 수신 시 온라인 상태일 때만 `getSession()`을 1회 공유 호출(Single-Flight)하고, 치명적 만료(`RefreshAccessTokenError`) 시 `isFatalSessionError` 가드로 병렬 요청의 연쇄 갱신 호출을 차단.
  - 예고 없는 강제 로그아웃 대신 중복 방지 가드(`isHandlingExpiryRef`)가 적용된 **세션 만료 안내 인앱 모달(`isSessionExpiredOpen`)**을 띄워 **[나중에 (조회 유지)]** 또는 **[다시 로그인]**을 사용자가 선택할 수 있도록 개선 (오프라인 상태에서는 만료 검사 유보).
  - 세션 만료나 로그아웃 시에도 마지막 사용자의 즐겨찾기 목록과 동기화된 로컬 캐시 데이터, PWA 오프라인 캐시가 삭제되지 않고 보존되도록 정책 개선.
- **동기화 기록 부재 시 검색창 비활성화 및 원클릭 동기화 연동 (`SearchBar`)**:
  - 선택한 폴더의 동기화 기록(`lastSyncTime`)이 없을 경우, 검색 입력을 비활성화(`readOnly`)하고 *"검색 전, 폴더 동기화가 필요합니다. 클릭하면 폴더 동기화를 시작합니다."* 안내 문구를 노출.
  - 검색창 클릭 시 즉시 동기화가 시작되며, 동기화 중에는 실시간 진행률(`syncProgress`)이 표시되도록 구현.
- **메인 폴더 카드 실시간 동기화 버튼 및 정보 연동 (`FolderSettingsCard`)**:
  - 폴더 경로 우측 즐겨찾기(별) 버튼 왼쪽에 동기화(`sync`) 아이콘 버튼 배치.
  - 폴더 경로 하단에 마지막 동기화 시간 및 로컬 캐시 사용 용량 정보를 표시하고, 동기화 완료 시 즉시 갱신되도록 쿼리 무효화 연동.
- **헤더 및 앱 안내 모달 UI/UX 개편 및 브랜딩 일원화 (`Header`)**:
  - 헤더 좌상단의 불필요한 'i' 버튼을 제거하고, 공식 앱 로고와 'Drive Finder' 타이틀 전체를 클릭 가능한 버튼으로 통합하여 안내 모달을 열도록 개편.
  - 앱 안내 모달 헤더의 'i' 아이콘과 '안내' 텍스트를 공식 로고 및 SVG 타이틀로 교체하여 라이트/다크 모드에 완벽 반응하도록 브랜딩 통일.
  - 앱 안내 모달 하단 '확인' 버튼을 제거하고, 좌측에 새 창으로 열리는 '개인정보처리방침' 링크(`https://landing-doohee2.vercel.app/privacy`), 우측에 `APP_CONFIG.lastModifiedText`를 깔끔하게 배치.
  - 앱 로고 및 모달 타이틀의 그림자 및 호버 확대 효과를 제거하여 모던한 **플랫(Flat) 스타일**로 일원화.
  - 상단 타이틀바 동기화 배지의 폰트를 1포인트 축소(`text-[11px]`)하고 도트/스피너 크기를 정돈하였으며, '동기화됨' 상태 시 시간 텍스트를 생략하여 미니멀한 UI 완성 (호버 툴팁으로 시간 확인 가능).
- **GitHub 저장소 Public 전환 대비 무결성 점검**:
  - 하드코딩된 이메일, 패스워드, 시크릿 키 유출 여부를 전수 스캔하여 Zero-Leak 안전성 확인.
- **앱 아이콘 비주얼 개선**:
  - `public/icon-*.png` 파일들의 배경색과 캔버스 규격을 유지하면서 중앙 디자인 심볼을 90% 비율로 축소하여 여백과 시각적 안정성 확보.
- **아이콘 FOUT 글자 노출 차단**:
  - Material Symbols 스타일시트에 `display=block` 및 `preconnect`를 적용해 네트워크 로딩 지연 시 `search`, `calendar_month` 등의 일반 텍스트 원문이 노출되던 취약점 해결.

---

## 8. 향후 고도화 및 확장 제안 (Future Roadmap)

1. **대용량 렌더링 가상화 (Virtualization)**:
   - 검색 결과가 수천~수만 행에 달할 경우 DOM 엘리먼트 과다로 인한 메모리 및 스크롤 성능 저하가 발생할 수 있습니다. `react-window`나 `@tanstack/react-virtual`을 도입하여 뷰포트에 보이는 행만 렌더링하는 가상화 적용을 권장합니다.
2. **Web Worker 기반 비동기 파싱 엔진 분리**:
   - 대용량 엑셀 파일 동기화 시 `SheetJS`의 파싱 연산으로 인해 브라우저 UI 스레드가 일시적으로 멈추는(Freezing) 현상을 예방하기 위해, 파싱 로직을 백그라운드 Web Worker로 이전하여 동기화 중에도 매끄러운 60fps 사용자 경험을 보장할 수 있습니다.
3. **컬럼별 다중 정렬 (Sorting) 및 필터링 기능**:
   - `SearchResults` 데이터 그리드의 헤더 컬럼을 클릭했을 때 숫자/문자열 기준 오름차순/내림차순 정렬 기능 및 컬럼별 세부 필터링 기능 추가.
4. **양방향 데이터 수정 및 드라이브 재업로드 (Write-Back)**:
   - 앱 내 데이터 그리드에서 직접 셀 값을 수정하고, `xlsx` 라이브러리로 바이너리를 재구성하여 구글 드라이브 원본 파일로 업데이트(Write)하는 양방향 동기화 확장.
