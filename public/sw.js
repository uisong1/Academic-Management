// 알림만 다룬다. 요청을 가로채거나 저장하지 않으므로 fetch를 듣지 않는다.
const APP = '/app/';
const DAY = 86_400_000;

/** 늦게 도착해도 맞게, 제목 앞의 날을 받은 때의 한국 날짜로 다시 센다. */
function whenOf(date) {
  const today = Math.floor((Date.now() + 9 * 3_600_000) / DAY);
  const days = Date.parse(`${date}T00:00:00Z`) / DAY - today;
  return days < 0 ? '지난' : days === 0 ? '오늘' : days === 1 ? '내일' : `${days}일 뒤`;
}

self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {
    // 읽지 못해도 알림은 보여야 한다. 보이지 않는 푸시가 이어지면 브라우저가 구독을 끊는다.
  }
  const { title = '시험과제 달력', body = '앱에서 일정을 확인해 주세요.', date, tag } = message;
  event.waitUntil(
    self.registration.showNotification(date ? title.replace(/^(오늘|내일|\d+일 뒤)/, whenOf(date)) : title, {
      body,
      icon: '/icon-192.png',
      lang: 'ko',
      // 같은 일정의 앞 알림(하루 전)이 떠 있어도 새 알림(3시간 전)이 소리를 내게 한다. 빼면 조용히 바뀌기만 한다.
      ...(tag && { tag, renotify: true }),
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => new URL(client.url).pathname.startsWith(APP));
      return open ? open.focus() : self.clients.openWindow(APP);
    }),
  );
});
