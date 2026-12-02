// 모임 이름 (화면 상단·로그인 화면에 표시)
export const GROUP_NAME = "서울치대 SD";

// 푸시 알림용 웹 푸시 인증서 키 (Firebase 콘솔 → 프로젝트 설정 → 클라우드 메시징 → 웹 푸시 인증서). 비어 있으면 알림 메뉴가 안내만 보여 줌
export const VAPID_KEY = "";

// Firebase 콘솔 → 프로젝트 설정 → 내 앱(웹) → "SDK 설정 및 구성"의 값을 붙여 넣으세요.
// null 이면 미리보기(데모) 모드로 동작합니다. 데이터는 저장되지 않습니다.
export const firebaseConfig = {
  apiKey: "AIzaSyBZOKlr-wWvyq3re-AmD2E3K929vkA7qq0",
  authDomain: "seoul-sd.firebaseapp.com",
  projectId: "seoul-sd",
  storageBucket: "seoul-sd.firebasestorage.app",
  messagingSenderId: "557508470999",
  appId: "1:557508470999:web:40519999b670ace917e892"
};
/* 예시
export const firebaseConfig = {
  apiKey: "AIza...",
  authDomain: "seoul-sd.firebaseapp.com",
  projectId: "seoul-sd",
  storageBucket: "seoul-sd.firebasestorage.app",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef"
};
*/
