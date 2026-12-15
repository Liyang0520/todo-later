'use strict';
const assert = require('node:assert/strict');
const dates = require('../app/src/main/assets/dates.js');

for (const zone of ['Asia/Shanghai', 'America/New_York', 'Europe/Berlin', 'Pacific/Auckland']) {
  process.env.TZ = zone;
  const created = new Date(2024, 1, 28, 23, 58).getTime();
  const done = new Date(2024, 1, 29, 0, 2).getTime();
  const task = {created, updated: created, done: 0, day: '', clock: ''};
  const checked = dates.toggle(task, done);
  assert.equal(checked.day, '2024-02-29');
  assert.equal(checked.created, created);
  assert.equal(dates.time(checked.done), '00:02');
  assert.equal(checked.clock, '00:02');
  assert.equal(task.done, 0);
  const reopened = dates.toggle(checked, done + 1);
  assert.deepEqual(reopened, {...task, updated: done + 1});
  assert.equal(dates.toggle(reopened, new Date(2024, 2, 1).getTime()).day, '2024-03-01');
  for (let year = 2023; year <= 2032; year++) {
    for (let month = 1; month <= 12; month++) {
      const prefix = year + '-' + dates.two(month);
      const cells = dates.grid(prefix + '-15');
      assert.ok([28, 35, 42].includes(cells.length));
      assert.equal(dates.parse(cells[0]).getDay(), 1);
      assert.equal(dates.parse(cells.at(-1)).getDay(), 0);
      assert.equal(cells.filter(s => dates.month(s) === prefix).length, new Date(Date.UTC(year, month, 0)).getUTCDate());
      const date = dates.parse(cells[0]);
      cells.forEach(s => {
        assert.equal(dates.key(date), s);
        date.setDate(date.getDate() + 1);
      });
    }
  }
}
assert.equal(dates.shift('2023-12-31', 1), '2024-01-31');
assert.equal(dates.shift('2024-01-31', 1), '2024-02-29');
assert.equal(dates.shift('2023-03-31', -1), '2023-02-28');
console.log('OK: 480 month grids, local completion, reopening, DST and month boundaries');
