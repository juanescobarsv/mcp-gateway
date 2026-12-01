const LOCAL_URL = "http://localhost:3000";

export function siteUrl(env: Record<string, string | undefined> = process.env): URL {
  const host = env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL;
  return new URL(host ? `https://${host}` : LOCAL_URL);
}
