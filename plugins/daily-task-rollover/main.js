"use strict";
const { Plugin, Notice, editorInfoField } = require("obsidian");
const { MARKER, collectPending, insertCarry } = (() => {
"use strict";
const MARKER = "<!-- daily-task-rollover:3 -->";
const TODAY = new Set(["今日推进", "今天做了什么"]);
const TOMORROW = new Set(["明天新增", "明日新增", "明天还想继续什么", "明天还想继续做什么", "还想继续做什么"]);
const TASK_SECTIONS = new Set([...TODAY, ...TOMORROW]);
const DONE_SUFFIX = /(?:\s*[✅☑✔✓]\uFE0F?)+\s*$/u;

function outline(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let fence = null, properties = lines[0]?.trim() === "---";
  return lines.map((text, index) => {
    if (properties) {
      if (index && /^(---|\.\.\.)\s*$/.test(text)) properties = false;
      return { text, literal: true };
    }
    const marker = text.match(/^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/);
    if (marker) {
      if (!fence) fence = { char: marker[1][0], length: marker[1].length };
      else if (marker[1][0] === fence.char && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      return { text, literal: true };
    }
    if (fence) return { text, literal: true };
    const heading = text.match(/^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/);
    return { text, heading: heading && { level: heading[1].length, title: heading[2] } };
  });
}

function ranges(lines, titles) {
  const result = [];
  for (let i = 0; i < lines.length; i++) {
    const heading = lines[i].heading;
    if (heading?.level !== 2 || !titles.has(heading.title)) continue;
    let end = i + 1;
    while (end < lines.length && !(lines[end].heading?.level <= heading.level)) end++;
    result.push({ start: i, end, title: heading.title });
  }
  return result;
}

const width = text => [...text].reduce((n, c) => c === "\t" ? n + 4 - n % 4 : n + 1, 0);
const task = text => text.match(/^(\s*)[-*+]\s+\[([^\]])\]\s*(.*)$/);
const key = text => text.replace(/\s+/g, " ").trim().toLowerCase();
const node = (kind, title, id) => ({ kind, title, id, children: [], index: new Map(), extras: [] });
function child(parent, kind, title, level = 0) {
  const part = kind + level + ":" + key(title), id = parent.id + "/" + part;
  if (!parent.index.has(part)) {
    const created = node(kind, title, id);
    created.level = level;
    parent.index.set(part, created);
    parent.children.push(created);
  }
  return parent.index.get(part);
}

// Rebuild only the destination. Former project-first notes stored the owner
// in the top task's text. Its entire subtree travels with that owner.
function personRoute(groups, title) {
  const first = groups[0];
  const hasOwner = first?.level === 3;
  const project = hasOwner && first.title.startsWith("项目 · ") ? first.title.slice("项目 · ".length) : "";
  const collaboration = /^【协作 ([^】]+)】\s+(.+)$/.exec(title);
  let person = collaboration?.[1] || (hasOwner && !project ? first.title : "我自己");
  if (/^(?:Daniel|Myself(?:\s*[-–—].*)?)$/i.test(person)) person = "我自己";
  const route = [{ level: 3, title: person }];
  if (project) route.push({ level: 4, title: project });
  for (const heading of groups.slice(hasOwner ? 1 : 0)) {
    route.push(project ? { level: Math.min(6, heading.level + 1), title: heading.title } : heading);
  }
  return { route, title: collaboration?.[2] ?? title };
}

function parse(lines, range, root, completed, groupByPerson) {
  const groups = [], tasks = [];
  let skipDepth = null;
  for (const row of lines.slice(range.start + 1, range.end)) {
    if (row.literal) continue;
    if (/^-{3,}[ \t]*$/.test(row.text)) {
      groups.length = 0;
      tasks.length = 0;
      skipDepth = null;
      continue;
    }
    if (row.heading) {
      tasks.length = 0;
      skipDepth = null;
      while (groups.length && groups[groups.length - 1].level >= row.heading.level) groups.pop();
      groups.push(row.heading);
      continue;
    }
    const match = task(row.text);
    if (!match) {
      const indent = width(row.text.match(/^[\t ]*/)[0]);
      if (row.text.trim() && tasks.length && indent > tasks[tasks.length - 1].indent)
        tasks[tasks.length - 1].node.extras.push(row.text);
      continue;
    }
    const indent = width(match[1]);
    if (skipDepth !== null && indent > skipDepth) continue;
    skipDepth = null;
    while (tasks.length && tasks[tasks.length - 1].indent >= indent) tasks.pop();
    const label = match[3].trim();
    const title = label.replace(DONE_SUFFIX, "").trim();
    if (!title) continue;
    let parent = tasks.at(-1)?.node;
    let text = title;
    if (!parent) {
      const placement = groupByPerson ? personRoute(groups, title) : { route: groups, title };
      parent = root;
      for (const heading of placement.route) parent = child(parent, "heading", heading.title, heading.level);
      text = placement.title;
    }
    const item = child(parent, "task", text);
    const done = match[2] !== " " || label !== title;
    if (done) { completed.add(item.id); skipDepth = indent; continue; }
    tasks.push({ indent, node: item });
  }
}

function hasPending(item, completed) {
  if (completed.has(item.id)) return false;
  return item.kind === "task" || item.children.some(child => hasPending(child, completed));
}

function render(parent, completed, taskDepth = 0) {
  const out = [];
  const pending = parent.children.filter(item => hasPending(item, completed));
  // Common tasks within a group precede subsections so Markdown keeps their scope.
  const children = parent.kind === "heading"
    ? [...pending.filter(item => item.kind === "task"), ...pending.filter(item => item.kind === "heading")]
    : pending;
  let previousKind;
  for (const item of children) {
    if (item.kind === "heading") {
      if (out.length) out.push("", ...(parent.kind === "root" ? ["---", ""] : []));
      // A standalone H4 after a divider is still a project, even without an H3.
      out.push("#".repeat(item.level) + " " + item.title);
      const nested = render(item, completed);
      if (nested.length) out.push(...nested);
    } else {
      if (parent.kind === "root" && previousKind === "heading") out.push("", "---", "");
      out.push("  ".repeat(taskDepth) + "- [ ] " + item.title, ...item.extras);
      const nested = render(item, completed, taskDepth + 1);
      if (nested.length) out.push(...nested);
    }
    previousKind = item.kind;
  }
  return out;
}

function collectPending(text, { groupByPerson = false } = {}) {
  const lines = outline(text), root = node("root", "", "root"), completed = new Set();
  for (const range of ranges(lines, TASK_SECTIONS)) parse(lines, range, root, completed, groupByPerson);
  return render(root, completed);
}

function insertCarry(text, pending) {
  if (/<!-- daily-task-rollover:\d+ -->/.test(text)) return text;
  const lines = outline(text), today = ranges(lines, TODAY)[0];
  if (!today) return text;
  let body = lines.slice(today.start + 1, today.end);
  if (pending.length) body = body.filter(row => !/^\s*[-*+]\s+\[ \]\s*$/.test(row.text));
  while (body.length && !body[0].text.trim()) body.shift();
  const firstGroup = body.findIndex(row => row.heading);
  // The user may have typed a general task before async carry finished.
  const general = firstGroup < 0 ? body : body.slice(0, firstGroup);
  const groups = firstGroup < 0 ? [] : body.slice(firstGroup);
  const output = [
    ...lines.slice(0, today.start + 1).map(row => row.text),
    "", ...general.map(row => row.text),
    ...(general.length && pending.length ? [""] : []), ...pending,
    ...(pending.length && groups.length ? [""] : []), ...groups.map(row => row.text),
    MARKER, "", ...lines.slice(today.end).map(row => row.text)
  ].join("\n");
  return text.includes("\r\n") ? output.replace(/\n/g, "\r\n") : output;
}

return { MARKER, collectPending, insertCarry };
})();

