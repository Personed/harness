import { spawn } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { mkdir } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataRoot = process.env.DSH_VERTRA_DATA_DIR || "/app/.vertra-data";
const dshHome = process.env.DSH_HOME || path.join(dataRoot, "dsh-home");
const workspaceRoot =
  process.env.DSH_VERTRA_WORKSPACE_DIR || path.join(dataRoot, "workspaces");
const publicUrl = new URL(
  process.env.DSH_PUBLIC_URL ||
    "https://deepseek-harness.sp1.vertraweb.app/",
);
const username = process.env.DSH_VERTRA_USERNAME || "gabriel";
const password = process.env.DSH_VERTRA_PASSWORD || "";
const proxyPort = Number(process.env.PORT || 80);
const backendPort = Number(process.env.DSH_BACKEND_PORT || 3080);

if (password.length < 32) {
  console.error(
    "DSH_VERTRA_PASSWORD is required and must contain at least 32 characters.",
  );
  process.exit(1);
}

await mkdir(dshHome, { recursive: true });
await mkdir(workspaceRoot, { recursive: true });
await mkdir(path.join(dataRoot, "home"), { recursive: true });
await mkdir(path.join(dataRoot, "cache"), { recursive: true });

let launchToken = "";
let backendReady = false;

function redact(text) {
  return text
    .replace(/([?&]token=)[^\s&]+/g, "$1[redacted]")
    .replace(/(token["']?\s*[:=]\s*["'])[^"']+/gi, "$1[redacted]");
}

function digest(value) {
  return createHash("sha256").update(value).digest();
}

function authorized(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Basic ")) return false;
  let decoded = "";
  try {
    decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  } catch {
    return false;
  }
  const separator = decoded.indexOf(":");
  if (separator < 0) return false;
  const suppliedUser = decoded.slice(0, separator);
  const suppliedPassword = decoded.slice(separator + 1);
  return (
    timingSafeEqual(digest(suppliedUser), digest(username)) &&
    timingSafeEqual(digest(suppliedPassword), digest(password))
  );
}

function requireAuth(req, res) {
  if (authorized(req)) return true;
  res.writeHead(401, {
    "www-authenticate": 'Basic realm="DeepSeek Harness", charset="UTF-8"',
    "cache-control": "no-store",
    "content-type": "text/plain; charset=utf-8",
  });
  res.end("Authentication required\n");
  return false;
}

function proxyHeaders(req) {
  const headers = { ...req.headers };
  delete headers.authorization;
  delete headers.connection;
  delete headers["proxy-authorization"];
  headers.host = publicUrl.host;
  headers["x-forwarded-host"] = publicUrl.host;
  headers["x-forwarded-proto"] = publicUrl.protocol.replace(":", "");
  return headers;
}

function rewriteCookies(headers) {
  const cookies = headers["set-cookie"];
  if (!cookies) return headers;
  headers["set-cookie"] = cookies.map((cookie) => {
    let rewritten = cookie;
    if (!/;\s*Secure(?:;|$)/i.test(rewritten)) rewritten += "; Secure";
    if (!/;\s*SameSite=/i.test(rewritten)) rewritten += "; SameSite=Lax";
    return rewritten;
  });
  return headers;
}

function backendRequest(req, res, requestPath = req.url || "/") {
  const upstream = http.request(
    {
      host: "127.0.0.1",
      port: backendPort,
      method: req.method,
      path: requestPath,
      headers: proxyHeaders(req),
    },
    (upstreamRes) => {
      const headers = rewriteCookies({ ...upstreamRes.headers });
      delete headers.connection;
      res.writeHead(upstreamRes.statusCode || 502, headers);
      upstreamRes.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(502, {
        "cache-control": "no-store",
        "content-type": "text/plain; charset=utf-8",
      });
    }
    res.end("DeepSeek Harness is starting or unavailable.\n");
  });
  req.pipe(upstream);
}

