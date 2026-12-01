// 磁盘空间：服务端按分区采集，手机端据此画占用条并判断是否紧张。
export type DiskVolume = { label: string; total: number; used: number; free: number };
export type DiskLevel = 'ok' | 'low' | 'critical';
const GiB = 1024 ** 3;

/** 与 `df` 的 Use% 一致：已用 /（已用 + 非特权用户可用）向上取整，不把 root 预留的空间算进去。 */
const usable = (volume: DiskVolume) => volume.used + volume.free;
export const diskPercent = (volume: DiskVolume) => usable(volume) > 0 ? Math.min(100, Math.ceil(volume.used / usable(volume) * 100)) : 0;
/** 剩余不足 10% 或 5 GB 为紧张，不足 5% 或 1 GB 为危急；小磁盘按绝对值、大磁盘按比例，谁先到算谁。 */
export function diskLevel(volume: DiskVolume): DiskLevel {
  const ratio = usable(volume) > 0 ? volume.free / usable(volume) : 1;
  if (ratio < 0.05 || volume.free < 1 * GiB) return 'critical';
  if (ratio < 0.1 || volume.free < 5 * GiB) return 'low';
  return 'ok';
}
const rank: Record<DiskLevel, number> = { ok: 0, low: 1, critical: 2 };
/** 最需要关注的一块：级别最高的，同级取剩余最少的。 */
export function worstVolume(volumes: DiskVolume[]): DiskVolume | undefined {
  return [...volumes].sort((a, b) => rank[diskLevel(b)] - rank[diskLevel(a)] || a.free - b.free)[0];
}
/** 旧版服务器只返回工作区所在磁盘的 diskFree / diskTotal；没有 disks 时据此还原成一块。 */
export function volumesOf(status: { disks?: DiskVolume[]; diskFree: number; diskTotal: number }): DiskVolume[] {
  if (status.disks?.length) return status.disks;
  return status.diskTotal > 0 ? [{ label: '工作区', total: status.diskTotal, free: status.diskFree, used: Math.max(0, status.diskTotal - status.diskFree) }] : [];
}
