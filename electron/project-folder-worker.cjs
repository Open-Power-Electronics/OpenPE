// One query over a project folder, or over the names in a board folder. A worker
// keeps a large folder off the main process. It opens files for reading only.
const fs = require('node:fs');
const path = require('node:path');
const { isUtf8 } = require('node:buffer');
const { spawn, spawnSync } = require('node:child_process');
const { parentPort, workerData } = require('node:worker_threads');
const { privateEntry } = require('./project-directory.cjs');
const { readChunk } = require('./file-read.cjs');
const {
  isAgentRestrictedFile,
  isNativeDesignFile,
} = require('../server/generated/agent-file-policy-format.cjs');

const { query, folder, known, limits, deadline, git, hooksPath, cancelled } = workerData;
// Electron otherwise opens an .asar file in a user's folder as a directory.
process.noAsar = true;
const subject = query.kind === 'board' ? 'board folder' : 'project folder';

// Only these messages reach the Agent. Filesystem errors carry absolute paths.
class Refusal extends Error {}
function refuse(message) {
  throw new Refusal(message);
}
/** Time is up. A search still returns what it has. */
class Late extends Refusal {}
/** What Git ignores stays private, and so does everything that Git cannot check. */
class Withheld extends Refusal {
  constructor(reason, name = '') {
    const place = name ? `"${name}"` : `The ${subject}`;
    const other =
      query.kind === 'board' ? 'stop using the project folder' : 'choose another folder';
    const orOther = name ? '' : `, or ${other}`;
    super(
      {
        'no-git': `${place} is in a Git repository, but Git was not found. Its files stay private, because Git may ignore some of them. Install Git and restart OpenPE${orOther}.`,
        unreadable: `${place} is in a Git repository that Git could not read. Its files stay private, because Git may ignore some of them. Check the repository with Git${orOther}.`,
        ignored: `Git ignores the ${subject}, so its files stay private. To share them, ${other}.`,
      }[reason],
    );
    this.withheld = reason;
  }
}
const reasons = {
  private: 'Hidden, key, cache and backup files are not shared with the Agent.',
  design: 'KiCad files are not read from the project folder. Open the board to use its design.',
  restricted: 'Agent access to model contents and logs is unavailable.',
};

const now = () => Number(process.hrtime.bigint() / 1_000_000n);
const notes = new Set();
let gitProcess = null;
let interrupted = false;
function stopped() {
  interrupted ||= Atomics.load(cancelled, 0) === 1 || now() >= deadline;
  return interrupted;
}
const outOfTime = () =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline - now())));

// Every step of a path is checked alone. A folder can hold several boards, each
// with its own model, result and log folders. Office marks an open file with ~$.
function blocked(part) {
  if (privateEntry(part) || /^~\$|[\\:\x00-\x1f\x7f\ufffd]/.test(part)) return 'private';
  if (isNativeDesignFile(part)) return 'design';
  if (isAgentRestrictedFile(part)) return 'restricted';
  return '';
}

