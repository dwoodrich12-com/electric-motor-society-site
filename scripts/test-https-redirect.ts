/**
 * HTTP to HTTPS redirect and HSTS.
 * Run: pnpm test:https
 */
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import express from "express";
import {
  HSTS_HEADER,
  HSTS_VALUE,
  forwardedProto,
  httpsLocation,
  httpsRedirect,
  redirectStatus,
} from "../server/httpsRedirect.ts";

assert.equal(forwardedProto(undefined), undefined);
assert.equal(forwardedProto("https"), "https");
assert.equal(forwardedProto(" HTTP "), "http");
assert.equal(forwardedProto("http, https"), "https");
assert.equal(forwardedProto(["https", "http"]), "http");

assert.equal(redirectStatus("GET"), 301);
assert.equal(redirectStatus("head"), 301);
assert.equal(redirectStatus("POST"), 308);
assert.equal(redirectStatus("PUT"), 308);

const members =
  "/members?utm_source=linkedin&utm_medium=social&utm_campaign=a%20b";
assert.equal(
  httpsLocation("electricmotorsociety.com", members),
  `https://electricmotorsociety.com${members}`
);
assert.equal(
  httpsLocation("www.electricmotorsociety.com:80", "/"),
  "https://www.electricmotorsociety.com/"
);
assert.equal(httpsLocation("evil.com\r\nSet-Cookie: a=b", "/"), null);
assert.equal(httpsLocation("electricmotorsociety.com", "//evil.com"), null);
assert.equal(HSTS_VALUE.includes("preload"), false);
assert.equal(HSTS_VALUE.includes("includeSubDomains"), false);

function listen(app: express.Express) {
  return new Promise<http.Server>((resolve, reject) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
    server.on("error", reject);
  });
}

function portOf(server: http.Server) {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return address.port;
}

function rawRequest(options: {
  port: number;
  method?: string;
  path: string;
  headers?: http.OutgoingHttpHeaders;
  body?: string;
}) {
  return new Promise<{
    status: number;
    location: string | undefined;
    hsts: string | undefined;
    length: string | undefined;
  }>((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: options.port,
        method: options.method || "GET",
        path: options.path,
        headers: options.headers,
      },
      res => {
        res.resume();
        res.on("end", () => {
          const location = res.headers.location;
          const hsts = res.headers[HSTS_HEADER.toLowerCase()];
          const length = res.headers["content-length"];
          resolve({
            status: res.statusCode || 0,
            location: Array.isArray(location) ? location[0] : location,
            hsts: Array.isArray(hsts) ? hsts[0] : hsts,
            length: Array.isArray(length) ? length[0] : length,
          });
        });
      }
    );
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

const mini = express();
mini.use(httpsRedirect);
mini.get("/members", (_req, res) => {
  res.status(200).type("text").send("ok");
});
mini.post("/api/stripe/webhook", (_req, res) => {
  res.status(400).json({ error: "Missing Stripe signature" });
});

const miniServer = await listen(mini);
const miniPort = portOf(miniServer);

const redirected = await rawRequest({
  port: miniPort,
  path: members,
  headers: {
    host: "electricmotorsociety.com",
    "x-forwarded-proto": "http",
  },
});
assert.equal(redirected.status, 301);
assert.equal(redirected.location, `https://electricmotorsociety.com${members}`);
assert.equal(redirected.length, "0");
assert.equal(redirected.hsts, undefined);

const posted = await rawRequest({
  port: miniPort,
  method: "POST",
  path: "/api/stripe/webhook",
  headers: {
    host: "electricmotorsociety.com",
    "x-forwarded-proto": "http",
    "content-type": "application/json",
  },
});
assert.equal(posted.status, 308);
assert.equal(
  posted.location,
  "https://electricmotorsociety.com/api/stripe/webhook"
);

const secure = await rawRequest({
  port: miniPort,
  path: members,
  headers: {
    host: "electricmotorsociety.com",
    "x-forwarded-proto": "https",
  },
});
assert.equal(secure.status, 200);
assert.equal(secure.hsts, HSTS_VALUE);
assert.equal(secure.location, undefined);

const local = await rawRequest({
  port: miniPort,
  path: "/members",
  headers: { host: `127.0.0.1:${miniPort}` },
});
assert.equal(local.status, 200);
assert.equal(local.hsts, undefined);
assert.equal(local.location, undefined);

await new Promise<void>((resolve, reject) =>
  miniServer.close(err => (err ? reject(err) : resolve()))
);

const appPort = await new Promise<number>((resolve, reject) => {
  const probe = net.createServer();
  probe.listen(0, "127.0.0.1", () => {
    const address = probe.address();
    const chosen = typeof address === "object" && address ? address.port : 0;
    probe.close(err => (err ? reject(err) : resolve(chosen)));
  });
});
process.env.PORT = String(appPort);
delete process.env.STRIPE_SECRET_KEY;
delete process.env.STRIPE_WEBHOOK_SECRET;

await import("../server/index.ts");

async function waitForServer() {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const res = await fetch(`http://127.0.0.1:${appPort}/robots.txt`);
      if (res.ok) return;
    } catch {
      /* still binding */
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`server did not listen on ${appPort}`);
}

await waitForServer();

const appRedirect = await rawRequest({
  port: appPort,
  path: members,
  headers: {
    host: "www.electricmotorsociety.com",
    "x-forwarded-proto": "http",
  },
});
assert.equal(appRedirect.status, 301);
assert.equal(
  appRedirect.location,
  `https://www.electricmotorsociety.com${members}`
);
assert.equal(appRedirect.hsts, undefined);

const appSecure = await rawRequest({
  port: appPort,
  path: "/robots.txt",
  headers: {
    host: "electricmotorsociety.com",
    "x-forwarded-proto": "https",
  },
});
assert.equal(appSecure.status, 200);
assert.equal(appSecure.hsts, HSTS_VALUE);

const appWebhook = await rawRequest({
  port: appPort,
  method: "POST",
  path: "/api/stripe/webhook",
  headers: {
    host: "electricmotorsociety.com",
    "x-forwarded-proto": "https",
    "content-type": "application/json",
    "content-length": "2",
  },
  body: "{}",
});
assert.equal(appWebhook.status, 400);
assert.equal(appWebhook.hsts, HSTS_VALUE);
assert.equal(appWebhook.location, undefined);

const appLocal = await rawRequest({
  port: appPort,
  path: "/robots.txt",
});
assert.equal(appLocal.status, 200);
assert.equal(appLocal.hsts, undefined);

console.log("https redirect and HSTS ok");
process.exit(0);
