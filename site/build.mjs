// Makes the pages in public/ from the texts in site/pages/.
//
//   npm run pages
//
// Address, name and search-console codes are in site/site.json. Change one, run
// this again, and every page, link, share card and the sitemap follow.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), out = join(here, "..", "public");
const site = JSON.parse(readFileSync(join(here, "site.json"), "utf8"));
const url = (path) => site.address + path;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const plain = (html) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/\s+/g, " ").trim();
const save = (path, text) => { const f = join(out, path); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); };

// A page is a bit of JSON between --- lines, then its text in HTML.
const pages = readdirSync(join(here, "pages")).filter((f) => f.endsWith(".html")).map((file) => {
  const [, head, body] = readFileSync(join(here, "pages", file), "utf8").replace(/\r/g, "").match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  return { file, lang: "en", ...JSON.parse(head), body };
}).sort((a, b) => a.order - b.order);
const home = pages.find((p) => p.path === "/");

/* ---------------------------------------------------------------- search data */

const person = { "@type": "Person", "@id": url("/#author"), name: site.author, url: site.authorPage };

function data(p) {
  const graph = [person, { "@type": "WebSite", "@id": url("/#site"), url: url("/"), name: site.name, alternateName: site.otherNames, description: home.description, inLanguage: "en", publisher: { "@id": person["@id"] } }];
  const image = { "@type": "ImageObject", url: url(p.image), width: 1200, height: 630 };
  if (p === home) {
    graph.push({
      "@type": "WebApplication", "@id": url("/#app"), name: site.name, alternateName: site.otherNames, url: url("/"), description: p.description, image, screenshot: image,
      applicationCategory: "EntertainmentApplication", operatingSystem: "Any", browserRequirements: "A current browser, a camera and JavaScript", isAccessibleForFree: true,
      offers: { "@type": "Offer", price: 0, priceCurrency: "USD" }, featureList: p.features, author: { "@id": person["@id"] }, sameAs: site.code, datePublished: p.published, dateModified: p.updated,
    });
  } else {
    graph.push({
      "@type": p.type || "Article", "@id": url(p.path + "#article"), headline: p.heading, description: p.description, image, inLanguage: p.lang, datePublished: p.published, dateModified: p.updated,
      author: { "@id": person["@id"] }, publisher: { "@id": person["@id"] }, isPartOf: { "@id": url("/#site") }, mainEntityOfPage: url(p.path), ...(p.about ? { about: p.about.map((name) => ({ "@type": "Thing", name })) } : {}), ...(p.sources ? { citation: p.sources.map((s) => s.url) } : {}),
    }, { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: site.name, item: url("/") }, { "@type": "ListItem", position: 2, name: p.heading, item: url(p.path) }] });
    for (const s of p.sounds || []) graph.push({ "@type": "AudioObject", name: s.name, description: s.text, contentUrl: url(s.file), encodingFormat: "audio/wav", duration: s.duration, creator: { "@id": person["@id"] }, license: site.code + "/blob/main/LICENSE", isAccessibleForFree: true });
  }
  if (p.faq) graph.push({ "@type": "FAQPage", "@id": url(p.path + "#questions"), inLanguage: p.lang, mainEntity: p.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: plain(a) } })) });
  return JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c");
}

function head(p) {
  const same = p.group ? pages.filter((o) => o.group === p.group) : [];
  return [
    `<title>${esc(p.title)}</title>`,
    `<meta name="description" content="${esc(p.description)}">`,
    `<link rel="canonical" href="${url(p.path)}">`,
    `<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">`,
    ...(same.length > 1 ? [...same.map((o) => `<link rel="alternate" hreflang="${o.lang}" href="${url(o.path)}">`), `<link rel="alternate" hreflang="x-default" href="${url(same.find((o) => o.lang === "en").path)}">`] : []),
    `<meta property="og:type" content="${p === home ? "website" : "article"}">`,
    `<meta property="og:site_name" content="${esc(site.name)}">`,
    `<meta property="og:title" content="${esc(p.title)}">`,
    `<meta property="og:description" content="${esc(p.description)}">`,
    `<meta property="og:url" content="${url(p.path)}">`,
    `<meta property="og:locale" content="${{ en: "en_US", hi: "hi_IN", bn: "bn_IN" }[p.lang]}">`,
    `<meta property="og:image" content="${url(p.image)}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${esc(p.imageText)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="author" content="${esc(site.author)}">`,
    `<meta name="theme-color" content="#16181d">`,
    ...(p === home && site.googleCode ? [`<meta name="google-site-verification" content="${esc(site.googleCode)}">`] : []),
    ...(p === home && site.bingCode ? [`<meta name="msvalidate.01" content="${esc(site.bingCode)}">`] : []),
    `<link rel="icon" href="/favicon.ico" sizes="48x48">`,
    `<link rel="icon" href="/icon.svg" type="image/svg+xml">`,
    `<link rel="apple-touch-icon" href="/apple-touch-icon.png">`,
    `<link rel="manifest" href="/site.webmanifest">`,
    `<script type="application/ld+json">${data(p)}</script>`,
  ].join("\n");
}

