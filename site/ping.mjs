// Tells Bing and the other IndexNow search engines about every page.
//   npm run ping        (after a push is live; Google doesn't take part)
import { readFileSync } from "node:fs";

const site = JSON.parse(readFileSync(new URL("site.json", import.meta.url), "utf8")), map = await (await fetch(site.address + "/sitemap.xml")).text();
const urlList = [...map.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]).filter((u) => !u.endsWith(".png")), key = site.indexNowKey;
if (!urlList.length) throw new Error("There is no sitemap online yet. Push first, then try again.");
const live = await fetch(`${site.address}/${key}.txt`);
if ((await live.text()).trim() !== key) throw new Error("The key file isn't online yet. Push first, then try again.");
const answer = await fetch("https://api.indexnow.org/indexnow", { method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify({ host: new URL(site.address).host, key, keyLocation: `${site.address}/${key}.txt`, urlList }) });
console.log(answer.ok ? `Sent ${urlList.length} pages. (${answer.status})` : `It said no: ${answer.status} ${await answer.text()}`);
