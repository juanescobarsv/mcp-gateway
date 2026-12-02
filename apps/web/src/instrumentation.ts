import { isDemo } from "@/lib/demo";
import { blockEgress } from "@/lib/egress";

export function register(): void {
  if (isDemo()) blockEgress();
}