function lookup(file) {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

/** One unreadable item must not end a search of everything around it. */
function probe(file, failed = () => {}) {
  try {
    return lookup(file);
  } catch {
    failed();
    return null;
  }
}
/** When the disk does not say, Git has to. Nothing opens inside a locked folder anyway. */
function hasRepository(directory) {
  try {
    return Boolean(lookup(path.join(directory, '.git')));
  } catch (error) {
    return error.code !== 'EACCES';
  }
}

/** Without developer tools, Git on a Mac opens an installer window instead. */
function onlyInstaller() {
  if (process.platform !== 'darwin' || git !== 'git') return false;
  const found = process.env.PATH?.split(':').find((item) => probe(path.join(item, 'git')));
  if (found !== '/usr/bin') return false;
  const { stdout } = spawnSync('/usr/bin/xcode-select', ['-p'], {
    encoding: 'utf8',
    timeout: 1000,
  });
  return !stdout?.trim() || !probe(path.join(stdout.trim(), 'usr/bin/git'));
}
let installer;

// The system Git runs with fixed arguments, no hooks, no monitor and no index
// writes. Paths travel over standard input, never on the command line. The
// user's own Git settings apply, since they can name another ignore file.
function runGit(cwd, args, input = '') {
  installer ??= onlyInstaller();
  if (installer) return Promise.resolve({ missing: true });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)),
  );
  Object.assign(env, {
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_OPTIONAL_LOCKS: '0',
    // A damaged repository must not pass for a part of the one around it.
    GIT_CEILING_DIRECTORIES: path.dirname(repositoryAround(cwd)),
    LC_ALL: 'C',
  });
  return new Promise((resolve) => {
    const child = spawn(
      git,
      ['--no-pager', '-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${hooksPath}`, ...args],
      { cwd, env, windowsHide: true, shell: false },
    );
    gitProcess = child;
    const chunks = [];
    let size = 0;
    let warnings = '';
    const timer = setTimeout(() => child.kill(), Math.max(0, deadline - now()));
    const finish = (result) => {
      clearTimeout(timer);
      if (gitProcess === child) gitProcess = null;
      resolve(result);
    };
    child.stdout.on('data', (data) => {
      size += data.length;
      if (size > limits.gitBytes) child.kill();
      else chunks.push(data);
    });
    child.stderr.on('data', (data) => {
      if (warnings.length < 65536) warnings += data;
    });
    child.stdin.on('error', () => {});
    child.on('error', (error) =>
      finish({ missing: error.code === 'ENOENT' && Boolean(probe(cwd)) }),
    );
    child.on('close', (code) =>
      finish({
        code,
        fields: Buffer.concat(chunks).toString('utf8').split('\0').slice(0, -1),
        large: size > limits.gitBytes,
        // Git goes on without a rule file or folder that it may not open.
        unread: /^warning: unable to access /m.test(warnings),
        closed: Array.from(
          warnings.matchAll(/^warning: could not open directory '(.+)\/': /gm),
          ([, name]) => name,
        ),
      }),
    );
    child.stdin.end(input);
  });
}

let base = '';
let withoutGit = false;
/** Without an answer from Git, nothing that its rules could cover is shared. */
function unanswered(cwd, { missing, large }) {
  if (stopped()) throw Object.assign(new Late(limits.lateNote), { withheld: 'unreadable' });
  if (large) refuse('This folder holds too many files to search at once. Name a folder inside it.');
  withoutGit = Boolean(missing);
  const name = path.relative(base, cwd).split(path.sep).join('/');
  throw new Withheld(missing ? 'no-git' : 'unreadable', name.startsWith('..') ? '' : name);
}

// A Mac can store ü as u and ¨. Git joins the two in names that it finds, but not
// in these. Unlike NFC, it leaves signs such as the ohm alone.
const joined = (name) =>
  name.replace(/[\u1100-\u1112][\u1161-\u1175][\u11a8-\u11c2]?|\P{M}\p{M}+/gu, (letter) =>
    letter.normalize('NFC'),
  );
async function spelledForGit(cwd, names) {
  if (process.platform !== 'darwin' || names.every((name) => joined(name) === name)) return names;
  const setting = ['config', '-z', '--bool', '--get', 'core.precomposeunicode'];
  const { fields } = await runGit(cwd, setting);
  return fields?.[0] === 'true' ? names.map(joined) : names;
}

