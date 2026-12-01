// outline.js: a file's classes, functions and methods with their kinds, parents and line ranges
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPanel } = require("./helpers/panel");

const { fn } = loadPanel();
const plain = (x) => JSON.parse(JSON.stringify(x));
const byName = (o, name) => o.entries.find(e => e.name === name);

// ── Python ───────────────────────────────────────────────────────────────────
const PY = `"""Sessions: keep settings across requests."""
import os
from x import (
    a,
    b,
)


class Color(Enum):
    RED = 1


class Store(Protocol):
    def get(self): ...


@dataclass
class Session:
    """A session."""

    def __init__(self):
        self.a = 1

    @property
    def size(self):
        return 2

    async def fetch(self, url):
        def helper():
            return url
        return helper()


def main():
    return Session()
`;

test("python: kinds, parents and ranges", () => {
  const o = plain(fn.outline(PY, "pkg/sessions.py"));
  assert.equal(o.lang, "python");
  assert.equal(o.headEnd, 6);
  const kinds = Object.fromEntries(o.entries.map(e => [e.name, e.kind]));
  assert.deepEqual(kinds, { Color: "enum", Store: "interface", get: "method", Session: "class", __init__: "constructor", size: "method", fetch: "method", main: "function" });
  assert.equal(byName(o, "helper"), undefined, "nested functions aren't entries");
  assert.equal(byName(o, "size").parent, "Session");
  assert.equal(byName(o, "get").parent, "Store");
  assert.equal(byName(o, "main").parent, null);
  assert.deepEqual([byName(o, "Session").start, byName(o, "Session").line, byName(o, "Session").end], [17, 18, 31]);
  assert.deepEqual([byName(o, "size").start, byName(o, "size").line, byName(o, "size").end], [24, 25, 26]);
  assert.deepEqual([byName(o, "fetch").start, byName(o, "fetch").end], [28, 31]);
  assert.deepEqual([byName(o, "main").start, byName(o, "main").end], [34, 35]);
  assert.equal(byName(o, "Session").doc, "A session.");
  assert.equal(byName(o, "fetch").sig, "async def fetch(self, url):");
  assert.deepEqual(o.entries.map(e => e.start), [...o.entries.map(e => e.start)].sort((a, b) => a - b), "sorted by start");
});

test("python: a docstring with odd indentation doesn't end the function", () => {
  const src = `def f():
    """First line.
Second line at column 0.
    """
    x = 1
    return x


def g():
    pass
`;
  const o = plain(fn.outline(src, "m.py"));
  assert.deepEqual([byName(o, "f").end, byName(o, "f").doc], [6, "First line."]);
  assert.deepEqual([byName(o, "g").start, byName(o, "g").end], [9, 10]);
});

test("python: a multi-line signature", () => {
  const o = plain(fn.outline("def f(\n    a,\n    b,\n):\n    return a\n", "m.py"));
  assert.equal(o.entries.length, 1);
  assert.deepEqual([o.entries[0].start, o.entries[0].end, o.entries[0].sig], [1, 5, "def f("]);
});

test("python: no docstring, header comment or imports → headEnd 0", () => {
  assert.equal(fn.outline("x = 1\ndef f():\n    return x\n", "m.py").headEnd, 0);
  assert.equal(fn.outline("# Tools for f.\nimport os\n\ndef f():\n    pass\n", "m.py").headEnd, 2);
});

test("python: an unterminated triple quote → null", () => {
  assert.equal(fn.outline('def f():\n    """never closed\n    return 1\n', "m.py"), null);
});

test("an unknown language → null", () => {
  assert.equal(fn.outline("func main() {}\n", "main.go"), null);
  assert.equal(fn.outline("def x\nend\n", "x.rb"), null);
});

// ── JS / TS ──────────────────────────────────────────────────────────────────
const TS = `export default class A extends B {
  constructor() {
    super();
  }
  static async load() {
    return 1;
  }
  get size() {
    return 2;
  }
  #priv() {
    return 3;
  }
  handle = (e) => {
    return e;
  };
}

function top() {
  const inner = () => {
    return 1;
  };
  function nested() {}
  return inner();
}

export const go = async (x) => {
  return x;
};

const old = function () {
  return 0;
};

interface I {
  a: string;
}

enum E {
  X,
}

type T = { a: string };

type U = A | B;

namespace N {
  function inner2() {}
}
`;

test("js: kinds and parents", () => {
  const o = plain(fn.outline(TS, "src/a.ts"));
  assert.equal(o.lang, "js");
  assert.deepEqual(o.entries.map(e => [e.name, e.kind, e.parent]), [
    ["A", "class", null], ["constructor", "constructor", "A"], ["load", "method", "A"], ["size", "method", "A"], ["#priv", "method", "A"], ["handle", "method", "A"],
    ["top", "function", null], ["go", "function", null], ["old", "function", null],
    ["I", "interface", null], ["E", "enum", null], ["T", "type", null], ["U", "type", null], ["N", "module", null], ["inner2", "function", "N"],
  ]);
  const at = (n) => [byName(o, n).start, byName(o, n).end];
  assert.deepEqual(at("A"), [1, 17]);
  assert.deepEqual(at("handle"), [14, 16]);
  assert.deepEqual(at("top"), [19, 25]);
  assert.deepEqual(at("go"), [27, 29]);
  assert.deepEqual(at("T"), [43, 43]);
  assert.deepEqual(at("U"), [45, 45]);
  assert.deepEqual(at("inner2"), [48, 48]);
  assert.equal(byName(o, "load").sig, "static async load() {");
});

