"use strict";

const { Plugin, ItemView, Modal, Notice, Setting, SuggestModal, editorInfoField } = require("obsidian");
const { TODAY, TOMORROW, IDEAS, PersonColors, personHeadings, sectionHeadingMatches, workbenchState, searchNotes, noteLink, webAddress, externalLink, linkReplacementRange, indentSelection, appendEntry } = (() => {
"use strict";

const TODAY = "今日推进";
const TOMORROW = "明天新增";
const IDEAS = "今天想到或学到什么";
const SECTIONS = [
  [TODAY, "今天做了什么"],
  [TOMORROW, "明日新增", "明天还想继续什么", "明天还想继续做什么", "还想继续做什么"],
  [IDEAS],
];
const headings = text => text.replace(/\r\n/g, "\n").split("\n");
const heading = line => /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
const divider = /^-{3,}[ \t]*$/;
const checkedSuffix = /(?:\s*[✅☑✔✓]\uFE0F?)+\s*$/u;
const PROJECT_PREFIX = "项目 · ";
const projectName = title => title.startsWith(PROJECT_PREFIX) ? title.slice(PROJECT_PREFIX.length) : "";
const collaboratorLabel = /^【协作 ([^】]+)】\s+/;

function sectionHeadingMatches(headingTitle, target) {
  return SECTIONS.some(names => names.includes(target) && names.includes(headingTitle));
}

function* visibleLines(lines, start = 0, end = lines.length) {
  let fence = null;
  let properties = start === 0 && lines[0]?.trim() === "---";
  for (let i = start; i < end; i++) {
    const line = lines[i];
    if (properties) {
      if (i > 0 && /^(---|\.\.\.)\s*$/.test(line)) properties = false;
      continue;
    }
    const marker = /^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
    } else if (!fence) yield i;
  }
}

function section(lines, title) {
  let start = -1;
  for (const i of visibleLines(lines)) {
    const match = heading(lines[i]);
    if (start >= 0 && match?.[1].length <= 2) return { start, end: i };
    if (match?.[1] !== "##") continue;
    if (sectionHeadingMatches(match[2], title)) start = i;
  }
  return start < 0 ? null : { start, end: lines.length };
}

// The same checklist can appear in both columns. A check applies to that
// heading/parent path only, including the collaborator prefix in the title.
function readWork(text) {
  const lines = headings(text);
  const tasks = [];
  const people = new Set();
  const projectTitles = new Set();
  const completed = new Set();
  const key = value => (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  for (const column of [TODAY, TOMORROW]) {
    const at = section(lines, column);
    if (!at) continue;
    const path = [];
    const parents = [];
    for (const i of visibleLines(lines, at.start + 1, at.end)) {
      const line = lines[i];
      const match = heading(line);
      if (match || divider.test(line)) {
        parents.length = 0;
        if (!match) {
          path.length = 0;
          continue;
        }
        const level = match[1].length;
        path.length = level - 3;
        path.push(match[2].trim());
        const project = projectName(path[0] || "");
        if (level === 3 && path[0] && !project) people.add(path[0]);
        if (level === 3 && project) projectTitles.add(project);
        if (level === 4 && !project && path[1]) projectTitles.add(path[1]);
        continue;
      }
      const task = /^(\s*)[-*+]\s+\[([^\]])\]\s*(.*)$/.exec(line);
      if (!task || !task[3].trim()) continue;
      const indent = task[1].replace(/\t/g, "    ").length;
      while (parents.length && parents.at(-1).indent >= indent) parents.pop();
      const project = projectName(path[0] || "");
      const legacyPerson = project ? null : path[0] || null;
      const person = collaboratorLabel.exec(task[3])?.[1] ?? parents.at(-1)?.person ?? legacyPerson;
      if (person) people.add(person);
      const title = task[3].replace(checkedSuffix, "").trim();
      const owner = isSelf(person) ? "我自己" : person;
      const subheadings = project ? [project, ...path.slice(1)] : path.slice(1);
      const parent = parents.at(-1);
      const parentId = parent?.id ?? JSON.stringify([owner, ...subheadings].map(key));
      const label = parent ? title : title.replace(collaboratorLabel, "");
      const id = parentId + "\0" + key(label);
      const done = task[2] !== " " || checkedSuffix.test(task[3]) || !!parents.at(-1)?.done;
      if (done) completed.add(id);
      const item = {
        column, id, title, indent, person, done,
        project: project || path[1] || null,
        legacyGroup: legacyPerson ? parents[0]?.title ?? title : null,
        ancestors: parents.map(parent => parent.id),
      };
      tasks.push(item);
      parents.push(item);
    }
  }
  for (const task of tasks) {
    task.closed = completed.has(task.id) || task.ancestors.some(id => completed.has(id));
  }
  return { tasks, people, projectTitles };
}

function dailySummary(text) {
  const groups = new Map();
  const projects = new Map();
  let total = 0, done = 0;
  function record(index, name, complete) {
    if (!name) return;
    if (!index.has(name)) index.set(name, { name, total: 0, done: 0 });
    const item = index.get(name);
    item.total++;
    if (complete) item.done++;
  }
  for (const task of readWork(text).tasks) {
    if (task.column !== TODAY) continue;
    total++;
    if (task.done) done++;
    record(groups, task.person, task.done);
    record(projects, task.project, task.done);
  }
  return { total, done, pending: total - done, groups: [...groups.values()], projects: [...projects.values()] };
}

function availableCollaborators(text) {
  const { tasks, people } = readWork(text);
  const active = new Set(tasks.filter(task => !task.closed).map(task => task.person));
  return [...people].filter(name => active.has(name));
}

function isSelf(name) {
  return !name || name === "我自己" || /^(?:Daniel|Myself(?:\s*[-–—].*)?)$/i.test(name);
}

// Keep the color identity separate from the original spelling in the diary.
function personKey(name) {
  const value = (name || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  if (isSelf(value)) return null;
  let a = 0x811c9dc5, b = 5381;
  for (const char of value) {
    const n = char.codePointAt(0);
    a = Math.imul(a ^ n, 16777619);
    b = Math.imul(b, 33) ^ n;
  }
  return (a >>> 0).toString(36) + "-" + (b >>> 0).toString(36);
}

// Slots are append-only. Keep the first colors well separated from the owner's teal.
const PERSON_TONES = [
  "#3866b5", "#b23864", "#547425", "#8150ad", "#b24d23",
  "#007396", "#90611b", "#a33998", "#287445", "#5848b8",
];
class PersonColors {
  constructor(keys = [], changed) {
    this.slots = new Map();
    this.changed = changed;
    for (const key of Array.isArray(keys) ? keys : []) {
      if (typeof key === "string" && !this.slots.has(key)) this.slots.set(key, this.slots.size);
    }
  }
  keys() { return [...this.slots.keys()]; }
  preview() { return new PersonColors(this.keys()); }
  get(name) {
    const key = personKey(name);
    if (!key) return null;
    if (!this.slots.has(key)) {
      this.slots.set(key, this.slots.size);
      this.changed?.();
    }
    const index = this.slots.get(key);
    // Generate additional hues instead of cycling through the same ten swatches.
    const hue = (index * 137.507764 % 360).toFixed(3);
    return PERSON_TONES[index] || "oklch(48% 0.128 " + hue + ")";
  }
}

function personHeadings(text) {
  const lines = headings(text), people = new Map();
  let inTasks = false;
  for (const i of visibleLines(lines)) {
    const match = heading(lines[i]);
    if (!match) continue;
    const [, marks, title] = match;
    if (marks.length <= 2) {
      inTasks = marks === "##" && (sectionHeadingMatches(title, TODAY) || sectionHeadingMatches(title, TOMORROW));
    } else if (inTasks && marks === "###" && !projectName(title)) {
      people.set(i, title);
    }
  }
  return people;
}

function workbenchState(text) {
  const { tasks, people, projectTitles } = readWork(text);
  const activeProjects = new Set();
  const usedProjects = new Set();
  const byPerson = new Map();
  const seen = new Set();
  for (const task of tasks) {
    if (task.project) usedProjects.add(task.project);
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    const person = isSelf(task.person) ? "" : task.person;
    if (!byPerson.has(person)) byPerson.set(person, { total: 0, done: 0, tomorrow: 0, rows: new Map(), legacyRows: new Map() });
    const stats = byPerson.get(person);
    // Older diaries put the work directly below the person's name.
    // Display each top-level item and its steps in one row.
    const legacy = person && !task.project && task.legacyGroup;
    const name = task.project || legacy || "普通待办";
    const rows = legacy ? stats.legacyRows : stats.rows;
    if (!rows.has(name)) rows.set(name, { name, total: 0, done: 0, tomorrow: 0 });
    const row = rows.get(name);
    if (task.column === TODAY) {
      stats.total++;
      row.total++;
      if (task.closed) {
        stats.done++;
        row.done++;
      }
    } else if (!task.closed) {
      stats.tomorrow++;
      row.tomorrow++;
    }
    if (!task.closed && task.project) activeProjects.add(task.project);
  }
  const ongoing = row => row.total > row.done || row.tomorrow > 0;
  for (const stats of byPerson.values()) {
    stats.finished = new Set([...stats.rows.values()].filter(row => !ongoing(row)).map(row => row.name));
    stats.rows = [...stats.rows.values()].filter(ongoing);
    stats.legacyRows = [...stats.legacyRows.values()].filter(ongoing);
  }
  // A freshly typed heading can be used for its first task. Once populated,
  // expose it only while it still has work in either column.
  const projects = [...projectTitles].filter(name =>
    name !== "普通待办" && (activeProjects.has(name) || !usedProjects.has(name)));
  const collaborators = [...people].filter(name => {
    const stats = byPerson.get(name);
    return !isSelf(name) && (!stats || stats.total > stats.done || stats.tomorrow);
  });
  const emptyProjects = projects.filter(name => !usedProjects.has(name));
  return { projects, emptyProjects, collaborators, byPerson };
}

const availablePeople = availableCollaborators;

function availableProjectNames(text, person = null) {
  const lines = headings(text);
  const projects = new Set();
  for (const title of [TODAY, TOMORROW]) {
    const at = section(lines, title);
    if (!at) continue;
    let legacyPerson = null;
    for (const i of visibleLines(lines, at.start + 1, at.end)) {
      const line = lines[i];
      const match = heading(line);
      if (divider.test(line)) legacyPerson = null;
      if (match?.[1] === "###") {
        const project = projectName(match[2]);
        legacyPerson = project ? null : match[2];
        if (project && !person) projects.add(project);
      } else if (match?.[1] === "####" && legacyPerson && (!person || person === legacyPerson)) {
        projects.add(match[2]);
      }
    }
  }
  return [...projects];
}

function availableProjects(text, person) {
  return person ? availableProjectNames(text, person) : [];
}

function noteTitle(file, metadataCache) {
  const title = metadataCache.getFileCache(file)?.frontmatter?.title;
  return typeof title === "string" && title.trim() ? title.trim() : file.basename;
}

function searchNotes(files, metadataCache, query, limit = 50) {
  const terms = String(query ?? "").trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return files.map(file => {
    const title = noteTitle(file, metadataCache);
    const aliases = metadataCache.getFileCache(file)?.frontmatter?.aliases;
    const searchable = [title, file.basename, file.path, ...(Array.isArray(aliases) ? aliases : [])]
      .filter(value => typeof value === "string").join(" ").toLocaleLowerCase();
    if (!terms.every(term => searchable.includes(term))) return null;
    const titleKey = title.toLocaleLowerCase();
    const baseKey = file.basename.toLocaleLowerCase();
    const first = terms[0] ?? "";
    const rank = titleKey === terms.join(" ") ? 0 : titleKey.startsWith(first) ? 1
      : baseKey.startsWith(first) ? 2 : titleKey.includes(first) ? 3 : 4;
    return { file, title, rank };
  }).filter(Boolean)
    .sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title, "zh-Hans-CN") || a.file.path.localeCompare(b.file.path))
    .slice(0, limit);
}