// A Git that cannot start may end like one that found nothing to ignore. So it
// has to answer for every name, with the file, line and text of the rule.
async function ignoredNames(cwd, names) {
  // Git reads these as patterns, and takes one that fits a tracked file as
  // tracked too. Without its index it answers for them from the rules alone.
  const [patterns = [], plain = []] = [true, false].map((wanted) =>
    names.filter((name) => /[*?[\\]/.test(name) === wanted),
  );
  if (patterns.length && plain.length)
    return [...(await ignoredNames(cwd, plain)), ...(await ignoredNames(cwd, patterns))];
  const args = ['check-ignore', '--verbose', '--non-matching', '-z', '--stdin'];
  if (patterns.length) args.push('--no-index');
  // A name that starts with a colon could otherwise mean another one.
  const asked = (await spelledForGit(cwd, names)).map((name) => `./${name}\0`);
  const result = await runGit(cwd, args, asked.join(''));
  const { code, fields, unread } = result;
  if (![0, 1].includes(code) || unread || fields.length !== names.length * 4)
    unanswered(cwd, result);
  return names.filter((_, index) => /^[^!]/.test(fields[index * 4 + 2]));
}
async function visibleNames(cwd) {
  const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
  const result = await runGit(cwd, args);
  if (result.code !== 0 || result.unread) unanswered(cwd, result);
  // Git names a closed folder from the top of the repository.
  const top = result.closed.length && repositoryAround(cwd);
  const closed = result.closed.map((name) => path.relative(cwd, path.join(top, name)));
  return { names: result.fields, closed };
}

function repositoryAround(directory) {
  while (!hasRepository(directory)) {
    const parent = path.dirname(directory);
    if (parent === directory) return '';
    directory = parent;
  }
  return directory;
}
async function rootRules(root) {
  const repository = repositoryAround(root);
  if (!repository) {
    // Said to the Agent. A person who opens a file did not ask about the rules.
    if (query.kind !== 'open')
      notes.add('The project folder is not in a Git repository, so no ignore rules apply.');
    return false;
  }
  // Any name shows whether Git reads this repository and its rules.
  const self = path.relative(repository, root).split(path.sep).join('/');
  const ignored = await ignoredNames(repository, [self || 'any']);
  if (self && ignored.length) throw new Withheld('ignored');
  return true;
}

// Follow names down through nested repositories. The innermost repository that
// contains a step decides whether that step is ignored. Returns the names that
// stay private, each with the reason.
async function privateNames(root, names, rules, above = '') {
  const found = new Map();
  const steps = Map.groupBy(names, (name) => {
    let end = above.length;
    do end = name.indexOf('/', end + 1);
    while (end > 0 && !hasRepository(path.join(root, name.slice(0, end))));
    return name.slice(above.length, end > 0 ? end : undefined);
  });
  const asked = rules ? [...steps.keys()] : [];
  const ignored = new Set(asked.length ? await ignoredNames(path.join(root, above), asked) : []);
  for (const [step, covered] of steps) {
    const nested = `${above}${step}/`;
    const inside = covered.filter((name) => name.startsWith(nested));
    if (ignored.has(step))
      for (const name of covered) found.set(name, `"${name}" is excluded by Git ignore rules.`);
    else if (inside.length)
      try {
        for (const item of await privateNames(root, inside, true, nested)) found.set(...item);
      } catch (error) {
        // A repository inside the folder keeps only its own files back.
        if (!(error instanceof Refusal) || error instanceof Late) throw error;
        for (const name of inside) found.set(name, error.message);
      }
  }
  return found;
}

/** Find a file or folder by its name in this folder. No name is the folder itself. */
async function locate(name, kind) {
  if (!lookup(folder)?.isDirectory()) refuse(limits.missingNote);
  const root = fs.realpathSync.native(folder);
  base = root;
  // First of all, so a folder that stays private does not tell which names exist.
  const inRepository = await rootRules(root);
  const parts = name ? name.split('/') : [];
  let file = root;
  let info = lookup(root);
  for (const [index, part] of parts.entries()) {
    const reason = blocked(part);
    if (reason) refuse(`"${name}" is unavailable. ${reasons[reason]}`);
    file = path.join(file, part);
    info = lookup(file);
    if (info?.isSymbolicLink())
      refuse(`"${name}" goes through a link. Links in the project folder are not followed.`);
    if (!info || (index < parts.length - 1 && !info.isDirectory()))
      refuse(`"${name}" was not found in the project folder.`);
  }
  if (kind === 'directory' ? !info.isDirectory() : !info.isFile())
    refuse(`"${name}" is not a ${kind === 'directory' ? 'folder' : 'file'}.`);
  // Some disks accept other spellings. A citation needs the file's real name.
  const actual = parts.length ? fs.realpathSync.native(file) : file;
  if (actual.normalize('NFC') !== file.normalize('NFC'))
    refuse(
      ['open', 'locate'].includes(query.kind)
        ? `"${name}" was not found in the project folder.`
        : `Use the exact name of "${name}" returned by project.folder.list.`,
    );
  // Git may tell apart spellings that the disk takes for the same.
  const stored = path.relative(root, actual).split(path.sep).join('/');
  const reason = stored && (await privateNames(root, [stored], inRepository)).get(stored);
  if (reason) refuse(reason);
  const nested = (_, index) => hasRepository(path.join(root, ...parts.slice(0, index + 1)));
  return { root, parts, file, info, rules: inRepository || parts.some(nested) };
}

/** Tells whether a file is still the one that was read. */
const versionOf = ({ size, mtimeMs }) => `${size}-${mtimeMs}`;

/** Open exactly the file that was found, never a link or a later version of it. */
function withFile(file, info, use) {
  const flags =
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
  const descriptor = fs.openSync(file, flags);
  try {
    const opened = fs.fstatSync(descriptor);
    const same =
      opened.isFile() &&
      opened.dev === info.dev &&
      opened.ino === info.ino &&
      versionOf(opened) === versionOf(info);
    return same ? use(descriptor) : null;
  } finally {
    fs.closeSync(descriptor);
  }
}
function fill(descriptor, target, progress = false) {
  let length = 0;
  while (length < target.length) {
    if (progress && stopped()) break;
    const remaining = target.length - length;
    const count = fs.readSync(descriptor, target, length, progress ? Math.min(readChunk, remaining) : remaining, null);
    if (!count) break;
    length += count;
    if (progress && length < target.length)
      parentPort.postMessage({ progress: { completed: length, total: target.length } });
  }
  return target.subarray(0, length);
}

const buffer = Buffer.allocUnsafeSlow(limits.fileBytes);
/** Returns the text of a UTF-8 file, or why it has none to share. */
function readText(file, info) {
  // The start of a large file tells whether it would be text at all.
  const large = info.size > limits.fileBytes;
  const bytes = withFile(file, info, (descriptor) =>
    fill(descriptor, buffer.subarray(0, large ? 4096 : info.size)),
  );
  if (!bytes) return { skipped: 'changed' };
  if (bytes.includes(0)) return { skipped: 'binary' };
  if (large) return { skipped: 'large' };
  if (!isUtf8(bytes)) return { skipped: 'binary' };
  return { text: bytes.toString('utf8').replace(/^\ufeff/, '') };
}

/** Search and read must agree on what a line number means. */
function splitLines(text) {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
}

const documentType = (name) => /\.(pdf|docx|xlsx)$/i.exec(name)?.[1].toLowerCase();
const documentWaiters = new Map();
let documentRequests = 0;
/** Other parsers open PDF and Office files. Their text comes back as shared memory. */
function documentText(name, file, { size, mtimeMs }) {
  const { promise, resolve } = Promise.withResolvers();
  documentWaiters.set(++documentRequests, resolve);
  const document = { file, size, mtimeMs, type: documentType(name) };
  parentPort.postMessage({ id: documentRequests, document });
  return promise;
}
function knownText(file, { size, mtimeMs }) {
  const item = known.get(file);
  return item?.size === size && item.mtimeMs === mtimeMs ? item.text : undefined;
}
const decode = (text) => JSON.parse(Buffer.from(text).toString('utf8'));

/** A search that runs out of time has then covered the top of a folder first. */
function topDown(names) {
  const levels = [];
  for (const name of names.sort()) {
    const depth = name.replace(/\/$/, '').split('/').length;
    (levels[depth] ??= []).push(name);
  }
  return levels.flat();
}

/** Call visit(name, file, info) for every shared file until it returns false. */
async function eachFile(start, { omit, failed, withhold, visit }) {
  const queue = [{ parts: start.parts, rules: start.rules }];
  for (const { parts, rules } of queue) {
    if (stopped()) return;
    const directory = path.join(start.root, ...parts);
    let names;
    try {
      if (rules) {
        const visible = await visibleNames(directory);
        names = visible.names;
        for (const name of visible.closed) if (!name.split(path.sep).some(blocked)) failed();
      }
    } catch (error) {
      // A repository inside the folder keeps only its own files back.
      if (parts === start.parts || !(error instanceof Refusal) || error instanceof Late)
        throw error;
      withhold(parts.join('/'));
      continue;
    }
    if (names) {
      // Git lists files, so check each parent folder once. A repository in it,
      // such as a submodule, decides about its own files.
      const shared = new Map([['', true]]);
      const isShared = (relative) => {
        if (shared.has(relative)) return shared.get(relative);
        const slash = relative.lastIndexOf('/');
        const open =
          isShared(slash < 0 ? '' : relative.slice(0, slash)) &&
          !omit([...parts, relative].join('/'), relative.slice(slash + 1)) &&
          Boolean(probe(path.join(directory, relative), failed)?.isDirectory());
        const nested = open && hasRepository(path.join(directory, relative));
        if (nested) queue.push({ parts: [...parts, ...relative.split('/')], rules: true });
        shared.set(relative, open && !nested);
        return open && !nested;
      };
      let previous;
      for (const listed of topDown(names)) {
        // An unresolved merge lists a file once for each side.
        if (listed === previous) continue;
        previous = listed;
        if (stopped()) return;
        const name = listed.replace(/\/$/, '');
        const slash = name.lastIndexOf('/');
        if (!isShared(slash < 0 ? '' : name.slice(0, slash))) continue;
        const file = path.join(directory, name);
        const info = probe(file, failed);
        if (info?.isDirectory()) isShared(name);
        else if (info?.isFile() && !omit([...parts, name].join('/'), name.slice(slash + 1)))
          if (visit([...parts, name].join('/'), file, info) === false) return;
      }
      continue;
    }
    let entries;
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      if (!parts.length) throw error;
      failed();
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      if (stopped()) return;
      const name = [...parts, entry.name].join('/');
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!omit(name, entry.name))
          queue.push({ parts: [...parts, entry.name], rules: hasRepository(file) });
      } else if (entry.isFile() && !omit(name, entry.name)) {
        const info = probe(file, failed);
        if (info?.isFile() && visit(name, file, info) === false) return;
      }
    }
  }
}

