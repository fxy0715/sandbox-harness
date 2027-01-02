/** Leaf folder name shown for a directory path; drive roots fall back to the full path. */
export function folderDisplayName(path: string): string {
  const folderName = path.match(/([^\\/]+)[\\/]*$/)?.[1]
  return !folderName || /^[A-Za-z]:$/.test(folderName) ? path : folderName
}
