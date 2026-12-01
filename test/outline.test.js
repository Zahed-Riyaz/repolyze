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
