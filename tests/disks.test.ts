import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fixture } from './helpers.ts';
import { diskLevel, diskPercent, volumesOf, worstVolume, type DiskVolume } from '../shared/disks.ts';
import { diskVolumes } from '../server/disks.ts';

const GiB = 1024 ** 3, vol = (label: string, totalGiB: number, freeGiB: number, reservedGiB = 0): DiskVolume => ({ label, total: totalGiB * GiB, free: freeGiB * GiB, used: (totalGiB - freeGiB - reservedGiB) * GiB });

test('disk level is judged by both share and absolute space, and percent follows df', () => {
  assert.equal(diskLevel(vol('大盘', 200, 111)), 'ok');
  assert.equal(diskLevel(vol('大盘', 200, 19)), 'low', 'below 10% of a big disk');
  assert.equal(diskLevel(vol('大盘', 200, 9)), 'critical', 'below 5%');
  assert.equal(diskLevel(vol('小盘', 20, 4.5)), 'low', 'below 5 GB on a small disk');
  assert.equal(diskLevel(vol('小盘', 20, 0.5)), 'critical', 'below 1 GB');
  assert.equal(diskLevel(vol('小盘', 20, 12)), 'ok');
  assert.equal(diskLevel({ label: '空', total: 0, used: 0, free: 0 }), 'critical', 'a volume reporting nothing is not "ok"');
  // 83G 已用、111G 可用、其余为 root 预留：df 显示 43%
  assert.equal(diskPercent({ label: 'x', total: 194 * GiB, used: 83 * GiB, free: 111 * GiB }), 43, '42.8% rounds up like df');
  assert.equal(diskPercent(vol('预留', 100, 10, 5)), 90, 'root-reserved blocks are not counted as free or used');
  assert.equal(diskPercent({ label: 'x', total: 0, used: 0, free: 0 }), 0);
});

test('the volume that needs attention is the most critical, then the emptiest', () => {
  const a = vol('A', 200, 111), b = vol('B', 100, 8), c = vol('C', 20, 0.4), d = vol('D', 100, 6);
  assert.equal(worstVolume([a, b])!.label, 'B');
  assert.equal(worstVolume([a, b, c, d])!.label, 'C');
  assert.equal(worstVolume([b, d])!.label, 'D', 'same level: less space left wins');
  assert.equal(worstVolume([]), undefined);
});

test('older servers that only report diskFree / diskTotal still produce one volume', () => {
  assert.deepEqual(volumesOf({ diskFree: 40, diskTotal: 100 }), [{ label: '工作区', total: 100, free: 40, used: 60 }]);
  assert.deepEqual(volumesOf({ diskFree: 0, diskTotal: 0 }), []);
  const disks = [vol('X', 10, 5)];
  assert.equal(volumesOf({ disks, diskFree: 1, diskTotal: 2 }), disks, 'disks wins when present');
});

test('volumes are read per filesystem: same filesystem merges, missing folders are skipped', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rq-disk-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'a')); await fs.mkdir(path.join(dir, 'b'));
  const merged = await diskVolumes([{ label: '工作区', path: path.join(dir, 'a') }, { label: '主目录', path: path.join(dir, 'b') }, { label: '不存在', path: path.join(dir, 'missing') }]);
  assert.equal(merged.length, 1); assert.equal(merged[0].label, '工作区、主目录');
  assert.ok(merged[0].total > 0 && merged[0].free >= 0 && merged[0].used >= 0 && merged[0].used + merged[0].free <= merged[0].total);
  assert.deepEqual(await diskVolumes([{ label: 'x', path: path.join(dir, 'missing') }]), []);
  const quiet = await diskVolumes([{ label: '工作区', path: path.join(dir, 'a') }, { label: '状态数据', path: path.join(dir, 'b'), quiet: true }]);
  assert.equal(quiet.length, 1); assert.equal(quiet[0].label, '工作区', 'a quiet folder on the same disk adds no label');
  assert.equal((await diskVolumes([{ label: '状态数据', path: dir, quiet: true }]))[0].label, '状态数据', 'a quiet folder on its own disk is still shown');
  // 与 df 对照：同一目录，已用百分比相差不超过 1 个点
  const row = execFileSync('df', ['-Pk', dir]).toString().trim().split('\n')[1].split(/\s+/), [one] = await diskVolumes([{ label: 'x', path: dir }]);
  assert.ok(Math.abs(diskPercent(one) - Number(row[4].replace('%', ''))) <= 1, `df says ${row[4]}, we say ${diskPercent(one)}%`);
  assert.ok(Math.abs(one.free - Number(row[3]) * 1024) < 64 * 1024 * 1024, 'free space agrees with df');
});

test('/api/status keeps the old disk fields and adds the per-volume list', async t => {
  const f = await fixture(); t.after(f.close);
  const status = await (await f.call('/api/status')).json() as { diskFree: number; diskTotal: number; disks: DiskVolume[] };
  assert.ok(status.diskTotal > 0 && status.diskFree >= 0, 'old clients keep working');
  assert.ok(Array.isArray(status.disks) && status.disks.length >= 1);
  assert.ok(status.disks.every(item => item.label && item.total > 0 && item.used >= 0 && item.free >= 0));
  assert.match(status.disks[0].label, /工作区/);
  assert.equal((await fetch(f.base + '/api/status')).status, 401, 'status stays behind login');
});