function noteLink(file, title) {
  const path = file.path.replace(/\.md$/i, "");
  const alias = title !== file.basename && !/[|\]]/.test(title) ? `|${title}` : "";
  return `[[${path}${alias}]]`;
}

function webAddress(value) {
  const input = value.trim();
  const address = /^www\./i.test(input) ? "https://" + input : input;
  if (!/^https?:\/\/[^/?#]/i.test(address) || /[\s\\\x00-\x1f\x7f]/u.test(address)) return null;
  try {
    const url = new URL(address);
    if (!url.hostname || url.username || url.password || /^(?:www\.)?example\.com\.?$/i.test(url.hostname)) return null;
    return url.href;
  } catch { return null; }
}

function externalLink(address, title = "") {
  const url = webAddress(address);
  if (!url) return null;
  const label = (title.trim().replace(/\r?\n|\r/g, " ") || url).replace(/[\\\[\]]/g, "\\$&");
  return "[" + label + "](" + url.replace(/[()]/g, "\\$&") + ")";
}

function linkReplacementRange(text, start, end) {
  return text.slice(0, start).endsWith("[[") && text.slice(end).startsWith("]]")
    ? { start: start - 2, end: end + 2 } : { start, end };
}

function indentSelection(value, start, end, outdent) {
  const from = start ? value.lastIndexOf("\n", start - 1) + 1 : 0;
  // A selection ending at the beginning of a line excludes that line.
  const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const newline = value.indexOf("\n", last);
  const to = newline < 0 ? value.length : newline;
  const lines = value.slice(from, to).split("\n");
  const changed = lines.map(line => outdent ? line.replace(/^(?:\t| {1,2})/, "") : "  " + line);
  const insert = changed.join("\n");
  if (insert === value.slice(from, to)) return null;
  const nextStart = Math.max(from, start + changed[0].length - lines[0].length);
  const lastStart = from + insert.lastIndexOf("\n") + 1;
  const nextEnd = Math.max(nextStart, lastStart, end + insert.length - (to - from));
  return { from, to, insert, start: nextStart, end: nextEnd };
}

function taskLines(value, scopeLevel) {
  let fence = null;
  return value.split("\n").map(line => {
    if (!line.trim()) return "";
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker[0];
      else if (marker[0] === fence) fence = null;
      return line;
    }
    if (fence || /^ {0,3}>\s+/.test(line) || /^[ \t]+-{3,}[ \t]*$/.test(line)) return line;
    const match = heading(line);
    if (match?.[1].length > scopeLevel || (scopeLevel === 2 && divider.test(line))) return line;
    if (/^\s*[-*+]\s+\[[^\]]\]\s+\S/.test(line)) return line;
    const bullet = /^(\s*)[-*+]\s+(.+)$/.exec(line);
    if (bullet) return `${bullet[1]}- [ ] ${bullet[2]}`;
    const plain = /^(\s*)(.+)$/.exec(line);
    return `${plain[1]}- [ ] ${plain[2]}`;
  });
}

function beforeTrailingBlanks(lines, first, end) {
  while (end > first && !lines[end - 1].trim()) end--;
  return end;
}

function insertTasks(lines, at, items, route) {
  const boundaries = [];
  let scope = at;
  for (const i of visibleLines(lines, at.start + 1, at.end)) {
    const line = lines[i];
    if (/^ {0,3}<!-- daily-task-rollover:\d+ -->\s*$/.test(line)) {
      scope = { start: at.start, end: i };
      break;
    }
    const match = heading(line);
    if (match) boundaries.push({ index: i, level: match[1].length, title: match[2] });
    else if (divider.test(line)) boundaries.push({ index: i, level: 2 });
  }

  let depth = 0;
  for (; depth < route.length; depth++) {
    const level = depth + 3;
    const match = boundaries.find(item => item.index > scope.start && item.index < scope.end &&
      item.level === level && (item.title === route[depth] ||
        (level === 3 && route[0] === "我自己" && isSelf(item.title))));
    if (!match) break;
    const next = boundaries.find(item => item.index > match.index && item.index < scope.end && item.level <= level);
    scope = { start: match.index, end: next?.index ?? scope.end };
  }

  const newHeadings = route.slice(depth).map((name, index) => "#".repeat(depth + index + 3) + " " + name);
  const child = newHeadings.length ? null : boundaries.find(item =>
    item.index > scope.start && item.index < scope.end && item.level >= 3);
  let insert = beforeTrailingBlanks(lines, scope.start + 1, child?.index ?? scope.end);
  if (!route.length && divider.test(lines[insert - 1])) {
    insert = beforeTrailingBlanks(lines, scope.start + 1, insert - 1);
  }

  const prefix = [];
  if (insert === at.start + 1 || (newHeadings.length && insert > scope.start + 1)) prefix.push("");
  if (depth === 0 && newHeadings.length && insert > scope.start + 1 && !divider.test(lines[insert - 1])) {
    prefix.push("---", "");
  }
  const suffix = (newHeadings.length || !route.length) && lines[insert]?.trim() ? [""] : [];
  lines.splice(insert, 0, ...prefix, ...newHeadings, ...items, ...suffix);
}

function appendRoutedEntry(text, target, value, routeEntry) {
  const kind = SECTIONS.find(names => names.includes(target))?.[0];
  if (!kind) throw new Error("Unsupported daily section");
  const entry = String(value ?? "").replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  if (!entry) return text;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = headings(text);
  const at = section(lines, kind);
  if (!at) throw new Error(`日记缺少「${kind}」栏目`);
  if (kind === IDEAS) {
    const prefix = lines[at.end - 1]?.trim() ? [""] : [];
    lines.splice(at.end, 0, ...prefix, ...entry.split("\n"), "");
  } else {
    const { route, collaborator = "", scopeLevel = route.length + 2 } = routeEntry();
    const items = taskLines(entry, scopeLevel);
    if (collaborator) {
      for (const i of visibleLines(items)) {
        items[i] = items[i].replace(/^([-*+]\s+\[[^\]]\]\s+)(\S.*)$/, (_, checkbox, body) =>
          checkbox + `【协作 ${collaborator}】 ` + body.replace(collaboratorLabel, ""));
      }
    }
    const placeholders = [...visibleLines(lines, at.start + 1, at.end)]
      .filter(i => /^[-*+]\s+\[ \]\s*$/.test(lines[i])).reverse();
    for (const i of placeholders) { lines.splice(i, 1); at.end--; }
    insertTasks(lines, at, items, route);
  }
  return lines.join(eol);
}

