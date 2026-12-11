/**
 * Copyright (c) Microsoft Corporation.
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


import { isDebuggableUrl } from './ownedTab';

const BROWSER_STATE_METHODS = new Set([
  'Storage.setCookies',
  'Storage.clearCookies',
  'Network.clearBrowserCookies',
  'Network.clearBrowserCache',
  'Browser.grantPermissions',
  'Browser.resetPermissions',
  'Browser.setPermission',
  'Target.attachToTarget',
  'Target.activateTarget',
]);

// Gives the params to send to Chrome.
export function checkCdpCommand(method: string, params: any): any {
  if (BROWSER_STATE_METHODS.has(method))
    throw new Error(`${method} is not allowed: it changes the state of the browser, not of the tab`);
  if (method === 'Page.navigate')
    return { ...params, url: checkUrl(method, params?.url) };
  return params;
}

// Chrome resolves a relative URL against the extension, so the URL must be absolute.
export function checkUrl(method: string, url: unknown): string {
  let href: string | undefined;
  try {
    href = new URL(String(url)).href;
  } catch {
  }
  if (href === undefined || !isDebuggableUrl(href))
    throw new Error(`${method} is not allowed: ${url} is not the URL of a web page`);
  return href;
}