function regionClass(title) {
  if (title === "大陆") return "daniel-region-mainland";
  if (title === "海外") return "daniel-region-overseas";
  return null;
}

module.exports = class DailyTaskRollover extends Plugin {
  async onload() {
    this.stopped = false;
    this.pending = new Map();
    this.running = new Map();
    this.serial = Promise.resolve();
    const data = await this.loadData() ?? {};
    this.registerRegionStyles();
    const installedAt = data.installedAt ?? Date.now();
    // Earlier notes remain carry sources, while automatic recovery starts at the three-column cutover.
    this.since = data.threeColumnCutoverDate ?? window.moment().format("YYYY-MM-DD");
    if (!data.installedAt || !data.threeColumnCutoverDate) {
      await this.saveData({ ...data, installedAt, threeColumnCutoverDate: this.since });
    }
    this.app.workspace.onLayoutReady(() => {
      if (this.stopped) return;
      // Register after startup enumeration so old daily notes aren't treated as new.
      this.registerEvent(this.app.vault.on("create", file => this.discover(file)));
      this.registerEvent(this.app.vault.on("modify", file => {
        if (this.pending.has(file.path)) this.schedule(file);
      }));
      this.registerEvent(this.app.workspace.on("file-open", file => {
        this.markDailyViews();
        if (file) this.discover(file);
      }));
      this.registerEvent(this.app.workspace.on("layout-change", () => this.markDailyViews()));
      this.registerEvent(this.app.vault.on("delete", file => this.pending.delete(file.path)));
      const today = window.moment().format("YYYY-MM-DD");
      const latest = this.app.vault.getMarkdownFiles()
        .map(file => ({ file, date: this.dateFor(file) }))
        .filter(item => item.date && item.date >= this.since && item.date <= today)
        .sort((a, b) => b.date.localeCompare(a.date))[0]?.file;
      if (latest) this.discover(latest);
      this.markDailyViews();
    });
    this.register(() => {
      for (const leaf of this.app.workspace.getLeavesOfType("markdown")) leaf.view.containerEl.classList.remove("daily-task-rollover-note");
    });
  }

  registerRegionStyles() {
    this.registerMarkdownPostProcessor((element, context) => {
      const file = this.app.vault.getAbstractFileByPath(context.sourcePath);
      if (!this.dateFor(file)) return;
      for (const heading of element.querySelectorAll("h4, h5")) {
        const className = regionClass(heading.textContent.trim());
        if (className) heading.classList.add(className);
      }
    });

    let cm;
    try { cm = require("@codemirror/view"); } catch { return; }
    const { Decoration, ViewPlugin } = cm;
    if (!Decoration || !ViewPlugin) return;
    const owner = this;
    function decorations(view) {
      const { state } = view;
      const file = editorInfoField && state.field(editorInfoField, false)?.file;
      if (file && !owner.dateFor(file)) return Decoration.none;
      const ranges = [];
      let lastLine = 0;
      for (const { from, to } of view.visibleRanges) {
        const first = state.doc.lineAt(from).number;
        const last = state.doc.lineAt(to).number;
        for (let number = Math.max(first, lastLine + 1); number <= last; number++) {
          const line = state.doc.line(number);
          const match = line.text.match(/^ {0,3}#{4,5}\s+(大陆|海外)(?:\s+#+)?\s*$/);
          if (match) ranges.push(Decoration.line({ attributes: { class: regionClass(match[1]) } }).range(line.from));
        }
        lastLine = last;
      }
      return Decoration.set(ranges);
    }
    this.registerEditorExtension(ViewPlugin.fromClass(class {
      constructor(view) { this.regions = decorations(view); }
      update(update) {
        if (update.docChanged || update.viewportChanged) this.regions = decorations(update.view);
      }
    }, { decorations: value => value.regions }));
  }

  markDailyViews() {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      leaf.view.containerEl.classList.toggle("daily-task-rollover-note", !!this.dateFor(leaf.view.file));
    }
  }

  options() {
    return this.app.internalPlugins.getPluginById("daily-notes")?.instance?.options ?? {};
  }

  dateFor(file) {
    if (file?.extension !== "md") return null;
    const options = this.options();
    const root = (options.folder ?? "").replace(/^\/+|\/+$/g, "");
    if (root && !file.path.startsWith(root + "/")) return null;
    const relative = file.path.slice(root ? root.length + 1 : 0, -3);
    const date = window.moment(relative, options.format || "YYYY-MM-DD", true);
    return date.isValid() && date.format(options.format || "YYYY-MM-DD") === relative ? date.format("YYYY-MM-DD") : null;
  }

  discover(file) {
    const date = this.dateFor(file);
    // iCloud and other devices can preserve an older ctime. Use the note's date.
    if (this.stopped || !date || date < this.since) return;
    if (!this.pending.has(file.path)) this.pending.set(file.path, { again: false });
    this.schedule(file);
  }

  schedule(file) {
    const entry = this.pending.get(file.path);
    if (!entry || this.stopped) return;
    entry.again = true;
    if (this.running.has(file.path)) return;
    const promise = this.serial.then(async () => {
      do {
        entry.again = false;
        const done = await this.recoverThrough(file);
        if (done) { this.pending.delete(file.path); break; }
      } while (entry.again && !this.stopped);
    }).catch(error => {
      console.error("日记待办接着做：没有写入", error);
      new Notice("今天的待办没接过来，原日记还在。重新打开这篇日记可以再试。");
    }).finally(() => this.running.delete(file.path));
    this.serial = promise.catch(() => {});
    this.running.set(file.path, promise);
  }

  async recoverThrough(target) {
    const date = this.dateFor(target);
    let targetDone = false;
    const days = this.app.vault.getMarkdownFiles()
      .map(file => ({ file, date: this.dateFor(file) }))
      .filter(item => item.date && item.date >= this.since && item.date <= date)
      .sort((a, b) => a.date.localeCompare(b.date));
    for (const item of days) {
      const done = await this.carry(item.file);
      if (item.file.path === target.path) targetDone = done;
    }
    return targetDone;
  }

  async recoverCurrent() {
    const file = this.app.workspace.getActiveFile();
    if (!file || !this.dateFor(file)) return;
    if ((await this.app.vault.read(file)).includes(MARKER)) return;
    this.discover(file);
    await this.running.get(file.path);
  }

  async carry(file) {
    if (this.stopped || !this.app.vault.getAbstractFileByPath(file.path)) return true;
    const current = await this.app.vault.read(file);
    if (current.includes(MARKER)) return true;
    if (insertCarry(current, []) === current) return false; // Wait for template content.
    const date = this.dateFor(file);
    const previous = this.app.vault.getMarkdownFiles()
      .map(candidate => ({ file: candidate, date: this.dateFor(candidate) }))
      .filter(candidate => candidate.date && candidate.date < date)
      .sort((a, b) => b.date.localeCompare(a.date))[0]?.file;
    const pending = previous ? collectPending(await this.app.vault.read(previous), { groupByPerson: true }) : [];
    if (this.stopped) return false;
    // Atomic update preserves anything the user typed while the source was read.
    await this.app.vault.process(file, latest => insertCarry(latest, pending));
    return true;
  }

  onunload() { this.stopped = true; this.pending.clear(); }
};
