/**
 * Exercise the packaged interface in desktop Chrome/Edge using its built-in
 * DevTools protocol. Set BROWSER to the executable. Requires Node 22.4+.
 * node tools/ui-check.mjs [directory-for-optional-previews]
 * Set INDEX to an extracted APK's assets/index.html to test that copy instead.
 */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';

// This bridge is injected by the test, outside the production application.
// Persist across reloads but never carry any real user's data into the test.
function installBridge() {
  const NativeDate = Date;
  const clock = JSON.parse(sessionStorage.getItem('clock') || '[2024,1,28,23,58]');
  let stamp = new NativeDate(...clock).getTime();
  window.Date = class extends NativeDate {
    static now() { return stamp; }
    constructor(...args) { super(...(args.length ? args : [stamp])); }
  };
  window.setClock = (...local) => {
    sessionStorage.setItem('clock', JSON.stringify(local));
    stamp = new NativeDate(...local).getTime();
    document.dispatchEvent(new Event('visibilitychange'));
  };
  window.readStore = () => JSON.parse(sessionStorage.getItem('state') || '{"tasks":[],"draft":null}');
  window.Todo = {call(op, payload) {
    const state = window.readStore();
    const x = JSON.parse(payload);
    switch (op) {
      case 'load': return JSON.stringify({ok: true, data: state});
      case 'draft': state.draft = x; break;
      case 'discard': state.draft = null; break;
      case 'put':
      case 'save':
        if (op === 'save') state.draft = null;
        state.tasks = [x, ...state.tasks.filter(t => t.id !== x.id)];
        break;
      case 'purge':
        state.tasks = state.tasks.filter(t => t.id !== x.id || !t.deleted);
        break;
      default: throw Error('Unexpected bridge operation ' + op);
    }
    sessionStorage.setItem('state', JSON.stringify(state));
    return JSON.stringify({ok: true, data: null});
  }};
}

async function until(check, label) {
  for (let i = 0; i < 150; i++) {
    if (await check()) return;
    await pause(80);
  }
  throw Error('Timed out waiting for ' + label);
}

