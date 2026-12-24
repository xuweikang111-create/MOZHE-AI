/** 只按固定硬件分档，避免空闲内存短时波动导致每次启动行为不同。 */
export function recommendedPerformanceMode(bytes: number, logicalCpus: number) {
  if ((bytes > 0 && bytes <= 4 * 1024 ** 3) || (logicalCpus > 0 && logicalCpus <= 2))
    return "minimal";
  if ((bytes > 0 && bytes <= 8 * 1024 ** 3) || (logicalCpus > 0 && logicalCpus <= 4)) return "low";
  return "smooth";
}
