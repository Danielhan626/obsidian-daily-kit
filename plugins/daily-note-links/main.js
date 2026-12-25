"use strict";

const { Plugin, Notice } = require("obsidian");
const { ViewPlugin, Decoration, EditorView } = require("@codemirror/view");
const { syntaxTree } = require("@codemirror/language");
const { StateEffect, Transaction } = require("@codemirror/state");
const refreshLinks = StateEffect.define();

function escaped(text, at) {
  let count = 0;
  for (let i = at - 1; i >= 0 && text[i] === "\\"; i--) count++;
  return count % 2 === 1;
}

function inlineCodeRanges(line) {
  const runs = [...line.matchAll(/`+/g)].filter(m => !escaped(line, m.index));
  const ranges = [];
  for (let i = 0; i < runs.length; i++) {
    const end = runs.findIndex((m, j) => j > i && m[0].length === runs[i][0].length);
    if (end > i) {
      ranges.push([runs[i].index, runs[end].index + runs[end][0].length]);
      i = end;
    }
  }
  return ranges;
}

function classifyTarget(raw) {
  const target = raw.trim().replace(/\\([\\ ()<>])/g, "$1");
  if (!target || /[\u0000-\u001f]/.test(target)) return null;
  const scheme = target.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
  if (scheme) return /^(https?|mailto|obsidian)$/.test(scheme) ? { target, kind: "external" } : null;
  if (target.startsWith("//")) return { target: "https:" + target, kind: "external" };
  try { return { target: decodeURIComponent(target), kind: "internal" }; }
  catch { return { target, kind: "internal" }; }
}

function markdownDestination(line, start) {
  let end = start, depth = 0;
  for (; end < line.length; end++) {
    if (escaped(line, end)) continue;
    if (line[end] === "(") depth++;
    if (line[end] === ")") {
      if (!depth) break;
      depth--;
    }
  }
  if (end === line.length) return null;
  const content = line.slice(start, end).trim();
  const match = content.startsWith("<") ? content.match(/^<([^>]+)>(?:\s+[\s\S]*)?$/) : content.match(/^((?:\\.|[^\s])+?)(?:\s+[\s\S]*)?$/);
  if (!match) return null;
  const destination = classifyTarget(match[1]);
  return destination && { ...destination, end: end + 1 };
}

function trimBareUrl(value) {
  value = value.replace(/[.,;:!?，。；：！？、…]+$/g, "");
  while (/[)\]}）】]$/.test(value)) {
    const close = value[value.length - 1];
    const open = { ")": "(", "]": "[", "}": "{", "）": "（", "】": "【" }[close];
    if ([...value].filter(c => c === close).length <= [...value].filter(c => c === open).length) break;
    value = value.slice(0, -1).replace(/[.,;:!?，。；：！？、…]+$/g, "");
  }
  return value;
}

function noteLinks(text) {
  const found = [];
  const lines = text.split("\n");
  let offset = 0, fence = null, frontmatter = lines[0]?.trim() === "---";
  for (let number = 0; number < lines.length; number++) {
    const line = lines[number];
    if (frontmatter) {
      if (number > 0 && /^(---|\.\.\.)\s*$/.test(line)) frontmatter = false;
      offset += line.length + 1;
      continue;
    }
    const marker = line.match(/^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/);
    if (marker) {
      if (!fence) fence = { character: marker[1][0], length: marker[1].length };
      else if (marker[1][0] === fence.character && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      offset += line.length + 1;
      continue;
    }
    if (!fence) {
      const literal = inlineCodeRanges(line);
      const occupied = [];
      const available = (start, end) => !literal.some(([a, b]) => start < b && end > a) && !occupied.some(([a, b]) => start < b && end > a);
      for (const match of line.matchAll(/\[\[([^\]\r\n]+)\]\]/g)) {
        const start = match.index;
        occupied.push([start, start + match[0].length]);
        if (escaped(line, start) || (line[start - 1] === "!" && !escaped(line, start - 1))) continue;
        if (match[1].includes("[[") || literal.some(([a, b]) => start >= a && start < b)) continue;
        let separator = -1;
        for (let i = 0; i < match[1].length; i++) {
          if (match[1][i] === "|" && !escaped(match[1], i)) { separator = i; break; }
        }
        const target = (separator < 0 ? match[1] : match[1].slice(0, separator)).trim();
        const label = (separator < 0 ? target : match[1].slice(separator + 1)).trim() || target;
        if (!target) continue;
        found.push({ from: offset + start, to: offset + start + match[0].length, target, label, kind: "internal", notation: "wiki", line: number });
      }
      for (const match of line.matchAll(/\[((?:\\.|[^\]\\])*)\]\(/g)) {
        const start = match.index;
        const destination = markdownDestination(line, start + match[0].length);
        if (!destination) continue;
        const end = destination.end;
        const valid = available(start, end) && !escaped(line, start) && !(line[start - 1] === "!" && !escaped(line, start - 1));
        occupied.push([start, end]);
        if (valid) found.push({ from: offset + start, to: offset + end, target: destination.target, label: match[1] || destination.target, kind: destination.kind, notation: "markdown", line: number });
      }
      for (const match of line.matchAll(/(?:https?:\/\/|mailto:|obsidian:\/\/)[^\s<>"`]+/gi)) {
        const start = match.index;
        const target = trimBareUrl(match[0]);
        const end = start + target.length;
        if (!target || !available(start, end) || escaped(line, start)) continue;
        found.push({ from: offset + start, to: offset + end, target, label: target, kind: "external", notation: "url", line: number });
      }
    }
    offset += line.length + 1;
  }
  return found.sort((a, b) => a.from - b.from);
}

