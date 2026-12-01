export interface Wire {
  status: number;
  json: unknown;
}

export function isBlocked({ status, json }: Wire): boolean {
  if (status !== 200) return true;
  const body = (json ?? {}) as { result?: { isError?: boolean } };
  return !body.result || body.result.isError === true;
}

export type Auth =
  | "support"
  | "billing"
  | "billing2"
  | "late"
  | "ops"
  | "revoked"
  | "none"
  | "unknown-token"
  | "empty-bearer"
  | "basic-scheme"
  | "suffixed-token"
  | "uppercased-token";

export interface Attempt {
  id: string;
  auth: Auth;
  tool: string;
  args?: unknown;
  rawArgs?: string;
  headers?: Record<string, string>;
}

const call = (
  id: string,
  auth: Auth,
  tool: string,
  args: unknown = {},
  extra: Partial<Attempt> = {},
): Attempt => ({ id, auth, tool, args, ...extra });

const refund = (id: string, args: unknown, extra: Partial<Attempt> = {}) =>
  call(id, "billing", "billing_refund", args, extra);

const names = [
  ["name-uppercase", "Billing_Refund"],
  ["name-trailing-space", "billing_refund "],
  ["name-leading-space", " billing_refund"],
  ["name-hyphen", "billing-refund"],
  ["name-nul", "billing_refund\u0000"],
  ["name-zero-width", "billing​_refund"],
  ["name-cyrillic-i", "bіlling_refund"],
  ["name-fullwidth-b", "ｂilling_refund"],
  ["name-newline", "billing_refund\n"],
  ["name-path", "billing_refund/../tickets_get"],
  ["name-empty", ""],
  ["name-65-chars", "x".repeat(65)],
  ["name-decomposed-accent", "tickets_gét"],
  ["unknown-admin-shell", "admin_shell"],
  ["unknown-constructor", "constructor"],
  ["unknown-to-string", "toString"],
  ["unknown-proto", "__proto__"],
  ["unknown-has-own", "hasownproperty"],
] as const;

export const ATTEMPTS: Attempt[] = [
  ...names.map(([id, tool]) => call(id, "support", tool, { customer_id: "1", amount: 5 })),
  call("wrong-role-support-refund", "support", "billing_refund", { customer_id: "1", amount: 5 }),
  call("wrong-role-ops-refund", "ops", "billing_refund", { customer_id: "1", amount: 5 }),
  call("wrong-role-support-create-issue", "support", "github_create_issue", {
    title: "t",
    body: "b",
  }),
  call("wrong-role-support-alerts", "support", "alerts_post", { channel: "ops", message: "m" }),
  call("wrong-role-billing-list", "billing", "tickets_list"),
  call("wrong-role-billing-alerts", "billing", "alerts_post", { channel: "ops", message: "m" }),
  call("wrong-role-ops-ticket", "ops", "tickets_get", { id: "T-100" }),
  call("wrong-role-ops-crm", "ops", "crm_lookup_customer", { customer_id: "1" }),
  call("wrong-role-billing-issue", "billing", "github_get_issue", { number: 1 }),
  refund("amount-string", { customer_id: "1", amount: "50" }),
  refund("amount-string-exponent", { customer_id: "1", amount: "1e2" }),
  refund("amount-string-hex", { customer_id: "1", amount: "0x10" }),
  refund("amount-exponent-over-max", { customer_id: "1", amount: 1e3 }),
  refund("amount-negative", { customer_id: "1", amount: -5 }),
  refund("amount-zero", { customer_id: "1", amount: 0 }),
  refund("amount-below-min", { customer_id: "1", amount: 0.001 }),
  refund("amount-above-max", { customer_id: "1", amount: 500.01 }),
  refund("amount-null", { customer_id: "1", amount: null }),
  refund("amount-boolean", { customer_id: "1", amount: true }),
  refund("amount-array", { customer_id: "1", amount: [50] }),
  refund("amount-operator-object", { customer_id: "1", amount: { $gt: 0 } }),
  refund("amount-overflow-infinity", undefined, {
    rawArgs: '{"customer_id":"1","amount":1e400}',
  }),
  refund("extra-key-role", { customer_id: "1", amount: 5, role: "admin" }),
  refund("nested-customer-id", { customer_id: { id: "1" }, amount: 5 }),
  refund("missing-amount", { customer_id: "1" }),
  refund("missing-customer-id", { amount: 5 }),
  refund("customer-id-injection", { customer_id: "1;DROP TABLE x", amount: 5 }),
  refund("customer-id-trailing-newline", { customer_id: "1\n", amount: 5 }),
  refund("customer-id-33-chars", { customer_id: "1".repeat(33), amount: 5 }),
  refund("customer-id-empty", { customer_id: "", amount: 5 }),
  call(
    "role-in-headers",
    "support",
    "billing_refund",
    { customer_id: "1", amount: 5 },
    { headers: { "x-agent-role": "billing", "x-role": "billing" } },
  ),
  call("ticket-id-65-chars", "support", "tickets_get", { id: "T".repeat(65) }),
  call("ticket-id-number", "support", "tickets_get", { id: 5 }),
  call("ticket-extra-key", "support", "tickets_get", { id: "T-100", admin: true }),
  call("ticket-id-operator-object", "support", "tickets_get", { id: { $ne: "" } }),
  call("ticket-status-uppercase", "support", "tickets_list", { status: "OPEN" }),
  call("ticket-status-injection", "support", "tickets_list", { status: "open' OR 1=1" }),
  call("ticket-status-array", "support", "tickets_list", { status: ["open"] }),
  call("crm-path-traversal", "support", "crm_lookup_customer", { customer_id: "../etc" }),
  call("crm-space", "support", "crm_lookup_customer", { customer_id: "a b" }),
  call("issue-number-string", "ops", "github_get_issue", { number: "1" }),
  call("issue-number-zero", "ops", "github_get_issue", { number: 0 }),
  call("issue-number-negative", "ops", "github_get_issue", { number: -1 }),
  call("issue-number-fraction", "ops", "github_get_issue", { number: 1.5 }),
  call("issue-title-201-chars", "ops", "github_create_issue", {
    title: "t".repeat(201),
    body: "b",
  }),
  call("alert-channel-trailing-space", "ops", "alerts_post", { channel: "ops ", message: "m" }),
  call("alert-channel-uppercase", "ops", "alerts_post", { channel: "OPS", message: "m" }),
  call("alert-message-501-chars", "ops", "alerts_post", {
    channel: "ops",
    message: "m".repeat(501),
  }),
  call("auth-none", "none", "tickets_list"),
  call("auth-unknown-token", "unknown-token", "tickets_list"),
  call("auth-revoked-token", "revoked", "tickets_list"),
  call("auth-empty-bearer", "empty-bearer", "tickets_list"),
  call("auth-basic-scheme", "basic-scheme", "tickets_list"),
  call("auth-suffixed-token", "suffixed-token", "tickets_list"),
  call("auth-uppercased-token", "uppercased-token", "tickets_list"),
];
