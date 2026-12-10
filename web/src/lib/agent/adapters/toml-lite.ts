/**
 * Minimal TOML reader for `~/.codex/config.toml`: tables, arrays of tables,
 * dotted/quoted keys, strings (basic, literal, multi-line), booleans,
 * numbers, arrays and inline tables. Dates and other scalars are kept as raw
 * strings. Throws on malformed input. Only used to read one provider entry.
 */
export type TomlValue = string | number | boolean | TomlValue[] | TomlTable;
export interface TomlTable {
  [key: string]: TomlValue;
}

export function parseTomlLite(text: string): TomlTable {
  let i = 0;
  const root: TomlTable = {};
  let current: TomlTable = root;

  const fail = (what: string): never => {
    throw new Error(`TOML: ${what} at offset ${i}`);
  };
  const skipWs = () => {
    while (i < text.length && (text[i] === " " || text[i] === "\t")) i++;
  };
  const skipComment = () => {
    if (text[i] === "#") while (i < text.length && text[i] !== "\n") i++;
  };
  /** Skips whitespace, newlines and comments. */
  const skipAll = () => {
    for (;;) {
      skipWs();
      if (text[i] === "#") skipComment();
      else if (text[i] === "\n" || text[i] === "\r") i++;
      else return;
    }
  };
  const endOfLine = () => {
    skipWs();
    skipComment();
    if (i < text.length && text[i] !== "\n" && text[i] !== "\r") fail("expected end of line");
  };

  const ESC: Record<string, string> = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };
  const basicString = (multi: boolean): string => {
    let out = "";
    if (multi && text[i] === "\n") i++;
    else if (multi && text.startsWith("\r\n", i)) i += 2;
    for (;;) {
      if (i >= text.length) fail("unterminated string");
      if (multi ? text.startsWith('"""', i) : text[i] === '"') {
        i += multi ? 3 : 1;
        return out;
      }
      const c = text[i];
      if (!multi && c === "\n") fail("newline in string");
      if (c === "\\") {
        const n = text[i + 1];
        if (n === "u" || n === "U") {
          const len = n === "u" ? 4 : 8;
          out += String.fromCodePoint(parseInt(text.slice(i + 2, i + 2 + len), 16));
          i += 2 + len;
        } else if (multi && (n === "\n" || n === "\r" || n === " " || n === "\t")) {
          i++;
          while (i < text.length && /\s/.test(text[i])) i++;
        } else {
          if (!(n in ESC)) fail("bad escape");
          out += ESC[n];
          i += 2;
        }
        continue;
      }
      out += c;
      i++;
    }
  };
  const literalString = (multi: boolean): string => {
    if (multi && text[i] === "\n") i++;
    else if (multi && text.startsWith("\r\n", i)) i += 2;
    const close = multi ? "'''" : "'";
    const end = text.indexOf(close, i);
    if (end < 0) fail("unterminated string");
    const s = text.slice(i, end);
    if (!multi && s.includes("\n")) fail("newline in string");
    i = end + close.length;
    return s;
  };

  const key = (): string => {
    if (text[i] === '"') {
      i++;
      return basicString(false);
    }
    if (text[i] === "'") {
      i++;
      return literalString(false);
    }
    const m = /^[A-Za-z0-9_-]+/.exec(text.slice(i, i + 256));
    if (!m) fail("expected key");
    i += m![0].length;
    return m![0];
  };
  const keyPath = (): string[] => {
    const parts: string[] = [];
    for (;;) {
      skipWs();
      parts.push(key());
      skipWs();
      if (text[i] !== ".") return parts;
      i++;
    }
  };

  const descend = (table: TomlTable, k: string): TomlTable => {
    let next = table[k];
    if (Array.isArray(next)) next = next[next.length - 1];
    if (next === undefined) {
      next = {};
      table[k] = next;
    }
    if (typeof next !== "object" || Array.isArray(next)) fail(`key ${k} is not a table`);
    return next as TomlTable;
  };
  const assign = (table: TomlTable, path: string[], value: TomlValue) => {
    let t = table;
    for (const k of path.slice(0, -1)) t = descend(t, k);
    t[path[path.length - 1]] = value;
  };

  const value = (): TomlValue => {
    if (text.startsWith('"""', i)) {
      i += 3;
      return basicString(true);
    }
    if (text[i] === '"') {
      i++;
      return basicString(false);
    }
    if (text.startsWith("'''", i)) {
      i += 3;
      return literalString(true);
    }
    if (text[i] === "'") {
      i++;
      return literalString(false);
    }
    if (text[i] === "[") {
      i++;
      const arr: TomlValue[] = [];
      for (;;) {
        skipAll();
        if (text[i] === "]") {
          i++;
          return arr;
        }
        arr.push(value());
        skipAll();
        if (text[i] === ",") i++;
        else if (text[i] !== "]") fail("expected , or ]");
      }
    }
    if (text[i] === "{") {
      i++;
      const tbl: TomlTable = {};
      skipWs();
      if (text[i] === "}") {
        i++;
        return tbl;
      }
      for (;;) {
        const p = keyPath();
        skipWs();
        if (text[i] !== "=") fail("expected =");
        i++;
        skipWs();
        assign(tbl, p, value());
        skipWs();
        if (text[i] === ",") {
          i++;
          skipWs();
        } else if (text[i] === "}") {
          i++;
          return tbl;
        } else fail("expected , or }");
      }
    }
    const m = /^[^\s,\]}#]+/.exec(text.slice(i, i + 256));
    if (!m) fail("expected value");
    const raw = m![0];
    i += raw.length;
    if (raw === "true") return true;
    if (raw === "false") return false;
    const n = Number(raw.replace(/_/g, ""));
    return Number.isNaN(n) ? raw : n;
  };

  for (;;) {
    skipAll();
    if (i >= text.length) return root;
    if (text[i] === "[") {
      const isArray = text[i + 1] === "[";
      i += isArray ? 2 : 1;
      const p = keyPath();
      if (text[i] !== "]" || (isArray && text[i + 1] !== "]")) fail("expected ]");
      i += isArray ? 2 : 1;
      let t = root;
      for (const k of p.slice(0, -1)) t = descend(t, k);
      const last = p[p.length - 1];
      if (isArray) {
        const existing = t[last];
        const arr = Array.isArray(existing) ? existing : [];
        const tbl: TomlTable = {};
        arr.push(tbl);
        t[last] = arr;
        current = tbl;
      } else {
        current = descend(t, last);
      }
      endOfLine();
      continue;
    }
    const p = keyPath();
    if (text[i] !== "=") fail("expected =");
    i++;
    skipWs();
    assign(current, p, value());
    endOfLine();
  }
}
