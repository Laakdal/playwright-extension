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

import { expect, test } from './harness';
import type { ChromeState, Cli } from './harness';

function newTabs(before: ChromeState, after: ChromeState) {
  return after.tabs.filter(tab => !before.tabs.some(old => old.id === tab.id));
}

function groupOf(state: ChromeState, groupId: number) {
  return state.groups.find(group => group.id === groupId);
}

function hasGreyGroup(state: ChromeState, title: string) {
  return state.groups.some(group => group.title === title && group.color === 'grey');
}

async function tabList(cli: Cli, session: string): Promise<string> {
  const result = await cli.run(session, 'tab-list');
  expect(result.code).toBe(0);
  return result.output;
}

function expectOnlyBlankTab(tabListOutput: string) {
  expect(tabListOutput).toContain('- 0: (current) [](about:blank)');
  expect(tabListOutput).not.toContain('- 1:');
}

test('a valid token connects with no click and one new blank tab in a client group', async ({ chrome, cli }) => {
  const before = await chrome.state();
  const session = cli.session();

  const result = await cli.attach(session, { token: await chrome.token() }).done;

  expect(result.code).toBe(0);
  expect(result.durationMs).toBeLessThan(10_000);
  await expect.poll(() => chrome.connectPage()).toBeUndefined();
  const after = await chrome.waitForState(state => newTabs(before, state).some(tab => groupOf(state, tab.groupId)));
  const added = newTabs(before, after);
  expect(added).toHaveLength(1);
  expect(added[0].url).toBe('about:blank');
  const group = groupOf(after, added[0].groupId);
  expect(group?.title).toBe(session);
  expect(group?.color).not.toBe('grey');
});

test('no token shows the picker and Allow, and attach waits for the click', async ({ chrome, cli, site }) => {
  await chrome.openUserTab(site.pageUrl('picker-marker'));
  const run = cli.attach(cli.session());
  let finished = false;
  void run.done.then(() => finished = true);

  await expect.poll(() => chrome.connectPage()).toBeDefined();
  const page = chrome.connectPage()!;
  await expect(page.getByRole('button', { name: 'Allow' })).toBeVisible();
  await expect(page.getByText('Select one tab group or some tabs')).toBeVisible();
  await expect(page.getByText('picker-marker', { exact: true })).toBeVisible();
  expect(finished).toBe(false);

  await page.getByRole('button', { name: 'Allow' }).click();
  expect((await run.done).code).toBe(0);
});

test('Allow still connects after Chrome stops the idle service worker', async ({ chrome, cli }) => {
  const run = cli.attach(cli.session());

  await expect.poll(() => chrome.connectPage()).toBeDefined();
  const page = chrome.connectPage()!;
  await expect(page.getByRole('button', { name: 'Allow' })).toBeVisible();
  // Chrome stops an idle service worker after about 30 seconds, but never while a debugger is attached, as the harness is.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');

  await page.getByRole('button', { name: 'Allow' }).click();
  expect((await run.done).code).toBe(0);
});

test('a wrong token is refused without a picker', async ({ chrome, cli }) => {
  const result = await cli.attach(cli.session(), { token: 'not-the-token', connectTimeoutMs: 5_000 }).done;

  expect(result.code).not.toBe(0);
  await expect.poll(() => chrome.connectPageText()).toContain('Invalid token provided.');
  const page = chrome.connectPage()!;
  await expect(page.getByRole('button', { name: 'Allow' })).toHaveCount(0);
  await expect(page.getByText('Select one tab group or some tabs')).toHaveCount(0);
});

test('a rotated token refuses the old token and accepts the new one', async ({ chrome, cli }) => {
  const oldToken = await chrome.token();
  const newToken = await chrome.rotateToken();
  expect(newToken).not.toBe(oldToken);

  const refused = await cli.attach(cli.session(), { token: oldToken, connectTimeoutMs: 5_000 }).done;
  expect(refused.code).not.toBe(0);
  await expect.poll(() => chrome.connectPageText()).toContain('Invalid token provided.');

  const connected = await cli.attach(cli.session(), { token: newToken }).done;
  expect(connected.code).toBe(0);
});

