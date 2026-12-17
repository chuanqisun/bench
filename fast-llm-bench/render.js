#!/usr/bin/env node
"use strict";

/**
 * Minimalist Markdown -> semantic black-on-white HTML renderer.
 * Reads result.md (or argv[2]) and writes result.html (or argv[3]).
 * Zero dependencies; runs directly with `node render.js`.
 */

const fs = require("node:fs");
const path = require("node:path");

const INPUT_PATH = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, "result.md");
const OUTPUT_PATH = process.argv[3] ? path.resolve(process.argv[3]) : path.join(__dirname, "result.html");

function escapeHtml(str) {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function renderInline(raw) {
  // Extract inline code spans first so their contents stay verbatim.
  const codeSpans = [];
  let text = raw.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeSpans.length;
    codeSpans.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  text = escapeHtml(text);

  // Markdown backslash escapes (e.g. \$ -> $)
  text = text.replace(/\\([\\`*_{}[\]()#+\-.!$~|])/g, "$1");

  // Links: [label](url)
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    const safeHref = href.replace(/"/g, "&quot;");
    return `<a href="${safeHref}">${label}</a>`;
  });

  // Bold (**text**) and italic (*text*)
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>");

  // Restore inline code spans
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeSpans[Number(i)]);
  return text;
}

function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  const cells = [];
  let cur = "";
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "`") {
      inCode = !inCode;
      cur += ch;
    } else if (ch === "\\" && i + 1 < s.length && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (ch === "|" && !inCode) {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparator(line) {
  if (!line || !line.includes("|")) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseAlignments(sepLine) {
  return splitTableRow(sepLine).map((c) => {
    const left = c.startsWith(":");
    const right = c.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    return "left";
  });
}

function parseBlocks(lines) {
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (/^\s*$/.test(line)) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^```(\w*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1];
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing fence
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : "";
      out.push(`<pre><code${cls}>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    // ATX Heading
    const headMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headMatch) {
      const level = headMatch[1].length;
      const rawHeading = headMatch[2].trim();
      const html = renderInline(rawHeading);
      const id = slugify(rawHeading);
      out.push(`<h${level} id="${id}">${html}</h${level}>`);
      i++;
      continue;
    }

    // Blockquote (supports nested headings, paragraphs, code blocks, lists)
    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>\n${parseBlocks(quoteLines)}\n</blockquote>`);
      continue;
    }

    // GFM Table
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const aligns = parseAlignments(lines[i + 1]);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].includes("|") && !/^\s*$/.test(lines[i])) {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      const ths = headers
        .map((h, idx) => {
          const al = aligns[idx] || "left";
          return `<th class="align-${al}">${renderInline(h)}</th>`;
        })
        .join("");
      const trs = bodyRows
        .map((row) => {
          const tds = headers
            .map((_, idx) => {
              const al = aligns[idx] || "left";
              return `<td class="align-${al}">${renderInline(row[idx] ?? "")}</td>`;
            })
            .join("");
          return `        <tr>${tds}</tr>`;
        })
        .join("\n");
      out.push(`<div class="table-wrap">\n  <table>\n    <thead>\n      <tr>${ths}</tr>\n    </thead>\n    <tbody>\n${trs}\n    </tbody>\n  </table>\n</div>`);
      continue;
    }

    // Ordered or Unordered list (supports 1-level nested sublists)
    const listMatch = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    if (listMatch) {
      const baseIndent = listMatch[1].length;
      const isOrdered = /^\d+\.$/.test(listMatch[2]);
      const tag = isOrdered ? "ol" : "ul";
      const items = [];

      while (i < lines.length) {
        const cur = lines[i];
        if (/^\s*$/.test(cur)) {
          // Look ahead: continue list if next non-blank line is another item at same indent
          let j = i + 1;
          while (j < lines.length && /^\s*$/.test(lines[j])) j++;
          if (j < lines.length) {
            const nextM = lines[j].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
            const nextIsOrdered = nextM && /^\d+\.$/.test(nextM[2]);
            if (nextM && nextM[1].length === baseIndent && nextIsOrdered === isOrdered) {
              i = j;
              continue;
            }
          }
          break;
        }

        const itemM = cur.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
        if (!itemM || itemM[1].length !== baseIndent || /^\d+\.$/.test(itemM[2]) !== isOrdered) {
          break;
        }

        const firstLine = itemM[3];
        i++;
        const subLines = [];
        while (i < lines.length) {
          const nxt = lines[i];
          if (/^\s*$/.test(nxt)) break;
          const nxtItem = nxt.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
          if (nxtItem && nxtItem[1].length <= baseIndent) break;
          if (/^\s+/.test(nxt)) {
            subLines.push(nxt.replace(new RegExp(`^\\s{1,${baseIndent + 3}}`), ""));
            i++;
          } else {
            break;
          }
        }

        if (subLines.length > 0) {
          items.push(`  <li>\n    <p>${renderInline(firstLine)}</p>\n    ${parseBlocks(subLines)}\n  </li>`);
        } else {
          items.push(`  <li>${renderInline(firstLine)}</li>`);
        }
      }

      out.push(`<${tag}>\n${items.join("\n")}\n</${tag}>`);
      continue;
    }

    // Paragraph (collect contiguous plain lines; preserve markdown hard breaks `  \n`)
    const paraLines = [];
    while (
      i < lines.length &&
      !/^\s*$/.test(lines[i]) &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^```/.test(lines[i]) &&
      !/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^(\s*)([-*+]|\d+\.)\s+/.test(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    const paraHtml = paraLines
      .map((l, idx) => {
        const hasHardBreak = / {2,}$/.test(l) && idx < paraLines.length - 1;
        return renderInline(l.trim()) + (hasHardBreak ? "<br>" : "");
      })
      .join("\n");
    out.push(`<p>${paraHtml}</p>`);
  }

  return out.join("\n\n");
}

function buildHtml(title, bodyHtml) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    :root {
      --fg: #000000;
      --fg-muted: #444444;
      --bg: #ffffff;
      --border: #d8d8d8;
      --border-strong: #000000;
      --surface: #f7f7f7;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    html {
      background: var(--bg);
      color: var(--fg);
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 15px;
      line-height: 1.6;
      -webkit-font-smoothing: antialiased;
    }

    body {
      margin: 0;
      padding: 40px 24px 72px;
      background: var(--bg);
      color: var(--fg);
    }

    main {
      max-width: 1040px;
      margin: 0 auto;
    }

    h1, h2, h3, h4 {
      color: var(--fg);
      font-weight: 600;
      letter-spacing: -0.015em;
      line-height: 1.25;
      margin-top: 2.2em;
      margin-bottom: 0.75em;
    }

    h1 {
      font-size: 1.85rem;
      margin-top: 0;
      padding-bottom: 0.45em;
      border-bottom: 2px solid var(--border-strong);
    }

    h2 {
      font-size: 1.25rem;
      padding-bottom: 0.3em;
      border-bottom: 1px solid var(--border);
    }

    h3 {
      font-size: 1.05rem;
      margin-top: 1.6em;
    }

    p {
      margin: 0 0 1em;
    }

    a {
      color: var(--fg);
      text-decoration: underline;
      text-underline-offset: 2px;
    }

    a:hover {
      text-decoration-thickness: 2px;
    }

    hr {
      border: 0;
      border-top: 1px solid var(--border);
      margin: 2rem 0;
    }

    code, pre {
      font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace;
    }

    code {
      font-size: 0.88em;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 2px;
      padding: 0.08em 0.32em;
    }

    pre {
      background: var(--surface);
      border: 1px solid var(--border);
      padding: 14px 16px;
      overflow-x: auto;
      line-height: 1.45;
      font-size: 0.86rem;
      margin: 0.75em 0 1.25em;
    }

    pre code {
      background: transparent;
      border: 0;
      padding: 0;
      font-size: inherit;
    }

    blockquote {
      margin: 1.25em 0;
      padding: 0.25em 0 0.25em 1.1em;
      border-left: 2px solid var(--border-strong);
    }

    blockquote > p:last-child,
    blockquote > pre:last-child {
      margin-bottom: 0.25em;
    }

    ul, ol {
      margin: 0 0 1em;
      padding-left: 1.5em;
    }

    li {
      margin: 0.35em 0;
    }

    li > p {
      margin-bottom: 0.35em;
    }

    .table-wrap {
      overflow-x: auto;
      margin: 1em 0 1.5em;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.9rem;
      font-variant-numeric: tabular-nums;
    }

    thead th {
      font-weight: 600;
      border-top: 1.5px solid var(--border-strong);
      border-bottom: 1.5px solid var(--border-strong);
      padding: 8px 10px;
      white-space: nowrap;
      background: var(--bg);
    }

    tbody td {
      border-bottom: 1px solid var(--border);
      padding: 7px 10px;
      vertical-align: top;
    }

    tbody tr:last-child td {
      border-bottom: 1.5px solid var(--border-strong);
    }

    tbody tr:hover {
      background: var(--surface);
    }

    .align-left { text-align: left; }
    .align-center { text-align: center; }
    .align-right { text-align: right; }

    em {
      color: var(--fg-muted);
    }

    @media print {
      body { padding: 0; font-size: 11pt; }
      main { max-width: none; }
      a { text-decoration: none; }
      table, pre, blockquote { page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  <main>
${bodyHtml}
  </main>
</body>
</html>
`;
}

function main() {
  const md = fs.readFileSync(INPUT_PATH, "utf8");
  const lines = md.split(/\r?\n/);
  const h1 = lines.find((l) => /^#\s+/.test(l));
  const title = h1 ? h1.replace(/^#\s+/, "").trim() : path.basename(INPUT_PATH);
  const bodyHtml = parseBlocks(lines);
  const html = buildHtml(title, bodyHtml);
  fs.writeFileSync(OUTPUT_PATH, html, "utf8");
  console.log(`Rendered ${INPUT_PATH} -> ${OUTPUT_PATH} (${html.length} bytes)`);
}

main();
