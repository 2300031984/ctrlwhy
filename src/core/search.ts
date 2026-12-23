// BM25 search over decisions, rules and plain commits, with code-aware tokens: camelCase, snake_case and paths
// split into their parts, so "connectionPool" finds "connection pool" and "src/db/pool.ts".

const STOP = new Set(`a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its
me my no not of on or our she should so that the their them then there these they this to us was we were what when where which who whom why
will with would you your about any some all just more most also than via per use used using make made get got`.split(/\s+/));

export function tokens(text: string): string[] {
  const out: string[] = [];
  const parts = String(text || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/);
  for (const p of parts) {
    if (p.length < 2 || STOP.has(p)) continue;
    out.push(stem(p));
  }
  return out;
}

function stem(w: string): string {
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("es") && /(?:ss|x|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

export interface Doc { id: string; type: "decision" | "rule" | "commit"; fields: Array<[string, number]>; at?: string }
interface Posting { doc: number; tf: number }

export class Index {
  private docs: Doc[] = [];
  private lengths: number[] = [];
  private postings = new Map<string, Posting[]>();
  private avg = 0;

  constructor(docs: Doc[]) {
    let total = 0;
    docs.forEach((d, i) => {
      const counts = new Map<string, number>();
      let len = 0;
      for (const [text, weight] of d.fields) {
        for (const t of tokens(text)) { counts.set(t, (counts.get(t) || 0) + weight); len += weight; }
      }
      this.docs.push(d);
      this.lengths.push(len);
      total += len;
      for (const [t, tf] of counts) {
        let list = this.postings.get(t);
        if (!list) { list = []; this.postings.set(t, list); }
        list.push({ doc: i, tf });
      }
    });
    this.avg = docs.length ? total / docs.length : 1;
  }

  get size(): number { return this.docs.length; }

  search(query: string, limit = 10, filter?: (d: Doc) => boolean): Array<{ doc: Doc; score: number }> {
    const q = [...new Set(tokens(query))];
    if (!q.length) return [];
    const k1 = 1.2, b = 0.75, N = this.docs.length;
    const scores = new Map<number, number>();
    const hits = new Map<number, number>();
    for (const t of q) {
      const list = this.postings.get(t);
      if (!list) continue;
      const idf = Math.log(1 + (N - list.length + 0.5) / (list.length + 0.5));
      for (const { doc, tf } of list) {
        const norm = tf * (k1 + 1) / (tf + k1 * (1 - b + b * this.lengths[doc] / this.avg));
        scores.set(doc, (scores.get(doc) || 0) + idf * norm);
        hits.set(doc, (hits.get(doc) || 0) + 1);
      }
    }
    const now = Date.now();
    const out: Array<{ doc: Doc; score: number }> = [];
    for (const [i, s] of scores) {
      const d = this.docs[i];
      if (filter && !filter(d)) continue;
      // Reward documents that match more of the question, and lean gently towards recent ones.
      const coverage = (hits.get(i) || 0) / q.length;
      const ageYears = d.at ? Math.max(0, (now - new Date(d.at).getTime()) / (365 * 86_400_000)) : 2;
      const typeBoost = d.type === "rule" ? 1.25 : d.type === "decision" ? 1.1 : 1;
      out.push({ doc: d, score: s * (0.6 + 0.4 * coverage) * typeBoost / (1 + 0.08 * ageYears) });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}
