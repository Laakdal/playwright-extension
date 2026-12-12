/**
 * Copyright (c) Laakdal.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { spawn, spawnSync } from 'child_process';
import { randomBytes } from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { chromium, expect, test as base } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';

const extensionId = 'mmlmfjhmonkocbjadbfplnigmagldckm';
const extensionDir = path.resolve(__dirname, '..', 'dist');
const minChromiumVersion = '158.0.8127.2';
const cliScript = require.resolve('@playwright/cli/playwright-cli.js');

export type ChromeState = {
  tabs: { id: number, url: string, title: string, active: boolean, groupId: number }[],
  groups: { id: number, title: string, color: string }[],
};

export type AttachOptions = {
  token?: string,
  background?: boolean,
  resume?: boolean,
  connectTimeoutMs?: number,
};

export type CliResult = { code: number | null, output: string };
export type AttachRun = { done: Promise<CliResult & { durationMs: number }> };

function versionAtLeast(version: string, min: string): boolean {
  const a = version.split('.').map(Number);
  const b = min.split('.').map(Number);
  for (let i = 0; i < b.length; i++) {
    if ((a[i] ?? 0) !== b[i])
      return (a[i] ?? 0) > b[i];
  }
  return true;
}

async function sleep(ms: number) {
  await new Promise(resolve => setTimeout(resolve, ms));
}

export class ThrowawayBrowser {
  readonly _endpoint: string;
  private _profileDir: string;
  private _process: ReturnType<typeof spawn>;
  private _cdp: Browser;
  private _observer: Page;
  private _observerTabId: number;

  private constructor(executablePath: string, profileDir: string, process: ReturnType<typeof spawn>, cdp: Browser, observer: Page, observerTabId: number) {
    this._profileDir = profileDir;
    this._process = process;
    this._cdp = cdp;
    this._observer = observer;
    this._observerTabId = observerTabId;
    this._endpoint = `extension://chromium?executablePath=${encodeURIComponent(executablePath)}&userDataDir=${encodeURIComponent(profileDir)}`;
  }

  static async _launch(): Promise<ThrowawayBrowser> {
    const executablePath = chromium.executablePath();
    if (!fs.existsSync(executablePath))
      throw new Error(`Playwright's Chromium is not installed (expected ${executablePath}). Run "npx playwright install chromium".`);
    if (!fs.existsSync(path.join(extensionDir, 'manifest.json')))
      throw new Error(`The extension is not built (no ${path.join(extensionDir, 'manifest.json')}). Run "npm run build", or use "npm test".`);

    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-ext-e2e-'));
    const args = [
      `--user-data-dir=${profileDir}`,
      `--load-extension=${extensionDir}`,
      `--disable-extensions-except=${extensionDir}`,
      '--remote-debugging-port=0',
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank',
    ];
    const child = spawn(executablePath, args, { stdio: 'ignore' });
    try {
      const port = await readDevToolsPort(profileDir, child);
      const cdp = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      if (!versionAtLeast(cdp.version(), minChromiumVersion))
        throw new Error(`Chromium ${cdp.version()} is too old: background connections need ${minChromiumVersion} or later. Update with "npx playwright install chromium".`);
      const observer = await cdp.contexts()[0].newPage();
      try {
        await observer.goto(`chrome-extension://${extensionId}/manage.html`);
      } catch (e) {
        throw new Error(`The extension did not load under id ${extensionId}: ${(e as Error).message}. Check that the manifest "key" is unchanged.`);
      }
      const observerTabId = await observer.evaluate(async () => (await chrome.tabs.getCurrent())!.id!);
      return new ThrowawayBrowser(executablePath, profileDir, child, cdp, observer, observerTabId);
    } catch (e) {
      killTree(child);
      removeDir(profileDir);
      throw e;
    }
  }

  async token(): Promise<string> {
    const token = await this._observer.evaluate(() => localStorage.getItem('auth-token'));
    if (!token)
      throw new Error('The manage page has no auth-token in localStorage.');
    return token;
  }

  async rotateToken(): Promise<string> {
    const old = await this.token();
    await this._observer.getByRole('button', { name: 'Rotate token' }).click();
    await expect.poll(() => this.token()).not.toBe(old);
    return await this.token();
  }

  async state(): Promise<ChromeState> {
    const state = await this._observer.evaluate(async () => {
      const [tabs, groups] = await Promise.all([chrome.tabs.query({}), chrome.tabGroups.query({})]);
      return {
        tabs: tabs.map(t => ({ id: t.id!, url: t.url ?? t.pendingUrl ?? '', title: t.title ?? '', active: t.active, groupId: t.groupId })),
        groups: groups.map(g => ({ id: g.id, title: g.title ?? '', color: g.color })),
      };
    });
    return { ...state, tabs: state.tabs.filter(t => t.id !== this._observerTabId) };
  }

  async waitForState(predicate: (state: ChromeState) => boolean): Promise<ChromeState> {
    let state = await this.state();
    await expect.poll(async () => predicate(state = await this.state())).toBe(true);
    return state;
  }

  connectPage(): Page | undefined {
    const prefix = `chrome-extension://${extensionId}/connect.html`;
    return this._cdp.contexts()[0].pages().find(p => p.url().startsWith(prefix));
  }

  async connectPageText(): Promise<string | undefined> {
    const page = this.connectPage();
    return await page?.locator('body').innerText().catch(() => undefined);
  }

  async openUserTab(url: string): Promise<number> {
    return await this._observer.evaluate(async url => {
      const tab = await chrome.tabs.create({ url, active: true });
      for (;;) {
        const current = await chrome.tabs.get(tab.id!);
        if (current.status === 'complete')
          return tab.id!;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }, url);
  }

  async createUserGroup(options: { title: string, color: `${chrome.tabGroups.Color}`, url: string }): Promise<number> {
    return await this._observer.evaluate(async ({ title, color, url }) => {
      const tab = await chrome.tabs.create({ url, active: false });
      const groupId = await chrome.tabs.group({ tabIds: [tab.id!] });
      await chrome.tabGroups.update(groupId, { title, color: color as chrome.tabGroups.Color });
      return groupId;
    }, options);
  }

  async _close() {
    await this._cdp.close().catch(() => {});
    killTree(this._process);
    removeDir(this._profileDir);
  }
}

async function readDevToolsPort(profileDir: string, child: ReturnType<typeof spawn>): Promise<number> {
  const file = path.join(profileDir, 'DevToolsActivePort');
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      throw new Error(`Chromium exited with code ${child.exitCode} before it opened a debugging port.`);
    if (fs.existsSync(file)) {
      const port = parseInt(fs.readFileSync(file, 'utf-8').split('\n')[0], 10);
      if (port)
        return port;
    }
    await sleep(100);
  }
  throw new Error('Chromium did not open a debugging port within 30 s.');
}

function killTree(child: ReturnType<typeof spawn>) {
  if (child.exitCode !== null || !child.pid)
    return;
  if (process.platform === 'win32')
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else
    child.kill('SIGKILL');
}

function removeDir(dir: string) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}

type LogEntry = { command: string, output: string, exit: string };

export class Cli {
  private _browser: ThrowawayBrowser;
  private _cwd: string;
  private _sessions = new Set<string>();
  private _running = new Set<ReturnType<typeof spawn>>();
  private _secrets = new Set<string>();
  private _log: LogEntry[] = [];

  constructor(browser: ThrowawayBrowser, cwd: string) {
    this._browser = browser;
    this._cwd = cwd;
    // A .playwright folder makes cwd the CLI's workspace, so its daemons and their pipe names belong to this client alone.
    fs.mkdirSync(path.join(cwd, '.playwright'), { recursive: true });
  }

  session(): string {
    return `e2e-${randomBytes(4).toString('hex')}`;
  }

  attach(session: string, options: AttachOptions = {}): AttachRun {
    this._sessions.add(session);
    if (options.token)
      this._secrets.add(options.token);
    return { done: this._spawn(['attach', `--cdp=${this._browser._endpoint}`, `--session=${session}`], options) };
  }

  async run(session: string, ...args: string[]): Promise<CliResult> {
    return await this._spawn([`-s=${session}`, ...args], {});
  }

  async detach(session: string, options: { closeTabs: boolean }): Promise<CliResult> {
    return await this.run(session, 'detach', ...(options.closeTabs ? ['--close-tabs'] : []));
  }

  async _dispose() {
    for (const session of this._sessions)
      await this.detach(session, { closeTabs: false });
    for (const child of this._running)
      killTree(child);
  }

  _logText(): string {
    let text = this._log.map(entry => `$ playwright-cli ${entry.command}\n[${entry.exit}]\n${entry.output}`).join('\n\n');
    for (const secret of this._secrets)
      text = text.split(secret).join('<token>');
    return text;
  }

  // Starts from a clean environment: the real one can hold the user's own token and CLI settings.
  private _env(options: AttachOptions): NodeJS.ProcessEnv {
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
      if (/^(PLAYWRIGHT_MCP_|PWTEST_)/.test(key))
        delete env[key];
    }
    env.PWTEST_CLI_GLOBAL_CONFIG = this._cwd;
    env.PWTEST_DAEMON_SESSION_DIR = path.join(this._cwd, 'daemon');
    env.NO_UPDATE_NOTIFIER = '1';
    if (options.token)
      env.PLAYWRIGHT_MCP_EXTENSION_TOKEN = options.token;
    if (options.background)
      env.PLAYWRIGHT_MCP_BACKGROUND = '1';
    if (options.resume)
      env.PLAYWRIGHT_MCP_RESUME_SESSION = '1';
    if (options.connectTimeoutMs)
      env.PWTEST_EXTENSION_CONNECT_TIMEOUT = String(options.connectTimeoutMs);
    return env;
  }

  private _spawn(args: string[], options: AttachOptions): Promise<CliResult & { durationMs: number }> {
    const start = Date.now();
    const entry: LogEntry = { command: args.map(a => a.replace(/^--cdp=.*/, '--cdp=<endpoint>')).join(' '), output: '', exit: 'still running' };
    this._log.push(entry);
    const child = spawn(process.execPath, [cliScript, ...args], { cwd: this._cwd, env: this._env(options), stdio: ['ignore', 'pipe', 'pipe'] });
    this._running.add(child);
    child.stdout.on('data', d => entry.output += d);
    child.stderr.on('data', d => entry.output += d);
    return new Promise(resolve => {
      const finish = (code: number | null) => {
        this._running.delete(child);
        const durationMs = Date.now() - start;
        entry.exit = `exit ${code}, ${durationMs} ms`;
        resolve({ code, output: entry.output, durationMs });
      };
      child.on('close', finish);
      child.on('error', e => {
        entry.output += String(e);
        finish(null);
      });
    });
  }
}