// Ω, µ and a narrow space each have more than one code. Requirements mix them.
const ascii = /^[\x00-\x7f]*$/;
const lower = (text) => (ascii.test(text) ? text : text.normalize('NFKC')).toLowerCase();
const fold = (text) => lower(text).replace(/\s+/g, ' ');

function excerpt(line, at) {
  const width = limits.lineCharacters;
  if (line.length <= width) return line;
  const from = Math.max(0, Math.min(at - Math.floor(width / 3), line.length - width));
  const cut = line.slice(from, from + width).trim();
  return `${from ? '…' : ''}${cut}${from + width < line.length ? '…' : ''}`.toWellFormed();
}

const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const some = (items, separator) =>
  items.slice(0, 3).join(separator) + (items.length > 3 ? ` and ${items.length - 3} more` : '');

async function search() {
  const needle = fold(query.query).trim();
  // Most files miss the longest word, which is quick to see.
  const [word] = needle.split(' ').sort((a, b) => b.length - a.length);
  const documents = [];
  const refused = [];
  const withheld = [];
  const repositories = [];
  let found = 0;
  let full = false;
  let explained = false;
  let unreadable = 0;
  let binary = 0;
  const failed = () => unreadable++;
  const report = (match) => {
    if (found === limits.matches) full = true;
    else {
      found++;
      parentPort.postMessage({ match });
    }
    return !full;
  };
  const check = (place, text) => {
    const line = text.replace(/\s+/g, ' ').trim();
    const at = fold(line).indexOf(needle);
    return at < 0 || report({ ...place, text: excerpt(line, at) });
  };
  const searchDocument = (name, { reason, unit, parts, sheets, cut }) => {
    if (reason) refused.push(`"${name}" ${reason}`);
    if (cut) refused.push(`the end of "${name}", which holds more than 8 MiB of text`);
    for (const { name: sheet, rows } of sheets ?? [])
      for (const [row, text] of rows) if (!check({ name, sheet, row }, text)) return false;
    for (const [index, text] of (parts ?? []).entries())
      if (!check({ name, [unit]: index + 1 }, text)) return false;
    return true;
  };

  try {
    await eachFile(await locate(query.folder, 'directory'), {
      failed,
      withhold: (name) => repositories.push(`"${name}"`),
      omit(name, part) {
        const reason = blocked(part);
        if (reason && reason !== 'private') withheld.push(name);
        return Boolean(reason);
      },
      visit(name, file, info) {
        if (query.by === 'name') return !fold(name).includes(needle) || report({ name });
        if (documentType(name)) {
          const text = knownText(file, info);
          if (text) return searchDocument(name, decode(text));
          documents.push({ name, file, info });
          return true;
        }
        let content;
        try {
          content = readText(file, info);
        } catch {
          content = { skipped: 'changed' };
        }
        const { text, skipped } = content;
        if (skipped === 'changed') failed();
        else if (skipped === 'binary') binary++;
        else if (skipped) refused.push(`"${name}" is larger than 1 MiB`);
        else if (lower(text).includes(word))
          for (const [index, line] of splitLines(text).entries())
            if (!check({ name, line: index + 1 }, line)) return false;
        return true;
      },
    });
    // Opening a document takes longer than reading text, so text files go first.
    const waiting = documents.values();
    let unopened = documents.length;
    const readers = Array.from({ length: limits.documents }, async () => {
      for (const { name, file, info } of waiting) {
        if (full || stopped()) return;
        const text = await documentText(name, file, info);
        unopened--;
        if (!text) failed();
        else if (!full) searchDocument(name, decode(text));
      }
    });
    await Promise.race([Promise.all(readers), outOfTime()]);
    if (unopened && !full) {
      interrupted = true;
      explained = true;
      notes.add(
        `Stopped after ${limits.seconds} seconds with ${plural(unopened, 'PDF, Word or Excel file')} still unopened. Search again to go on from there.`,
      );
    }
  } catch (error) {
    // Git gave no list in time. The matches so far still count.
    if (!(error instanceof Late)) throw error;
  }
  if (full)
    notes.add(
      `Stopped after ${limits.matches} matches. Use a longer phrase or a smaller folder to see the rest.`,
    );
  else if (interrupted && !explained) notes.add(limits.lateNote);
  if (unreadable) notes.add(`${plural(unreadable, 'item')} could not be read.`);
  if (refused.length) notes.add(`Not searched: ${some(refused, '; ')}.`);
  if (repositories.length)
    notes.add(
      `Git repositories not searched, as ${withoutGit ? 'Git was not found' : 'Git could not read them'}: ${some(repositories, ', ')}. Git may ignore some of their files.${withoutGit ? ' Install Git and restart OpenPE.' : ''}`,
    );
  if (withheld.length)
    notes.add(
      `Not searched, as model, log and KiCad files are not shared: ${some(topDown(withheld), ', ')}.`,
    );
  if (binary) notes.add(`${plural(binary, 'file')} without readable text skipped.`);
  return { complete: !unreadable && !full && !interrupted && !repositories.length };
}

