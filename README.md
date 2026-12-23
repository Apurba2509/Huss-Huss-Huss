# HUSS HUSS HUSS hand tracking

**[Try it: huss-huss-huss-chi.vercel.app](https://huss-huss-huss-chi.vercel.app/)**

[![A figure throwing both arms to the side, with HUSS stickers](public/img/huss-detector.png)](https://huss-huss-huss-chi.vercel.app/)

A HUSS detector for your browser: the "huss huss huss" move, tracked by your camera. Throw both arms to one side, then the other, and every throw goes **HUSS**: the sound plays and a sticker slams in where your hand lands. Inspired by [this reel](https://www.instagram.com/reel/Dgcyu9zSiPM/).

It runs in the browser. The video never leaves your device.

More on the site: [what HUSS HUSS HUSS means](https://huss-huss-huss-chi.vercel.app/what-is-huss-huss-huss) · [how to do the trend](https://huss-huss-huss-chi.vercel.app/how-to-do-the-huss-trend) · [free HUSS sound effects](https://huss-huss-huss-chi.vercel.app/huss-sound-effect) · [how the detector works](https://huss-huss-huss-chi.vercel.app/how-it-works) · [all HUSS detectors](https://huss-huss-huss-chi.vercel.app/huss-detectors)

## Run it

You need [Node.js](https://nodejs.org). In this folder:

```
npm start
```

- **This computer:** open the `http://localhost:4877` address it prints in Chrome or Edge. (If that port is taken it uses the next free one, so go by what it prints.)
- **Your phone:** same Wi-Fi, open the `https://…:5443` address it prints. The phone warns that the connection isn't private, because the certificate in `certs/` is home-made. Tap **Advanced → Proceed** once. If Windows asks, allow Node.js on private networks. (Once the page is online, just open that address instead.)

The first start downloads the tracking model (about 25 MB), so it takes a few seconds longer.

## Put it online with Vercel

Vercel puts the `public` folder online and nothing else. There are no settings to fill in.

- **From GitHub:** push this folder to a repository, then on Vercel choose **Add New → Project**, pick the repository and press **Deploy**. Every push after that updates the site.
- **From this computer:** run `npx vercel` in this folder and answer its questions, then `npx vercel --prod` to put it on the real address.

Share the short address, `your-project.vercel.app`. The long preview addresses ask visitors to log in to Vercel.

`certs/` holds a private key for the local phone address. It stays on this computer: `.gitignore` keeps it out of GitHub and `.vercelignore` out of Vercel.

Links opened inside Instagram, TikTok and other apps often can't use the camera. The page tells people to open it in their normal browser.

## The text pages

The pages about the trend, the search data, the sitemap and the share cards are made from the texts in `site/pages/`. Don't edit them in `public/`: change the text in `site/pages/`, then run

```
npm run pages
```

It also checks titles, links and pictures and tells you what's wrong.

- **New address?** Change `address` in `site/site.json`, then run `npm run pages` and `npm run cards`. Every page, link and the sitemap follow.
- **Google or Bing want proof that the site is yours?** Put the code from their HTML tag into `googleCode` or `bingCode` in `site/site.json` and run `npm run pages`.
- `npm run cards` makes the share pictures again (needs Edge or Chrome), `npm run sounds` the HUSS sounds.
- `npm run ping` tells Bing and other search engines about the pages, once they're online.

## For good tracking

- Have your **face, shoulders and arms** in the picture. Sit back a bit from a laptop.
- **Light.** It copes with a dim room, but webcams slow down and smear fast hands in the dark. The page tells you if that's happening.
- **Trigger speed** is how fast a throw has to be. Lower it if some throws don't count, raise it if small moves do.
- Someone else moving right next to you can set it off too.

## How it decides

The speed bar is the whole rule: over the white line you hear HUSS, under it you don't. One throw is one HUSS. Dropping your arms fast counts as a throw too.

- **Hand speed** comes first, in shoulder widths per second, so it reads the same whether you sit close or far away. Talking with your hands is 1 to 4, a real HUSS is 5 to 9.
- **Movement in the picture** fills in when your hands are out of sight, because you sit close or it's dark. It knows how much of a throw it can see from where you sit. It leaves out your head, camera noise, brightness changes, a slightly shaking laptop, and things that never stop moving, like a fan (that one takes it a few seconds to learn).

The hands come from [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) body tracking, which always points at two hands, even when they're out of sight. So each one has to match the colour of your face, and not your clothes, before it gets a box. And its speed only counts if the picture really changed there.

## Controls

- **Word**: what the stickers say. Words ending in SH get a "hush" sound.
- **Sound → Change**: use a different sound (below). ▶ plays the current one.
- **Camera / Flip**: pick a camera. Phone and virtual cameras (Phone Link, OBS) are skipped unless you pick them.
- **Rec clip** (`R`): records the picture with sound and saves an mp4.
- **Full screen** (`F`), **Reset** (`X`), `Q` or `Esc` to stop.

## The sound

The built-in HUSS is made by the page (`voice.js`), shaped from measurements of the trend's sound: a squeaky "huh" that jumps from about 300 to 460 Hz and back in 90 ms, then a short "ss". It isn't a copy of the original recording.

To use a real recording, press **Change** and pick another browser tab, your mic, or a file. It finds the HUSSes in it, even after talking or over music, and plays them in order. Your choice is remembered. You can also save one as `public/sounds/huss.mp3`. Then everybody who opens the page hears it, so only put one online that you're allowed to share.

## Files

The site is in `public/`:

- `index.html`, `app.js`: the page, camera, drawing and controls
- `tracker.js`: finds your head, shoulders and hands, in the background
- `hands.js`: which of those are really hands, and how fast they move
- `skin.js`: the colour check for that
- `motion.js`: how much moves in the picture, for when the hands are out of sight
- `swing.js`: the rule for one throw = one HUSS
- `voice.js`: the HUSS voice, and finding HUSSes in a recording
- `pages.css`: the look of the text pages. Those pages, `sitemap.xml`, `robots.txt` and `llms.txt` are made by `npm run pages`.
- `sounds/`: HUSS sounds to download. They're free to use for anything.

Outside it, only for this computer: `serve.mjs` (the small local server) and `certs/`. `vercel.json` tells Vercel to use `public/`.

## The phone certificate

`certs/` holds a self-signed certificate for this PC. Phones show the same warning if your PC's address changes, and it still works. To make a new one, run this in Git Bash in this folder:

```bash
MSYS_NO_PATHCONV=1 openssl req -x509 -newkey rsa:2048 -nodes -days 825 -keyout certs/key.pem -out certs/cert.pem -subj "/CN=HUSS local" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"
```