const cleanName = value => String(value ?? "").split(/[\r\n]/, 1)[0].replace(/^\s*#+\s*/, "").trim();

function appendEntry(text, target, value, person = "", project = "", region = "") {
  return appendRoutedEntry(text, target, value, () => {
    const group = cleanName(person);
    const subject = cleanName(project);
    const area = cleanName(region);
    if (subject && !group) throw new Error("请为项目选择人员");
    if (area && !subject) throw new Error("请为地区选择项目");
    if (area && !["大陆", "海外"].includes(area)) throw new Error("请选择大陆或海外地区");
    return { route: [group, subject, area].filter(Boolean) };
  });
}

function appendProjectEntry(text, target, value, project = "", region = "", collaborator = "") {
  return appendRoutedEntry(text, target, value, () => {
    const subject = cleanName(project);
    const area = cleanName(region === "通用" ? "" : region);
    const person = cleanName(collaborator);
    if (area && !subject) throw new Error("请为地区选择项目");
    if (area && !["大陆", "海外"].includes(area)) throw new Error("请选择大陆或海外地区");
    if (person.includes("】")) throw new Error("合作人姓名不能包含「】」");
    return {
      route: [subject && PROJECT_PREFIX + subject, area].filter(Boolean),
      collaborator: person,
      scopeLevel: 6,
    };
  });
}

return { TODAY, TOMORROW, IDEAS, PersonColors, personHeadings, sectionHeadingMatches, dailySummary, workbenchState, availablePeople, availableProjects, availableProjectNames, availableCollaborators, noteTitle, searchNotes, noteLink, webAddress, externalLink, linkReplacementRange, indentSelection, appendEntry, appendProjectEntry };

})();
"use strict";