test.describe('resume', () => {
  test('continues in the free grey group that the session left behind', async ({ chrome, cli, site }) => {
    const session = cli.session();
    const token = await chrome.token();
    expect((await cli.attach(session, { token }).done).code).toBe(0);
    await cli.run(session, 'goto', site.pageUrl('resume-marker'));

    await cli.detach(session, { closeTabs: false });

    const left = await chrome.waitForState(state => hasGreyGroup(state, session));
    const marker = left.tabs.find(tab => tab.title === 'resume-marker');
    expect(marker).toBeDefined();
    expect(groupOf(left, marker!.groupId)).toMatchObject({ title: session, color: 'grey' });

    expect((await cli.attach(session, { token, resume: true }).done).code).toBe(0);

    expect(await tabList(cli, session)).toContain('resume-marker');
    const after = await chrome.waitForState(state => !hasGreyGroup(state, session));
    expect(groupOf(after, after.tabs.find(tab => tab.title === 'resume-marker')!.groupId)?.title).toBe(session);
  });

  test('without a token, shows the picker instead of taking the grey group', async ({ chrome, cli }) => {
    const session = cli.session();
    expect((await cli.attach(session, { token: await chrome.token() }).done).code).toBe(0);
    await cli.detach(session, { closeTabs: false });
    await chrome.waitForState(state => hasGreyGroup(state, session));

    const run = cli.attach(session, { resume: true });
    let finished = false;
    void run.done.then(() => finished = true);

    await expect.poll(() => chrome.connectPage()).toBeDefined();
    await expect(chrome.connectPage()!.getByRole('button', { name: 'Allow' })).toBeVisible();
    expect(finished).toBe(false);
    expect(hasGreyGroup(await chrome.state(), session)).toBe(true);
  });

  test('starts a blank tab when two free grey groups have the session title', async ({ chrome, cli, site }) => {
    const session = cli.session();
    const token = await chrome.token();
    for (const title of ['ambiguous-one', 'ambiguous-two']) {
      expect((await cli.attach(session, { token }).done).code).toBe(0);
      await cli.run(session, 'goto', site.pageUrl(title));
      await cli.detach(session, { closeTabs: false });
      await chrome.waitForState(state => state.groups.every(group => group.title !== session || group.color === 'grey'));
    }
    const left = await chrome.state();
    expect(left.groups.filter(group => group.title === session && group.color === 'grey')).toHaveLength(2);

    expect((await cli.attach(session, { token, resume: true }).done).code).toBe(0);

    expectOnlyBlankTab(await tabList(cli, session));
    const after = await chrome.state();
    for (const title of ['ambiguous-one', 'ambiguous-two']) {
      const tab = after.tabs.find(t => t.title === title)!;
      expect(groupOf(after, tab.groupId)).toMatchObject({ title: session, color: 'grey' });
    }
  });

  test('ignores a user group that is not grey', async ({ chrome, cli, site }) => {
    const session = cli.session();
    await chrome.createUserGroup({ title: session, color: 'blue', url: site.pageUrl('user-group-marker') });

    expect((await cli.attach(session, { token: await chrome.token(), resume: true }).done).code).toBe(0);

    expectOnlyBlankTab(await tabList(cli, session));
    const after = await chrome.state();
    const tab = after.tabs.find(t => t.title === 'user-group-marker')!;
    expect(groupOf(after, tab.groupId)).toMatchObject({ title: session, color: 'blue' });
  });

  test('never takes the group of a session that is still connected', async ({ chrome, cli, secondCli, site }) => {
    const session = cli.session();
    const token = await chrome.token();
    expect((await cli.attach(session, { token }).done).code).toBe(0);
    await cli.run(session, 'goto', site.pageUrl('live-marker'));

    expect((await secondCli.attach(session, { token, resume: true }).done).code).toBe(0);

    expectOnlyBlankTab(await tabList(secondCli, session));
    expect(await tabList(cli, session)).toContain('live-marker');
    const after = await chrome.state();
    const tab = after.tabs.find(t => t.title === 'live-marker')!;
    expect(groupOf(after, tab.groupId)?.color).not.toBe('grey');
  });
});

test.describe('background', () => {
  test('leaves the active user tab active, also after a command that brings the tab to front', async ({ chrome, cli, site }) => {
    const userTab = await chrome.openUserTab(site.pageUrl('user-tab'));
    const before = await chrome.state();
    const session = cli.session();

    const result = await cli.attach(session, { token: await chrome.token(), background: true }).done;
    expect(result.code).toBe(0);
    expect((await cli.run(session, 'tab-select', '0')).code).toBe(0);

    const after = await chrome.state();
    const added = newTabs(before, after);
    expect(added).toHaveLength(1);
    expect(after.tabs.find(t => t.id === userTab)?.active).toBe(true);
    expect(added[0].active).toBe(false);
  });

  test('without it, the session tab becomes active', async ({ chrome, cli, site }) => {
    await chrome.openUserTab(site.pageUrl('user-tab'));
    const before = await chrome.state();

    const result = await cli.attach(cli.session(), { token: await chrome.token() }).done;

    expect(result.code).toBe(0);
    const added = newTabs(before, await chrome.waitForState(state => newTabs(before, state).some(tab => tab.active)));
    expect(added).toHaveLength(1);
    expect(added[0].active).toBe(true);
  });
});

test.describe('detach', () => {
  test('with close-tabs closes the session tabs and keeps the user tab', async ({ chrome, cli, site }) => {
    const userTab = await chrome.openUserTab(site.pageUrl('user-tab'));
    const before = await chrome.state();
    const session = cli.session();
    expect((await cli.attach(session, { token: await chrome.token() }).done).code).toBe(0);
    await chrome.waitForState(state => newTabs(before, state).length === 1);

    await cli.detach(session, { closeTabs: true });

    const after = await chrome.waitForState(state => newTabs(before, state).length === 0);
    expect(newTabs(before, after)).toHaveLength(0);
    expect(after.tabs.some(t => t.id === userTab)).toBe(true);
  });

  test('keeps the session tab in a grey group', async ({ chrome, cli }) => {
    const before = await chrome.state();
    const session = cli.session();
    expect((await cli.attach(session, { token: await chrome.token() }).done).code).toBe(0);

    await cli.detach(session, { closeTabs: false });

    const after = await chrome.waitForState(state => hasGreyGroup(state, session));
    const added = newTabs(before, after);
    expect(added).toHaveLength(1);
    expect(groupOf(after, added[0].groupId)).toMatchObject({ title: session, color: 'grey' });
  });
});
