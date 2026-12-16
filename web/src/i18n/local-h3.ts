import type {
  LocalH3DoctorReport,
  LocalH3HardwareInfo,
  LocalH3RecommendationCode,
} from '../../../shared/types.ts';

export type LocalH3Locale = 'zh-CN' | 'en-US';

const VALID_RECOMMENDATION_CODES = new Set<LocalH3RecommendationCode>([
  'nvidia_comfyui_running',
  'nvidia_sglang_running',
  'nvidia_freevideo_running',
  'nvidia_freevideo_recommended',
  'apple_comfyui_running',
  'apple_sglang_running',
  'apple_freevideo_running',
  'apple_h3c_os_unsupported',
  'apple_h3c_ready',
  'apple_h3c_low_disk',
  'apple_h3c_recommended',
  'running_service_detected',
  'hardware_below_threshold',
]);

function formatNvidiaName(gpuName?: string): string {
  if (!gpuName) return 'NVIDIA GPU';
  return /^nvidia\b/i.test(gpuName) ? gpuName : `NVIDIA ${gpuName}`;
}

export function resolveLocalH3RecommendationCode(
  report: LocalH3DoctorReport,
): LocalH3RecommendationCode {
  if (report.recommendationCode && VALID_RECOMMENDATION_CODES.has(report.recommendationCode)) {
    return report.recommendationCode;
  }

  const hw = report.hardware;
  const byEngine = new Map(report.services.map((s) => [s.engine, s]));
  const runningHttp = byEngine.get('freevideo')?.running
    ? byEngine.get('freevideo')
    : byEngine.get('comfyui')?.running
      ? byEngine.get('comfyui')
      : byEngine.get('sglang')?.running
        ? byEngine.get('sglang')
        : undefined;
  const h3cReady = byEngine.get('h3c')?.running ? byEngine.get('h3c') : undefined;
  const activeService = runningHttp ?? h3cReady;

  const computeCapNum = hw.computeCapability ? Number.parseFloat(hw.computeCapability) : 0;
  const hasStrongNvidia =
    hw.gpuVendor === 'nvidia' &&
    typeof hw.vramGb === 'number' &&
    hw.vramGb >= 8 &&
    computeCapNum >= 8.0;
  const hasStrongApple = hw.appleSilicon && hw.totalRamGb >= 24;

  if (hasStrongNvidia) {
    if (byEngine.get('comfyui')?.running) return 'nvidia_comfyui_running';
    if (byEngine.get('sglang')?.running) return 'nvidia_sglang_running';
    if (byEngine.get('freevideo')?.running) return 'nvidia_freevideo_running';
    return 'nvidia_freevideo_recommended';
  }
  if (hasStrongApple) {
    if (byEngine.get('comfyui')?.running) return 'apple_comfyui_running';
    if (byEngine.get('sglang')?.running) return 'apple_sglang_running';
    if (byEngine.get('freevideo')?.running) return 'apple_freevideo_running';
    if (byEngine.get('h3c')?.running) return 'apple_h3c_ready';
    const h3cService = byEngine.get('h3c');
    const isLowDisk = typeof h3cService?.lowDisk === 'boolean' ? h3cService.lowDisk : hw.freeDiskGb < 140;
    return isLowDisk ? 'apple_h3c_low_disk' : 'apple_h3c_recommended';
  }
  if (activeService || (report.canRunLocally && report.activeEngine)) {
    return 'running_service_detected';
  }
  return 'hardware_below_threshold';
}

export function formatLocalH3HardwareBadge(
  hardware: LocalH3HardwareInfo,
  locale: LocalH3Locale,
): string {
  const isZh = locale === 'zh-CN';
  if (hardware.gpuVendor === 'nvidia') {
    const vram =
      hardware.vramGb !== undefined
        ? ` · ${hardware.vramGb} GB ${isZh ? '显存' : 'VRAM'}`
        : '';
    const cap = hardware.computeCapability ? ` (SM ${hardware.computeCapability})` : '';
    return `${hardware.gpuName || 'NVIDIA GPU'}${vram}${cap}`;
  }
  if (hardware.appleSilicon) {
    return `${hardware.gpuName || 'Apple Silicon'} · ${hardware.totalRamGb} GB ${isZh ? '统一内存' : 'Unified RAM'}`;
  }
  return `${hardware.cpuModel || hardware.arch} · ${hardware.totalRamGb} GB ${isZh ? '内存' : 'RAM'}`;
}