// Bundled unchanged into the desktop workbench and the offline first-upgrade tool.
// Never consult a remote path list to decide where to write.
function createKit(load, config) {
  const fs = load("fs"), path = load("path"), crypto = load("crypto");
  const repo = "Danielhan626/obsidian-daily-kit";
  const hub = "daniel-daily-hub";
  const ids = ["daily-note-links", "daily-task-rollover", hub];
  const files = ids.flatMap(id => ["styles.css", "manifest.json", "main.js"].map(f => "plugins/" + id + "/" + f))
    .concat(["snippets/daniel-daily-vivid.css", "snippets/daniel-workspace-polish.css"]);
  const legacy = Object.freeze({ legacy: "1.0.0" });
  const limit = 1024 * 1024;
  const isVersion = s => typeof s === "string" && /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(s);
  function ensure(ok, message = "发布清单无效，已停止。") { if (!ok) throw new Error(message); }
  ensure(config.repository === repo && isVersion(config.version));
  function newer(a, b) {
    ensure(isVersion(a) && isVersion(b), "版本格式不正确。");
    const aa = a.split(".").map(Number), bb = b.split(".").map(Number);
    const i = aa.findIndex((n,j) => n !== bb[j]);
    return i !== -1 && aa[i] > bb[i];
  }
  const hash = data => crypto.createHash("sha256").update(data).digest("hex");
  function verify(envelope, wanted) {
    const r = envelope?.release;
    ensure(r && r.repository === repo && r.format === 1 && isVersion(r.version) && isVersion(r.minApp));
    ensure(!wanted || r.version === wanted);
    ensure(r.notes instanceof Array && r.notes.length <= 12 && r.notes.every(s => typeof s === "string" && s.length < 400));
    ensure(r.files && Object.keys(r.files).length === files.length);
    ensure(files.every(p => /^[a-f0-9]{64}$/.test(r.files[p])));
    ensure(typeof envelope.signature === "string" && envelope.signature.length === 88 &&
      crypto.verify(null, Buffer.from(JSON.stringify(r)), config.publicKey, Buffer.from(envelope.signature,"base64")),
      "签名不匹配，已停止。");
    return r;
  }
  function trusted(env) {
    if (env?.legacy === "1.0.0" && Object.keys(env).length === 1) return {version:"1.0.0",files:config.legacy};
    return verify(env);
  }
  function url(v, p) {
    ensure(isVersion(v) && (files.includes(p) || p === "kit-release.json"));
    return "https://raw.githubusercontent.com/" + repo + "/refs/tags/v" + v + "/" + p;
  }
  async function getRelease(v, fetchText) {
    const data = await fetchText(url(v,"kit-release.json"));
    ensure(typeof data === "string" && data.length < 32000);
    const envelope = JSON.parse(data);
    verify(envelope,v);
    return envelope;
  }
  async function latest(fetchText) {
    const data = JSON.parse(await fetchText("https://api.github.com/repos/" + repo + "/releases/latest"));
    const tag = data.tag_name;
    ensure(!data.draft && !data.prerelease && typeof tag === "string" && tag[0] === "v" && isVersion(tag.slice(1)));
    const v = tag.slice(1);
    return newer(v,config.version) ? getRelease(v,fetchText) : {current:v};
  }
  function validate(p, data, release) {
    ensure(files.includes(p) && typeof data === "string" && data.length > 0 && data.length <= limit &&
      !data.includes("\0") && hash(data) === release.files[p], "文件校验失败，已停止。请重新下载完整版本。");
    if (p.endsWith("/manifest.json")) {
      const m = JSON.parse(data);
      ensure(m.id === p.split("/")[1] && isVersion(m.version) && isVersion(m.minAppVersion), "插件身份或版本不匹配。");
    }
  }
  async function download(before, next, fetchText) {
    const a = trusted(before), b = verify(next);
    ensure(newer(b.version,a.version), "只允许升级到更高版本。");
    const changed = files.filter(p => a.files[p] !== b.files[p]);
    const payload = {};
    // Fetch all changed paths, independent of the user's installed plugins and preferences.
    for (const p of changed) {
      const text = await fetchText(url(b.version,p));
      validate(p,text,b);
      payload[p] = text;
    }
    return payload;
  }
  function storeAt(root) {
    ensure(path.isAbsolute(root) && path.basename(root).startsWith(".") && path.basename(root) !== "..", "找不到独立的 Obsidian 配置目录。");
    const dir = "daniel-daily-kit", pendingFile = dir+"/pending.json", previous = dir+"/previous.json";
    const manual = dir + "/v1.0.0/";
    const manualFiles = ["main.js","styles.css","manifest.json","kit-release.json"].map(name=>manual+name);
    const stat = p => { try { return fs.lstatSync(p); } catch(e) { if(e.code === "ENOENT") return null; throw e; } };
    const issue = "目录、文件或符号链接异常。请先核对本地插件文件。";
    // Walk every component below the vault boundary. Never follow a symlink to a user's note.
    function safe(p, mkdir = false) {
      ensure(files.includes(p) || p === previous || p === pendingFile || (!mkdir && manualFiles.includes(p)));
      const parts = p.split("/"), name = parts.pop();
      const rs = stat(root);
      ensure(rs && !rs.isSymbolicLink() && rs.isDirectory(),issue);
      let target = root;
      for(const part of parts){
        target = path.join(target,part);
        if (mkdir && part === dir && !stat(target)) fs.mkdirSync(target,{mode:0o700});
        const info = stat(target);
        if (info) ensure(info.isDirectory() && !info.isSymbolicLink(),issue);
      }
      const file = path.join(target,name), info = stat(file);
      if (info) ensure(info.isFile() && !info.isSymbolicLink() && info.nlink === 1, issue);
      return {file,info};
    }
    function read(p) {
      const {file,info} = safe(p);
      if (!info) return null;
      ensure(info.size <= (files.includes(p) ? limit*4 : 32*limit),issue);
      const raw = fs.readFileSync(file), value = raw.toString("utf8");
      ensure(Buffer.from(value).equals(raw),issue);
      return value;
    }
    function change(p,data,expected) {
      const {file,info} = safe(p);
      ensure(info && files.includes(p) && read(p) === expected,"更新期间文件发生变化，已停止。");
      const tmp = file + ".kit-" + crypto.randomBytes(10).toString("hex") + ".tmp";
      let fd;
      try {
        fd = fs.openSync(tmp,"wx",info.mode & 0o777);
        fs.writeFileSync(fd,data,"utf8"); fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined;
        ensure(read(p) === expected,"本地文件已被更改。");
        fs.renameSync(tmp,file);
        ensure(read(p) === data,"写入结果不完整。");
      } finally {
        if (fd !== undefined) fs.closeSync(fd);
        try { fs.unlinkSync(tmp); } catch(e) { if(e.code !== "ENOENT") throw e; }
      }
    }
    const pending = () => !!safe(pendingFile).info;
    function manualBackup() {
      // Optional Node-free bootstrap. Read just the three original hub files
      // that the user set aside, plus the signed version being installed.
      if(config.version !== "1.1.0" || !safe(manual+"kit-release.json").info) return null;
      const to=JSON.parse(read(manual+"kit-release.json"));
      const b=verify(to,config.version), saved={};
      for(const name of ["main.js","styles.css","manifest.json"]) {
        const p="plugins/"+hub+"/"+name;
        if(config.legacy[p]===b.files[p]) continue;
        const body=read(manual+name);
        if(name==="styles.css" && (!body || hash(body)!==config.legacy[p] || hash(read(p)||"")!==b.files[p])) continue;
        validate(p,body,trusted(legacy));
        if(hash(read(p)||"")!==b.files[p]) return null;
        saved[p]=body;
      }
      return {from:legacy,to,saved};
    }
    function journal(file) {
      const text = read(file);
      if (text === null) return file===previous ? manualBackup() : null;
      const j = JSON.parse(text);
      const a = trusted(j.from), b = trusted(j.to);
      ensure(a.version !== b.version && j.saved && Object.keys(j.saved).length > 0);
      // A syntactically valid snapshot can still be truncated by a sync conflict.
      // Check the complete set before recovering even one program file.
      ensure(j.checksum === hash(JSON.stringify([j.from,j.to,j.saved])),"备份记录不完整，已停止。");
      for (const [p,body] of Object.entries(j.saved)) {
        validate(p,body,a);
        ensure(a.files[p] !== b.files[p]);
      }
      for (const p of files.filter(p=>p.startsWith("plugins/"+hub+"/") && !p.endsWith(".css"))) {
        if (a.files[p] !== b.files[p]) ensure(Object.hasOwn(j.saved,p),"备份缺少工作台文件。");
      }
      return j;
    }
    function backup(version) {
      const j = journal(previous);
      if(!j) return null;
      const a = trusted(j.from), b = trusted(j.to);
      return b.version === version && newer(b.version,a.version) ? a.version : null;
    }
    function current(version) {
      const j = journal(previous);
      return j && trusted(j.to).version === version ? j.to : null;
    }
    function recover(ignoreAge = false) {
      const {file,info} = safe(pendingFile);
      if (!info) return false;
      ensure(ignoreAge || Date.now() - info.mtimeMs > 60000, "另一个窗口可能仍在更新，请稍后再试。");
      const j = journal(pendingFile);
      const a = trusted(j.from), b = trusted(j.to);
      const conflicts = [];
      for (const [p,body] of Object.entries(j.saved).reverse()) {
        try {
          const value = read(p);
          if (value === body) continue;
          if (value === null || hash(value) !== b.files[p]) { conflicts.push(p); continue; }
          change(p,body,value);
          validate(p,read(p),a);
        } catch { conflicts.push(p); }
      }
      ensure(!conflicts.length, "有文件被其他程序改变，恢复记录已保留。请退出后运行首次升级工具的 --recover。");
      fs.unlinkSync(file);
      return true;
    }
    async function commit(from, to, changes, skipped, activate) {
      const changed = Object.keys(changes);
      ensure(changed.length > 0,"没有需要替换的官方文件。");
      const saved = Object.fromEntries(changed.map(p => [p,changes[p].old]));
      const checksum = hash(JSON.stringify([from,to,saved]));
      const text = JSON.stringify({from,to,saved,checksum});
      const hold = safe(pendingFile,true).file;
      const beforeBackup = read(previous);
      ensure(!pending(),"有尚未结束的更新，请先恢复。");
      const fd = fs.openSync(hold,"wx",0o600);
      try {
        try { fs.writeFileSync(fd,text,"utf8"); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        ensure(read(pendingFile) === text);
        journal(pendingFile);
      } catch(e) {
        fs.unlinkSync(hold);
        throw e;
      }
      let activating = false;
      try {
        for(const p of changed) change(p,changes[p].next,saved[p]);
        if (activate) { activating = true; await activate(changed,false); }
        for(const p of changed) validate(p,read(p),trusted(to));
        ensure(read(pendingFile) === text);
        ensure(read(previous) === beforeBackup,"同步期间备份已发生变化，取消本次替换。");
        fs.renameSync(hold,safe(previous).file);
      } catch(e) {
        recover(true);
        if (activating) {
          try { await activate(changed,true); } catch { throw Error("文件已恢复，请重启 Obsidian 载入原版。"); }
        }
        throw Error("更新未完成，文件已恢复到操作前。");
      }
      return {changed,skipped,version:trusted(to).version};
    }
    function plan(from,to,payload) {
      const a=trusted(from), b=verify(to);
      ensure(newer(b.version,a.version),"只允许升级到更高版本。");
      ensure(Object.keys(payload).every(p => files.includes(p)));
      const changes = {}, skipped = [];
      for (const id of ids) {
        const base = "plugins/"+id+"/";
        const present = files.filter(p => p.startsWith(base) && safe(p).info);
        if(!present.length && id !== hub) { skipped.push(base); continue; }
        ensure(present.includes(base+"main.js") && present.includes(base+"manifest.json"),"插件安装不完整，未写入任何文件。");
      }
      for (const p of files) {
        const modified = a.files[p] !== b.files[p];
        if (modified) validate(p,payload[p],b);
        const old = read(p);
        if (p.endsWith(".css") && (old === null || hash(old) !== a.files[p])) { skipped.push(p); continue; }
        if (old === null) continue;
        ensure(hash(old) === a.files[p],"发现已改过的插件代码或混合版本，已保留原文件。请先核对 " + p);
        if (modified) {
          if (p.endsWith("/manifest.json")) ensure(!newer(JSON.parse(old).version,JSON.parse(payload[p]).version),"不允许降低插件版本。");
          changes[p] = {old,next:payload[p]};
        }
      }
      return {changes,skipped};
    }
    async function install(from, to, payload, activate) {
      const {changes,skipped}=plan(from,to,payload);
      return commit(from,to,changes,skipped,activate);
    }
    async function rollback(version, activate) {
      ensure(backup(version),"没有这个版本可用的上次备份。");
      const j = journal(previous), b = trusted(j.to), changes = {}, skipped = [];
      for (const [p,next] of Object.entries(j.saved)) {
        const old = read(p);
        if (p.endsWith(".css") && (old===null || hash(old)!==b.files[p])) { skipped.push(p); continue; }
        ensure(old!==null && hash(old)===b.files[p],"升级后插件文件有变化，已停止回退。");
        changes[p]={old,next};
      }
      return commit(j.to,j.from,changes,skipped,activate);
    }
    return {plan,install,rollback,backup,current,pending,recover};
  }
  return { files, verify, latest, newer, download, getRelease, storeAt, legacy, hash, validate };
}
"use strict";

// No network work on plugin load. The first opened workbench can check public
// release metadata. Never save updater state through the plugin's data.json.
function createKitPanel(plugin, obsidian, load, config, createKit) {
  const app = plugin.app, id = "daniel-daily-hub", version = config.version;
  const views = () => app.workspace.getLeavesOfType("daniel-daily-hub-view").map(leaf => leaf.view);
  const lock = Symbol.for("daniel-daily-kit.updating");
  const key = "daniel-daily-kit-1:" + (app.appId || app.vault.getName());
  const state = {busy:false,auto:true,checked:0,latest:null,message:"",available:null,backup:null,restart:null};
  let kit,store,root,disposed=false;
  const notify = s => new obsidian.Notice(s,6500);
  function message(error) {
    // No request headers, vault paths or response bodies in the panel.
    return error?.message && /^[\u4e00-\u9fff]/.test(error.message)
      ? error.message : "操作未完成。请检查网络、文件权限和版本，原笔记不受影响。";
  }
  function persist() {
    try {
      const {checked,auto,latest,available}=state;
      window.localStorage.setItem(key,JSON.stringify({checked,auto,latest,available}));
    } catch { /* private window */ }
  }
  function syncBackup(){
    state.backup=null;
    if (!store) return;
    try { state.backup = store.backup(version); }
    catch { state.message="本地备份未通过校验。请先保留备份并核对版本。"; }
  }
  function init() {
    if (!obsidian.Platform?.isDesktopApp || !app.vault.adapter?.getBasePath) return;
    const path=load("path"), conf=app.vault.configDir;
    if (typeof conf !== "string" || !/^\.[^.\\/][^\\/]*$/.test(conf)) return;
    root=path.join(app.vault.adapter.getBasePath(),conf);
    if (plugin.manifest.dir && path.resolve(app.vault.adapter.getBasePath(),plugin.manifest.dir) !== path.join(root,"plugins",id)) return;
    kit=createKit(load,config);
    store=kit.storeAt(root);
    if(!app[lock] && store.pending()) {
      try {
        if(store.recover()) { state.restart="恢复后请重启 Obsidian。"; notify("上次写入未完成，已恢复旧文件。请重启 Obsidian。"); }
      } catch(e) { state.message=message(e); }
    }
    try {
      const cache=JSON.parse(window.localStorage.getItem(key)||"{}");
      state.auto=cache.auto!==false;
      if (Number.isFinite(cache.checked) && cache.checked<=Date.now()) state.checked=cache.checked;
      if(cache.available) {
        const r=kit.verify(cache.available);
        if(kit.newer(r.version,version)) state.available=cache.available;
      }
      if(cache.latest && /^\d+\.\d+\.\d+$/.test(cache.latest)) state.latest=cache.latest;
    } catch { state.checked=0; state.available=null; }
    syncBackup();
  }
  try { init(); } catch(e) { state.message=message(e);store=null; }
  async function fetchText(url) {
    let timer;
    try {
      const result=await Promise.race([
        obsidian.requestUrl({url,method:"GET",throw:false}),
        new Promise((_,reject)=>{timer=window.setTimeout(()=>reject(Error("GitHub 暂时没有响应，稍后可重试。")),20000);})
      ]);
      if(result.status!==200 || typeof result.text!=="string" || result.text.length > 2*1024*1024)
        throw Error("暂时无法取得完整的官方文件，请稍后重试。");
      return result.text;
    } finally { window.clearTimeout(timer); }
  }
  function redraw() {
    if(disposed) return;
    for(const view of views()) if(view.kitHost) paint(view.kitHost);
  }
  async function check() {
    if(!store || state.busy || disposed || state.restart || app[lock]) return;
    state.busy=true; state.checked=Date.now(); state.message="正在检查公开版本…";
    state.available=null;state.latest=null;persist();redraw();
    try {
      const data=await kit.latest(fetchText);
      if(disposed) return;
      state.latest=data.current||data.release.version;
      state.available=data.release?data:null;
      state.message="";
    } catch(e) { state.message=message(e); }
    finally { state.busy=false; if(!disposed) persist(); redraw(); }
  }
  function safeToSwitch() {
    if(disposed || !app[lock]) throw Error("工作台已关闭，已取消安装。");
    if(plugin.isFocusRunning() || views().some(v => v.saving || v.draft?.trim() || v.newProject?.trim() || v.newCollaborator?.trim()))
      throw Error("先记下工作台草稿并结束专注，再切换版本。");
  }
  async function switchVersion(back) {
    if(!store || disposed || state.busy || app[lock] || state.restart || (!back && !state.available)) return;
    state.busy=true;app[lock]=true;
    state.message=back?"正在核对本地备份…":"正在下载并校验文件…";redraw();
    let switched, reload=false, reopen=false;
    const manager=app.plugins;
    const activate = async (paths,restore) => {
      // Never toggle a disabled plugin or restart rollover while a diary is open.
      // Fall back to restart if the host can't safely reload just this one view.
      if(!restore) {
        reload=paths.every(p=>p.startsWith("plugins/"+id+"/") || p.startsWith("snippets/")) &&
          !!manager?.manifests?.[id] && typeof manager.disablePlugin==="function" &&
          typeof manager.enablePlugin==="function" && manager.plugins?.[id]===plugin;
        reopen=views().length>0;
      }
      if(!reload) return;
      if(manager.plugins[id]) await manager.disablePlugin(id);
      const path=load("path");
      const meta=JSON.parse(load("fs").readFileSync(path.join(root,"plugins",id,"manifest.json"),"utf8"));
      if(meta.id!==id) throw Error("插件目录不匹配。");
      manager.manifests[id]={...manager.manifests[id],...meta};
      await manager.enablePlugin(id);
      const next=manager.plugins[id];
      if(!next || next.manifest?.version!==meta.version || (next===plugin && !restore)) throw Error("工作台没有载入预期版本。");
    };
    try {
      safeToSwitch();
      await plugin.colorWrite;
      if(store.pending()) {
        if(store.recover()) { state.restart="已恢复旧文件，请重启 Obsidian。";return; }
      }
      if(back){
        safeToSwitch();
        switched=await store.rollback(version,activate);
      } else {
        const next=state.available, r=kit.verify(next);
        if(!obsidian.requireApiVersion?.(r.minApp)) throw Error("请先升级 Obsidian 到 "+r.minApp+" 或更新版本。");
        const from=store.current(version)||await kit.getRelease(version,fetchText);
        const payload=await kit.download(from,next,fetchText);
        for (const [p,text] of Object.entries(payload)) if(p.endsWith("/manifest.json") && !obsidian.requireApiVersion(JSON.parse(text).minAppVersion))
          throw Error("当前 Obsidian 版本过低，请先更新应用。");
        safeToSwitch();
        switched=await store.install(from,next,payload,activate);
      }
      const note=switched.skipped.length?" 已保留自定义或缺少的样式和未安装项。":"";
      state.message=(back?"已回退到 ":"已更新到 ")+"v"+switched.version+"。"+note;
      if (!reload) state.restart=state.message+" 请重启 Obsidian 生效。";
      notify(state.restart||state.message);
    } catch(e) {
      state.message=message(e);notify(state.message);
    } finally {
      delete app[lock];state.busy=false;
      const live=manager?.plugins?.[id];
      if(reload && live) {
        live.kitPanel?.sync();
        try { if(reopen) await live.openHub?.(); } catch { notify("请从命令面板重新打开日记工作台。"); }
      }
      syncBackup();redraw();
    }
  }
  function paint(host) {
    const wasOpen=host.querySelector("details")?.open;
    host.empty();
    const box=host.createEl("details",{cls:"daniel-kit-panel"});
    box.open=wasOpen ?? !!state.available;
    const heading=box.createEl("summary");
    // Scroll only when the reader opens the controls at the bottom of a short pane.
    heading.addEventListener("click",()=>{
      if(!box.open) window.requestAnimationFrame?.(()=>{
        if(box.open && box.isConnected) box.scrollIntoView?.({block:"nearest"});
      });
    });
    heading.createSpan({text:"工具箱 · v"+version});
    const ver=state.available?.release?.version;
    heading.createEl("small",{text:state.restart?"待重启":ver?"新版本 v"+ver:"版本与更新"});
    function paragraph(text, cls="") { return box.createDiv({text,cls:"daniel-kit-message "+cls}); }
    if(!store) { paragraph(state.message || "在电脑端打开工作台即可更新和回退。");return; }
    if(state.restart) {paragraph(state.restart);return;}
    const target=ver?"可更新到 v"+ver:state.latest?(state.latest===version?"已是最新正式版":"公开版 v"+state.latest+"，当前版本较新。"):"可手动检查 GitHub 正式版。";
    const msg=paragraph(state.message || target);msg.setAttribute("role","status");
    if(ver) for(const note of state.available.release.notes) paragraph("· "+note);
    const buttons=box.createDiv({cls:"daniel-kit-actions"});
    function action(text,fn,active=false) {
      const button=buttons.createEl("button",{text,cls:active?"mod-cta":"",attr:{type:"button"}});
      button.disabled=state.busy||!!app[lock];button.addEventListener("click",fn);
    }
    let pending;
    try { pending=store.pending(); }
    catch(e) { msg.textContent=message(e); return; }
    if(pending && !app[lock]) {
      action("恢复未完成的更新",()=>switchVersion(true));return;
    }
    if(ver) action("更新到 v"+ver,()=>switchVersion(false),true);
    action("检查更新",check);
    if(state.backup)action("回退到 v"+state.backup,()=>switchVersion(true));
    if(state.backup==="1.0.0")paragraph("回到 v1.0.0 后，这组按钮会消失。再次升级需用首次升级包。");
    if(ver || state.backup)paragraph("只替换官方程序和未改过的样式。保留笔记、模板和个人设置。");
    const label=box.createEl("label",{cls:"daniel-kit-option"});
    const auto=label.createEl("input",{attr:{type:"checkbox"}});auto.checked=state.auto;
    auto.addEventListener("change",()=>{ state.auto=auto.checked;persist();redraw(); });
    label.createSpan({text:"打开工作台时每天检查一次 GitHub"});
    paragraph("只查版本，点更新才下载程序。多设备同步时请在一台电脑上操作。");
  }
  return {
    mount(host) {
      paint(host);
      if(store && state.auto && Date.now()-state.checked>=86400000 && !app[lock] && !state.restart)
        void check();
    },
    sync(){ syncBackup();redraw(); },
    close(){ disposed=true; }
  };
}
const config = {
  "version": "1.1.0",
  "repository": "Danielhan626/obsidian-daily-kit",
  "publicKey": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAk3EclVXSJ8UapkvQiAlX8xAMheoOMv3IvNtdjARTqQo=\n-----END PUBLIC KEY-----\n",
  "legacy": {
    "plugins/daily-note-links/main.js": "4242a338da0ae2a52912f4811098b518c1d1c5047d01d43e43ae9e9465a973ee",
    "plugins/daily-note-links/manifest.json": "8a1d78704fabe7593a76ab0ae478472100f63c49aabce9d6df67172c490f44d8",
    "plugins/daily-note-links/styles.css": "3e9b9b3e3e3de9720aa017a87e7cb0995b3b024f504fe8d02182721b0030c69b",
    "plugins/daily-task-rollover/main.js": "730027620f6407d7c5ee00687f4a6434827334c637adf5d82412cfbff192d965",
    "plugins/daily-task-rollover/manifest.json": "22f269cb3cb0330b6b968d857bca7f890808a60db78b2d1683dc4790aa05fb5e",
    "plugins/daily-task-rollover/styles.css": "76907a62d54263935e7c72e754d8d92112bcbb8d6e978db3f694d3398a8f926f",
    "plugins/daniel-daily-hub/main.js": "56d2fb3c6861de73c5a63c20ce09c673fffb1b7009dbe73b2958747863dbed76",
    "plugins/daniel-daily-hub/manifest.json": "c36661706c5dcafc561c4dfa6a5200bd69533e47b9e65ac771adb0ae45e91091",
    "plugins/daniel-daily-hub/styles.css": "f671f6daa2c520b652682328bcfb8cb3143ad2920a671686a36ec5ded7b438fd",
    "snippets/daniel-daily-vivid.css": "2cff480baeeff050b5f98c2d1a7b26024878d774ec9ec22ad9c29a7fbb349fbb",
    "snippets/daniel-workspace-polish.css": "d6d84f9f6377b914de172996b3bd94c01c122028bf9c134d404efd94dd2cae2a"
  }
};
const VIEW = "daniel-daily-hub-view";
const NEW_OPTION = Symbol("new");
const SELF = "我自己";

function choiceButtons(parent, label, className, options, choose, colors) {
  const choices = parent.createDiv({ cls: `daniel-hub-choices ${className}`, attr: { role: "group", "aria-label": label } });
  const buttons = options.map(([value, text, progress]) => {
    const button = choices.createEl("button", { cls: "daniel-hub-choice", attr: { type: "button" } });
    if (colors && value !== NEW_OPTION) {
      button.addClass("daniel-person-chip");
      button.style.setProperty("--dd-owner", colors.get(value) || "");
    }
    button.createSpan({ text });
    if (progress) {
      button.createEl("small", { text: progressLabel(progress) });
      if (progress.total > progress.done) {
        button.addClass("has-progress");
        button.style.setProperty("--completed", 100 * progress.done / progress.total + "%");
      }
    }
    button.addEventListener("click", () => choose(value));
    return { value, button };
  });
  return selected => {
    for (const { value, button } of buttons) button.setAttribute("aria-pressed", String(value === selected));
  };
}

function progressLabel(entry) {
  const parts = [];
  if (entry.total > entry.done) parts.push(entry.done + "/" + entry.total);
  if (entry.tomorrow) parts.push("明天 " + entry.tomorrow + " 项");
  return parts.join(" · ");
}

function renderProjectChoices(container, state, person, selected, choose) {
  container.empty();
  const stats = state.byPerson.get(person);
  const header = container.createDiv({ cls: "daniel-hub-progress-head", attr: { "aria-live": "polite" } });
  header.createEl("strong", { text: "项目进度 · " + (person || SELF) });
  const total = stats?.total ?? 0;
  const done = stats?.done ?? 0;
  header.createSpan({ text: "今日完成 " + done + "/" + total + " · 明天 " + (stats?.tomorrow ?? 0) + " 项" });

  const rows = new Map(stats?.rows.map(row => [row.name, row]));
  const visible = new Set(["普通待办", ...rows.keys(), ...state.emptyProjects]);
  if (selected && selected !== NEW_OPTION) visible.add(selected);
  const options = [...visible].map(name => [name === "普通待办" ? "" : name, name, rows.get(name)]);
  options.push([NEW_OPTION, "＋ 新增项目"]);
  const markProject = choiceButtons(container, "项目", "daniel-hub-project-choices", options, choose);
  markProject(selected);

  if (stats?.legacyRows.length) {
    const list = container.createDiv({ cls: "daniel-hub-legacy" });
    for (const entry of stats.legacyRows) {
      const line = list.createDiv({ cls: "daniel-hub-legacy-row" });
      line.createSpan({ text: entry.name });
      line.createSpan({ text: progressLabel(entry) });
    }
  }
  const others = state.projects.filter(name => !visible.has(name));
  if (others.length) {
    const details = container.createEl("details", { cls: "daniel-hub-other" });
    details.createEl("summary", { text: "其他项目（" + others.length + "）" });
    const showOther = choiceButtons(details, "其他项目", "daniel-hub-project-choices", others.map(name => [name, name]), choose);
    showOther(selected);
  }
}

class NoteLinkModal extends SuggestModal {
  constructor(app, onChoose) {
    super(app);
    this.onChoose = onChoose;
    this.files = app.vault.getMarkdownFiles();
    this.setPlaceholder("搜索笔记标题、文件名或路径…");
  }

  getSuggestions(query) { return searchNotes(this.files, this.app.metadataCache, query); }

  renderSuggestion(item, el) {
    el.createDiv({ cls: "daniel-hub-link-title", text: item.title });
    el.createDiv({ cls: "daniel-hub-link-path", text: item.file.path });
  }

  onChooseSuggestion(item) { this.onChoose(item); }
}

class ExternalLinkModal extends Modal {
  constructor(app, address, title, onInsert) {
    super(app);
    this.address = address;
    this.title = title;
    this.onInsert = onInsert;
  }

  onOpen() {
    this.titleEl.setText("添加外链");
    const form = this.contentEl.createEl("form");
    let address, title;
    new Setting(form).setName("网页地址").addText(text => {
      address = text.setPlaceholder("以 https:// 或 http:// 开头").setValue(this.address).inputEl;
      address.setAttribute("aria-label", "网页地址");
    });
    new Setting(form).setName("显示文字").setDesc("可选，留空时显示网址").addText(text => {
      title = text.setValue(this.title).inputEl;
      title.setAttribute("aria-label", "显示文字");
    });
    const error = form.createDiv({ attr: { role: "alert" } });
    const buttons = form.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消", attr: { type: "button" } })
      .addEventListener("click", () => this.close());
    buttons.createEl("button", { text: "插入外链", cls: "mod-cta", attr: { type: "submit" } });
    form.addEventListener("submit", event => {
      event.preventDefault();
      const link = externalLink(address.value, title.value);
      if (!link) {
        error.setText("请输入有效的实际网页地址。");
        address.setAttribute("aria-invalid", "true");
        address.focus();
        return;
      }
      this.close();
      this.onInsert(link);
    });
    address.focus();
  }

  onClose() { this.contentEl.empty(); }
}

class DailyHubView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.draft = "";
    this.project = "";
    this.newProject = "";
    this.region = "";
    this.collaborator = "";
    this.newCollaborator = "";
    this.target = TOMORROW;
    this.saving = false;
    this.sequence = 0;
  }

  getViewType() { return VIEW; }
  getDisplayText() { return "Daniel 日记工作台"; }
  getIcon() { return "layout-dashboard"; }

  async onOpen() { await this.render(); }
  async onClose() {
    this.sequence++;
    window.clearTimeout(this.editTimer);
  }

  editorChanged(editor, file) {
    if (!file || file.path !== this.file?.path) return;
    window.clearTimeout(this.editTimer);
    this.editTimer = window.setTimeout(() => {
      if (file.path === this.file?.path) this.render(file, editor.getValue());
    }, 120);
  }

  async render(file = this.plugin.latestDaily(), liveText) {
    const sequence = ++this.sequence;
    const body = liveText ?? (file ? await this.app.vault.read(file) : "");
    if (sequence !== this.sequence || this.saving) return;
    const current = file && this.plugin.dateFor(file) === this.plugin.today();
    // A save can repeat the live editor text. Commit its colors before skipping a redraw.
    const colors = liveText == null ? this.plugin.colors : this.plugin.colors.preview();
    for (const name of personHeadings(body).values()) colors.get(name);
    if (this.file === file && body === this.body && this.current === current) return;
    this.file = file;
    this.body = body;
    this.current = current;
    const state = workbenchState(body);
    const { projects, collaborators } = state;
    // A draft keeps its intended destination if the last task is checked elsewhere.
    const finished = state.byPerson.get(this.collaborator)?.finished;
    if (this.project && this.project !== NEW_OPTION && (!projects.includes(this.project) || finished?.has(this.project))) {
      if (this.draft.trim()) {
        this.newProject = this.project;
        this.project = NEW_OPTION;
      } else {
        this.project = this.region = "";
      }
    }
    if (this.collaborator && this.collaborator !== NEW_OPTION && !collaborators.includes(this.collaborator)) {
      if (this.draft.trim()) {
        this.newCollaborator = this.collaborator;
        this.collaborator = NEW_OPTION;
      } else {
        this.collaborator = "";
      }
    }
    const root = this.contentEl;
    const scrollTop = root.scrollTop;
    const active = root.ownerDocument.activeElement;
    const editing = root.contains(active) && active.matches("textarea,input") ? active : null;
    root.empty();
    root.addClass("daniel-hub");
    const hero = root.createDiv({ cls: "daniel-hub-hero" });
    hero.createEl("strong", { text: file ? this.plugin.dateFor(file) : "还没有日记" });
    if (file) {
      const open = hero.createEl("button", { text: current ? "打开今日日记" : "打开最近日记" });
      open.addEventListener("click", () => this.app.workspace.getLeaf(false).openFile(file));
    }
    const capture = root.createDiv({ cls: "daniel-hub-capture" });
    const showColumn = choiceButtons(capture, "要记入的栏目", "daniel-hub-column-choices", [TODAY, IDEAS, TOMORROW].map(name => [name, name]), value => {
      this.target = value;
      updateCapture();
    });
    const taskFields = capture.createDiv({ cls: "daniel-hub-task-fields" });
    taskFields.createDiv({ cls: "daniel-hub-field-label", text: "合作人" });
    const people = [["", SELF], ...collaborators.map(name => [name, name]), [NEW_OPTION, "＋ 新增合作人"]];
    const showCollaborator = choiceButtons(taskFields, "合作人", "daniel-hub-collaborator-choices", people, value => {
      if (this.collaborator !== value) {
        this.collaborator = value;
        if (!this.draft.trim() && this.project !== NEW_OPTION) this.project = this.region = "";
        updateProgress();
        updateFields();
      }
      if (value === NEW_OPTION) newCollaborator.focus();
    }, colors);
    const newCollaborator = taskFields.createEl("input", { type: "text", placeholder: "输入合作人姓名", attr: { "aria-label": "新合作人姓名" } });
    newCollaborator.value = this.newCollaborator;
    const progress = taskFields.createDiv({ cls: "daniel-hub-progress" });
    const collaboratorName = () => this.collaborator === NEW_OPTION ? this.newCollaborator.trim() : this.collaborator;
    const updateProgress = () => {
      const selected = collaboratorName();
      const person = selected === SELF ? "" : selected;
      const ink = (this.collaborator === NEW_OPTION ? colors.preview() : colors).get(person);
      progress.style.setProperty("--dd-owner", ink || "");
      newCollaborator.style.setProperty("--dd-owner", ink || "");
      renderProjectChoices(progress, state, person, this.project, chooseProject);
    };
    const chooseProject = value => {
      if (this.project !== value) {
        this.project = value;
        this.region = "";
        updateProgress();
        updateFields();
      }
      if (this.project === NEW_OPTION) newProject.focus();
    };
    const newProject = taskFields.createEl("input", { type: "text", placeholder: "输入新项目名", attr: { "aria-label": "新项目名" } });
    newProject.value = this.newProject;
    taskFields.createDiv({ cls: "daniel-hub-field-label", text: "地区" });
    const regions = [["", "通用"], ["大陆", "大陆"], ["海外", "海外"]];
    const showRegion = choiceButtons(taskFields, "地区", "daniel-hub-region-choices", regions, value => {
      this.region = value;
      showRegion(value);
    });
    const projectName = () => this.project === NEW_OPTION ? this.newProject.trim() : this.project;
    const updateFields = () => {
      showRegion(this.region);
      showCollaborator(this.collaborator);
      newProject.style.display = this.project === NEW_OPTION ? "" : "none";
      newCollaborator.style.display = this.collaborator === NEW_OPTION ? "" : "none";
    };
    newProject.addEventListener("input", () => { this.newProject = newProject.value; });
    newCollaborator.addEventListener("input", () => {
      this.newCollaborator = newCollaborator.value;
      updateProgress();
    });
    updateProgress();
    updateFields();
    const contentLabel = capture.createDiv({ cls: "daniel-hub-field-label" });
    const note = capture.createEl("textarea", { placeholder: "每行一项任务；可用缩进拆成子任务。点击下方“内链”搜索已有笔记。", attr: { "aria-label": "新内容" } });
    note.value = this.draft;
    note.addEventListener("input", () => { this.draft = note.value; });
    note.addEventListener("keydown", event => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape") {
        note.blur();
        return;
      }
      if (event.key !== "Tab") return;
      event.preventDefault();
      event.stopPropagation();
      const edit = indentSelection(note.value, note.selectionStart, note.selectionEnd, event.shiftKey);
      if (!edit) return;
      const direction = note.selectionDirection;
      const scroll = note.scrollTop;
      note.setSelectionRange(edit.from, edit.to);
      // Native insertion keeps the edit in the textarea's undo stack on desktop.
      const doc = note.ownerDocument;
      if (!doc.execCommand?.("insertText", false, edit.insert)) {
        note.setRangeText(edit.insert, edit.from, edit.to);
      }
      note.setSelectionRange(edit.start, edit.end, direction);
      note.scrollTop = scroll;
      this.draft = note.value;
    });
    const toolbar = capture.createDiv({ cls: "daniel-hub-markdown-tools" });
    const tool = (label, action) => toolbar.createEl("button", { text: label, attr: { type: "button" } }).addEventListener("click", action);
    tool("内链 · 搜索笔记", () => this.openNoteSearch(note));
    tool("外链 🔗", () => this.openExternalLink(note));
    tool("加粗", () => this.insertMarkdown(note, "**", "**", "文字"));
    tool("列表", () => this.insertLinePrefix(note, "- "));
    tool("待办", () => this.insertLinePrefix(note, "- [ ] "));
    tool("引用", () => this.insertLinePrefix(note, "> "));
    const hint = capture.createDiv({ cls: "daniel-hub-muted" });
    const edit = capture.createEl("button", { text: "打开今日日记完整编辑", cls: "daniel-hub-edit-note", attr: { type: "button" } });
    edit.disabled = !current;
    edit.addEventListener("click", () => this.plugin.openDailySection(file, this.target));
    const add = capture.createEl("button", { text: "记入今日日记", cls: "mod-cta" });
    add.disabled = !current || this.saving;
    add.addEventListener("click", async () => {
      if (!current || this.saving || !this.draft.trim()) return;
      const { target, draft } = this;
      const isTask = target !== IDEAS;
      const projectTitle = isTask ? projectName() : "";
      const partner = isTask ? collaboratorName() : "";
      const market = isTask ? this.region : "";
      if (isTask && this.project === NEW_OPTION && !projectTitle) {
        new Notice("请填写新项目名，或点“普通待办”");
        newProject.focus();
        return;
      }
      if (isTask && this.collaborator === NEW_OPTION && !partner) {
        new Notice("请填写合作人姓名，或选择“我自己”");
        newCollaborator.focus();
        return;
      }
      this.saving = true;
      add.disabled = true;
      try {
        const route = projectTitle || (market ? "普通待办" : "");
        await this.app.vault.process(file, text => appendEntry(text, target, draft, partner || SELF, route, market));
        if (isTask && this.project === NEW_OPTION && projectName() === projectTitle) {
          this.project = projectTitle === "普通待办" ? "" : projectTitle;
          this.newProject = "";
        }
        if (this.draft === draft) {
          this.draft = "";
          if (isTask && this.region === market) this.region = "";
          if (isTask && collaboratorName() === partner && this.collaborator === NEW_OPTION) {
            this.collaborator = partner === SELF ? "" : partner;
            this.newCollaborator = "";
          }
        }
        new Notice("已记入今日日记");
      } catch (error) {
        console.error("Daniel 日记工作台：写入失败", error);
        new Notice(error.message || "写入失败，原日记未改动");
      } finally {
        this.saving = false;
        this.body = undefined;
        if (add.isConnected) add.disabled = !current;
        if (this.contentEl.isConnected) await this.render();
      }
    });
    if (!current) capture.createDiv({ cls: "daniel-hub-muted", text: "先从命令面板执行「打开今天的日记」，再来补充内容。" });
    const updateCapture = () => {
      showColumn(this.target);
      const tasks = this.target !== IDEAS;
      taskFields.style.display = tasks ? "" : "none";
      contentLabel.setText(tasks ? "写任务" : "写想法或学习");
      note.placeholder = tasks
        ? "每行一项任务；可用缩进拆成子任务。点击下方“内链”搜索已有笔记。"
        : "写下学习或想法；支持多行 Markdown，点击下方“内链”搜索已有笔记。";
      hint.setText(tasks
        ? "每行一项任务。Tab 缩进，Shift + Tab 退一级，可选中多行一起调整。"
        : "发现和学习直接记入今日日记。短内容写标题、链接和一句收获；长资料才建独立笔记，并用“内链”关联。");
    };
    updateCapture();

    root.createEl("h4", { text: "专注一会儿" });
    const focus = root.createDiv({ cls: "daniel-hub-focus" });
    this.clock = focus.createEl("strong", { text: "25:00" });
    focus.createDiv({ cls: "daniel-hub-muted", text: "计时只在本机运行，不写入日记。" });
    this.focusStatus = focus.createDiv({ cls: "daniel-hub-focus-status", attr: { "aria-live": "polite" } });
    const controls = focus.createDiv({ cls: "daniel-hub-focus-actions" });
    this.focusStart = controls.createEl("button", { text: "开始 25 分钟", cls: "mod-cta", attr: { type: "button" } });
    this.focusStart.addEventListener("click", () => this.plugin.startFocus());
    this.focusStop = controls.createEl("button", { text: "结束", attr: { type: "button" } });
    this.focusStop.addEventListener("click", () => this.plugin.stopFocus());
    this.updateClock();
    this.kitHost = root.createDiv({ cls: "daniel-kit" });
    this.plugin.kitPanel?.mount(this.kitHost);
    root.scrollTop = scrollTop;
    if (editing) {
      const next = [note, newProject, newCollaborator].find(element =>
        element.getAttribute("aria-label") === editing.getAttribute("aria-label"));
      if (next && next.style.display !== "none") {
        next.focus({ preventScroll: true });
        next.setSelectionRange(editing.selectionStart, editing.selectionEnd);
      }
    }
  }

  updateClock() {
    if (!this.clock) return;
    const remaining = this.plugin.remainingSeconds();
    this.clock.setText(`${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(remaining % 60).padStart(2, "0")}`);
    const running = this.plugin.isFocusRunning();
    this.focusStatus?.setText(running ? "专注中 · 计时正在进行" : "尚未开始");
    if (this.focusStart) this.focusStart.disabled = running;
    if (this.focusStop) this.focusStop.disabled = !running;
  }

  insertMarkdown(note, before, after, placeholder) {
    const start = note.selectionStart;
    const end = note.selectionEnd;
    const value = note.value.slice(start, end) || placeholder;
    note.setRangeText(before + value + after, start, end, "end");
    this.draft = note.value;
    note.focus();
    note.setSelectionRange(start + before.length, start + before.length + value.length);
  }

  openNoteSearch(note) {
    const { start, end } = linkReplacementRange(note.value, note.selectionStart, note.selectionEnd);
    new NoteLinkModal(this.app, item => {
      const link = noteLink(item.file, item.title);
      note.setRangeText(link, start, end, "end");
      this.draft = note.value;
      note.focus();
    }).open();
  }

  openExternalLink(note) {
    const draft = note.value;
    const start = note.selectionStart;
    const end = note.selectionEnd;
    const selected = draft.slice(start, end);
    const address = webAddress(selected);
    new ExternalLinkModal(this.app, address || "", address ? "" : selected.replace(/\r?\n|\r/g, " "), link => {
      const input = this.contentEl.querySelector("textarea");
      if (!input || input.value !== draft) {
        new Notice("草稿已更新，请重新选择插入位置");
        return;
      }
      input.setRangeText(link, start, end, "end");
      this.draft = input.value;
      input.focus();
    }).open();
  }

  insertLinePrefix(note, prefix) {
    const start = note.selectionStart ? note.value.lastIndexOf("\n", note.selectionStart - 1) + 1 : 0;
    const position = start + note.value.slice(start).match(/^[ \t]*/)[0].length;
    note.setRangeText(prefix, position, position, "end");
    this.draft = note.value;
    note.focus();
  }
}