/** The sheet a query names, or the first one. */
function sheetOf(sheets, name) {
  const wanted = query.sheet?.toLowerCase();
  const sheet = wanted ? sheets.find((item) => item.name.toLowerCase() === wanted) : sheets[0];
  if (!sheet)
    refuse(
      sheets.length
        ? `"${name}" has no sheet named "${query.sheet}". It has ${sheets.map((item) => `"${item.name}"`).join(', ')}.`
        : `"${name}" has no visible sheet.`,
    );
  return sheet;
}

/** Pick numbered lines, pages or rows until one of the limits is reached. */
function select(content, name) {
  const { unit, parts, sheets } = content;
  let units = parts?.map((text, index) => [index + 1, text]);
  let where = `"${name}"`;
  let sheet;
  if (sheets) {
    sheet = sheetOf(sheets, name);
    units = sheet.rows;
    where = `Sheet "${sheet.name}"`;
  } else if (query.sheet !== undefined)
    refuse(`"${name}" has no sheets. Ask for its ${unit}s instead.`);
  const total = units.at(-1)?.[0] ?? 0;
  const from = query.start ?? 1;
  if (from > Math.max(1, total)) refuse(`${where} ends at ${unit} ${total}.`);
  const chosen = units.filter(([number]) => number >= from && number <= (query.end ?? total));
  const rows = [];
  let size = 0;
  for (const [number, text] of chosen) {
    if (unit !== 'page' && rows.length === limits.readLines) break;
    const row = unit === 'page' ? `[Page ${number}]\n${text}` : `${number}\t${text}`;
    size += Buffer.byteLength(row) + 1;
    if (size > limits.readBytes) {
      // One part that is too long by itself still returns its beginning.
      if (!rows.length)
        rows.push(
          new TextDecoder().decode(Buffer.from(row).subarray(0, limits.readBytes), {
            stream: true,
          }),
        );
      break;
    }
    rows.push(row);
  }
  const start = chosen[0]?.[0] ?? from;
  return {
    name,
    unit,
    ...(sheet && { sheet: sheet.name }),
    start,
    end: rows.length ? chosen[rows.length - 1][0] : start - 1,
    total,
    text: rows.join('\n'),
    truncated: rows.length < chosen.length || size > limits.readBytes,
    ...(sheets && {
      sheets: sheets.map(({ name: title, rows: all }) => ({
        name: title,
        rows: all.at(-1)?.[0] ?? 0,
      })),
    }),
  };
}

