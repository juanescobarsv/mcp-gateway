# Lighthouse

Lighthouse 13.6.0, default mobile preset with simulated throttling, categories performance, accessibility, best-practices and seo.
Target: `next build && next start` (production, port 3300) on one laptop, against embedded Postgres 18.1 on port 5443 with the seed applied.
3 runs per URL, fresh Chrome per run. Signed-in pages use a session cookie signed with the test secret. Date 2026-12-01.

| Route       | Performance (3 runs) | Accessibility | Best practices | SEO |
| ----------- | -------------------- | ------------- | -------------- | --- |
| /login      | 100, 100, 100        | 100, 100, 100 | 100, 100, 100  | 54  |
| /calls      | 100, 100, 100        | 100, 100, 100 | 100, 100, 100  | 54  |
| /approvals  | 100, 100, 100        | 100, 100, 100 | 100, 100, 100  | 54  |
| /policies   | 95, 100, 100         | 100, 100, 100 | 100, 100, 100  | 54  |
| /audit      | 100, 100, 100        | 100, 100, 100 | 100, 100, 100  | 54  |
| /redactions | 100, 100, 100        | 100, 100, 100 | 100, 100, 100  | 54  |

Notes:

- Accessibility and best-practices are 100 on every run, so no fix was needed for the 90 bar.
- SEO is 54 in this run because the app sends `noindex` unless `PUBLIC_DEMO=1`, and Lighthouse scores that as a failure. The public demo is indexable since 2026-12; see below.
- Performance is bounded by tiny seeded tables on localhost. The one 95 (/policies, run 1) is within run-to-run noise of three runs; the spread is too small to attribute to a cause.
- These are lab numbers from one machine, not field data.

## Public demo, 2026-12-24

Lighthouse 13.6.0, same preset, 1 run per URL against https://mcp-gateway-kappa.vercel.app (the deployment live on that date, from one laptop). One run gives no spread.

| Route       | Performance | Accessibility | Best practices | SEO |
| ----------- | ----------- | ------------- | -------------- | --- |
| /calls      | 98          | 100           | 100            | 100 |
| /approvals  | 98          | 100           | 100            | 100 |
| /policies   | 98          | 100           | 100            | 100 |
| /audit      | 98          | 100           | 100            | 100 |
| /redactions | 98          | 100           | 100            | 100 |
