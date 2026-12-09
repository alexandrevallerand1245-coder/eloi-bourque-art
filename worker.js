// Eloi Bourque's Art: small server for the on-site admin.
// The site's files are served by Cloudflare as-is; only /api/* runs here.
// Saving writes the changes to the GitHub repository, then Cloudflare rebuilds the site (about 1 minute).
// Needs one secret in Cloudflare: GITHUB_TOKEN (a GitHub token with "Contents: read and write" on the repo).

const REPO = "alexandrevallerand1245-coder/eloi-bourque-art";
const BRANCH = "main";
// Same salted fingerprint as in index.html (the password itself is never stored)
const ADMIN = { salt: "f622b3ba747e7e7a56689c81f2654263", h: "6c71a65b07b00d5a38fcfee6646e72c82ba52e3afcf20f9ef941c9ab1c9c9513" };
const SAFE_PATH = /^(img|img\/t|videos)\/[a-z0-9][a-z0-9-]{0,80}\.(jpg|png|mp4|webm|mov)(\.\d{3})?$/;
// Big videos are saved in pieces of 20 MB (name.mp4.001, .002, …) and joined again here, at /media/videos/name.mp4?n=pieces&s=total-size
const PIECE = 20 * 1024 * 1024;
const SAFE_VIDEO = /^videos\/[a-z0-9][a-z0-9-]{0,80}\.(mp4|webm)$/;

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function sha256(text) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, "0")).join("");
}
async function signedIn(req) {
  const u = decodeURIComponent(req.headers.get("x-admin-user") || ""), p = decodeURIComponent(req.headers.get("x-admin-pass") || "");
  if (!u || !p) return false;
  return (await sha256(ADMIN.salt + "|" + u.trim().toLowerCase() + "|" + p)) === ADMIN.h;
}

async function gh(env, path, opts = {}) {
  const r = await fetch("https://api.github.com/repos/" + REPO + path, {
    ...opts,
    headers: { authorization: "Bearer " + env.GITHUB_TOKEN, accept: "application/vnd.github+json", "user-agent": "eloi-bourque-art-admin", "x-github-api-version": "2022-11-28", ...(opts.body ? { "content-type": "application/json" } : {}) },
  });
  if (!r.ok) { const t = await r.text(); throw new Error("GitHub " + r.status + ": " + t.slice(0, 200)); }
  return r.json();
}
function toBase64(buf) {
  const bytes = new Uint8Array(buf); let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(out);
}
function fromBase64Utf8(b64) {
  const bin = atob(b64.replace(/\s/g, "")); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}


