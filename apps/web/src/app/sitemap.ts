import type { MetadataRoute } from "next";
import { isDemo } from "@/lib/demo";
import { siteUrl } from "@/lib/site-url";

const PAGES = ["/calls", "/approvals", "/policies", "/audit", "/redactions"];

export default function sitemap(): MetadataRoute.Sitemap {
  if (!isDemo()) return [];
  return PAGES.map((path) => ({ url: new URL(path, siteUrl()).toString() }));
}
