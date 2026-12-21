/** Disable plugin discovery even for version checks. Never change the parent environment. */
export function ytdlpEnvironment(): NodeJS.ProcessEnv {
  return { ...process.env, YTDLP_NO_PLUGINS: '1' };
}