function wikiLinks(text) { return noteLinks(text).filter(link => link.notation === "wiki"); }

function dailyPath(path, folder = "03-每日记录") {
  const root = folder.replace(/^\/+|\/+$/g, "");
  return typeof path === "string" && path.endsWith(".md") &&
    (root ? path.startsWith(root + "/") : /(?:^|\/)\d{4}-\d{2}-\d{2}\.md$/.test(path));
}

function followGesture(start, end) {
  return !!start && end.button === 0 && !end.alt && !end.shift &&
    start.file === end.file && start.text === end.text && !end.selected &&
    Math.hypot(start.x - end.x, start.y - end.y) <= 5;
}

function dedentListBlock(text) {
  const lines = text.split("\n");
  const first = lines.find(line => line.trim());
  if (!first || !/^\s*(?:[-*+](?:\s|$)|\d+[.)](?:\s|$)|\[|<?https?:\/\/)/.test(first) || !noteLinks(text).length) return [];
  const width = prefix => [...prefix].reduce((column, character) => character === "\t" ? column + 4 - column % 4 : column + 1, 0);
  const prefixes = lines.map(line => line.match(/^[\t ]*/)[0]);
  const amount = Math.min(...lines.map((line, index) => line.trim() ? width(prefixes[index]) : Infinity));
  if (!Number.isFinite(amount) || amount < 4) return [];
  let offset = 0;
  const changes = [];
  lines.forEach((line, index) => {
    if (prefixes[index].length) changes.push({ from: offset, to: offset + prefixes[index].length, insert: " ".repeat(Math.max(0, width(prefixes[index]) - amount)) });
    offset += line.length + 1;
  });
  return changes;
}