test("js: braces inside strings, templates, comments and regexes don't count", () => {
  const src = [
    "function f(x) {",
    '  const a = "}";',
    "  const b = '{';",
    "  const c = `${ {a: 1}.a } }`;",
    "  // }",
    "  /* { */",
    "  const r = /\\}+/g;",
    "  return /[{]/.test(x);",
    "}",
    "function g() {",
    "}",
  ].join("\n");
  const o = plain(fn.outline(src, "f.js"));
  assert.deepEqual(o.entries.map(e => [e.name, e.start, e.end]), [["f", 1, 9], ["g", 10, 11]]);
});

test("js: a division isn't a regex", () => {
  const o = plain(fn.outline("const r = a / b;\nfunction f() { return x / 2 / y; }\nfunction g() {\n}\n", "f.js"));
  assert.deepEqual(o.entries.map(e => [e.name, e.start, e.end]), [["f", 2, 2], ["g", 3, 4]]);
});

test("tsx: JSX with an apostrophe in its text", () => {
  const o = plain(fn.outline("export function Card() {\n  return (<p>Don't {name}</p>);\n}\nfunction Next() {\n}\n", "Card.tsx"));
  assert.deepEqual(o.entries.map(e => [e.name, e.start, e.end]), [["Card", 1, 3], ["Next", 4, 5]]);
});

test("js: decorators and the doc comment above", () => {
  const o = plain(fn.outline("import x from 'x';\n\n/** Opens it. */\n@Injectable()\nclass S {\n}\n", "s.ts"));
  assert.deepEqual([o.entries[0].name, o.entries[0].start, o.entries[0].line, o.entries[0].doc], ["S", 4, 5, "Opens it."]);
});

test("js: headEnd covers the header comment, 'use strict', imports and requires", () => {
  const src = "#!/usr/bin/env node\n// Tool header.\n'use strict';\nimport {\n  a,\n} from \"a\";\nconst b = require(\"b\");\n\nfunction f() {}\n";
  assert.equal(fn.outline(src, "t.js").headEnd, 7);
  assert.equal(fn.outline("const x = 1;\nfunction f() {}\n", "t.js").headEnd, 0);
});

test("js: unbalanced braces → null", () => {
  assert.equal(fn.outline("function f() {\n  if (x) {\n}\n", "f.js"), null);
  assert.equal(fn.outline("function f() {\n}\n}\n", "f.js"), null);
});

test("js: a regex right after an arrow is a regex", () => {
  const o = plain(fn.outline("function f(xs) {\n  return xs.every(l =>\n    /^a/.test(l)) && xs.some(l => /}/.test(l));\n}\nfunction g() {\n}\n", "f.js"));
  assert.deepEqual(o.entries.map(e => [e.name, e.start, e.end]), [["f", 1, 4], ["g", 5, 6]]);
});

test("ts: a class header with multi-line generics keeps its body and methods", () => {
  const src = "export class Tool extends Base<\n  Params,\n  Result\n> {\n  static readonly Name = 'x';\n\n  async execute(o: { a: string }): Promise<Result> {\n    return run(o);\n  }\n}\n";
  const o = plain(fn.outline(src, "tool.ts"));
  assert.deepEqual(o.entries.map(e => [e.name, e.kind, e.parent, e.start, e.end]), [["Tool", "class", null, 1, 10], ["execute", "method", "Tool", 7, 9]]);
});

// ── The outline as text ──────────────────────────────────────────────────────
const ENTRIES = [
  { name: "Session", kind: "class", parent: null, start: 40, end: 412, line: 40, sig: "class Session(SessionRedirectMixin):", doc: "A Requests session" },
  { name: "__init__", kind: "constructor", parent: "Session", start: 52, end: 60, line: 52, sig: "def __init__(self):", doc: null },
  { name: "request", kind: "method", parent: "Session", start: 498, end: 591, line: 498, sig: "def request(self, method, url, params=None, data=None):", doc: "Constructs a Request" },
  { name: "session", kind: "function", parent: null, start: 700, end: 720, line: 700, sig: "def session():", doc: "Returns a Session" },
];

test("formatOutline lists entries with methods under their parent", () => {
  assert.deepEqual(plain(fn.formatOutline(ENTRIES, 10000)), { trimmed: false, text: [
    "L 40-412   class Session — A Requests session",
    "  L 52-60    constructor __init__(self)",
    "  L 498-591  method request(self, method, url, …) — Constructs a Request",
    "L 700-720  function session() — Returns a Session",
  ].join("\n") });
  assert.equal(fn.formatOutline([{ name: "f", kind: "function", parent: null, start: 1, end: 9, line: 1, sig: "def f(", doc: null }], 1000).text, "L 1-9      function f(…)");
});

test("formatOutline keeps top-level entries and method names when over its limit, then cuts lines", () => {
  const full = fn.formatOutline(ENTRIES, 10000).text;
  const t = plain(fn.formatOutline(ENTRIES, full.length - 1));
  assert.equal(t.trimmed, true);
  assert.equal(t.text, [
    "L 40-412   class Session — A Requests session",
    "  methods: __init__, request",
    "L 700-720  function session() — Returns a Session",
  ].join("\n"));
  const cut = plain(fn.formatOutline(ENTRIES, 80));
  assert.equal(cut.trimmed, true);
  assert.ok(cut.text.length <= 80, cut.text);
  assert.equal(cut.text, "L 40-412   class Session — A Requests session\n  methods: __init__, request");
});

test("js: the doc is the first line of a // comment block above", () => {
  const o = plain(fn.outline("// The 0–100 health score.\n// Replies matter most.\nfunction scoreHealth() {\n}\n", "h.js"));
  assert.equal(o.entries[0].doc, "The 0–100 health score.");
});