// Serve the root document without any redirect: exchange the launch token
// server-side, then fetch "/" with the fresh session cookie and return that
// response (plus Set-Cookie) directly. A 303 bootstrap can loop in real
// browsers when the session cookie is not stored or not sent back.
function serveWithSession(req, res, requestPath = "/") {
  const fail = () => {
    if (!res.headersSent) {
      res.writeHead(502, {
        "cache-control": "no-store",
        "content-type": "text/plain; charset=utf-8",
      });
    }
    res.end("DeepSeek Harness is starting or unavailable.\n");
  };
  const exchange = http.request(
    {
      host: "127.0.0.1",
      port: backendPort,
      method: "GET",
      path: `/?token=${encodeURIComponent(launchToken)}`,
      headers: {
        host: publicUrl.host,
        "x-forwarded-host": publicUrl.host,
        "x-forwarded-proto": publicUrl.protocol.replace(":", ""),
      },
    },
    (exchangeRes) => {
      exchangeRes.resume();
      exchangeRes.on("end", () => {
        const setCookies = exchangeRes.headers["set-cookie"] || [];
        const sessionPair = setCookies
          .map((cookie) => cookie.split(";")[0])
          .find((pair) => pair.startsWith("dsh-auth-"));
        if (!sessionPair) {
          fail();
          return;
        }
        const headers = proxyHeaders(req);
        headers.cookie = sessionPair;
        delete headers["accept-encoding"];
        const upstream = http.request(
          {
            host: "127.0.0.1",
            port: backendPort,
            method: "GET",
            path: requestPath,
            headers,
          },
          (upstreamRes) => {
            const outHeaders = rewriteCookies({ ...upstreamRes.headers });
            delete outHeaders.connection;
            if (requestPath === "/") delete outHeaders.location;
            outHeaders["set-cookie"] = rewriteCookies({
              "set-cookie": setCookies,
            })["set-cookie"];
            outHeaders["cache-control"] = "no-store";
            res.writeHead(upstreamRes.statusCode || 502, outHeaders);
            upstreamRes.pipe(res);
          },
        );
        upstream.on("error", fail);
        upstream.end();
      });
    },
  );
  exchange.on("error", fail);
  exchange.end();
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", publicUrl);

  if (url.pathname === "/__vertra_health") {
    res.writeHead(backendReady ? 200 : 503, {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
    });
    res.end(backendReady ? "ok\n" : "starting\n");
    return;
  }

  if (!requireAuth(req, res)) return;

  if (!backendReady || !launchToken) {
    res.writeHead(503, {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
      "retry-after": "5",
    });
    res.end("DeepSeek Harness is starting. Retry in a few seconds.\n");
    return;
  }

  // Root document always goes through the no-redirect bootstrap, whatever
  // cookies the browser sends (unrelated, stale, or a valid session).
  if (req.method === "GET" && url.pathname === "/") {
    serveWithSession(req, res);
    return;
  }

  // OAuth callback arrives as a cross-site top-level navigation from GitHub,
  // so the browser withholds the SameSite=Strict DSH session cookie and the
  // backend answers "forbidden". Basic Auth already gated this request;
  // attach a fresh session server-side like the root bootstrap does.
  if (req.method === "GET" &&
      url.pathname === "/api/harness-github/oauth/callback") {
    serveWithSession(req, res, req.url);
    return;
  }

  backendRequest(req, res);
});

server.on("upgrade", (req, socket, head) => {
  if (!authorized(req) || !backendReady) {
    socket.write(
      "HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm=\"DeepSeek Harness\"\r\nConnection: close\r\n\r\n",
    );
    socket.destroy();
    return;
  }

  const upstream = net.connect(backendPort, "127.0.0.1", () => {
    const headers = proxyHeaders(req);
    headers.connection = "Upgrade";
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (const [name, value] of Object.entries(headers)) {
      if (Array.isArray(value)) {
        for (const item of value) lines.push(`${name}: ${item}`);
      } else if (value !== undefined) {
        lines.push(`${name}: ${value}`);
      }
    }
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head.length) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

server.listen(proxyPort, "0.0.0.0", () => {
  console.log(`Vertra gateway listening on 0.0.0.0:${proxyPort}`);
  console.log(`Public URL: ${publicUrl.href}`);
});

const cliPath = path.join(root, "apps", "cli", "lib", "bin.js");
const child = spawn(
  process.execPath,
  [
    cliPath,
    "--profile",
    "web",
    "--host",
    "127.0.0.1",
    "--port",
    String(backendPort),
    "--no-open",
    "--public-url",
    publicUrl.href,
    "--trusted-host",
    publicUrl.hostname,
  ],
  {
    cwd: workspaceRoot,
    env: {
      ...process.env,
      HOME: path.join(dataRoot, "home"),
      DSH_HOME: dshHome,
      XDG_CACHE_HOME: path.join(dataRoot, "cache"),
      XDG_CONFIG_HOME: path.join(dataRoot, "config"),
      XDG_DATA_HOME: path.join(dataRoot, "data"),
      PATH: [
        path.join(root, "node_modules", ".bin"),
        process.env.PATH || "",
      ]
        .filter(Boolean)
        .join(path.delimiter),
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);

function handleOutput(chunk, stream) {
  const text = chunk.toString("utf8");
  const match = text.match(/dsh web:\s+(https?:\/\/[^\s]+)/);
  if (match) {
    try {
      const parsed = new URL(match[1]);
      launchToken = parsed.searchParams.get("token") || launchToken;
      backendReady = true;
      console.log("DeepSeek Harness backend is ready.");
    } catch {
      // Keep waiting for a complete startup line.
    }
  }
  stream.write(redact(text));
}

child.stdout.on("data", (chunk) => handleOutput(chunk, process.stdout));
child.stderr.on("data", (chunk) => handleOutput(chunk, process.stderr));

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close();
    if (!child.killed) child.kill(signal);
  });
}

child.on("error", (error) => {
  console.error("Failed to start DeepSeek Harness:", error);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  backendReady = false;
  server.close();
  if (signal) {
    console.error(`DeepSeek Harness exited from signal ${signal}`);
    process.exit(1);
  }
  process.exit(code ?? 1);
});
