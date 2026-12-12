/**
 * A project file's display path: its project's folder (`ProjectInfo.displayPath`), then its place in
 * it (`relPath`, always `/`-separated), with the shell's separator. Windows paths are written with
 * `\`, as `display_path` writes them; everything else with `/`. Joined by hand with `/`, a Windows
 * path never matched the shell's own (recovery's "Unsaved changes", a pinned file kept once on Home).
 */
export function projectFilePath(folder: string, relPath: string): string {
  const separator = /^[A-Za-z]:\\|^\\\\/.test(folder) ? '\\' : '/';
  return `${folder.replace(/[\\/]+$/, '')}${separator}${relPath.split('/').join(separator)}`;
}
