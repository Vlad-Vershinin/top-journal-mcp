import path from "node:path";

export const DEFAULT_API_BASE_URL = "https://msapi.top-academy.ru/api/v2";
export const DEFAULT_APPLICATION_KEY =
  "6a56a5df2667e65aab73ce76d1dd737f7d1faef9c52e8b8c55ac75f565d8e8a6";
export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface TopJournalConfig {
  baseUrl: string;
  applicationKey: string;
  username?: string;
  password?: string;
  token?: string;
  downloadDir: string;
  timeoutMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): TopJournalConfig {
  const baseUrl = (env.TOP_JOURNAL_API_URL || DEFAULT_API_BASE_URL).replace(/\/+$/, "");
  const applicationKey = env.TOP_JOURNAL_APP_KEY?.trim() || DEFAULT_APPLICATION_KEY;
  const username = env.TOP_JOURNAL_USERNAME?.trim() || undefined;
  const password = env.TOP_JOURNAL_PASSWORD?.trim() || undefined;
  const token = env.TOP_JOURNAL_TOKEN?.trim() || undefined;
  const downloadDir = path.resolve(env.TOP_JOURNAL_DOWNLOAD_DIR?.trim() || "./downloads");
  const parsedTimeout = Number(env.TOP_JOURNAL_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 20_000;

  return {
    baseUrl,
    applicationKey,
    username,
    password,
    token,
    downloadDir,
    timeoutMs,
  };
}
