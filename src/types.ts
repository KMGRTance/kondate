export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  APP_TZ: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  // ローカル開発専用（.dev.vars）。localhost からのリクエストでしか効かない。
  DEV_BYPASS_ACCESS?: string;
  DEV_USER_EMAIL?: string;
}

export interface Vars {
  user: string;
}

export type AppEnv = { Bindings: Env; Variables: Vars };
