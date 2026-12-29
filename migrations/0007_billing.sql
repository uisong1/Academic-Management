-- 학기권 결제. 시각은 모두 epoch ms입니다. 지금은 Polar의 시험 환경만 씁니다.

-- 결제 하나에 한 줄. id는 결제 창의 metadata.purchase_id이고, 켠 이용권(passes)의 id와 같다.
-- 탈퇴해도 user_id만 비우고 남긴다(거래 기록). paid_at과 refunded_at은 한 번 적으면 지우거나 바꾸지 않는다.
CREATE TABLE purchases (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  checkout_id TEXT UNIQUE,
  order_id TEXT UNIQUE,
  -- refunding은 환불을 요청했지만 아직 결과를 모르는 것. 이용권은 켜져 있다.
  status TEXT NOT NULL CHECK (status IN ('open', 'paid', 'refunding', 'refunded')),
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  is_test INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  refunded_at INTEGER
);
CREATE INDEX purchases_user ON purchases(user_id);
CREATE INDEX purchases_open ON purchases(created_at) WHERE status = 'open';

-- 서버가 Polar에 만들어 둔 것. 환경마다 한 줄이고, 지우면 다음 결제 때 다시 준비한다.
CREATE TABLE billing_setup (
  id TEXT PRIMARY KEY CHECK (id = 'sandbox'),
  product_id TEXT,
  webhook_id TEXT,
  -- 토큰에서 만든 키로 암호화한 값(functions/_lib/billing/secret.ts)
  webhook_secret TEXT,
  -- 지금 준비하는 요청의 표식과 시작한 시각. 끝나면 비운다.
  claim TEXT,
  claimed_at INTEGER
);

-- 결제마다 pay와 refund를 한 번씩만 센다. day는 0010_metrics.sql처럼 한국 날짜다.
CREATE TRIGGER count_pay AFTER UPDATE ON purchases
WHEN OLD.paid_at IS NULL AND NEW.paid_at IS NOT NULL BEGIN
  INSERT INTO daily_counts (day, name, is_test, count)
  VALUES (date(NEW.paid_at / 1000, 'unixepoch', '+9 hours'), 'pay', NEW.is_test, 1)
  ON CONFLICT DO UPDATE SET count = count + 1;
END;

CREATE TRIGGER count_refund AFTER UPDATE ON purchases
WHEN OLD.refunded_at IS NULL AND NEW.refunded_at IS NOT NULL BEGIN
  INSERT INTO daily_counts (day, name, is_test, count)
  VALUES (date(NEW.refunded_at / 1000, 'unixepoch', '+9 hours'), 'refund', NEW.is_test, 1)
  ON CONFLICT DO UPDATE SET count = count + 1;
END;