module.exports = class DanielDailyHub extends Plugin {
  async onload() {
    this.focusEnd = 0;
    this.settings = await this.loadData() ?? {};
    this.colors = new PersonColors(this.settings.personColorKeys, () => this.saveColors());
    this.registerPersonStyles();
    this.kitPanel = createKitPanel(this, require("obsidian"), require, config, createKit);
    this.registerView(VIEW, leaf => new DailyHubView(leaf, this));
    this.addRibbonIcon("layout-dashboard", "打开 Daniel 日记工作台", () => this.openHub());
    this.addCommand({ id: "open-daily-hub", name: "打开日记工作台", callback: () => this.openHub() });
    this.addCommand({ id: "start-focus", name: "开始 25 分钟专注", callback: () => this.startFocus() });
    this.addCommand({ id: "stop-focus", name: "结束专注计时", callback: () => this.stopFocus() });
    this.registerEvent(this.app.workspace.on("editor-change", (editor, info) => {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) leaf.view.editorChanged(editor, info.file);
    }));
    this.registerEvent(this.app.vault.on("modify", file => {
      if (this.dateFor(file)) this.refresh();
    }));
    this.registerEvent(this.app.vault.on("create", file => {
      if (this.dateFor(file)) this.refresh();
    }));
    this.registerEvent(this.app.vault.on("delete", file => {
      if (this.dateFor(file)) this.refresh();
    }));
    this.registerInterval(window.setInterval(() => {
      if (this.focusEnd && this.remainingSeconds() === 0) {
        this.focusEnd = 0;
        new Notice("25 分钟专注完成，休息一下。", 6000);
      }
      this.refreshFocus();
    }, 1000));
  }

  saveColors() {
    // Coalesce an entire diary's new names into one write. Never write to Markdown.
    if (this.colorSavePending) return;
    this.colorSavePending = true;
    this.colorWrite = (this.colorWrite || Promise.resolve()).then(async () => {
      this.colorSavePending = false;
      this.settings.personColorKeys = this.colors.keys();
      await this.saveData(this.settings);
    }).catch(error => {
      console.error("Daniel 日记工作台：合作人配色未保存", error);
      new Notice("合作人配色暂时无法保存，日记内容不受影响。");
    });
  }

  registerPersonStyles() {
    // Handwritten headings are saved even when the right sidebar has been closed.
    this.registerEvent(this.app.metadataCache.on("changed", (file, text) => {
      if (file === this.app.workspace.getActiveFile() && this.dateFor(file)) {
        for (const name of personHeadings(text).values()) this.colors.get(name);
      }
    }));
    let lastText, lastPeople;
    this.registerMarkdownPostProcessor((element, context) => {
      const heads = element.querySelectorAll("h3");
      if (!heads.length) return;
      const file = this.app.vault.getAbstractFileByPath(context.sourcePath);
      if (!this.dateFor(file)) return;
      for (const head of heads) {
        const section = context.getSectionInfo(head);
        if (section?.text && section.text !== lastText) {
          lastText = section.text;
          lastPeople = personHeadings(lastText);
          for (const name of lastPeople.values()) this.colors.get(name);
        }
        let name = section?.text && lastPeople.get(section.lineStart);
        // Some preview blocks provide only a fragment, not the full source.
        if (!name) {
          const outline = this.app.metadataCache.getFileCache(file)?.headings ?? [];
          const title = head.getAttribute("data-heading") || head.textContent.trim();
          const index = outline.findIndex(h => h.level === 3 && h.heading === title &&
            (!section || (h.position.start.line >= section.lineStart && h.position.start.line <= section.lineEnd)));
          if (index < 0 || title.startsWith("项目 · ")) continue;
          const parent = outline.slice(0, index).reverse().find(h => h.level <= 2);
          if (parent?.level !== 2 || ![TODAY, TOMORROW].some(t => sectionHeadingMatches(parent.heading, t))) continue;
          name = title;
        }
        if (!name) continue;
        head.classList.add("daniel-person-heading");
        head.style.setProperty("--dd-owner", this.colors.get(name) || "");
      }
    });

    let cm;
    try { cm = require("@codemirror/view"); } catch { return; }
    const { Decoration, ViewPlugin } = cm;
    if (!Decoration || !ViewPlugin || !editorInfoField) return;
    const plugin = this;
    function decorate(view, file, preview) {
      if (!plugin.dateFor(file)) return Decoration.none;
      const doc = view.state.doc, ranges = [];
      const colors = preview ? plugin.colors.preview() : plugin.colors;
      for (const [index, name] of personHeadings(doc.toString())) {
        const ink = colors.get(name);
        const attributes = { class: "daniel-person-heading" };
        if (ink) attributes.style = "--dd-owner:" + ink;
        ranges.push(Decoration.line({ attributes }).range(doc.line(index + 1).from));
      }
      return Decoration.set(ranges);
    }
    this.registerEditorExtension(ViewPlugin.fromClass(class {
      constructor(view) {
        this.file = view.state.field(editorInfoField, false)?.file;
        this.headings = decorate(view, this.file, false);
      }
      update(update) {
        const file = update.state.field(editorInfoField, false)?.file;
        if (update.docChanged || file !== this.file) {
          this.headings = decorate(update.view, file, file === this.file);
          this.file = file;
        }
      }
    }, { decorations: value => value.headings }));
  }

  options() { return this.app.internalPlugins?.getPluginById?.("daily-notes")?.instance?.options ?? {}; }
  today() { return window.moment().format("YYYY-MM-DD"); }
  dateFor(file) {
    if (file?.extension !== "md") return null;
    const options = this.options();
    const root = (options.folder ?? "03-每日记录").replace(/^\/+|\/+$/g, "");
    if (root && !file.path.startsWith(root + "/")) return null;
    const relative = file.path.slice(root ? root.length + 1 : 0, -3);
    const format = options.format || "YYYY-MM/YYYY-MM-DD";
    const date = window.moment(relative, format, true);
    return date.isValid() && date.format(format) === relative ? date.format("YYYY-MM-DD") : null;
  }

  latestDaily() {
    const today = this.today();
    return this.app.vault.getMarkdownFiles()
      .map(file => ({ file, date: this.dateFor(file) }))
      .filter(item => item.date && item.date <= today)
      .sort((a, b) => b.date.localeCompare(a.date))[0]?.file;
  }

  async openHub() {
    const leaf = this.app.workspace.getLeavesOfType(VIEW)[0] ?? this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf(true);
    await leaf.setViewState({ type: VIEW, active: true });
    this.app.workspace.revealLeaf(leaf);
  }

  async openDailySection(file, target) {
    if (!file) return;
    const leaf = this.app.workspace.getLeaf(true);
    await leaf.openFile(file);
    this.app.workspace.revealLeaf(leaf);
    const editor = leaf.view?.editor;
    if (!editor) return;
    const lines = editor.getValue().split(/\r?\n/);
    const heading = lines.findIndex(line => {
      const match = /^ {0,3}##\s+(.+?)\s*#*\s*$/.exec(line);
      return match && sectionHeadingMatches(match[1], target);
    });
    if (heading >= 0) editor.setCursor({ line: Math.min(heading + 1, lines.length - 1), ch: 0 });
    editor.focus();
  }

  refresh() { for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) leaf.view.render(); }
  refreshFocus() { for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) leaf.view.updateClock(); }
  isFocusRunning() { return this.focusEnd > Date.now(); }
  startFocus() {
    if (this.isFocusRunning()) return;
    this.focusEnd = Date.now() + 25 * 60 * 1000;
    this.refreshFocus();
    new Notice("已开始 25 分钟专注");
  }
  stopFocus() {
    if (!this.focusEnd) return;
    this.focusEnd = 0;
    this.refreshFocus();
    new Notice("专注计时已结束");
  }
  remainingSeconds() { return this.focusEnd ? Math.max(0, Math.ceil((this.focusEnd - Date.now()) / 1000)) : 25 * 60; }
  onunload() { this.kitPanel?.close(); this.focusEnd = 0; this.app.workspace.detachLeavesOfType(VIEW); }
};