export type Site = { pageUrl(title: string): string };

export const test = base.extend<{ chrome: ThrowawayBrowser, cli: Cli, secondCli: Cli, site: Site, diagnostics: void }>({
  chrome: async ({}, use) => {
    const browser = await ThrowawayBrowser._launch();
    await use(browser);
    await browser._close();
  },

  site: async ({}, use) => {
    const server = http.createServer((req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end(`<title>${decodeURIComponent((req.url ?? '/').slice(1))}</title>`);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    await use({ pageUrl: title => `http://127.0.0.1:${port}/${encodeURIComponent(title)}` });
    server.close();
    server.closeAllConnections();
  },

  cli: async ({ chrome }, use, testInfo) => {
    const cli = new Cli(chrome, testInfo.outputPath('cli'));
    await use(cli);
    await cli._dispose();
  },

  // A second client with its own session registry, so it can use the same session name as `cli`.
  secondCli: async ({ chrome }, use, testInfo) => {
    const cli = new Cli(chrome, testInfo.outputPath('second-cli'));
    await use(cli);
    await cli._dispose();
  },

  diagnostics: [async ({ chrome, cli, secondCli }, use, testInfo) => {
    await use();
    if (testInfo.status === testInfo.expectedStatus)
      return;
    await testInfo.attach('connect-page-text', { body: (await chrome.connectPageText()) ?? '(no connect page open)', contentType: 'text/plain' });
    await testInfo.attach('chrome-state', { body: JSON.stringify(await chrome.state().catch(e => String(e)), null, 2), contentType: 'text/plain' });
    await testInfo.attach('cli-log', { body: cli._logText(), contentType: 'text/plain' });
    await testInfo.attach('second-cli-log', { body: secondCli._logText(), contentType: 'text/plain' });
  }, { auto: true }],
});

export { expect };