/** The numbered parts of a file that has already been located. */
async function contentOf(name, { file, info }) {
  let content;
  if (documentType(name)) {
    const text =
      knownText(file, info) ??
      (await Promise.race([
        documentText(name, file, info).then((result) => result ?? 'changed'),
        outOfTime(),
      ]));
    if (!text) refuse(limits.lateNote);
    if (text === 'changed') refuse(`"${name}" could not be read. Try again.`);
    content = decode(text);
    if (content.reason) refuse(`"${name}" ${content.reason}.`);
    if (content.cut) notes.add('Only the first 8 MiB of text in this document can be read.');
    if (content.hidden) notes.add(`${plural(content.hidden, 'hidden sheet')} left out.`);
    if (content.uncalculated)
      notes.add(
        `${plural(content.uncalculated, 'formula')} without a saved result. Save the workbook in a spreadsheet app to store them.`,
      );
  } else {
    const { text, skipped } = readText(file, info);
    if (skipped === 'changed') refuse(`"${name}" changed while it was being read. Try again.`);
    if (skipped === 'large') refuse(`"${name}" is larger than 1 MiB, the limit for text files.`);
    if (skipped)
      refuse(
        `"${name}" has no readable text. The Agent can read UTF-8 text, PDF, .docx and .xlsx files.`,
      );
    content = { unit: 'line', parts: splitLines(text) };
  }
  return content;
}

