// Reading a public GitHub repository from the browser: GitHub's API and raw files, and jsDelivr's copy of them when GitHub
// asks to slow down. There is no server of ours in between.

export class Problem extends Error { constructor(public readonly kind: "link" | "line" | "missing" | "limit" | "network", message: string) { super(message); } }

const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");

export function github(owner: string, repo: string, token?: string) {
  const fetched = async (url: string, headers: Record<string, string>) => {
    for (let tries = 0; ; tries++) {
      try { return await fetch(url, { headers }); } catch {
        if (tries >= 2) throw new Problem("network", "Couldn't reach GitHub. Check your connection and try again.");
        await new Promise((done) => setTimeout(done, 600 * (tries + 1)));
      }
    }
  };
  /** `last` is told how many pages there are, when GitHub says so. */
  const api = async <T>(path: string, text = false, last?: (pages: number) => void): Promise<T | null> => {
    const r = await fetched(`https://api.github.com/repos/${enc(owner)}/${enc(repo)}${path}`, { accept: text ? "application/vnd.github.raw+json" : "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) });
    if (r.status === 429 || (r.status === 403 && r.headers.get("x-ratelimit-remaining") === "0")) {
      const at = Number(r.headers.get("x-ratelimit-reset") || 0) * 1000;
      const mins = Math.max(1, Math.ceil(((at || Date.now() + 3_600_000) - Date.now()) / 60_000));
      throw new Problem("limit", `GitHub lets each visitor ask it 60 things an hour, and that's used up. It opens again in ${mins} minute${mins === 1 ? "" : "s"}.`);
    }
    const end = last && r.headers.get("link")?.match(/[?&]page=(\d+)[^>]*>;\s*rel="last"/);
    if (end) last(Number(end[1]));
    return r.ok ? ((text ? await r.text() : await r.json()) as T) : null;
  };
  // GitHub turns away raw files of a few very large repositories (Linux is one). jsDelivr keeps a public copy of them.
  let mirror = false;
  const raw = async (path: string, ref: string, tries = 0): Promise<string | null> => {
    const fixed = /^[0-9a-f]{40}$/.test(ref);
    const r = await fetched(mirror && fixed ? `https://cdn.jsdelivr.net/gh/${enc(owner)}/${enc(repo)}@${ref}/${enc(path)}` : `https://raw.githubusercontent.com/${enc(owner)}/${enc(repo)}/${enc(ref)}/${enc(path)}`, {});
    if (r.status !== 429) return r.ok ? r.text() : null;
    if (tries >= 3) throw new Problem("limit", "GitHub is asking to slow down. Wait a minute and try again.");
    if (!fixed) {
      const whole = await api<string>(`/contents/${enc(path)}?ref=${encodeURIComponent(ref)}`, true);
      if (whole !== null) return whole;
    }
    if (mirror || !fixed) await new Promise((done) => setTimeout(done, 1200 * 2 ** tries + Math.random() * 500));
    mirror = true;
    return raw(path, ref, tries + 1);
  };
  return { api, raw };
}
