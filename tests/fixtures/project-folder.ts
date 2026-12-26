import { after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

export const { folderQuery, queryFolder } = createRequire(import.meta.url)(
  '../../electron/project-folder.cjs',
);
const windows = process.platform === 'win32';
// Git reads the ignore file of whoever runs these tests from here.
export const home = mkdtempSync(path.join(tmpdir(), 'openpe-folder-home-'));
after(() => rmSync(home, { recursive: true, force: true }));
Object.assign(process.env, {
  HOME: home,
  USERPROFILE: home,
  XDG_CONFIG_HOME: path.join(home, '.config'),
});
type Match = {
  name: string;
  line?: number;
  page?: number;
  sheet?: string;
  row?: number;
  text?: string;
};
export type Search = { matches: Match[]; complete: boolean; notes: string[] };
type Options = {
  signal?: AbortSignal;
  git?: string;
  milliseconds?: number;
  documents?: unknown;
};

/** Files are written below a root that holds the project folder and its surroundings. */
export async function workspace(t: TestContext) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'openpe-folder-queries-')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const at = (name: string) => path.join(root, ...name.split('/'));
  const write = (files: Record<string, string | Buffer>) => {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(path.dirname(at(name)), { recursive: true });
      writeFileSync(at(name), content);
    }
  };
  const git = (name: string, ...args: string[]) =>
    execFileSync('git', args, {
      cwd: at(name),
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: windows ? 'NUL' : '/dev/null',
      },
    });
  const ask = (folder: string, input: object, options: Options = {}) =>
    queryFolder(folderQuery(input), at(folder), {
      signal: new AbortController().signal,
      hooksPath: at('no-hooks'),
      ...options,
    });
  const query = (input: object, options?: Options) => ask('docs', input, options);
  /** What stays private in a board folder, by name, with the reason. */
  const board = async (folder: string, names: string[], options: Options = {}) => {
    const input = { kind: 'board', names };
    const signal = new AbortController().signal;
    const answer = await queryFolder(input, at(folder), {
      signal,
      hooksPath: at('no-hooks'),
      ...options,
    });
    return Object.fromEntries(answer.withheld) as Record<string, string>;
  };
  const search = (text: string, extra: object = {}, options?: Options): Promise<Search> =>
    query({ kind: 'search', query: text, ...extra }, options);
  /** No query gives anything away, not even that a name exists. */
  async function stayPrivate(
    folder: string,
    name: string,
    withheld: string,
    message: RegExp,
    options?: Options,
  ) {
    for (const input of [
      { kind: 'search', query: 'probe' },
      { kind: 'search', query: name, by: 'name' },
      { kind: 'read', name },
      { kind: 'read', name: 'absent.md' },
      { kind: 'list' },
    ])
      await assert.rejects(ask(folder, input, options), { withheld, message });
  }
  return { root, at, write, git, ask, query, search, board, stayPrivate };
}
export const found = ({ matches }: Search) => matches.map(({ name }) => name);