const profile = mkdtempSync(join(tmpdir(), 'todo-later-check-'));
const browser = spawn(process.env.BROWSER || 'chromium', [
  '--headless=new', '--disable-background-networking', '--no-first-run',
  '--no-default-browser-check', '--disable-extensions', '--disable-gpu',
  '--user-data-dir=' + profile, '--remote-debugging-port=0', 'about:blank'
], {windowsHide: true, stdio: 'ignore'});
let socket;
try {
  const file = join(profile, 'DevToolsActivePort');
  await until(() => existsSync(file), 'browser startup');
  const port = readFileSync(file, 'utf8').split('\n')[0].trim();
  const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((ok, fail) => { socket.onopen = ok; socket.onerror = fail; });
  const pending = new Map(), errors = [];
  let id = 0;
  socket.onmessage = event => {
    const msg = JSON.parse(event.data);
    if (msg.id) pending.get(msg.id)?.(msg);
    else if (msg.method === 'Runtime.exceptionThrown') {
      const err = msg.params.exceptionDetails;
      errors.push(err.exception?.description || err.text);
    }
  };
  function send(method, params = {}) {
    return new Promise((ok, fail) => {
      const seq = ++id;
      pending.set(seq, msg => {
        pending.delete(seq);
        msg.error ? fail(Error(msg.error.message)) : ok(msg.result);
      });
      socket.send(JSON.stringify({id: seq, method, params}));
    });
  }
  async function run(expression) {
    const res = await send('Runtime.evaluate', {expression, returnByValue: true, userGesture: true});
    if (res.exceptionDetails) throw Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result.value;
  }
  const width = Number(process.env.WIDTH || 393), height = Number(process.env.HEIGHT || 811);
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: Number(process.env.DPR || 2), mobile: true
  });
  await send('Emulation.setTimezoneOverride', {timezoneId: 'Asia/Shanghai'});
  await send('Page.addScriptToEvaluateOnNewDocument', {source: '(' + installBridge.toString() + ')()'});
  const index = process.env.INDEX || fileURLToPath(new URL('../app/src/main/assets/index.html', import.meta.url));
  const action = name => '[data-act="' + name + '"]';
  const day = key => '[data-day="' + key + '"]';
  const row = key => '.task[data-id="' + key + '"]';
  const visible = sel => run('Array.from(document.querySelectorAll(' + JSON.stringify(sel) +
    ')).some(el => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden")');
  const waitFor = sel => until(() => visible(sel), sel);
  const click = async sel => {
    await waitFor(sel);
    await run('Array.from(document.querySelectorAll(' + JSON.stringify(sel) +
      ')).find(el => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden").click()');
  };
  const act = name => click(action(name));
  const taskAction = (key, name) => click(row(key) + ' ' + action(name));
  async function fill(sel, text) {
    await waitFor(sel);
    await run('(()=>{const el=document.querySelector(' + JSON.stringify(sel) +
      ');el.focus();el.value=' + JSON.stringify(text) +
      ';el.dispatchEvent(new Event("input",{bubbles:true}))})()');
  }
  const stored = () => run('window.readStore().tasks');
  const readTask = async key => (await stored()).find(t => t.id === key);
  async function reload() {
    const old = await run('performance.timeOrigin');
    await send('Page.reload');
    await until(async () => {
      try { return await run('performance.timeOrigin !== ' + old + ' && document.readyState === "complete" && !!window.appBack'); }
      catch { return false; } // The previous execution context is being replaced.
    }, 'new page after reload');
  }
  await send('Page.navigate', {url: pathToFileURL(resolve(index)).href});
  await waitFor(action('add'));
  await act('add');
  await fill('#title', '整理采访提纲');
  await run(`document.querySelector('#title').dispatchEvent(new KeyboardEvent('keydown',
    {key:'Enter', isComposing:true, bubbles:true, cancelable:true}))`);
  assert.equal((await stored()).length, 0, 'selecting a Chinese IME candidate must not save');
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', {type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13});
  }
  await until(async () => (await stored()).length === 1, 'first quick entry');
  await waitFor('#title');
  assert.equal(await run('document.querySelector("#title").value'), '', 'Enter should leave a fresh input');
  const first = (await stored())[0].id;
  await fill('#title', '周末走访旧书店');
  await act('save');
  assert.equal((await stored()).length, 2);
  await taskAction(first, 'open');
  await fill('#title', '整理电台采访提纲');
  if (!await visible('#note')) await act('note');
  await fill('#note', '问问最喜欢的歌 🎵\n<b>一段回忆</b>');
  await act('save');
  assert.equal((await stored()).length, 2, 'editing must not duplicate a task');
  assert.match((await readTask(first)).note, /一段回忆/);
  await taskAction(first, 'star');
  assert.equal((await readTask(first)).star, true);

  // Just after midnight in Shanghai, but still the previous UTC date.
  await run('setClock(2024,1,29,0,2)');
  await taskAction(first, 'toggle');
  const completed = await readTask(first);
  assert.equal(completed.day, '2024-02-29');
  assert.equal(completed.clock, '00:02');
  assert.equal(completed.done, Date.parse('2024-02-29T00:02:00+08:00'));
  await run('setClock(2024,2,1,8,30)');
  await act('calendar');
  await waitFor(day('2024-03-15'));
  await act('prev');
  await click(day('2024-02-28'));
  assert.equal(await visible(row(first)), false, 'creation day must not receive completion credit');
  await click(day('2024-02-29'));
  await waitFor(row(first));
  await send('Emulation.setTimezoneOverride', {timezoneId: 'America/New_York'});
  await click(day('2024-02-29'));
  assert.equal(await run('document.querySelector(".daily time").textContent'), '00:02');
  await send('Emulation.setTimezoneOverride', {timezoneId: 'Asia/Shanghai'});
  await taskAction(first, 'toggle');
  assert.equal((await readTask(first)).done, 0);
  assert.equal((await readTask(first)).day, '');
  await act('undo');
  const restored = await readTask(first);
  assert.deepEqual([restored.day, restored.done], [completed.day, completed.done], 'undo must restore original time');
  await act('prev');
  await waitFor(day('2024-01-15'));
  await act('prev');
  await waitFor(day('2023-12-15'));
  await act('next');
  await waitFor(day('2024-01-15'));
  await act('today');
  await waitFor(day('2024-03-15'));
  await act('list');
  await act('search');
  await fill('#query', '电台');
  await waitFor(row(first));
  await fill('#query', '旧书店');
  const second = (await stored()).find(t => t.id !== first).id;
  await waitFor(row(second));
  assert.equal(await visible(row(first)), false);
  await run('window.appBack()');
  await taskAction(second, 'open');
  await act('trash');
  await act('confirmTrash');
  assert.ok((await readTask(second)).deleted);
  await act('more');
  await act('recycle');
  await act('restore');
  assert.equal((await readTask(second)).deleted, 0);
  await run('window.appBack()');
  await act('add');
  await fill('#title', '留下未写完的便签');
  await run('window.flushDraft()');
  await reload();
  await waitFor('#title');
  assert.equal(await run('document.querySelector("#title").value'), '留下未写完的便签');
  await act('save');
  assert.equal((await stored()).length, 3);
  assert.equal(await run('window.readStore().draft'), null);
  await act('add');
  await fill('#title', '整理书架');
  await run(`document.querySelector('#title').dispatchEvent(new InputEvent('beforeinput',
    {inputType:'insertLineBreak', bubbles:true, cancelable:true}))`);
  assert.equal((await stored()).length, 4, 'soft keyboard without keydown');
  assert.equal(await run('document.querySelector("#title").value'), '');
  await run('window.appBack()');
  await act('calendar');
  await act('pick');
  await click('[data-month="2"]');
  await click(day('2024-02-29'));
  await waitFor(row(first));
  await taskAction(first, 'open');
  await fill('#title', '读书电台');
  await act('save');
  assert.equal((await readTask(first)).day, completed.day, 'editing must preserve past completion');
  await act('list');
  await taskAction(second, 'open');
  await act('trash');
  await act('confirmTrash');
  await act('more');
  await act('recycle');
  await act('purge');
  await act('confirmPurge');
  assert.equal(await readTask(second), undefined);
  console.log('OK: rapid entry, edit, star, local midnight, leap day, year boundary, historic undo, search, trash, draft reload');

  if (process.argv[2]) {
    const output = resolve(process.argv[2]);
    mkdirSync(output, {recursive: true});
    async function capture(name) {
      await pause(420);
      const {data} = await send('Page.captureScreenshot', {format: 'png'});
      writeFileSync(join(output, name + '.png'), Buffer.from(data, 'base64'));
    }
    await run('sessionStorage.clear();setClock(2026,11,15,16,18)');
    await reload();
    await waitFor(action('add'));
    await capture('empty');
    // Keep the preview fixtures outside the app and give them ordinary local timestamps.
    function sampleData() {
      const tasks = [];
      function task(title, date = 0, hour = 9, minute = 0, note = '', star = false) {
        const done = date ? new Date(2026, 11, date, hour, minute).getTime() : 0;
        const created = done ? done - 3600000 : new Date(2026, 11, 15, hour, minute).getTime();
        const clock = done ? [hour,minute].map(n=>String(n).padStart(2,'0')).join(':') : '';
        tasks.push({id:(tasks.length + 1).toString(16).padStart(32,'0'), title, note, star, clock,
          created, updated: done || created, done, day: date ? '2026-12-' + String(date).padStart(2,'0') : '', deleted: 0});
      }
      task('整理周五的分享提纲', 0, 15, 28, '挑三张旅行照片做开场', true);
      task('下班路上买一束洋桔梗', 0, 14, 5);
      task('把相机里的照片洗出来', 0, 13, 30);
      task('给外婆打电话', 0, 10, 55);
      task('寄出手写明信片', 15, 14, 32);
      task('去图书馆还书', 15, 11, 45);
      task('沿河慢跑三公里', 15, 7, 20);
      for (const d of [1, 2, 4, 5, 7, 8, 9, 11, 12, 14]) {
        task('读一章书', d, 20, 15);
        if (d % 2) task('照料阳台的绿植', d, 8, 40);
        if (d % 3 === 2) task('整理当日笔记', d, 21, 30);
      }
      sessionStorage.setItem('state', JSON.stringify({tasks, draft: null}));
    }
    await run('(' + sampleData.toString() + ')()');
    await reload();
    await waitFor('.task');
    await capture('list');
    await act('calendar');
    await waitFor(day('2026-12-15'));
    await capture('calendar');
    await act('list');
    await act('add');
    await fill('#title', '周末去山里看日出');
    if (!await visible('#note')) await act('note');
    await fill('#note', '带上相机和热咖啡');
    await capture('write');
  }
  assert.deepEqual(errors, [], 'Unexpected browser errors');
} finally {
  socket?.close();
  if (browser.exitCode === null) browser.kill();
  await pause(500);
  try { rmSync(profile, {recursive: true, force: true, maxRetries: 4}); } catch {}
}