export function formatLocalH3Summary(
  report: LocalH3DoctorReport,
  locale: LocalH3Locale,
): string {
  const isZh = locale === 'zh-CN';
  const hw = report.hardware;
  const code = resolveLocalH3RecommendationCode(report);

  const nvidiaName = formatNvidiaName(hw.gpuName);
  const nvidiaVram = hw.vramGb ?? '?';
  const nvidiaSm = hw.computeCapability ?? '?';
  const nvidiaDesc = isZh
    ? `${nvidiaName}（${nvidiaVram} GB 显存，SM ${nvidiaSm}）`
    : `${nvidiaName} (${nvidiaVram} GB VRAM, SM ${nvidiaSm})`;

  const appleName = hw.gpuName || 'Apple Silicon';
  const appleDesc = isZh
    ? `${appleName}（${hw.totalRamGb} GB 统一内存）`
    : `${appleName} (${hw.totalRamGb} GB unified RAM)`;

  switch (code) {
    case 'nvidia_comfyui_running':
      return isZh
        ? `已检测到 ${nvidiaDesc}，本机 ComfyUI 正在运行，可直接接入。`
        : `${nvidiaDesc} detected with ComfyUI already running — ready to connect.`;
    case 'nvidia_sglang_running':
      return isZh
        ? `已检测到 ${nvidiaDesc}，本机 SGLang 服务正在运行，可直接接入。`
        : `${nvidiaDesc} detected with SGLang server already running — ready to connect.`;
    case 'nvidia_freevideo_running':
      return isZh
        ? `已检测到 ${nvidiaDesc}，本机 FreeVideo 正在运行，可直接接入。`
        : `${nvidiaDesc} detected with FreeVideo already running — ready to connect.`;
    case 'nvidia_freevideo_recommended':
      return isZh
        ? `已检测到 ${nvidiaDesc}，满足本地 MiniMax H3 运行要求，推荐使用 FreeVideo。`
        : `${nvidiaDesc} meets local MiniMax H3 requirements. FreeVideo is recommended.`;
    case 'apple_comfyui_running':
      return isZh
        ? `已检测到 ${appleDesc}，本机 ComfyUI 正在运行，可直接接入。`
        : `${appleDesc} detected with ComfyUI running — ready to connect.`;
    case 'apple_sglang_running':
      return isZh
        ? `已检测到 ${appleDesc}，本机 SGLang 服务正在运行，可直接接入。`
        : `${appleDesc} detected with SGLang running — ready to connect.`;
    case 'apple_freevideo_running':
      return isZh
        ? `已检测到 ${appleDesc}，本机 FreeVideo 正在运行，可直接接入。`
        : `${appleDesc} detected with FreeVideo running — ready to connect.`;
    case 'apple_h3c_os_unsupported':
      return isZh
        ? '本地 h3.c 需要 macOS 15 或更高版本。请升级系统，或连接已启动的本地服务。'
        : 'Local h3.c requires macOS 15 or later. Upgrade macOS or connect to a running service.';
    case 'apple_h3c_ready':
      return isZh
        ? `已检测到 ${appleDesc}，原生 Metal h3.c 引擎与模型权重均已就绪，点击「一键接入本地服务」即可本地生成。`
        : `${appleDesc} with native Metal h3.c + weights ready — click Connect to generate locally.`;
    case 'apple_h3c_low_disk':
      return isZh
        ? `${appleDesc}支持原生 Metal h3.c 推理引擎。注意：MiniMax-H3 FL2VA 完整权重约需 135 GB 磁盘空间（当前剩余 ${hw.freeDiskGb} GB — 可选择外接 SSD 上的模型文件夹，或改用云端 MiniMax H3，$0.015/s）。`
        : `${appleDesc} supports native Metal h3.c. Note: MiniMax-H3 FL2VA weights require ~135 GB SSD (${hw.freeDiskGb} GB free — choose a model folder on an external SSD or cloud MiniMax H3 at $0.015/s).`;
    case 'apple_h3c_recommended':
      return isZh
        ? `${appleDesc}支持原生 Metal h3.c 推理引擎，推荐使用原生 Metal h3.c（无界面 C 命令行引擎，无需安装额外客户端）。`
        : `${appleDesc} supports native Metal h3.c. Native Metal h3.c (headless C binary, no external client app) is recommended.`;
    case 'running_service_detected': {
      const runningService = report.services.find((s) => s.running);
      const engine = report.activeEngine ?? runningService?.engine ?? report.recommendedEngine;
      const endpoint = report.activeEndpoint ?? runningService?.endpoint;
      return isZh
        ? `检测到正在运行的本地 ${engine} 服务${endpoint ? `（${endpoint}）` : ''}，可直接接入 Dispike Drama。`
        : `Detected running local ${engine} service${endpoint ? ` at ${endpoint}` : ''}. Ready to connect to Dispike Drama.`;
    }
    case 'hardware_below_threshold': {
      const hwDesc =
        hw.gpuVendor === 'nvidia'
          ? nvidiaDesc
          : hw.appleSilicon
            ? appleDesc
            : isZh
              ? `${hw.cpuModel || hw.arch}（${hw.totalRamGb} GB 内存，无 CUDA 显卡）`
              : `${hw.cpuModel || hw.arch} (${hw.totalRamGb} GB RAM, no CUDA GPU)`;
      return isZh
        ? `${hwDesc}暂未达到本地推荐运行门槛（需 NVIDIA >= 8 GB 显存 Compute 8.0+ 或 Apple Silicon >= 24 GB 统一内存），建议直接使用 Dispike Drama 云端 MiniMax H3（minimax/h3-developer，$0.015/s）。`
        : `${hwDesc} is below the recommended local threshold (NVIDIA >= 8GB VRAM Compute 8.0+ or Apple Silicon >= 24GB unified RAM). Use Dispike Drama cloud MiniMax H3 (minimax/h3-developer at $0.015/s) instead.`;
    }
  }
}