class DailyNoteLinks extends Plugin {
  onload() {
    this.documents = new WeakSet();
    this.rendered = new Map();
    this.readingLinks = new WeakMap();
    this.gesture = null;
    this.active = true;
    this.normalizing = new WeakSet();
    const owner = this;

    const decorationPlugin = ViewPlugin.fromClass(class {
      constructor(view) { this.decorations = owner.decorations(view); }
      update(update) {
        if (update.docChanged || update.viewportChanged || update.selectionSet ||
            update.transactions.some(t => t.effects.some(effect => effect.is(refreshLinks)))) {
          this.decorations = owner.decorations(update.view);
        }
      }
    }, { decorations: value => value.decorations });
    this.registerEditorExtension([decorationPlugin, EditorView.updateListener.of(update => {
      if (update.docChanged && !update.transactions.some(t => t.isUserEvent("undo") || t.isUserEvent("redo"))) this.queueNormalize(update.view);
    })]);

    this.attachDocuments();
    this.registerEvent(this.app.workspace.on("layout-change", () => this.attachDocuments()));
    this.registerEvent(this.app.workspace.on("file-open", () => this.normalizeOpenEditors()));
    this.app.workspace.onLayoutReady(() => this.normalizeOpenEditors());
    this.registerMarkdownPostProcessor((element, context) => {
      this.renderCodeLinks(element, context);
      this.mapReadingLinks(element, context);
    });
    this.register(() => {
      for (const [code, original] of this.rendered) {
        if (code.isConnected) code.textContent = original;
        code.parentElement?.classList.remove("daily-note-code-links");
      }
      this.rendered.clear();
      this.gesture = null;
      this.active = false;
    });
  }

  folder() {
    return this.app.internalPlugins?.getPluginById?.("daily-notes")?.instance?.options?.folder ?? "03-每日记录";
  }

