// Parse batches from stdin. Never execute code from either tree.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const { parse } = createRequire(new URL("../web/package.json", import.meta.url))("@babel/parser");
const normalize = new Set(["num", "string", "jsxText", "template", "regexp", "bigint"]);
for (const [file, source] of JSON.parse(readFileSync(0, "utf8"))) {
  let ast;
  try {
    ast = parse(source, { sourceType: "unambiguous", tokens: true, plugins: ["jsx", "typescript"] });
  } catch (error) {
    console.error(file + ":" + error.loc?.line, "语法解析失败", error.reasonCode);
    process.exit(1);
  }
  const lines = new Map();
  const literals = [], numbers = [];
  for (const token of ast.tokens) {
    const type = token.type.label;
    if (!type || type === "eof" || (type === "jsxText" && !token.value.trim())) continue;
    const line = token.loc.start.line;
    if (!lines.has(line)) lines.set(line, []);
    lines.get(line).push(normalize.has(type) ? "$" + type : source.slice(token.start, token.end));
    if (type === "string" || type === "template") literals.push([line, token.value ?? ""]);
    if (type === "num") numbers.push([line, token.value]);
  }
  // Babel offsets are UTF-16. Mask comments here to retain the original line numbers.
  const parts = [];
  let start = 0;
  for (const comment of ast.comments) {
    parts.push(source.slice(start, comment.start), source.slice(comment.start, comment.end).replace(/[^\r\n]/g, " "));
    start = comment.end;
  }
  parts.push(source.slice(start));
  console.log(JSON.stringify({ file, lines: [...lines], literals, numbers, code: parts.join("") }));
}
