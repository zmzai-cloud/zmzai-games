const MiB = 1024 * 1024
export const maxFile = 32 * MiB
export const maxBody = maxFile + 64 * 1024
export const maxExpanded = 64 * MiB
export const maxEntries = 1024
export const maxSubmissions = 2000
export const maxActive = 3
export const quotaBytes = 512 * MiB
export const minFreeBytes = 1024 * MiB
export const entryBytes = 4096

export function requiredFree(active, reserve = minFreeBytes) {
  return reserve + active * (maxBody + maxExpanded)
}

// ZIP entryCount includes skipped entries, even if they have no file in assets.
export function storageBytes({file, expandedBytes = 0, assetCount = 0}) {
  return (file?.bytes ?? 0) + expandedBytes + assetCount * entryBytes
}
