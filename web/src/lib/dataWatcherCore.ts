/** Pure watcher rule, import-free so tests run it directly:
 *  only a different, non-empty generation syncs. */
export function dataGenerationChanged(
  known: string | null,
  fresh: string | null | undefined,
): boolean {
  return Boolean(known && fresh && known !== fresh)
}
