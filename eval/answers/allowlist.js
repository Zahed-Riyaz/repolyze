// Names an answer may use that aren't defined in the repo: language built-ins,
// standard library and well-known packages, and words that look like code but
// aren't (product names). Calibration (Task 8 of the plan) extends these lists.
module.exports = {
  python: [
    // built-ins
    "print", "len", "dict", "list", "str", "int", "float", "bool", "set", "tuple", "bytes", "type", "object", "isinstance", "issubclass",
    "super", "self", "cls", "None", "True", "False", "open", "range", "enumerate", "zip", "map", "filter", "sorted", "reversed", "min", "max",
    "sum", "any", "all", "getattr", "setattr", "hasattr", "callable", "iter", "next", "repr", "hash", "id", "vars", "dir", "property",
    "staticmethod", "classmethod", "Exception", "ValueError", "TypeError", "KeyError", "RuntimeError", "AttributeError", "ImportError",
    "NotImplementedError", "StopIteration", "OSError", "IOError", "kwargs", "args", "__init__", "__call__", "__name__", "__main__",
    "__enter__", "__exit__", "__repr__", "__str__", "__getattr__", "__dict__", "__all__", "__version__", "async", "await", "yield", "lambda",
    // standard library modules
    "os", "sys", "json", "re", "typing", "pathlib", "asyncio", "logging", "datetime", "collections", "functools", "itertools", "subprocess",
    "urllib", "http", "socket", "ssl", "io", "time", "math", "random", "uuid", "hashlib", "base64", "copy", "dataclasses", "enum", "abc",
    "contextlib", "threading", "warnings", "inspect", "unittest", "argparse", "shutil", "tempfile", "glob", "pickle", "csv", "zlib", "gzip",
    "email", "codecs", "string", "struct", "traceback", "weakref", "operator", "decimal", "fractions", "statistics", "textwrap", "types",
    // well-known packages
    "pytest", "django", "flask", "pydantic", "starlette", "urllib3", "numpy", "pandas", "celery", "redis", "boto3", "requests", "httpx",
    "uvicorn", "sqlalchemy", "setuptools", "pip", "rest_framework", "certifi", "idna", "chardet", "charset_normalizer",
  ],
  js: [
    "console", "require", "module", "exports", "JSON", "Promise", "Array", "Object", "String", "Number", "Boolean", "Map", "Set", "WeakMap",
    "fetch", "window", "document", "chrome", "setTimeout", "clearTimeout", "setInterval", "process", "Buffer", "Error", "TypeError", "Math",
    "Date", "RegExp", "Symbol", "URL", "Response", "Request", "Headers", "TextDecoder", "TextEncoder", "AbortController", "localStorage",
    "addEventListener", "querySelector", "querySelectorAll", "getElementById", "innerHTML", "textContent", "async", "await", "this",
    "undefined", "null", "true", "false", "React", "useState", "useEffect", "useMemo", "useCallback", "useRef", "describe", "it", "expect",
    "test", "jest", "vitest", "assert", "node", "npm", "npx", "yarn", "pnpm", "typeof", "instanceof", "toString", "length", "push", "map",
    "filter", "reduce", "forEach", "then", "catch", "finally", "parse", "stringify", "keys", "values", "entries", "includes", "slice", "split",
    "join", "replace", "match", "matchAll", "test", "trim", "startsWith", "endsWith", "fs", "path", "os", "child_process", "util", "events",
  ],
  ts: [
    "interface", "type", "enum", "readonly", "Partial", "Record", "Pick", "Omit", "Required", "ReturnType", "Promise", "unknown", "never",
    "any", "keyof", "zod", "yargs", "ink", "vitest",
  ],
  english: [
    "JavaScript", "TypeScript", "GitHub", "GitLab", "README", "JSON", "API", "APIs", "HTTP", "HTTPS", "URL", "URLs", "PyPI", "OAuth", "macOS",
    "iOS", "YouTube", "FastAPI", "EvalAI", "PostgreSQL", "MySQL", "SQLite", "MongoDB", "WebSocket", "WebSockets", "OpenAPI", "OpenAI",
    "LinkedIn", "PayPal", "DevOps", "CodeQL", "VSCode", "NodeJS", "npm", "e_g", "i_e",
  ],
};
