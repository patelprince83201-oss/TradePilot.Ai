import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { DatabaseSync } from 'node:sqlite';
import { config, normalizeOwnerPhone } from './config.js';
export const db = new DatabaseSync(config.dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 8000;');
export function initDatabase() {
    db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      canonical_email TEXT UNIQUE,
      mobile TEXT UNIQUE,
      canonical_mobile TEXT UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT,
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'admin')),
      email_verified INTEGER NOT NULL DEFAULT 0,
      mobile_verified INTEGER NOT NULL DEFAULT 0,
      authentication_methods TEXT NOT NULL DEFAULT '[]',
      recovery_email TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      abuse_status TEXT NOT NULL DEFAULT 'CLEAR' CHECK(abuse_status IN ('CLEAR', 'FLAGGED', 'SUSPENDED')),
      risk_score INTEGER NOT NULL DEFAULT 0,
      risk_reasons_json TEXT NOT NULL DEFAULT '[]',
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS security_incidents (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      incident_type TEXT NOT NULL,
      severity TEXT NOT NULL CHECK(severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
      identifier_masked TEXT NOT NULL,
      signals_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'FALSE_POSITIVE')),
      resolution_note TEXT,
      resolved_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS otp_challenges (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL,
      identifier TEXT NOT NULL,
      purpose TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      delivery_mode TEXT NOT NULL DEFAULT 'UNKNOWN',
      is_demo INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0,
      resend_count INTEGER NOT NULL DEFAULT 1,
      last_sent_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pending_email_registrations (
      email TEXT PRIMARY KEY,
      canonical_email TEXT NOT NULL,
      mobile TEXT,
      canonical_mobile TEXT,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'in_app',
      msg91_req_id TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      resend_count INTEGER NOT NULL DEFAULT 1,
      last_sent_at TEXT NOT NULL DEFAULT '',
      otp_expires_at TEXT NOT NULL DEFAULT '',
      abuse_status TEXT NOT NULL DEFAULT 'CLEAR',
      risk_score INTEGER NOT NULL DEFAULT 0,
      risk_reasons_json TEXT NOT NULL DEFAULT '[]',
      hold_free_credits INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS consumed_widget_requests (
      req_id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      consumed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT UNIQUE NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS security_audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      event_type TEXT NOT NULL,
      identifier_masked TEXT NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      success INTEGER NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      user_id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL DEFAULT 'free',
      status TEXT NOT NULL DEFAULT 'active',
      billing_cycle TEXT NOT NULL DEFAULT 'free',
      is_simulated_billing INTEGER NOT NULL DEFAULT 1,
      current_period_start TEXT,
      current_period_end TEXT,
      auto_renew INTEGER NOT NULL DEFAULT 0,
      last_payment_id TEXT,
      free_credits_total INTEGER NOT NULL DEFAULT 10,
      free_credits_used INTEGER NOT NULL DEFAULT 0,
      paid_cycle_analyses_used INTEGER NOT NULL DEFAULT 0,
      paid_cycle_reset_at TEXT,
      paid_daily_analyses_used INTEGER NOT NULL DEFAULT 0,
      paid_daily_reset_date TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payment_orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      billing_cycle TEXT NOT NULL,
      amount_paise INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL,
      razorpay_order_id TEXT UNIQUE NOT NULL,
      razorpay_payment_id TEXT UNIQUE,
      razorpay_signature TEXT,
      payment_method TEXT,
      failure_reason TEXT,
      is_sandbox INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      paid_at TEXT,
      refunded_at TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      invoice_number TEXT UNIQUE NOT NULL,
      user_id TEXT NOT NULL,
      order_id TEXT NOT NULL,
      razorpay_payment_id TEXT UNIQUE NOT NULL,
      plan_id TEXT NOT NULL,
      plan_name TEXT NOT NULL,
      amount_paise INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      status TEXT NOT NULL,
      is_sandbox INTEGER NOT NULL DEFAULT 0,
      issued_at TEXT NOT NULL,
      refunded_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_analysis_credits_log (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      symbol TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      charge_type TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, idempotency_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS razorpay_webhook_events (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      razorpay_order_id TEXT,
      razorpay_payment_id TEXT,
      status TEXT NOT NULL,
      processed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_connections (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      encrypted_key TEXT NOT NULL,
      usage_scope TEXT NOT NULL DEFAULT 'personal',
      last_verified_at TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, provider),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS watchlists (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      market TEXT NOT NULL,
      added_at TEXT NOT NULL,
      UNIQUE(user_id, symbol),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      market TEXT NOT NULL,
      condition_type TEXT NOT NULL,
      threshold REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      note TEXT,
      last_triggered_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS alert_events (
      id TEXT PRIMARY KEY,
      alert_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      message TEXT NOT NULL,
      triggered_price REAL NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (alert_id) REFERENCES alerts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS paper_accounts (
      user_id TEXT PRIMARY KEY,
      cash_inr REAL NOT NULL DEFAULT 1000000,
      cash_usd REAL NOT NULL DEFAULT 25000,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS paper_orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      market TEXT NOT NULL,
      side TEXT NOT NULL,
      order_type TEXT NOT NULL,
      quantity REAL NOT NULL,
      limit_price REAL,
      executed_price REAL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL,
      data_source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      filled_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS paper_positions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      market TEXT NOT NULL,
      quantity REAL NOT NULL,
      avg_entry_price REAL NOT NULL,
      currency TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, symbol),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS backtest_runs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      market TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      strategy TEXT NOT NULL,
      params_json TEXT NOT NULL,
      metrics_json TEXT NOT NULL,
      data_source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chart_layouts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      symbol TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      overlays_json TEXT NOT NULL,
      oscillator TEXT NOT NULL,
      panels_json TEXT NOT NULL,
      drawings_json TEXT NOT NULL DEFAULT '[]',
      indicators_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS market_candles (
      symbol TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      open REAL NOT NULL,
      high REAL NOT NULL,
      low REAL NOT NULL,
      close REAL NOT NULL,
      volume REAL NOT NULL,
      source TEXT NOT NULL DEFAULT 'delta_exchange',
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (symbol, timeframe, timestamp)
    );

    CREATE INDEX IF NOT EXISTS idx_market_candles_lookup
      ON market_candles (symbol, timeframe, timestamp DESC);

    CREATE TABLE IF NOT EXISTS market_candle_coverage (
      symbol TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      earliest_cached_ts INTEGER,
      latest_cached_ts INTEGER,
      exchange_earliest_reached INTEGER NOT NULL DEFAULT 0,
      exchange_earliest_ts INTEGER,
      last_synced_at INTEGER NOT NULL,
      PRIMARY KEY (symbol, timeframe)
    );

    CREATE TABLE IF NOT EXISTS indicator_configs (
      user_id TEXT PRIMARY KEY,
      configs_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS indicator_presets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      configs_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chart_drawings (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      tool_type TEXT NOT NULL,
      points_json TEXT NOT NULL,
      style_json TEXT NOT NULL,
      text TEXT,
      locked INTEGER NOT NULL DEFAULT 0,
      hidden INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS market_candles (
      symbol TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      open REAL NOT NULL,
      high REAL NOT NULL,
      low REAL NOT NULL,
      close REAL NOT NULL,
      volume REAL NOT NULL,
      source TEXT NOT NULL DEFAULT 'delta_exchange',
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (symbol, timeframe, timestamp)
    );

    CREATE INDEX IF NOT EXISTS idx_market_candles_lookup
      ON market_candles (symbol, timeframe, timestamp DESC);

    CREATE TABLE IF NOT EXISTS market_candle_coverage (
      symbol TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      earliest_cached_ts INTEGER,
      latest_cached_ts INTEGER,
      exchange_earliest_reached INTEGER NOT NULL DEFAULT 0,
      exchange_earliest_ts INTEGER,
      last_synced_at INTEGER NOT NULL,
      PRIMARY KEY (symbol, timeframe)
    );

    CREATE TABLE IF NOT EXISTS trade_journal_entries (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      direction TEXT NOT NULL,
      setup_tag TEXT NOT NULL,
      entry_price REAL,
      exit_price REAL,
      pnl REAL,
      thesis TEXT NOT NULL,
      lessons TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notification_preferences (
      user_id TEXT PRIMARY KEY,
      email_enabled INTEGER NOT NULL DEFAULT 1,
      push_enabled INTEGER NOT NULL DEFAULT 1,
      in_app_enabled INTEGER NOT NULL DEFAULT 1,
      sound_enabled INTEGER NOT NULL DEFAULT 1,
      sms_enabled INTEGER NOT NULL DEFAULT 0,
      telegram_enabled INTEGER NOT NULL DEFAULT 1,
      telegram_chat_id TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
      ON push_subscriptions (user_id);

    CREATE TABLE IF NOT EXISTS user_notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      alert_event_id TEXT UNIQUE,
      symbol TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      condition_label TEXT,
      target_price REAL,
      triggered_price REAL,
      currency TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      read_at TEXT,
      channels_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (alert_event_id) REFERENCES alert_events(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_user_notifications_user_created
      ON user_notifications (user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS notification_delivery_log (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      alert_event_id TEXT NOT NULL,
      channel TEXT NOT NULL CHECK(channel IN ('in_app', 'email', 'push', 'telegram')),
      status TEXT NOT NULL CHECK(status IN ('sent', 'skipped', 'rate_limited', 'failed')),
      detail TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(alert_event_id, channel),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_notification_delivery_email_rate
      ON notification_delivery_log (channel, status, created_at DESC);

    CREATE TABLE IF NOT EXISTS app_kv_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS consumed_firebase_tokens (
      token_hash TEXT PRIMARY KEY,
      firebase_uid TEXT NOT NULL,
      phone_number TEXT NOT NULL,
      auth_time INTEGER NOT NULL,
      consumed_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_consumed_firebase_uid_time
      ON consumed_firebase_tokens (firebase_uid, auth_time);

    CREATE TABLE IF NOT EXISTS phone_login_requests (
      id TEXT PRIMARY KEY,
      mobile TEXT NOT NULL,
      canonical_mobile TEXT NOT NULL,
      country_code TEXT NOT NULL DEFAULT '+91',
      exchange_secret_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED')),
      user_id TEXT,
      reviewed_by TEXT,
      review_note TEXT,
      ip_address TEXT,
      user_agent TEXT,
      expires_at TEXT NOT NULL,
      reviewed_at TEXT,
      consumed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_phone_login_requests_status_created
      ON phone_login_requests (status, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_phone_login_requests_canonical_status
      ON phone_login_requests (canonical_mobile, status, expires_at DESC);
  `);
    try {
        db.exec('ALTER TABLE alerts ADD COLUMN reference_price REAL;');
    }
    catch {
        // Column already exists
    }
    try {
        db.exec(`
      DELETE FROM alerts
      WHERE status = 'active'
        AND id NOT IN (
          SELECT id FROM (
            SELECT id,
                   ROW_NUMBER() OVER (
                     PARTITION BY user_id, symbol
                     ORDER BY created_at DESC, rowid DESC
                   ) AS rn
            FROM alerts
            WHERE status = 'active'
          )
          WHERE rn = 1
        );
    `);
        db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_alerts_single_active_per_symbol ON alerts(user_id, symbol) WHERE status = 'active';");
    }
    catch {
        // Ignore if already migrated
    }
    try {
        db.exec('ALTER TABLE notification_preferences ADD COLUMN telegram_enabled INTEGER NOT NULL DEFAULT 1;');
    }
    catch {
        // Column already exists
    }
    try {
        db.exec('ALTER TABLE notification_preferences ADD COLUMN telegram_chat_id TEXT;');
    }
    catch {
        // Column already exists
    }
    try {
        const logTableSql = db
            .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notification_delivery_log'")
            .get();
        if (logTableSql?.sql && !logTableSql.sql.includes("'telegram'")) {
            db.exec('BEGIN IMMEDIATE');
            try {
                db.exec(`
          CREATE TABLE notification_delivery_log_migrated (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            alert_event_id TEXT NOT NULL,
            channel TEXT NOT NULL CHECK(channel IN ('in_app', 'email', 'push', 'telegram')),
            status TEXT NOT NULL CHECK(status IN ('sent', 'skipped', 'rate_limited', 'failed')),
            detail TEXT,
            created_at TEXT NOT NULL,
            UNIQUE(alert_event_id, channel),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
          );
          INSERT INTO notification_delivery_log_migrated
            SELECT id, user_id, alert_event_id, channel, status, detail, created_at
            FROM notification_delivery_log;
          DROP TABLE notification_delivery_log;
          ALTER TABLE notification_delivery_log_migrated RENAME TO notification_delivery_log;
          CREATE INDEX IF NOT EXISTS idx_notification_delivery_email_rate
            ON notification_delivery_log (channel, status, created_at DESC);
        `);
                db.exec('COMMIT');
            }
            catch {
                db.exec('ROLLBACK');
            }
        }
    }
    catch {
        // Migration check skipped if unavailable
    }
    // Safe forward migration if chart_layouts existed without drawings_json / indicators_json
    try {
        db.exec("ALTER TABLE chart_layouts ADD COLUMN drawings_json TEXT NOT NULL DEFAULT '[]';");
    }
    catch {
        // Column already exists
    }
    try {
        db.exec("ALTER TABLE chart_layouts ADD COLUMN indicators_json TEXT NOT NULL DEFAULT '[]';");
    }
    catch {
        // Column already exists
    }
    // Safe forward migrations for pending_email_registrations
    const pendingCols = [
        "ALTER TABLE pending_email_registrations ADD COLUMN provider TEXT NOT NULL DEFAULT 'in_app';",
        'ALTER TABLE pending_email_registrations ADD COLUMN msg91_req_id TEXT;',
        'ALTER TABLE pending_email_registrations ADD COLUMN mobile TEXT;',
        'ALTER TABLE pending_email_registrations ADD COLUMN canonical_mobile TEXT;',
        'ALTER TABLE pending_email_registrations ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE pending_email_registrations ADD COLUMN resend_count INTEGER NOT NULL DEFAULT 1;',
        "ALTER TABLE pending_email_registrations ADD COLUMN last_sent_at TEXT NOT NULL DEFAULT '';",
        "ALTER TABLE pending_email_registrations ADD COLUMN otp_expires_at TEXT NOT NULL DEFAULT '';",
    ];
    for (const sql of pendingCols) {
        try {
            db.exec(sql);
        }
        catch {
            // Column already exists
        }
    }
    // Safe forward migrations for existing users table
    const userCols = [
        'ALTER TABLE users ADD COLUMN mobile TEXT;',
        'ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE users ADD COLUMN mobile_verified INTEGER NOT NULL DEFAULT 0;',
        "ALTER TABLE users ADD COLUMN authentication_methods TEXT NOT NULL DEFAULT '[]';",
        'ALTER TABLE users ADD COLUMN recovery_email TEXT;',
        'ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;',
        'ALTER TABLE users ADD COLUMN failed_login_attempts INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE users ADD COLUMN locked_until TEXT;',
        'ALTER TABLE users ADD COLUMN canonical_email TEXT;',
        'ALTER TABLE users ADD COLUMN canonical_mobile TEXT;',
        "ALTER TABLE users ADD COLUMN abuse_status TEXT NOT NULL DEFAULT 'CLEAR';",
        'ALTER TABLE users ADD COLUMN risk_score INTEGER NOT NULL DEFAULT 0;',
        "ALTER TABLE users ADD COLUMN risk_reasons_json TEXT NOT NULL DEFAULT '[]';",
        'ALTER TABLE users ADD COLUMN updated_at TEXT;',
    ];
    for (const sql of userCols) {
        try {
            db.exec(sql);
        }
        catch {
            // Column already exists
        }
    }
    try {
        db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_mobile ON users(mobile) WHERE mobile IS NOT NULL;');
        db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_canonical_email ON users(canonical_email) WHERE canonical_email IS NOT NULL;');
        db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_canonical_mobile ON users(canonical_mobile) WHERE canonical_mobile IS NOT NULL;');
    }
    catch {
        // Ignore if already exists
    }
    try {
        db.exec('UPDATE users SET canonical_email = LOWER(TRIM(email)) WHERE email IS NOT NULL AND canonical_email IS NULL;');
        db.exec('UPDATE users SET canonical_mobile = TRIM(mobile) WHERE mobile IS NOT NULL AND canonical_mobile IS NULL;');
        db.exec('UPDATE users SET updated_at = created_at WHERE updated_at IS NULL;');
        db.exec(`
      UPDATE users
      SET authentication_methods = CASE
        WHEN email_verified = 1 AND mobile_verified = 1 THEN '["email_password","mobile_otp"]'
        WHEN mobile_verified = 1 AND password_hash IS NOT NULL THEN '["mobile_otp","password"]'
        WHEN mobile_verified = 1 THEN '["mobile_otp"]'
        WHEN email_verified = 1 THEN '["email_password"]'
        ELSE '[]'
      END
      WHERE authentication_methods IS NULL OR authentication_methods = '[]';
    `);
    }
    catch {
        // Ignore duplicate legacy backfill conflict
    }
    // Persistent AI analysis request telemetry table (tracks all requests, successes, and failures)
    db.exec(`
    CREATE TABLE IF NOT EXISTS ai_analysis_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      outcome TEXT NOT NULL CHECK(outcome IN ('SUCCESS', 'FAILED', 'BLOCKED')),
      error_code TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_ai_events_created ON ai_analysis_events(created_at DESC);
  `);
    // Migrate legacy users table if email or password_hash still has NOT NULL constraint
    const userInfo = db.prepare('PRAGMA table_info(users)').all();
    const emailCol = userInfo.find((c) => c.name === 'email');
    const pwCol = userInfo.find((c) => c.name === 'password_hash');
    if (emailCol?.notnull === 1 || pwCol?.notnull === 1) {
        db.exec('PRAGMA foreign_keys = OFF;');
        db.exec('BEGIN');
        try {
            db.exec(`
        CREATE TABLE users_v2 (
          id TEXT PRIMARY KEY,
          email TEXT UNIQUE,
          mobile TEXT UNIQUE,
          name TEXT NOT NULL,
          password_hash TEXT,
          role TEXT NOT NULL DEFAULT 'user',
          email_verified INTEGER NOT NULL DEFAULT 0,
          mobile_verified INTEGER NOT NULL DEFAULT 0,
          recovery_email TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          failed_login_attempts INTEGER NOT NULL DEFAULT 0,
          locked_until TEXT,
          created_at TEXT NOT NULL
        );
        INSERT INTO users_v2 (id, email, mobile, name, password_hash, role, email_verified, mobile_verified, recovery_email, is_active, failed_login_attempts, locked_until, created_at)
        SELECT id, email, mobile, name, password_hash, role, COALESCE(email_verified, 1), COALESCE(mobile_verified, 0), recovery_email, COALESCE(is_active, 1), COALESCE(failed_login_attempts, 0), locked_until, created_at FROM users;
        DROP TABLE users;
        ALTER TABLE users_v2 RENAME TO users;
      `);
            db.exec('COMMIT');
        }
        catch (err) {
            db.exec('ROLLBACK');
            throw err;
        }
        finally {
            db.exec('PRAGMA foreign_keys = ON;');
        }
    }
    // Safe forward migrations for subscriptions table (STEP 10 credits & Razorpay)
    const subCols = [
        'ALTER TABLE subscriptions ADD COLUMN current_period_start TEXT;',
        'ALTER TABLE subscriptions ADD COLUMN auto_renew INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE subscriptions ADD COLUMN last_payment_id TEXT;',
        'ALTER TABLE subscriptions ADD COLUMN free_credits_total INTEGER NOT NULL DEFAULT 10;',
        'ALTER TABLE subscriptions ADD COLUMN free_credits_used INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE subscriptions ADD COLUMN paid_cycle_analyses_used INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE subscriptions ADD COLUMN paid_cycle_reset_at TEXT;',
        'ALTER TABLE subscriptions ADD COLUMN paid_daily_analyses_used INTEGER NOT NULL DEFAULT 0;',
        'ALTER TABLE subscriptions ADD COLUMN paid_daily_reset_date TEXT;',
        "ALTER TABLE otp_challenges ADD COLUMN delivery_mode TEXT NOT NULL DEFAULT 'UNKNOWN';",
        'ALTER TABLE otp_challenges ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;',
    ];
    for (const sql of subCols) {
        try {
            db.exec(sql);
        }
        catch {
            // Column already exists
        }
    }
    try {
        db.exec("UPDATE subscriptions SET plan_id = 'monthly' WHERE plan_id = 'pro';");
        db.exec("UPDATE subscriptions SET plan_id = 'annual' WHERE plan_id = 'institutional';");
    }
    catch {
        // Ignore
    }
    // Database validation triggers enforcing invariants at the storage layer
    db.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_subscriptions_credit_bounds_insert
    BEFORE INSERT ON subscriptions
    FOR EACH ROW
    WHEN NEW.free_credits_used < 0 OR NEW.free_credits_total < 0 OR NEW.free_credits_used > NEW.free_credits_total
    BEGIN
      SELECT RAISE(ABORT, 'DB_VALIDATION_FAILED: Invalid free credit balance');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_subscriptions_credit_bounds_update
    BEFORE UPDATE ON subscriptions
    FOR EACH ROW
    WHEN NEW.free_credits_used < 0 OR NEW.free_credits_total < 0 OR NEW.free_credits_used > NEW.free_credits_total
    BEGIN
      SELECT RAISE(ABORT, 'DB_VALIDATION_FAILED: Invalid free credit update');
    END;
  `);
    bootstrapOwnerAdmin();
}
function canonicalizeAdminEmail(raw) {
    const clean = raw.trim().toLowerCase();
    const [local, domain] = clean.split('@');
    if (!local || !domain)
        return clean;
    if (domain === 'gmail.com' || domain === 'googlemail.com') {
        const base = local.split('+')[0].replace(/\./g, '');
        return `${base}@gmail.com`;
    }
    return `${local.split('+')[0]}@${domain}`;
}
/**
 * Trusted backend bootstrap for configured ADMIN_EMAIL / ADMIN_EMAILS:
 * - Never auto-promotes the first registered user.
 * - Updates existing matching verified account to role='admin' without creating duplicates.
 * - If primary ADMIN_EMAIL has no account yet and ADMIN_BOOTSTRAP_PASSWORD is set & strong,
 *   creates a single verified admin owner account idempotently.
 */
export function bootstrapOwnerAdmin(opts) {
    const emailList = Array.from(new Set([
        opts?.adminEmail ?? config.security.adminEmail,
        ...(opts?.adminEmails ?? config.security.adminEmails),
    ]
        .map((e) => (e || '').trim().toLowerCase())
        .filter((e) => e && e.includes('@'))));
    const phoneList = Array.from(new Set([
        opts?.ownerPhone ?? config.security.ownerAdminPhone,
        ...(opts?.ownerPhones ?? config.security.ownerPhones),
    ]
        .map((p) => normalizeOwnerPhone(p))
        .filter(Boolean)));
    if (emailList.length === 0 && phoneList.length === 0)
        return;
    const now = new Date().toISOString();
    const findEmailStmt = db.prepare('SELECT id, role, email_verified, authentication_methods FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(canonical_email) = LOWER(?)');
    const promoteEmailStmt = db.prepare("UPDATE users SET role = 'admin', updated_at = ? WHERE id = ? AND role != 'admin'");
    const findPhoneStmt = db.prepare('SELECT id, role, mobile_verified, authentication_methods FROM users WHERE mobile = ? OR canonical_mobile = ?');
    const promotePhoneStmt = db.prepare("UPDATE users SET role = 'admin', updated_at = ? WHERE id = ? AND role != 'admin'");
    const revokeStaleStmt = db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL');
    const matchedOwnerAccountIds = new Set();
    // Promote existing verified owner phone accounts (never merging separate accounts or creating duplicates)
    for (const targetPhone of phoneList) {
        const existingPhone = findPhoneStmt.get(targetPhone, targetPhone);
        if (existingPhone && existingPhone.mobile_verified === 1) {
            matchedOwnerAccountIds.add(existingPhone.id);
            if (existingPhone.role !== 'admin') {
                promotePhoneStmt.run(now, existingPhone.id);
                revokeStaleStmt.run(now, existingPhone.id);
            }
        }
    }
    for (const targetEmail of emailList) {
        const canonical = canonicalizeAdminEmail(targetEmail);
        const existing = findEmailStmt.get(targetEmail, canonical);
        if (existing) {
            if (existing.email_verified === 1) {
                matchedOwnerAccountIds.add(existing.id);
                if (existing.role !== 'admin') {
                    promoteEmailStmt.run(now, existing.id);
                    revokeStaleStmt.run(now, existing.id);
                }
            }
            continue;
        }
        // Bootstrap only ONE primary owner account when ADMIN_BOOTSTRAP_PASSWORD is explicitly configured
        const primaryEmail = (opts?.adminEmail ?? config.security.adminEmail).trim().toLowerCase();
        const primaryPhone = normalizeOwnerPhone(opts?.ownerPhone ?? config.security.ownerAdminPhone);
        const bootstrapPw = opts?.adminBootstrapPassword ?? config.security.adminBootstrapPassword;
        const isPrimary = primaryEmail && targetEmail === primaryEmail;
        const isStrongPw = bootstrapPw.length >= 8 &&
            /[A-Z]/.test(bootstrapPw) &&
            /[a-z]/.test(bootstrapPw) &&
            /[0-9]/.test(bootstrapPw) &&
            /[^A-Za-z0-9]/.test(bootstrapPw);
        if (isPrimary && isStrongPw) {
            const pwHash = bcrypt.hashSync(bootstrapPw, 12);
            db.exec('BEGIN IMMEDIATE');
            try {
                // Re-check inside lock to avoid duplicates under concurrent boots
                const doubleCheck = findEmailStmt.get(targetEmail, canonical);
                const existingPhoneAccount = primaryPhone
                    ? db
                        .prepare('SELECT id, email, mobile_verified FROM users WHERE mobile = ? OR canonical_mobile = ?')
                        .get(primaryPhone, primaryPhone)
                    : undefined;
                if (!doubleCheck && existingPhoneAccount && existingPhoneAccount.mobile_verified === 1 && !existingPhoneAccount.email) {
                    // Attach primary owner email onto existing verified owner phone account (single admin identity)
                    db.prepare(`UPDATE users
             SET email = ?, canonical_email = ?, email_verified = 1,
                 password_hash = COALESCE(password_hash, ?), role = 'admin', updated_at = ?
             WHERE id = ?`).run(targetEmail, canonical, pwHash, now, existingPhoneAccount.id);
                }
                else if (!doubleCheck) {
                    const userId = crypto.randomUUID();
                    const attachPhone = primaryPhone && !existingPhoneAccount ? primaryPhone : null;
                    db.prepare(`INSERT INTO users (
               id, email, canonical_email, mobile, canonical_mobile, name, password_hash, role,
               email_verified, mobile_verified, is_active, abuse_status, risk_score,
               created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, 'Platform Owner', ?, 'admin', 1, ?, 1, 'CLEAR', 0, ?, ?)`).run(userId, targetEmail, canonical, attachPhone, attachPhone, pwHash, attachPhone ? 1 : 0, now, now);
                    db.prepare(`INSERT OR IGNORE INTO subscriptions (
               user_id, plan_id, status, billing_cycle, is_simulated_billing,
               free_credits_total, free_credits_used, updated_at
             ) VALUES (?, 'free', 'active', 'free', 0, 10, 0, ?)`).run(userId, now);
                    db.prepare('INSERT OR IGNORE INTO paper_accounts (user_id, cash_inr, cash_usd, updated_at) VALUES (?, 1000000, 25000, ?)').run(userId, now);
                }
                db.exec('COMMIT');
            }
            catch (err) {
                try {
                    db.exec('ROLLBACK');
                }
                catch { }
                throw err;
            }
        }
    }
    const primaryEmailRowId = (() => {
        const pe = (opts?.adminEmail ?? config.security.adminEmail).trim().toLowerCase();
        if (!pe)
            return null;
        const row = findEmailStmt.get(pe, canonicalizeAdminEmail(pe));
        return row?.id ?? null;
    })();
    const primaryPhoneRowId = (() => {
        const pp = normalizeOwnerPhone(opts?.ownerPhone ?? config.security.ownerAdminPhone);
        if (!pp)
            return null;
        const row = findPhoneStmt.get(pp, pp);
        return row?.id ?? null;
    })();
    if (primaryEmailRowId && primaryPhoneRowId && primaryEmailRowId !== primaryPhoneRowId) {
        console.warn('[TradePilot Owner Bootstrap Warning] Configured ADMIN_EMAIL and ADMIN_PHONE currently belong to separate user accounts. Separate accounts are preserved rather than automatically merged.');
    }
}
