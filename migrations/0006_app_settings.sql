-- アプリ全体で共有する記録（端末を変えても見える）。いまは最終バックアップ日時だけを入れる。
-- バックアップの対象には含めない（復元しても、最後にバックアップした日時は変わらない）。
CREATE TABLE app_settings (
  key   TEXT PRIMARY KEY,  -- 'last_backup_at': 最後にバックアップをダウンロードした日時（ISO8601 UTC）
  value TEXT NOT NULL
);