/* ---------------------------------------------------------------------- pages */

const WORDS = {
  en: { questions: "Questions people ask", sources: "Sources", updated: "Updated", by: "By", try: "Try it with your camera", tryText: "Throw your arms and every throw goes HUSS. Free, in your browser, and the video stays on your device.", start: "Open the HUSS detector", more: "More about HUSS" },
  hi: { questions: "लोग ये भी पूछते हैं", sources: "स्रोत", updated: "अपडेट", by: "लेखक:", try: "अपने कैमरे से आज़माओ", tryText: "हाथ घुमाओ और हर झटके पर HUSS सुनो। मुफ़्त है, ब्राउज़र में चलता है और वीडियो तुम्हारे फ़ोन से बाहर नहीं जाता।", start: "HUSS डिटेक्टर खोलो", more: "HUSS के बारे में और" },
  bn: { questions: "আরও যা লোকে জানতে চায়", sources: "সূত্র", updated: "আপডেট", by: "লেখক:", try: "নিজের ক্যামেরায় চেষ্টা করো", tryText: "হাত ছুড়লেই প্রতিবার HUSS। একদম ফ্রি, ব্রাউজারেই চলে, আর ভিডিও তোমার ডিভাইসের বাইরে যায় না।", start: "HUSS ডিটেক্টর খোলো", more: "HUSS নিয়ে আরও" },
};
const day = (d, lang) => new Date(d + "T12:00:00Z").toLocaleDateString({ en: "en-US", hi: "hi-IN", bn: "bn-IN" }[lang], { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

const faq = (p) => p.faq ? `<section class="faq" id="questions">\n<h2>${WORDS[p.lang].questions}</h2>\n${p.faq.map(([q, a]) => `<h3>${q}</h3>\n<p>${a}</p>`).join("\n")}\n</section>` : "";
const sources = (p) => p.sources ? `<section class="sources" id="sources">\n<h2>${WORDS[p.lang].sources}</h2>\n<ol>\n${p.sources.map((s, i) => `<li id="s${i + 1}"><a href="${esc(s.url)}">${s.name}</a>${s.note ? `, ${s.note}` : ""}</li>`).join("\n")}\n</ol>\n</section>` : "";
const fill = (p) => p.body.replace("{{faq}}", () => faq(p)).replace("{{sources}}", () => sources(p)).replace(/\[\^(\d)\]/g, (_, n) => `\u2060<sup><a href="#s${n}">${n}</a></sup>`).replace(/\{\{(\w+)\}\}/g, (all, k) => site[k] ?? p[k] ?? all).trim();
const nav = (p) => pages.filter((o) => o.nav && o.lang === "en").map((o) => `<a href="${o.path}"${o === p ? ' aria-current="page"' : ""}>${o.nav}</a>`).join("\n");
const cards = (p) => `<ul class="cards">\n${pages.filter((o) => o !== p && o !== home && (o.lang === "en" || (p.group && o.group === p.group) || p === home)).map((o) => `<li><a href="${o.path}"${o.lang !== p.lang ? ` lang="${o.lang}" hreflang="${o.lang}"` : ""}><b>${o.card}</b>${o.cardText}</a></li>`).join("\n")}\n</ul>`;
const footer = `<footer class="foot">
<p>Made by <a href="${site.authorPage}" rel="author">${site.author}</a>. The code is <a href="${site.code}">open source on GitHub</a>. Inspired by <a href="${site.reel}">zoe.overflow's reel</a>. Not connected to TikTok, Roblox, Instagram or the creators named here.</p>
</footer>`;

function page(p) {
  const w = WORDS[p.lang];
  return `<!doctype html>
<html lang="${p.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${head(p)}
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Barlow:wght@500;600&family=Fredoka:wght@600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/pages.css">
</head>
<body>
<header class="top">
<a class="brand" href="/" aria-label="${esc(site.name)}, home"><span>HUSS</span> <span>HUSS</span> <span>HUSS</span></a>
<nav aria-label="Pages">
${nav(p)}
</nav>
</header>
<main class="text">
<article>
<h1>${p.heading.replace(/HUSS HUSS HUSS/, '<span class="whole">$&</span>')}</h1>
<p class="by">${w.by} <a href="${site.authorPage}" rel="author">${site.author}</a> · ${w.updated} <time datetime="${p.updated}">${day(p.updated, p.lang)}</time></p>
${fill(p)}
</article>
<aside class="try">
<h2>${w.try}</h2>
<p>${w.tryText}</p>
<a class="go" href="/">${w.start}</a>
</aside>
<section class="more">
<h2>${w.more}</h2>
${cards(p)}
</section>
</main>
${footer}
</body>
</html>
`;
}

for (const p of pages) if (p !== home) save(p.path + ".html", page(p));

// The home page is the app itself. Only the parts between the marks are ours.
const between = (text, mark, inside) => {
  const a = `<!-- ${mark} -->`, b = `<!-- /${mark} -->`, i = text.indexOf(a), j = text.indexOf(b);
  if (i < 0 || j < i) throw new Error(`public/index.html has no ${a} … ${b}`);
  return text.slice(0, i + a.length) + "\n" + inside + "\n" + text.slice(j);
};
let index = readFileSync(join(out, "index.html"), "utf8");
index = between(index, "made by npm run pages: head", head(home));
index = between(index, "made by npm run pages: text", `<div class="text about">\n${fill(home).replace("{{cards}}", () => cards(home))}\n</div>`);
index = between(index, "made by npm run pages: foot", footer);
save("index.html", index);

save("404.html", `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Not here · ${esc(site.name)}</title>
<meta name="robots" content="noindex">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="stylesheet" href="/pages.css">
</head>
<body>
<main class="text"><article><h1>In this town, this page went out partying</h1><p class="lead">It isn't here. Try one of these.</p></article>${cards(home)}<p><a class="go" href="/">Open the HUSS detector</a></p></main>
</body>
</html>
`);

/* ------------------------------------------------------- files for the robots */

save("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${pages.map((p) => `<url><loc>${url(p.path)}</loc><lastmod>${p.updated}</lastmod>${p.group ? pages.filter((o) => o.group === p.group).map((o) => `<xhtml:link rel="alternate" hreflang="${o.lang}" href="${url(o.path)}"/>`).join("") : ""}${[p.image, ...(p.pictures || [])].map((i) => `<image:image><image:loc>${url(i)}</image:loc></image:image>`).join("")}</url>`).join("\n")}
</urlset>
`);
save("robots.txt", `# Everyone is welcome, search engines and AI assistants included.
User-agent: *
Allow: /

Sitemap: ${url("/sitemap.xml")}
`);
save("llms.txt", `# ${site.name}

> ${home.description}

${plain(home.answer)}

## Pages

${pages.map((p) => `- [${p === home ? "HUSS detector" : plain(p.heading)}](${url(p.path)}): ${p.description}`).join("\n")}

## Facts measured for this site

${home.facts.map((f) => `- ${f}`).join("\n")}

## Code

- [Source on GitHub](${site.code}), MIT license
`);
save("site.webmanifest", JSON.stringify({ name: site.name, short_name: "HUSS", description: home.description, start_url: "/", display: "standalone", background_color: "#101216", theme_color: "#16181d", icons: [192, 512].map((n) => ({ src: `/icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png" })) }, null, 2) + "\n");
save(site.indexNowKey + ".txt", site.indexNowKey);

/* --------------------------------------------------------------------- checks */

const problems = [], known = new Set(pages.map((p) => p.path));
for (const p of pages) {
  if (p.title.length > 62) problems.push(`${p.path}: the title is ${p.title.length} letters, Google cuts it at about 60`);
  if (p.description.length > 160 || p.description.length < 70) problems.push(`${p.path}: the description is ${p.description.length} letters, aim for 70 to 160`);
  if (pages.some((o) => o !== p && (o.title === p.title || o.description === p.description))) problems.push(`${p.path}: same title or description as another page`);
  for (const [, path] of (p.body + JSON.stringify(p.faq || "")).matchAll(/href=\\?"(\/[^"#\\]*)/g)) if (!known.has(path) && !existsSync(join(out, path))) problems.push(`${p.path}: links to ${path}, which doesn't exist`);
  for (const i of [p.image, ...(p.pictures || []), ...(p.sounds || []).map((s) => s.file)]) if (!existsSync(join(out, i))) problems.push(`${p.path}: ${i} is missing`);
  if (/\{\{\w+\}\}/.test(fill(p).replace("{{cards}}", ""))) problems.push(`${p.path}: something in {{…}} wasn't filled in`);
  console.log(`${p.path.padEnd(36)} ${String(plain(fill(p)).split(" ").length).padStart(5)} words   ${p.title}`);
}
if (problems.length) { console.error("\n" + problems.map((x) => "  ! " + x).join("\n")); process.exitCode = 1; } else console.log("\nAll good.");
