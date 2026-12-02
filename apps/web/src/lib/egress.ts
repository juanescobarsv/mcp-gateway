export const NO_EGRESS = "demo_no_egress";

/** In demo mode the server makes no outbound HTTP call: model providers, GitHub and others are unreachable. */
export function blockEgress(target: { fetch: typeof fetch } = globalThis): void {
  target.fetch = () => Promise.reject(new Error(NO_EGRESS));
}
