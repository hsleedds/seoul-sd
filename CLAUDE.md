# 서울치대 SD — 핸드오프

갱신: 2026-12-06

## 현재 상태
- 6명 친구 모임 전용 웹앱. 주소: https://hsleedds.github.io/seoul-sd/ (GitHub Pages, main 브랜치 그대로 배포)
- 데이터: Firebase 프로젝트 `seoul-sd` (Auth 이메일/비밀번호, Firestore·Storage 서울 리전, Blaze 요금제)
- 탭: 채팅 · 일정(달력+생일) · 사진첩(날짜별 공용 폴더) · 회비(장부+영수증) · 멤버
- 채팅: 답장·@멘션·공지·투표·검색·이모지 반응(두 번 톡톡)·사진 묶음(최대 40장)·동영상·파일·음성·말로 입력·희모티콘(stickers/heehoon, 24종)·읽음 숫자·카톡 대화/사진(zip) 가져오기
- 생일 자동 축하 카드, ○년 전 오늘 추억, 폴더 사진 모두 받기(Storage CORS 설정 완료 12-03)

## 확정 결정과 이유
- 회원가입 없음: 관리자(HS, 01000000000)가 멤버 탭에서 등록, 첫 비밀번호 000000 → 첫 로그인 때 변경 강제
- 로그인 아이디 = `휴대폰번호@seoul-sd.app` (실제 메일 안 감, 문자 비용 0원)
- 웹앱 유지(앱스토어 X): 6명 규모, 심사·비용 없음
- 사진은 올릴 때 2560px/480px 썸네일로 줄여 저장

## 실행/배포
- 파일 수정 → main에 push하면 1~2분 뒤 반영. 고칠 때마다 sw.js의 CACHE 이름(sd-vNN) 숫자 올리기
- `firebase-config.js`가 null이면 미리보기(데모) 모드 — 로컬 테스트는 복사본에서 null로 바꿔 `python3 -m http.server`
- 보안 규칙은 저장소에 없음(관리자 번호 포함) → Firebase 콘솔에 직접 붙여 넣음. Firestore 규칙에 users 본인 수정 허용 필드: photo, photoPath, mustChangePw, lastRead, fcmTokens, muted, bio / messages update: reactions·votes·closed / meta 읽기쓰기 / ledger 쓰기는 admin
- 서버 기능(functions/): notifyNewMessage(새 메시지 푸시), linkPreview(링크 미리보기). `.github/workflows/deploy-functions.yml`이 secret `FIREBASE_SERVICE_ACCOUNT`로 배포(수동 실행 가능)

## 다음 할 일
1. 서버 기능 배포 확인(Actions 실행 성공 여부) — 아직 한 번도 실행 안 됨(12-06 기준)
2. HS에게 웹 푸시 인증서 키(VAPID) 받아 firebase-config.js `VAPID_KEY`에 넣기
3. 회원들에게 멤버 → 내 카드 ⋮ → 새 메시지 알림 켜기 안내 (아이폰은 홈 화면 앱으로 열어야 함)
4. 후보: 일정 참석 체크, 회비 납부 현황표, N빵 정산, 백업

## 주의
- 회비 장부 쓰기는 관리자만. Firestore 규칙에 `match /ledger/{id}` 들어갔는지 확인 필요
- 확장자 없는 카톡 파일 때문에 가져오기는 모든 파일 선택 허용
- 갤럭시 크롬은 키보드가 뜨면 innerHeight가 줄고, 아이폰은 visualViewport만 줄어듦 — fitViewport 참고

## 아이폰 대응
- 입력 16px 이상(확대 방지), visualViewport 기반 키보드 처리, 홈 화면 추가 안내, 푸시는 iOS 16.4+ 홈 화면 앱에서만
- 말로 입력·화면 꺼짐 방지는 아이폰에서 기기·버전에 따라 안 될 수 있음