  markdownViews() {
    return this.app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view);
  }

  normalizeOpenEditors() {
    if (!this.active) return;
    for (const view of this.markdownViews()) {
      if (view.getMode() === "source" && dailyPath(view.file?.path, this.folder()) && view.editor?.cm) this.queueNormalize(view.editor.cm);
    }
  }

  queueNormalize(cm) {
    if (!this.active || this.normalizing.has(cm) || cm.composing) return;
    this.normalizing.add(cm);
    queueMicrotask(() => {
      this.normalizing.delete(cm);
      if (!this.active || cm.destroyed || cm.composing) return;
      const view = this.markdownViews().find(v => v.editor?.cm === cm);
      if (!view || view.getMode() !== "source" || !dailyPath(view.file?.path, this.folder())) return;
      const state = cm.state;
      const changes = [];
      const codeLines = new Set();
      syntaxTree(state).iterate({ enter: node => {
        if (node.name !== "CodeBlock" && !node.name.includes("hmd-indented-code")) return;
        const first = state.doc.lineAt(node.from);
        const last = state.doc.lineAt(Math.max(node.from, node.to - 1));
        for (let number = first.number; number <= last.number; number++) codeLines.add(number);
        return false;
      } });
      const ordered = [...codeLines].sort((a, b) => a - b);
      const groups = [];
      for (const number of ordered) {
        const previous = groups[groups.length - 1];
        let join = !!previous;
        if (previous) for (let gap = previous[1] + 1; gap < number; gap++) if (state.doc.line(gap).text.trim()) join = false;
        if (join) previous[1] = number;
        else groups.push([number, number]);
      }
      for (const [start, end] of groups) {
        const first = state.doc.line(start), last = state.doc.line(end);
        const block = state.doc.sliceString(first.from, last.to);
        for (const change of dedentListBlock(block)) changes.push({ from: first.from + change.from, to: first.from + change.to, insert: change.insert });
      }
      if (cm.state !== state) return;
      if (changes.length) cm.dispatch({ changes, annotations: Transaction.userEvent.of("input") });
      else cm.dispatch({ effects: refreshLinks.of(null) });
    });
  }

  decorations(editorView) {
    const view = this.markdownViews().find(v => v.editor?.cm === editorView);
    if (!view || !dailyPath(view.file?.path, this.folder())) return Decoration.none;
    const text = editorView.state.doc.toString();
    const marks = noteLinks(text)
      .filter(link => editorView.visibleRanges.some(r => link.from < r.to && link.to > r.from))
      .map(link => Decoration.mark({
        class: "daily-note-direct-link daily-note-" + link.kind + "-link",
        attributes: { title: "点一下打开；Command + 点击改文字" }
      }).range(link.from, link.to));
    return Decoration.set(marks, true);
  }

  attachDocuments() {
    const docs = new Set([document, ...this.markdownViews().map(v => v.containerEl.ownerDocument)]);
    for (const doc of docs) {
      if (this.documents.has(doc)) continue;
      this.documents.add(doc);
      this.registerDomEvent(doc, "mousedown", event => this.pointerStart(event), true);
      this.registerDomEvent(doc, "click", event => this.pointerClick(event), true);
      this.registerDomEvent(doc, "compositionend", () => this.normalizeOpenEditors(), true);
    }
  }

  sourceAt(target) {
    const element = target?.nodeType === 1 ? target : target?.parentElement;
    if (!element?.closest(".cm-content")) return null;
    const view = this.markdownViews().find(v => v.contentEl?.contains(element));
    return view?.editor && dailyPath(view.file?.path, this.folder()) ? view : null;
  }

  pointerStart(event) {
    this.gesture = null;
    if (event.button !== 0 || event.altKey || event.shiftKey) return;
    const element = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
    const anchor = element?.closest("a");
    const reading = event.metaKey && this.readingLinks.get(anchor);
    if (reading) {
      const leaf = this.app.workspace.getLeavesOfType("markdown").find(candidate =>
        candidate.view.getMode() === "preview" &&
        candidate.view.file?.path === reading.path && candidate.view.contentEl.contains(anchor));
      if (leaf) {
        this.gesture = { reading, leaf, x: event.clientX, y: event.clientY };
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
    }
    const view = this.sourceAt(element);
    if (!view) return;
    const position = view.editor.posAtCoords(event.clientX, event.clientY);
    if (!position) return;
    const text = view.editor.getValue();
    const offset = view.editor.posToOffset(position);
    const onLink = element?.closest(".daily-note-direct-link");
    const link = noteLinks(text).find(item => offset >= item.from && (offset < item.to || (onLink && offset === item.to)));
    if (!link) return;
    const edit = event.metaKey;
    this.gesture = { file: view.file.path, text, link, x: event.clientX, y: event.clientY, view, edit };
    if (edit) {
      // Intercept before Obsidian's own Command-click navigation.
      event.preventDefault();
      event.stopImmediatePropagation();
      view.editor.setCursor(position);
      view.editor.focus();
    }
  }

  pointerClick(event) {
    const start = this.gesture;
    this.gesture = null;
    if (!start) return;
    if (start.edit || start.reading) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (start.reading && Math.hypot(start.x - event.clientX, start.y - event.clientY) <= 5) {
        this.editReadingLink(start.leaf, start.reading).catch(error => {
          console.error("日记链接直达：无法切到编辑", error);
        });
      }
      return;
    }
    const view = this.sourceAt(event.target);
    if (!view || view !== start.view) return;
    if (!followGesture(start, {
      button: event.button, alt: event.altKey, shift: event.shiftKey,
      file: view.file.path, text: view.editor.getValue(), selected: !!view.editor.getSelection(),
      x: event.clientX, y: event.clientY
    })) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.open(start.link.target, start.file, event.ctrlKey, start.link.kind);
  }

  mapReadingLinks(element, context) {
    if (!dailyPath(context.sourcePath, this.folder())) return;
    const assigned = new Set();
    const sections = new Map();
    for (const anchor of element.querySelectorAll("a.internal-link, a.external-link")) {
      if (this.readingLinks.has(anchor) || anchor.closest(".markdown-embed, .internal-embed")) continue;
      const info = context.getSectionInfo(anchor) ?? context.getSectionInfo(element);
      if (!info) continue;
      const key = info.lineStart + ":" + info.lineEnd;
      if (!sections.has(key)) {
        sections.set(key, noteLinks(info.text).filter(link => link.line >= info.lineStart && link.line <= info.lineEnd));
      }
      const raw = anchor.getAttribute("data-href") || anchor.getAttribute("href");
      let target = raw;
      if (anchor.classList.contains("internal-link")) {
        try { target = decodeURIComponent(raw); } catch {}
      }
      const matches = sections.get(key).filter(link => !assigned.has(link.from) && (link.target === raw || link.target === target));
      const link = matches.find(candidate => candidate.label === anchor.textContent) ?? matches[0];
      if (!link) continue;
      assigned.add(link.from);
      this.readingLinks.set(anchor, { path: context.sourcePath, link, literal: info.text.slice(link.from, link.to) });
    }
  }

  async editReadingLink(leaf, reading) {
    if (leaf.view.file?.path !== reading.path) return;
    const state = leaf.getViewState();
    await leaf.setViewState({ ...state, state: { ...state.state, mode: "source" } });
    if (leaf.view.file?.path !== reading.path) return;
    const editor = leaf.view.editor;
    if (!editor) return;
    const text = editor.getValue();
    const candidates = noteLinks(text).filter(link =>
      link.line === reading.link.line && text.slice(link.from, link.to) === reading.literal);
    const link = candidates.find(candidate => candidate.from === reading.link.from) ?? (candidates.length === 1 ? candidates[0] : null);
    if (!link) return;
    const label = reading.literal.lastIndexOf(link.label);
    const position = editor.offsetToPos(link.from + (label < 0 ? 0 : label + Math.floor(link.label.length / 2)));
    editor.setCursor(position);
    editor.scrollIntoView({ from: position, to: position }, true);
    editor.focus();
  }

  openExternal(target) {
    window.open(target, "_blank", "noopener");
  }

  open(target, source, newLeaf = false, kind = "internal") {
    if (kind === "external") {
      if (classifyTarget(target)?.kind === "external") this.openExternal(target);
      return;
    }
    this.pendingOpen = this.app.workspace.openLinkText(target, source, newLeaf).catch(error => {
      console.error("日记链接直达：打开失败", error);
      new Notice("这条链接暂时没打开，可以检查一下笔记名。");
    });
    return this.pendingOpen;
  }

  renderCodeLinks(element, context) {
    if (!dailyPath(context.sourcePath, this.folder())) return;
    for (const code of element.querySelectorAll("pre > code")) {
      if (this.rendered.has(code)) continue;
      const info = context.getSectionInfo(code);
      if (!info) continue;
      const sourceSection = info.text.split("\n").slice(info.lineStart, info.lineEnd + 1);
      if (sourceSection.some(line => /^\s*(?:>\s*)*(`{3,}|~{3,})/.test(line))) continue;
      const original = code.textContent ?? "";
      const links = noteLinks(original);
      if (!links.length) continue;
      const fragment = code.ownerDocument.createDocumentFragment();
      let cursor = 0;
      for (const link of links) {
        fragment.append(code.ownerDocument.createTextNode(original.slice(cursor, link.from)));
        const anchor = code.ownerDocument.createElement("a");
        anchor.className = (link.kind === "external" ? "external-link" : "internal-link") + " daily-note-direct-link";
        anchor.setAttribute("data-href", link.target);
        anchor.setAttribute("href", link.target);
        anchor.textContent = link.label;
        anchor.addEventListener("click", event => {
          event.preventDefault(); event.stopImmediatePropagation();
          this.open(link.target, context.sourcePath, event.metaKey || event.ctrlKey, link.kind);
        });
        fragment.append(anchor);
        cursor = link.to;
      }
      fragment.append(code.ownerDocument.createTextNode(original.slice(cursor)));
      code.replaceChildren(fragment);
      code.parentElement?.classList.add("daily-note-code-links");
      this.rendered.set(code, original);
      const child = new (require("obsidian").MarkdownRenderChild)(code);
      child.onunload = () => this.rendered.delete(code);
      context.addChild(child);
    }
  }
}

module.exports = DailyNoteLinks;
module.exports.__test = { wikiLinks, noteLinks, classifyTarget, dailyPath, followGesture, dedentListBlock };
