import type { NextFunction, Request, Response } from "express";

// 180 days. Long enough for a browser to keep the pin, without preload or
// includeSubDomains (other hostnames on this domain are not all web origins).
export const HSTS_HEADER = "Strict-Transport-Security";
export const HSTS_VALUE = "max-age=15552000";

const NAVIGATION_METHODS = new Set(["GET", "HEAD"]);

/**
 * Scheme reported by the closest proxy. Render terminates TLS and sets a
 * single X-Forwarded-Proto. If several values are present, proxies append,
 * so the last one is the proxy that connected to this process.
 */
export function forwardedProto(
  header: string | string[] | undefined
): string | undefined {
  const raw = Array.isArray(header) ? header.join(",") : header;
  if (typeof raw !== "string") return undefined;
  const parts = raw
    .split(",")
    .map(part => part.trim().toLowerCase())
    .filter(Boolean);
  return parts.length ? parts[parts.length - 1] : undefined;
}

/** https URL for this host and path, or null when the inputs are not safe to echo. */
export function httpsLocation(
  hostHeader: string | undefined,
  originalUrl: string
): string | null {
  if (!hostHeader) return null;
  let host = hostHeader.trim();
  if (
    !host ||
    host.length > 255 ||
    /[\s/@\\]/.test(host) ||
    host.includes("://") ||
    host.includes("..")
  ) {
    return null;
  }
  if (host.endsWith(":80")) host = host.slice(0, -3);
  if (!host || host.startsWith(":") || host.endsWith(".")) return null;
  if (
    !originalUrl.startsWith("/") ||
    originalUrl.startsWith("//") ||
    originalUrl.includes("\\") ||
    originalUrl.includes("\r") ||
    originalUrl.includes("\n") ||
    originalUrl.includes("://")
  ) {
    return null;
  }
  return `https://${host}${originalUrl}`;
}

export function redirectStatus(method: string): 301 | 308 {
  return NAVIGATION_METHODS.has(method.toUpperCase()) ? 301 : 308;
}

/**
 * When Render (or another proxy) forwards a plain http request, 301 GET/HEAD
 * and 308 every other method to the same host, path, and query on https.
 * Requests with no forwarded scheme are direct local http and are left alone.
 * HTTPS responses get HSTS. Preload is intentionally omitted.
 */
export function httpsRedirect(req: Request, res: Response, next: NextFunction) {
  const proto = forwardedProto(req.headers["x-forwarded-proto"]);
  if (proto === "https") {
    res.setHeader(HSTS_HEADER, HSTS_VALUE);
    next();
    return;
  }
  if (proto === "http") {
    const location = httpsLocation(
      typeof req.headers.host === "string" ? req.headers.host : undefined,
      req.originalUrl || "/"
    );
    if (location) {
      res.statusCode = redirectStatus(req.method);
      res.setHeader("Location", location);
      res.setHeader("Content-Length", "0");
      res.end();
      return;
    }
  }
  next();
}
