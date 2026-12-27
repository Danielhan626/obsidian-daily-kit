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


const config={"version":"1.1.0","repository":"Danielhan626/obsidian-daily-kit","publicKey":"-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAk3EclVXSJ8UapkvQiAlX8xAMheoOMv3IvNtdjARTqQo=\n-----END PUBLIC KEY-----\n","legacy":{"plugins/daily-note-links/main.js":"4242a338da0ae2a52912f4811098b518c1d1c5047d01d43e43ae9e9465a973ee","plugins/daily-note-links/manifest.json":"8a1d78704fabe7593a76ab0ae478472100f63c49aabce9d6df67172c490f44d8","plugins/daily-note-links/styles.css":"3e9b9b3e3e3de9720aa017a87e7cb0995b3b024f504fe8d02182721b0030c69b","plugins/daily-task-rollover/main.js":"730027620f6407d7c5ee00687f4a6434827334c637adf5d82412cfbff192d965","plugins/daily-task-rollover/manifest.json":"22f269cb3cb0330b6b968d857bca7f890808a60db78b2d1683dc4790aa05fb5e","plugins/daily-task-rollover/styles.css":"76907a62d54263935e7c72e754d8d92112bcbb8d6e978db3f694d3398a8f926f","plugins/daniel-daily-hub/main.js":"56d2fb3c6861de73c5a63c20ce09c673fffb1b7009dbe73b2958747863dbed76","plugins/daniel-daily-hub/manifest.json":"c36661706c5dcafc561c4dfa6a5200bd69533e47b9e65ac771adb0ae45e91091","plugins/daniel-daily-hub/styles.css":"f671f6daa2c520b652682328bcfb8cb3143ad2920a671686a36ec5ded7b438fd","snippets/daniel-daily-vivid.css":"2cff480baeeff050b5f98c2d1a7b26024878d774ec9ec22ad9c29a7fbb349fbb","snippets/daniel-workspace-polish.css":"d6d84f9f6377b914de172996b3bd94c01c122028bf9c134d404efd94dd2cae2a"}};
// This file is bundled together with the same offline installer used by the workbench.
async function bootstrap() {
  const fs=require("node:fs"), path=require("node:path");
  const kit=createKit(require,config);
  const [flag,vault,conf=".obsidian",...extra]=process.argv.slice(2);
  if (!["--check","--install","--rollback","--recover"].includes(flag) ||
      !vault || !path.isAbsolute(vault) || !/^\.[^.\\/][^\\/]*$/.test(conf) || extra.length) {
    throw Error("用法为 node FIRST-UPGRADE.cjs --check 或 --install 或 --rollback 或 --recover 后接带引号的笔记库绝对路径，可另附自定的隐藏配置目录名。请先关闭该库。");
  }
  const root=path.resolve(vault,conf);
  if (!fs.lstatSync(vault).isDirectory() || !fs.lstatSync(root).isDirectory()) throw Error("请指定已存在的本地 Obsidian 笔记库。");
  const store=kit.storeAt(root);
  if (flag==="--recover") {
    console.log(store.recover(true)?"上一次未完成的更新已恢复，重新打开 Obsidian。":"没有未完成的写入。");
    return;
  }
  if (store.pending()) throw Error("另一个窗口可能正在升级。确认完全退出后，用 --recover 恢复。");
  if (flag==="--rollback") {
    const result=await store.rollback(config.version);
    console.log("已回到 v"+result.version+"，个人设置未改动。");return;
  }
  const read=name=>{
    const parts=name.split("/");
    let filename=__dirname;
    for (const part of parts) {
      filename=path.join(filename,part);
      const st=fs.lstatSync(filename);
      if(st.isSymbolicLink() || (part===parts.at(-1) && (!st.isFile() || st.size>1048576))) throw Error("安装包内含异常文件。");
    }
    return fs.readFileSync(filename,"utf8");
  };
  const envelope=JSON.parse(read("kit-release.json"));
  const r=kit.verify(envelope,config.version);
  const files={};
  for(const name of kit.files){ files[name]=read(name); kit.validate(name,files[name],r); }
  if (flag==="--check") {
    const preview=store.plan(kit.legacy,envelope,files);
    console.log("安装包签名、程序文件及 v1.0.0 基线通过。尚未改动笔记库。");
    console.log("准备替换",Object.keys(preview.changes).join("、"));
    if(preview.skipped.length) console.log("保留本地或缺少的项目",preview.skipped.join("、"));
    return;
  }
  const result=await store.install(kit.legacy,envelope,files);
  console.log("升级到 v"+result.version+" 完成。打开 Daniel 日记工作台底部的「版本与更新」。");
  console.log("已备份并更新",result.changed.join("、"));
  if(result.skipped.length) console.log("已跳过",result.skipped.join("、"));
  console.log("可回退到 v"+store.backup(result.version)+"。笔记、模板和原有设置均未写入。");
}
bootstrap().catch(e=>{ console.error("操作停止。",e.message); process.exitCode=1; });
