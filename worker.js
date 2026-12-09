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

async function handleApi(req, env, path) {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  if (!(await signedIn(req))) return json({ error: "login" }, 401);
  if (!env.GITHUB_TOKEN) return json({ error: "token" }, 500);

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
    const { site, files = [] } = await req.json();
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
    return json({ ok: true, commit: c.sha });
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
    if (url.pathname.startsWith("/api/")) {
      try { return await handleApi(req, env, url.pathname); }
      catch (e) { return json({ error: "server", detail: String(e && e.message || e) }, 502); }
    }
    return env.ASSETS ? env.ASSETS.fetch(req) : new Response("Not found", { status: 404 });
  },
};