async function read() {
  const { name } = query;
  const found = await locate(name, 'file');
  return { ...select(await contentOf(name, found), name), version: versionOf(found.info) };
}

/** The whole file, for a person who checks what the Agent read. */
async function open() {
  const { name } = query;
  const found = await locate(name, 'file');
  const { file, info } = found;
  const version = versionOf(info);
  if (documentType(name) === 'pdf') {
    if (info.size > limits.pdfBytes)
      refuse(`"${name}" is larger than 32 MiB, the limit for showing a PDF.`);
    const bytes = withFile(file, info, (descriptor) =>
      fill(descriptor, Buffer.allocUnsafeSlow(info.size), workerData.reportRead),
    );
    if (bytes?.length !== info.size)
      refuse(`"${name}" changed while it was being read. Try again.`);
    return { version, pdf: { base64: bytes.toString('base64'), bytes: bytes.length } };
  }
  const { parts, sheets } = await contentOf(name, found);
  const lines = parts ?? [];
  // A line of the text is a row of the sheet, so empty rows count too.
  if (sheets) for (const [row, text] of sheetOf(sheets, name).rows) lines[row - 1] = text;
  return { version, text: lines.join('\n'), extracted: Boolean(documentType(name)) };
}

/** Only checks the file. The main process knows where the folder is. */
async function locateFile() {
  await locate(query.name, 'file');
  return {};
}