// ===================== Newsletter (Brevo, free plan) =====================
// Needs the secret BREVO_API_KEY in Cloudflare. Subscribers are kept in a Brevo list created automatically.
// - /api/subscribe (public): sends a confirmation email (double opt-in)
// - /api/confirm (link in that email): adds the person to the list and sends the welcome email
// - /api/unsub (link in every email): removes the person from the list
// - after an admin save that added artworks or videos: emails every subscriber automatically
const LIST_NAME = "eloibourqueart.com newsletter";
const MAIL_HEADER = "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";
const C = { bg: "#0b0908", card: "#15110f", line: "#241d19", text: "#d8ccb2", soft: "#b8ad95", dim: "#8f846f", red: "#a31c1a", wet: "#d02a22" };
const SERIF = "'IM Fell English',Georgia,'Times New Roman',serif", SCF = "'IM Fell English SC',Georgia,'Times New Roman',serif";
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plainText = h => String(h || "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const isEmail = e => /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[a-z]{2,}$/i.test(e || "");

async function brevo(env, path, opts = {}) {
  const r = await fetch("https://api.brevo.com/v3" + path, { ...opts, headers: { "api-key": env.BREVO_API_KEY, accept: "application/json", ...(opts.body ? { "content-type": "application/json" } : {}) } });
  const t = await r.text(); let d = {}; try { d = t ? JSON.parse(t) : {}; } catch (e) {}
  if (!r.ok) { const err = new Error("Brevo " + r.status + ": " + (d.message || t).slice(0, 200)); err.status = r.status; err.code = d.code; throw err; }
  return d;
}
async function newsListId(env) {
  const lists = await brevo(env, "/contacts/lists?limit=50&offset=0");
  const found = (lists.lists || []).find(l => l.name === LIST_NAME);
  if (found) return found.id;
  let folders = await brevo(env, "/contacts/folders?limit=10&offset=0");
  let folderId = folders.folders && folders.folders[0] && folders.folders[0].id;
  if (!folderId) folderId = (await brevo(env, "/contacts/folders", { method: "POST", body: JSON.stringify({ name: "Site" }) })).id;
  return (await brevo(env, "/contacts/lists", { method: "POST", body: JSON.stringify({ name: LIST_NAME, folderId }) })).id;
}
async function sign(env, text) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode((env.NEWS_SECRET || env.BREVO_API_KEY || "") + "|eloi-news"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text));
  return [...new Uint8Array(s)].slice(0, 16).map(b => b.toString(16).padStart(2, "0")).join("");
}
async function link(env, origin, action, email, lang) {
  return origin + "/api/" + action + "?e=" + encodeURIComponent(email) + "&l=" + lang + "&s=" + (await sign(env, action + "|" + email.toLowerCase() + "|" + lang));
}
async function checkLink(env, action, url) {
  const e = (url.searchParams.get("e") || "").trim(), l = url.searchParams.get("l") === "fr" ? "fr" : "en", s = url.searchParams.get("s") || "";
  if (!isEmail(e) || s !== (await sign(env, action + "|" + e.toLowerCase() + "|" + l))) return null;
  return { email: e, lang: l };
}
async function siteConfig(env, origin) {
  const r = await env.ASSETS.fetch(new Request(origin + "/index.html"));
  const html = await r.text();
  const m = /<script type="application\/json" id="site-data">([\s\S]*?)<\/script>/.exec(html);
  return m ? JSON.parse(m[1]) : {};
}
function imgFile(p, thumb) {
  const name = String(p || "").split("/").pop();
  if (!/^[\w.-]+\.(jpg|jpeg|png|webp)$/i.test(name)) return "";
  return (thumb ? "img/t/" : "img/") + name;
}
function sender(site) {
  const n = site.newsletter || {};
  return { email: n.from, name: n.name || "Eloi Bourque’s Art" };
}
function socials(site) {
  const list = Array.isArray(site.social) ? site.social : [
    { i: "instagram", u: "https://www.instagram.com/acadian.artist/", l: "Instagram" }, { i: "facebook", u: "https://www.facebook.com/eloi.bourque.35/", l: "Facebook" },
    { i: "artstation", u: "https://www.artstation.com/eloi_bourque", l: "ArtStation" }, { i: "behance", u: "http://behance.net/eloibourque", l: "Behance" }];
  return list.filter(s => s && s.i !== "email" && /^https?:\/\//i.test(s.u || "")).slice(0, 6)
    .map(s => '<a href="' + esc(s.u) + '" target="_blank" style="color:' + C.text + ';text-decoration:none">' + esc(s.l || s.i) + "</a>").join('<span style="color:' + C.red + '">&nbsp;·&nbsp;</span>');
}
function button(label, href) {
  return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto"><tr><td style="border:1px solid ' + C.red + ';background:#1c0d0b">' +
    '<a href="' + esc(href) + '" target="_blank" style="display:inline-block;padding:13px 28px;font-family:' + SCF + ';font-size:15px;letter-spacing:3px;color:' + C.text + ';text-decoration:none">' + esc(label) + "</a></td></tr></table>";
}
function layout({ lang, origin, site, preheader, inner, unsubUrl }) {
  const fr = lang === "fr", n = site.newsletter || {}, mail = site.email || "eloibourque@gmail.com";
  const foot = fr ? "Vous recevez ce courriel parce que vous êtes abonné(e) à l’infolettre sur " : "You are receiving this email because you subscribed to the newsletter on ";
  const host = new URL(origin).host;
  return '<!DOCTYPE html><html lang="' + lang + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>Eloi Bourque’s Art</title>' +
    '<link href="https://fonts.googleapis.com/css2?family=IM+Fell+English&family=IM+Fell+English+SC&display=swap" rel="stylesheet">' +
    '<style>body{margin:0;padding:0;background:' + C.bg + '}a{color:' + C.wet + '}@media (max-width:620px){.wrap{width:100%!important}.pad{padding-left:22px!important;padding-right:22px!important}}</style></head>' +
    '<body style="margin:0;padding:0;background:' + C.bg + '"><div style="display:none;max-height:0;overflow:hidden;opacity:0;color:' + C.bg + '">' + esc(preheader) + "</div>" +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + C.bg + '"><tr><td align="center" style="padding:24px 10px">' +
    '<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:' + C.card + ';border:1px solid ' + C.line + '">' +
    '<tr><td><a href="' + esc(origin) + '" target="_blank"><img src="' + esc(origin) + '/mail/header.png" width="600" alt="Eloi Bourque’s Art" style="display:block;width:100%;max-width:600px;height:auto;border:0"></a></td></tr>' +
    inner +
    '<tr><td class="pad" style="padding:38px 44px 10px;text-align:center"><p style="margin:0 0 10px;font-family:' + SCF + ';font-size:13px;letter-spacing:4px;color:' + C.dim + '">' + (fr ? "Suivez mon travail" : "Follow my work") + "</p>" +
    '<p style="margin:0;font-family:' + SCF + ';font-size:15px;letter-spacing:2px">' + socials(site) + "</p></td></tr>" +
    '<tr><td class="pad" style="padding:26px 44px 30px;text-align:center;font-family:' + SERIF + ';font-size:13px;line-height:1.6;color:#6f6553">' +
    '<p style="margin:0 0 6px">© Eloi Bourque’s Art · <a href="' + esc(origin) + '" style="color:' + C.dim + '">' + esc(host) + '</a> · <a href="mailto:' + esc(mail) + '" style="color:' + C.dim + '">' + esc(mail) + "</a></p>" +
    '<p style="margin:0 0 6px">' + esc(n.address || "Québec, QC, Canada") + "</p>" +
    (unsubUrl ? '<p style="margin:0">' + foot + esc(host) + '. <a href="' + esc(unsubUrl) + '" style="color:' + C.wet + '">' + (fr ? "Se désabonner" : "Unsubscribe") + "</a></p>" : "") +
    "</td></tr></table></td></tr></table></body></html>";
}
const para = (html, color) => '<p style="margin:0 0 14px;font-family:' + SERIF + ';font-size:17px;line-height:1.6;color:' + (color || C.soft) + '">' + html + "</p>";
const kicker = t => '<p style="margin:0 0 6px;font-family:' + SCF + ';font-size:13px;letter-spacing:4px;color:' + C.wet + ';text-align:center">' + esc(t) + "</p>";
const title = t => '<h1 style="margin:0 0 18px;font-family:' + SCF + ';font-weight:normal;font-size:30px;letter-spacing:2px;color:' + C.text + ';text-align:center">' + esc(t) + "</h1>";
const picture = (src, alt, href) => src ? '<a href="' + esc(href) + '" target="_blank"><img src="' + esc(src) + '" width="512" alt="' + esc(alt) + '" style="display:block;width:100%;max-width:512px;height:auto;margin:0 auto 20px;border:1px solid ' + C.line + '"></a>' : "";
function commBox(site, lang, origin) {
  const fr = lang === "fr", open = site.open !== false;
  const t = open ? (fr ? "Commissions ouvertes" : "Commissions open") : (fr ? "Commissions fermées pour le moment" : "Commissions closed for now");
  const d = open ? (fr ? "Des illustrations sur mesure : créatures originales, portraits d’horreur ou pages de bande dessinée." : "Custom illustrations: original creatures, horror portraits or comic pages.")
    : (fr ? "Vous serez averti(e) par courriel dès leur réouverture." : "You will be notified by email as soon as they reopen.");
  return '<tr><td class="pad" style="padding:30px 44px 6px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-left:3px solid ' + C.red + ';background:#0f0c0b;padding:20px 22px">' +
    '<p style="margin:0 0 8px;font-family:' + SCF + ';font-size:20px;letter-spacing:2px;color:' + C.text + '">' + t + "</p>" +
    '<p style="margin:0;font-family:' + SERIF + ';font-size:16px;line-height:1.6;color:' + C.soft + '">' + d + "</p></td></tr></table>" +
    (open ? '<div style="height:22px;line-height:22px">&nbsp;</div>' + button(fr ? "DEMANDER UNE COMMISSION" : "REQUEST A COMMISSION", origin + "/#commissions") : "") + "</td></tr>";
}

async function sendMail(env, site, to, subject, html, extraHeaders) {
  const from = sender(site);
  if (!isEmail(from.email)) throw Object.assign(new Error("sender"), { code: "sender" });
  return brevo(env, "/smtp/email", { method: "POST", body: JSON.stringify({
    sender: from, to: [{ email: to }], replyTo: { email: site.email || "eloibourque@gmail.com" }, subject, htmlContent: html, ...(extraHeaders ? { headers: extraHeaders } : {}) }) });
}
function confirmMail(site, lang, origin, url) {
  const fr = lang === "fr";
  const inner = '<tr><td class="pad" style="padding:34px 44px 30px">' + title(fr ? "Confirmez votre inscription" : "Confirm your subscription") +
    para(fr ? "Merci de votre intérêt! Pour recevoir l’infolettre (nouvelles œuvres, vidéos de processus et ouverture des commissions), confirmez votre adresse en cliquant sur le bouton ci-dessous."
      : "Thank you for your interest! To receive the newsletter (new artworks, process videos and commission openings), please confirm your address with the button below.") +
    '<div style="height:10px;line-height:10px">&nbsp;</div>' + button(fr ? "CONFIRMER MON INSCRIPTION" : "CONFIRM MY SUBSCRIPTION", url) +
    '<div style="height:20px;line-height:20px">&nbsp;</div>' + para(fr ? "Si vous n’avez pas demandé cette inscription, ignorez simplement ce courriel." : "If you did not request this, simply ignore this email.", C.dim) + "</td></tr>";
  return layout({ lang, origin, site, preheader: fr ? "Une dernière étape pour recevoir l’infolettre." : "One last step to receive the newsletter.", inner });
}
function welcomeMail(site, lang, origin, unsubUrl) {
  const fr = lang === "fr", arts = (site.art || []).filter(a => imgFile(a[0]));
  // the latest drawing added in the admin (falls back to the last one in the portfolio)
  const art = (site.lastArt && arts.find(a => a[0] === site.lastArt.img)) || arts.slice(-1)[0];
  const inner = '<tr><td class="pad" style="padding:34px 44px 6px">' + title(fr ? "Bienvenue" : "Welcome") +
    para(fr ? "Merci de vous être abonné(e) à l’infolettre d’Eloi Bourque’s Art. Vous serez parmi les premiers à découvrir mes nouvelles œuvres, mes vidéos de processus et l’ouverture des commissions." : "Thank you for subscribing to the Eloi Bourque’s Art newsletter. You will be among the first to see my new artworks, process videos and commission openings.") +
    "</td></tr>" +
    (art ? '<tr><td class="pad" style="padding:20px 44px 6px">' + kicker(fr ? "ŒUVRE RÉCENTE" : "RECENT ARTWORK") + title(plainText(art[1]) || "Eloi Bourque’s Art") +
      picture(origin + "/" + imgFile(art[0], true), plainText(art[1]), origin + "/#portfolio") + button(fr ? "VOIR LE PORTFOLIO" : "SEE THE PORTFOLIO", origin + "/#portfolio") + "</td></tr>" : "") +
    commBox(site, lang, origin);
  return layout({ lang, origin, site, preheader: fr ? "Merci de votre inscription." : "Thank you for subscribing.", inner, unsubUrl });
}
function announceMail(site, lang, origin, items, imgBase, unsubUrl) {
  const fr = lang === "fr", arts = items.filter(i => i.k !== "video"), vids = items.filter(i => i.k === "video");
  let inner = '<tr><td class="pad" style="padding:34px 44px 0">' + para(fr ? "Bonjour," : "Hello,", C.text) +
    para(fr ? (items.length > 1 ? "J’ai le plaisir de vous présenter mes plus récentes nouveautés, en primeur pour les abonnés de l’infolettre." : "J’ai le plaisir de vous présenter ma plus récente nouveauté, en primeur pour les abonnés de l’infolettre.")
      : (items.length > 1 ? "I am pleased to share my latest work with you, as a first look for newsletter subscribers." : "I am pleased to share my latest piece with you, as a first look for newsletter subscribers.")) + "</td></tr>";
  for (const it of items.slice(0, 6)) {
    const isV = it.k === "video", src = it.img ? imgBase + imgFile(it.img, true) : "", where = isV ? "#process" : it.k === "comic" ? "#comics" : it.k === "page" && it.page ? "#" + it.page : "#portfolio";
    inner += '<tr><td class="pad" style="padding:24px 44px 6px">' + kicker(isV ? (fr ? "NOUVELLE VIDÉO DE PROCESSUS" : "NEW PROCESS VIDEO") : it.k === "comic" ? (fr ? "NOUVELLE PAGE DE BD" : "NEW COMIC PAGE") : (fr ? "NOUVELLE ŒUVRE" : "NEW ARTWORK")) +
      (it.t ? title(it.t) : "") + picture(src ? src : "", it.t || "", origin + "/" + where) +
      button(isV ? (fr ? "REGARDER LA VIDÉO" : "WATCH THE VIDEO") : (fr ? "VOIR SUR LE SITE" : "SEE IT ON THE SITE"), origin + "/" + where) + "</td></tr>";
  }
  inner += commBox(site, lang, origin);
  const pre = fr ? (vids.length && !arts.length ? "Nouvelle vidéo de processus" : "Nouvelle œuvre") : (vids.length && !arts.length ? "New process video" : "New artwork");
  return layout({ lang, origin, site, preheader: pre + (items[0] && items[0].t ? " : " + items[0].t : ""), inner, unsubUrl });
}
function announceSubject(items, lang) {
  const fr = lang === "fr", it = items[0] || {}, isV = it.k === "video";
  if (items.length > 1) return fr ? "Nouveautés sur Eloi Bourque’s Art" : "New on Eloi Bourque’s Art";
  return (isV ? (fr ? "Nouvelle vidéo" : "New video") : it.k === "comic" ? (fr ? "Nouvelle page de BD" : "New comic page") : (fr ? "Nouvelle œuvre" : "New artwork")) + (it.t ? " : " + it.t : "") + " · Eloi Bourque’s Art";
}
function pageMsg(lang, origin, head, text) {
  const fr = lang === "fr";
  return new Response('<!DOCTYPE html><html lang="' + lang + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(head) + " · Eloi Bourque’s Art</title></head>" +
    '<body style="margin:0;background:' + C.bg + ';color:' + C.text + ';font-family:Georgia,serif;text-align:center;padding:12vh 20px">' +
    '<img src="/mail/header.png" alt="Eloi Bourque’s Art" style="max-width:420px;width:90%;height:auto"><h1 style="font-weight:normal;letter-spacing:2px">' + esc(head) + '</h1><p style="color:' + C.soft + ';font-size:18px;max-width:520px;margin:0 auto 30px;line-height:1.6">' + esc(text) + "</p>" +
    "<script>try{if(/\\/api\\/confirm/.test(location.pathname))localStorage.setItem('eba_nl','sub')}catch(e){}</script>" +
    '<a href="' + esc(origin) + '" style="display:inline-block;border:1px solid ' + C.red + ';color:' + C.text + ';padding:12px 26px;text-decoration:none;letter-spacing:3px">' + (fr ? "RETOUR AU SITE" : "BACK TO THE SITE") + "</a></body></html>",
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
async function listContacts(env, listId) {
  const out = [];
  for (let offset = 0; offset < 5000; offset += 500) {
    const d = await brevo(env, "/contacts/lists/" + listId + "/contacts?limit=500&offset=" + offset);
    for (const c of d.contacts || []) if (!c.emailBlacklisted && isEmail(c.email)) out.push({ email: c.email, lang: (c.attributes && c.attributes.LANG) === "fr" ? "fr" : "en" });
    if (!d.contacts || d.contacts.length < 500) break;
  }
  return out;
}
async function announce(env, origin, site, items, commitSha, onlyTo) {
  const n = site.newsletter || {};
  if (!env.BREVO_API_KEY || !n.from || (n.on === false && !onlyTo)) return 0;
  const imgBase = commitSha ? "https://raw.githubusercontent.com/" + REPO + "/" + commitSha + "/" : origin + "/";
  const people = onlyTo ? [{ email: onlyTo, lang: "fr" }] : await listContacts(env, await newsListId(env));
  if (!people.length) return 0;
  const base = {}; for (const lang of ["en", "fr"]) base[lang] = { subject: announceSubject(items, lang), html: announceMail(site, lang, origin, items, imgBase, "%%UNSUB%%") };
  let sent = 0;
  for (let i = 0; i < people.length; i += 250) {
    const chunk = people.slice(i, i + 250), versions = [];
    for (const p of chunk) {
      const u = await link(env, origin, "unsub", p.email, p.lang);
      versions.push({ to: [{ email: p.email }], subject: base[p.lang].subject, htmlContent: base[p.lang].html.replace("%%UNSUB%%", esc(u)) });
    }
    await brevo(env, "/smtp/email", { method: "POST", body: JSON.stringify({ sender: sender(site), replyTo: { email: site.email || "eloibourque@gmail.com" },
      subject: base.en.subject, htmlContent: base.en.html, messageVersions: versions }) });
    sent += chunk.length;
  }
  return sent;
}
function cleanItems(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 12).map(x => ({ k: ["art", "video", "comic", "page"].includes(x && x.k) ? x.k : "art", t: plainText(x && x.t).slice(0, 120), img: imgFile(x && x.img) ? String(x.img) : "", page: /^p-[a-z0-9]+$/.test(x && x.page || "") ? x.page : "" }));
}
const throttle = new Map();
async function handleNewsPublic(req, env, url) {
  const origin = url.origin;
  if (url.pathname === "/mail/header.png") {
    const bin = atob(MAIL_HEADER), b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return new Response(b, { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
  }
  if (url.pathname === "/api/subscribe" && req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || "").trim(), lang = body.lang === "fr" ? "fr" : "en";
    if (body.hp) return json({ ok: true }); // robots fill the hidden field
    const o = req.headers.get("origin"); if (o && new URL(o).host !== url.host) return json({ error: "origin" }, 403);
    if (!isEmail(email)) return json({ error: "email" }, 400);
    const ip = req.headers.get("cf-connecting-ip") || "", now = Date.now(), last = throttle.get(ip) || [];
    const recent = last.filter(t => now - t < 3600e3); if (recent.length >= 5) return json({ error: "slow" }, 429); recent.push(now); throttle.set(ip, recent);
    if (!env.BREVO_API_KEY) return json({ error: "brevo" }, 500);
    const site = await siteConfig(env, origin);
    if (!site.newsletter || site.newsletter.on === false || !site.newsletter.from) return json({ error: "off" }, 403);
    const url2 = await link(env, origin, "confirm", email, lang);
    await sendMail(env, site, email, lang === "fr" ? "Confirmez votre inscription · Eloi Bourque’s Art" : "Confirm your subscription · Eloi Bourque’s Art", confirmMail(site, lang, origin, url2));
    return json({ ok: true });
  }
  if (url.pathname === "/api/confirm" && req.method === "GET") {
    const who = await checkLink(env, "confirm", url);
    if (!who) return pageMsg("fr", origin, "Lien invalide / Invalid link", "Ce lien n’est pas valide. / This link is not valid.");
    const fr = who.lang === "fr", site = await siteConfig(env, origin), listId = await newsListId(env);
    let already = false;
    try { const c = await brevo(env, "/contacts/" + encodeURIComponent(who.email)); already = (c.listIds || []).includes(listId) && !c.emailBlacklisted; } catch (e) { if (e.status !== 404) throw e; }
    try { await brevo(env, "/contacts/attributes/normal/LANG", { method: "POST", body: JSON.stringify({ type: "text" }) }); } catch (e) {}
    await brevo(env, "/contacts", { method: "POST", body: JSON.stringify({ email: who.email, listIds: [listId], updateEnabled: true, emailBlacklisted: false, attributes: { LANG: who.lang } }) });
    const enabled = site.newsletter && site.newsletter.on !== false && site.newsletter.from;
    if (!already && enabled) {
      const unsub = await link(env, origin, "unsub", who.email, who.lang);
      await sendMail(env, site, who.email, fr ? "Bienvenue · Eloi Bourque’s Art" : "Welcome · Eloi Bourque’s Art", welcomeMail(site, who.lang, origin, unsub),
        { "List-Unsubscribe": "<" + unsub + ">", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    }
    return pageMsg(who.lang, origin, fr ? "Inscription confirmée" : "Subscription confirmed",
      already ? (fr ? "Vous étiez déjà abonné(e). Merci!" : "You were already subscribed. Thank you!") : (fr ? "Merci! Un courriel de bienvenue vient de vous être envoyé." : "Thank you! A welcome email is on its way."));
  }
  if (url.pathname === "/api/unsub" && (req.method === "GET" || req.method === "POST")) {
    const who = await checkLink(env, "unsub", url);
    if (!who) return pageMsg("fr", origin, "Lien invalide / Invalid link", "Ce lien n’est pas valide. / This link is not valid.");
    const listId = await newsListId(env);
    try { await brevo(env, "/contacts/lists/" + listId + "/contacts/remove", { method: "POST", body: JSON.stringify({ emails: [who.email] }) }); } catch (e) { if (e.status !== 400 && e.status !== 404) throw e; }
    if (req.method === "POST") return new Response("ok");
    const fr = who.lang === "fr";
    return pageMsg(who.lang, origin, fr ? "Désabonnement confirmé" : "You are unsubscribed", fr ? "Vous ne recevrez plus l’infolettre. Vous pouvez vous réabonner en tout temps sur le site." : "You will no longer receive the newsletter. You can subscribe again anytime on the site.");
  }
  return null;
}

async function handleApi(req, env, path, url) {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  if (!(await signedIn(req))) return json({ error: "login" }, 401);
  if (!env.GITHUB_TOKEN) return json({ error: "token" }, 500);

  // ---- newsletter (admin side)
  if (path === "/api/news/status") {
    if (!env.BREVO_API_KEY) return json({ brevo: false });
    try { const id = await newsListId(env); const l = await brevo(env, "/contacts/lists/" + id); return json({ brevo: true, subscribers: l.uniqueSubscribers ?? l.totalSubscribers ?? 0 }); }
    catch (e) { return json({ brevo: true, error: String(e.message || e) }); }
  }
  if (path === "/api/news/test") {
    // sends the 3 example emails (confirmation, welcome, new artwork) to the site's email (Eloi)
    const { site } = await req.json();
    if (!env.BREVO_API_KEY) return json({ error: "brevo" }, 500);
    const dest = isEmail(site.email) ? site.email : "eloibourque@gmail.com", lang = "fr", origin = url.origin;
    const arts = (site.art || []).filter(a => imgFile(a[0]));
    const art = (site.lastArt && arts.find(a => a[0] === site.lastArt.img)) || arts.slice(-1)[0];
    const unsub = await link(env, origin, "unsub", dest, lang);
    await sendMail(env, site, dest, "[Test 1/3] Confirmez votre inscription · Eloi Bourque’s Art", confirmMail(site, lang, origin, origin + "/"));
    await sendMail(env, site, dest, "[Test 2/3] Bienvenue · Eloi Bourque’s Art", welcomeMail(site, lang, origin, unsub));
    const items = cleanItems([{ k: "art", t: art ? art[1] : "", img: art ? art[0] : "" }]);
    await sendMail(env, site, dest, "[Test 3/3] " + announceSubject(items, lang), announceMail(site, lang, origin, items, origin + "/", unsub));
    return json({ ok: true, to: dest });
  }

  if (path === "/api/login") {
    await gh(env, ""); // checks that the token can reach the repository
    return json({ ok: true });
  }

  // Upload one file (image or video) to GitHub, returns its id. It goes live on the next "save".
  if (path === "/api/blob") {
    const p = req.headers.get("x-path") || "";
    if (!SAFE_PATH.test(p)) return json({ error: "path" }, 400);
    const len = Number(req.headers.get("content-length") || 0);
    if (!len || len > 34 * 1024 * 1024) return json({ error: "size" }, 413);
    // The browser already sent {"encoding":"base64","content":"..."}: pass it straight to GitHub (no heavy work here)
    const r = await fetch("https://api.github.com/repos/" + REPO + "/git/blobs", {
      method: "POST", body: req.body,
      headers: { authorization: "Bearer " + env.GITHUB_TOKEN, accept: "application/vnd.github+json", "user-agent": "eloi-bourque-art-admin", "x-github-api-version": "2022-11-28", "content-type": "application/json", "content-length": String(len) },
    });
    if (!r.ok) { const t = await r.text(); throw new Error("GitHub " + r.status + ": " + t.slice(0, 200)); }
    const b = await r.json();
    return json({ path: p, sha: b.sha });
  }

  // Save: put the new content into index.html and commit it with any uploaded files, in one go.
  if (path === "/api/save") {
    const { site, files = [], announce: newItems } = await req.json();
    if (!site || typeof site !== "object" || !Array.isArray(site.art)) return json({ error: "data" }, 400);
    site.admin = ADMIN; // the password can't be changed from the browser
    for (const f of files) if (!SAFE_PATH.test(f.path) || !/^[0-9a-f]{40}$/.test(f.sha)) return json({ error: "path" }, 400);

    const ref = await gh(env, "/git/ref/heads/" + BRANCH);
    const head = ref.object.sha;
    const commit = await gh(env, "/git/commits/" + head);
    const cur = await gh(env, "/contents/index.html?ref=" + head);
    const html = fromBase64Utf8(cur.content);
    const re = /(<script type="application\/json" id="site-data">)[\s\S]*?(<\/script>)/;
    if (!re.test(html)) return json({ error: "page" }, 500);
    const data = JSON.stringify(site).replace(/</g, "\\u003c");
    const next = html.replace(re, (m, a, b) => a + data + b);
    const page = await gh(env, "/git/blobs", { method: "POST", body: JSON.stringify({ content: next, encoding: "utf-8" }) });
    const tree = await gh(env, "/git/trees", { method: "POST", body: JSON.stringify({
      base_tree: commit.tree.sha,
      tree: [{ path: "index.html", mode: "100644", type: "blob", sha: page.sha }, ...files.map(f => ({ path: f.path, mode: "100644", type: "blob", sha: f.sha }))],
    }) });
    const c = await gh(env, "/git/commits", { method: "POST", body: JSON.stringify({ message: "Update from the site admin", tree: tree.sha, parents: [head] }) });
    await gh(env, "/git/refs/heads/" + BRANCH, { method: "PATCH", body: JSON.stringify({ sha: c.sha }) });
    // Newsletter: tell subscribers about the new artworks / videos (only if enabled)
    let sent = 0, newsError = "";
    const items = cleanItems(newItems);
    if (items.length && site.newsletter && site.newsletter.auto !== false && site.newsletter.on !== false && env.BREVO_API_KEY) {
      try { sent = await announce(env, url.origin, site, items, c.sha); } catch (e) { newsError = String(e.message || e); }
    }
    return json({ ok: true, commit: c.sha, sent, newsError });
  }
  return json({ error: "not found" }, 404);
}

// One video file: ask for the requested bytes; if they come back whole, keep only the requested part.
function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || "");
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start, end = size - 1;
  if (m[1] === "") start = Math.max(0, size - Number(m[2])); else { start = Number(m[1]); if (m[2] !== "") end = Math.min(end, Number(m[2])); }
  return start > end || start >= size ? { bad: true } : { start, end };
}
async function serveSingle(req, env, ctx, url, key) {
  const range = req.headers.get("range");
  const r = await env.ASSETS.fetch(new Request(url.origin + "/" + key, { headers: range ? { range } : {} }));
  if (r.status !== 200 && r.status !== 206) return new Response("Not found", { status: 404 });
  const h = new Headers({ "content-type": key.endsWith(".webm") ? "video/webm" : "video/mp4", "accept-ranges": "bytes", "cache-control": "public, max-age=31536000, immutable" });
  if (r.status === 206 || !range) {
    for (const k of ["content-length", "content-range", "etag", "last-modified"]) if (r.headers.get(k)) h.set(k, r.headers.get(k));
    return new Response(req.method === "HEAD" ? null : r.body, { status: r.status, headers: h });
  }
  const size = Number(r.headers.get("content-length") || 0);
  const rg = size ? parseRange(range, size) : null;
  if (!rg) { if (size) h.set("content-length", String(size)); return new Response(req.method === "HEAD" ? null : r.body, { status: 200, headers: h }); }
  if (rg.bad) { try { await r.body.cancel(); } catch (e) {} return new Response(null, { status: 416, headers: { "content-range": "bytes */" + size } }); }
  h.set("content-range", "bytes " + rg.start + "-" + rg.end + "/" + size); h.set("content-length", String(rg.end - rg.start + 1));
  if (req.method === "HEAD") { try { await r.body.cancel(); } catch (e) {} return new Response(null, { status: 206, headers: h }); }
  let pos = 0;
  const body = r.body.pipeThrough(new TransformStream({ transform(c, out) { const s = Math.max(0, rg.start - pos), e = Math.min(c.length, rg.end + 1 - pos); if (e > s) out.enqueue(c.subarray(s, e)); pos += c.length; if (pos > rg.end) out.terminate(); } }));
  return new Response(body, { status: 206, headers: h });
}

async function serveVideo(req, env, ctx, url) {
  const key = url.pathname.slice(7);
  if (!url.searchParams.has("n")) return SAFE_VIDEO.test(key) ? serveSingle(req, env, ctx, url, key) : new Response("Not found", { status: 404 });
  const n = Number(url.searchParams.get("n")), size = Number(url.searchParams.get("s"));
  if (!SAFE_VIDEO.test(key) || !(n >= 1 && n <= 999) || !(size > 0 && size <= n * PIECE)) return new Response("Not found", { status: 404 });
  let start = 0, end = size - 1, partial = false;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") || "");
  if (m && (m[1] !== "" || m[2] !== "")) {
    partial = true;
    if (m[1] === "") start = Math.max(0, size - Number(m[2])); else { start = Number(m[1]); if (m[2] !== "") end = Math.min(end, Number(m[2])); }
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { "content-range": "bytes */" + size } });
  }
  const h = new Headers({ "content-type": key.endsWith(".webm") ? "video/webm" : "video/mp4", "accept-ranges": "bytes", "cache-control": "public, max-age=31536000, immutable", "content-length": String(end - start + 1) });
  if (partial) h.set("content-range", "bytes " + start + "-" + end + "/" + size);
  if (req.method === "HEAD") return new Response(null, { status: partial ? 206 : 200, headers: h });
  const { readable, writable } = new TransformStream();
  const pump = (async () => {
    try {
      for (let i = Math.floor(start / PIECE); i <= Math.floor(end / PIECE); i++) {
        const a = Math.max(start, i * PIECE) - i * PIECE, b = Math.min(end, (i + 1) * PIECE - 1) - i * PIECE;
        const r = await env.ASSETS.fetch(new Request(url.origin + "/" + key + "." + String(i + 1).padStart(3, "0"), { headers: { range: "bytes=" + a + "-" + b } }));
        if (!r.ok || !r.body) throw new Error("piece " + (i + 1));
        let body = r.body;
        if (r.status !== 206) { // no range support: keep only the needed bytes
          let pos = 0;
          body = body.pipeThrough(new TransformStream({ transform(c, out) { const s = Math.max(0, a - pos), e = Math.min(c.length, b + 1 - pos); if (e > s) out.enqueue(c.subarray(s, e)); pos += c.length; } }));
        }
        await body.pipeTo(writable, { preventClose: true });
      }
      await writable.close();
    } catch (e) { try { await writable.abort(e); } catch (x) {} }
  })();
  if (ctx && ctx.waitUntil) ctx.waitUntil(pump);
  return new Response(readable, { status: partial ? 206 : 200, headers: h });
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/media/videos/") && env.ASSETS && (req.method === "GET" || req.method === "HEAD")) return serveVideo(req, env, ctx, url);
    if (url.pathname === "/mail/header.png" || ["/api/subscribe", "/api/confirm", "/api/unsub"].includes(url.pathname)) {
      try { const r = await handleNewsPublic(req, env, url); if (r) return r; }
      catch (e) { return json({ error: e.code === "sender" ? "sender" : "server", detail: String(e && e.message || e) }, 502); }
    }
    if (url.pathname.startsWith("/api/")) {
      try { return await handleApi(req, env, url.pathname, url); }
      catch (e) { return json({ error: "server", detail: String(e && e.message || e) }, 502); }
    }
    return env.ASSETS ? env.ASSETS.fetch(req) : new Response("Not found", { status: 404 });
  },
};
