// Makes the pictures people see when a page is shared, with Edge or Chrome.
//   npm run cards
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), out = join(here, "..", "public", "img");
const site = JSON.parse(readFileSync(join(here, "site.json"), "utf8"));
const browser = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(existsSync);
if (!browser) throw new Error("This needs Microsoft Edge or Google Chrome.");
const temp = mkdtempSync(join(tmpdir(), "huss-cards-"));

const FONTS = '<link href="https://fonts.googleapis.com/css2?family=Barlow:wght@500;600&family=Fredoka:wght@600;700&family=Baloo+2:wght@700&family=Baloo+Da+2:wght@700&display=block" rel="stylesheet">';
const sticker = (x, y, turn, color, size = 42) => `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" transform="rotate(${turn} ${x} ${y})" font-family="Fredoka" font-weight="700" text-anchor="middle" stroke="#14171c" stroke-width="${size * 0.21}" stroke-linejoin="round" paint-order="stroke">HUSS</text>`;
// The figure from the start screen, throwing to its left or right.
const figure = (flip, extra) => `<svg viewBox="0 0 300 236" style="overflow:visible"><circle cx="150" cy="66" r="31" fill="#e9b99a"/><path d="M119 62 a31 31 0 0 1 62 0 q-31 -20 -62 0z" fill="#33363d"/><path d="M104 236 V146 a34 34 0 0 1 34 -34 h24 a34 34 0 0 1 34 34 v90z" fill="#767d8a"/><g fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="22"${flip ? ' transform="translate(300 0) scale(-1 1)"' : ""}><path d="M184 128 L222 146 L262 150" stroke="#8a919e"/><path d="M116 128 L128 168 L164 122" stroke="#a2a9b6"/><circle cx="268" cy="150" r="13" fill="#e9b99a" stroke="none"/><circle cx="167" cy="116" r="13" fill="#e9b99a" stroke="none"/></g>${extra}</svg>`;

const card = (p) => {
  const text = p.cardTitle || p.heading, size = text.length > 42 ? 62 : text.length > 26 ? 72 : 84;
  return `<body style="margin:0;width:1200px;height:630px;background:#1d2026;color:#fff;display:grid;grid-template-columns:430px 1fr;align-items:center;gap:56px;padding:0 70px 0 60px;box-sizing:border-box;overflow:hidden">
<div style="padding-bottom:10px">${figure(false, sticker(246, 92, 6, "#3df5aa") + sticker(36, 118, -10, "#ff5f5f", 36) + sticker(252, 214, -6, "#ab8cff", 38))}</div>
<div><div style="font:700 ${size}px/1.06 Fredoka,'Baloo 2','Baloo Da 2','Nirmala UI',sans-serif;text-wrap:balance">${text.replace(/HUSS HUSS HUSS/, '<span style="color:#3df5aa">HUSS</span> <span style="color:#ff5f5f">HUSS</span> <span style="color:#ab8cff">HUSS</span>')}</div>
<div style="margin-top:30px;font:600 27px/1.3 Barlow,'Nirmala UI',sans-serif;color:#a9afba">${site.address.replace("https://", "")}</div></div></body>`;
};
const steps = `<body style="margin:0;width:1200px;height:410px;background:#1d2026;display:grid;grid-template-columns:repeat(3,1fr);gap:20px;padding:18px 34px 30px;box-sizing:border-box;overflow:hidden">
${[[false, "#3df5aa", "1. To one side"], [true, "#ff5f5f", "2. To the other"], [false, "#ab8cff", "3. And back"]].map(([flip, color, text]) => `<div style="display:flex;flex-direction:column;justify-content:space-between;align-items:center"><div style="width:330px">${figure(flip, sticker(flip ? 52 : 248, 90, flip ? -8 : 7, color, 48))}</div><div style="font:600 33px/1 Fredoka;color:#fff">${text}</div></div>`).join("")}</body>`;

async function shoot(name, body, width, height) {
  const page = join(temp, name + ".html"), file = join(out, name + ".png");
  writeFileSync(page, `<!doctype html><meta charset="utf-8">${FONTS}${body}`);
  await promisify(execFile)(browser, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", `--user-data-dir=${join(temp, "profile-" + name)}`, "--virtual-time-budget=9000", `--window-size=${width},${height}`, `--screenshot=${file}`, pathToFileURL(page).href], { timeout: 60000 });
  console.log((name + ".png").padEnd(44), Math.round(statSync(file).size / 1024) + " KB");
}

const want = process.argv.slice(2), jobs = [];
for (const f of readdirSync(join(here, "pages")).filter((x) => x.endsWith(".html"))) {
  const p = JSON.parse(readFileSync(join(here, "pages", f), "utf8").replace(/\r/g, "").match(/^---\n([\s\S]*?)\n---/)[1]), name = p.image.split("/").pop().replace(".png", "");
  if (!want.length || want.includes(name)) jobs.push(() => shoot(name, card(p), 1200, 630));
}
if (!want.length || want.includes("huss-arm-throw-steps")) jobs.push(() => shoot("huss-arm-throw-steps", steps, 1200, 410));
await Promise.all([1, 2, 3].map(async () => { while (jobs.length) await jobs.shift()(); })); // three at a time
try { rmSync(temp, { recursive: true, force: true }); } catch { /* the browser may still hold its folder */ }
