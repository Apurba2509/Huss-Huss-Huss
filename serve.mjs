// Runs the HUSS page on this computer. (Online, Vercel serves public/ by itself
// and doesn't use this file.)
//   On this computer:           http://localhost:4877   (4877 = HUSS on a phone keypad)
//   On your phone (same Wi-Fi): https://<this computer's IP>:5443
// If another project is already using a port, the next free one is used, so
// always go by the addresses it prints.
//
// Phone cameras only work over https, so the phone address uses the
// self-signed certificate in certs/. Your phone will warn that the connection
// isn't private the first time: tap Advanced -> Proceed. Run with: node serve.mjs

import http from "node:http";
import https from "node:https";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const home = resolve(fileURLToPath(new URL(".", import.meta.url)));
const root = join(home, "public"); // only this folder can be reached
const HTTP_PORT = Number(process.env.PORT) || 4877;
const HTTPS_PORT = Number(process.env.HTTPS_PORT) || 5443;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".md": "text/plain; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".ico": "image/x-icon",
};

async function handle(req, res) {
  try {
    let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path.endsWith("/")) path += "index.html";
    if (path.split("/").some((part) => part.startsWith("."))) throw new Error("hidden");
    if (!extname(path)) path += ".html"; // /huss-sound-effect is huss-sound-effect.html, like on Vercel
    const file = resolve(root, "." + path);
    if (!file.startsWith(root + sep)) throw new Error("outside");
    if (!(await stat(file)).isFile()) throw new Error("not a file");
    res.writeHead(200, {
      "Content-Type": TYPES[extname(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    createReadStream(file).pipe(res);
  } catch {
    const page = join(root, "404.html"), html = existsSync(page) && (req.headers.accept || "").includes("text/html");
    res.writeHead(404, { "Content-Type": html ? TYPES[".html"] : "text/plain" });
    if (html) createReadStream(page).pipe(res); else res.end("Not found");
  }
}

const lanIps = Object.values(networkInterfaces())
  .flat()
  .filter((n) => n && n.family === "IPv4" && !n.internal)
  .map((n) => n.address);

// Start on `port`, or the next free one after it.
function listen(server, port, host, tries = 20) {
  return new Promise((ok, no) => {
    server.once("error", (err) => {
      if (err.code === "EADDRINUSE" && tries > 0) ok(listen(server, port + 1, host, tries - 1));
      else no(err);
    });
    server.listen(port, host, () => { server.removeAllListeners("error"); ok(port); });
  });
}

const port = await listen(http.createServer(handle), HTTP_PORT, "127.0.0.1");
console.log(`\n  HUSS is running\n\n  This computer:  http://localhost:${port}`);

const keyPath = join(home, "certs", "key.pem");
const certPath = join(home, "certs", "cert.pem");
if (existsSync(keyPath) && existsSync(certPath)) {
  try {
    const secure = https.createServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, handle);
    const sport = await listen(secure, HTTPS_PORT, "0.0.0.0");
    for (const ip of lanIps) console.log(`  Phone (Wi-Fi):  https://${ip}:${sport}`);
    console.log("\n  On the phone, accept the \"not private\" warning once (Advanced -> Proceed).");
    console.log("  If Windows asks, allow Node.js on private networks.\n  Ctrl+C to stop.\n");
  } catch (err) {
    console.error(`  Couldn't start the phone (https) address: ${err.message}\n`);
  }
} else {
  console.log("  No certs/ folder, so there's no https address for phones. See README.\n");
}