async function list() {
  const { file, rules, parts } = await locate(query.folder, 'directory');
  let entries = fs
    .readdirSync(file, { withFileTypes: true })
    .map((entry) => ({ entry, reason: blocked(entry.name) }))
    .filter(({ entry, reason }) => reason !== 'private' && (entry.isDirectory() || entry.isFile()));
  if (rules && entries.length) {
    const names = entries.map(({ entry }) => entry.name);
    const ignored = new Set(await ignoredNames(file, names));
    entries = entries.filter(({ entry }) => !ignored.has(entry.name));
  }
  entries.sort(
    (a, b) =>
      Number(b.entry.isDirectory()) - Number(a.entry.isDirectory()) ||
      (a.entry.name < b.entry.name ? -1 : 1),
  );
  const complete = entries.length <= limits.entries;
  if (!complete)
    notes.add(`Only the first ${limits.entries} of ${entries.length} items are listed.`);
  return {
    entries: entries.slice(0, limits.entries).map(({ entry, reason }) => ({
      name: [...parts, entry.name].join('/'),
      kind: entry.isDirectory() ? 'directory' : 'file',
      ...(entry.isFile() && { bytes: probe(path.join(file, entry.name))?.size ?? 0 }),
      ...(reason && { reason: reasons[reason] }),
    })),
    complete,
  };
}

/** Only for the conversation, which shows why the Agent would get nothing. */
async function status() {
  await locate('', 'directory');
  return {};
}

/** The files of a board that stay private while its project has a project folder. */
async function board() {
  base = fs.realpathSync.native(folder);
  return { withheld: [...(await privateNames(base, query.names, await rootRules(base)))] };
}

parentPort.on('message', (message) => {
  if (message !== 'stop') {
    documentWaiters.get(message.id)?.(message.text);
    documentWaiters.delete(message.id);
  } else if (gitProcess) {
    // Leave once Git has ended, so no process stays behind.
    gitProcess.once('close', () => process.exit());
    gitProcess.kill();
  } else process.exit();
});
({ list, search, read, open, locate: locateFile, status, board })[query.kind]().then(
  (result) => parentPort.postMessage({ result: { ...result, notes: [...notes] } }),
  (error) =>
    parentPort.postMessage({
      withheld: error.withheld,
      error:
        error instanceof Refusal
          ? error.message
          : ['EACCES', 'EPERM'].includes(error.code)
            ? `OpenPE has no permission to read this part of the ${subject}.`
            : `The ${subject} could not be read. Try again.`,
    }),
);
