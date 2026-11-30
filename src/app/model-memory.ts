// 3,600 MiB is the existing budget for the bundled Q5 model at 4096 context.
const Q5_BUDGET_MIB = 3600;
const Q5_FILE_MIB = 2756;
const SYSTEM_RESERVE_MIB = 1024;

export type Gpu = { name: string; total_mib: number; free_mib: number | null };
export type ModelResources = {
  system: { platform: string; available_mib: number | null; pressure: number | null };
  gpu: Gpu | null;
  file_mib: number | null;
};
type Warning = { message: string; canTry: boolean };
const gib = (mib: number) => (mib / 1024).toFixed(1) + ' GiB';

export function loadWarning(reading: ModelResources | null): Warning | null {
  const unknown = (what: string): Warning => ({
    message: `无法确认${what}。已暂停加载中文讲解；继续尝试可能让电脑明显卡顿。`, canTry: true,
  });
  if (!reading) return unknown('可用内存');
  const { system, gpu, file_mib } = reading;
  const low = (why: string): Warning => ({
    message: why + '。已暂停加载中文讲解，可以先复盘，或关闭其他程序后重新检测。', canTry: false,
  });
  // A larger custom GGUF needs at least its additional weight storage. Activations vary by model.
  const budget = Q5_BUDGET_MIB + Math.max(0, (file_mib ?? Q5_FILE_MIB) - Q5_FILE_MIB);
  const ram = system.available_mib;
  if (system.platform === 'macos') {
    if (system.pressure === 2 || system.pressure === 4) return low('Mac 当前内存压力较高');
    if (ram !== null && ram < budget + SYSTEM_RESERVE_MIB) {
      return low(`Mac 估计可用统一内存为 ${gib(ram)}，加载前建议至少有 ${gib(budget + SYSTEM_RESERVE_MIB)}（含系统余量）`);
    }
    if (system.pressure !== 1 || ram === null) return unknown('Mac 当前的内存余量');
  } else if (system.platform === 'windows') {
    if (ram !== null && ram < SYSTEM_RESERVE_MIB) return low(`Windows 可用系统内存仅 ${gib(ram)}`);
    if (gpu && gpu.total_mib < budget) return low(`${gpu.name} 显存容量为 ${gib(gpu.total_mib)}，预计需要 ${gib(budget)}`);
    if (gpu && gpu.free_mib !== null && gpu.free_mib < budget) {
      return low(`${gpu.name} 估计可用显存为 ${gib(gpu.free_mib)}，预计需要 ${gib(budget)}`);
    }
    if (!gpu || gpu.free_mib === null || ram === null) return unknown('Windows 当前的显存和系统内存余量');
  } else return unknown('这台设备的可用内存');
  return null;
}
