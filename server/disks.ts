import { promises as fs } from 'node:fs';
import type { DiskVolume } from '../shared/disks.ts';

/**
 * 每个目录所在分区各取一份；工作区和主目录在同一分区时合并成一行，标签并列。读不到的目录（不存在、无权限）直接略过。
 * quiet 的目录与别的目录同分区时不再追加标签（常见的单盘部署里不必写成「工作区、主目录、状态数据」），独占一个分区时才单独显示。
 */
export async function diskVolumes(targets: { label: string; path: string; quiet?: boolean }[]): Promise<DiskVolume[]> {
  const read = await Promise.all(targets.map(async target => {
    try {
      const [stat, space] = await Promise.all([fs.stat(target.path), fs.statfs(target.path)]);
      const size = Number(space.bsize), total = Number(space.blocks) * size;
      // 容量为 0 的是 proc、devtmpfs 之类的虚拟文件系统，没有监测意义。
      return total > 0 ? { device: stat.dev, label: target.label, quiet: target.quiet, total, used: (Number(space.blocks) - Number(space.bfree)) * size, free: Number(space.bavail) * size } : undefined;
    } catch { return undefined; }
  }));
  const volumes = new Map<number, DiskVolume>();
  for (const item of read) {
    if (!item) continue;
    const known = volumes.get(item.device);
    if (known) { if (!item.quiet) known.label += '、' + item.label; }
    else volumes.set(item.device, { label: item.label, total: item.total, used: item.used, free: item.free });
  }
  return [...volumes.values()];
}
