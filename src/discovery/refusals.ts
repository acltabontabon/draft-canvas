/**
 * Which names a reader over a folder never lists and never reads, whatever asks: version-control
 * metadata, other people's code, anything that begins with a dot, and the files that hold
 * credentials.
 *
 * These tables are data, and the desktop app holds the same ones in Rust
 * (`src-tauri/src/sources/names.rs`), where its reader is. Neither is made from the other:
 * `tests/sources/refusals.test.ts` reads the Rust file and fails when the two differ, and
 * `tests/fixtures/source-reader/names.json` is one list of names both are run against.
 *
 * A name is judged in ASCII lower case and nothing cleverer, on purpose. A reader has to read a
 * file only under the spelling its folder lists it by, so another case or another Unicode form is
 * never a second way to a name refused here.
 */

/** Version-control metadata. Never source. */
export const VCS_DIRS: readonly string[] = ['.git', '.hg', '.svn', '.bzr', '.jj', '_darcs', 'cvs'];

/**
 * Folders of other people's code and of caches. Build output (`target`, `dist`, `build`) is not
 * here: a project says what its output is in its `.gitignore`, and a folder called `build` is as
 * often packaging files that are source.
 */
export const IGNORED_DIRS: readonly string[] = ['node_modules', 'bower_components', 'jspm_packages', '__pycache__', 'venv', 'pods'];

/** Every other name that begins with a dot is left out. These hold a project's own build and deployment files. */
export const HIDDEN_NAMES_READ: readonly string[] = ['.github', '.gitlab', '.circleci', '.devcontainer'];

/** Files that hold credentials, by their whole name. */
export const SECRET_NAMES: readonly string[] = [
  '.npmrc',
  '.pypirc',
  '.netrc',
  '_netrc',
  '.envrc',
  '.dev.vars',
  '.git-credentials',
  '.htpasswd',
  '.pgpass',
  '.my.cnf',
  '.vault-token',
  '.dockercfg',
  '.boto',
  '.s3cfg',
  'application_default_credentials.json',
  'accesstokens.json',
  'azureprofile.json',
];

/** ...by how the name starts. */
export const SECRET_PREFIXES: readonly string[] = [
  '.env',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  'kubeconfig',
  'service-account',
  'service_account',
  'serviceaccount',
  'client_secret',
  'terraform.tfstate',
];

/** ...by the word it starts with: the word, then the end of the name or anything but a letter. */
export const SECRET_WORD_STARTS: readonly string[] = ['credentials', 'secrets', 'secret'];

/** ...and by how it ends. */
export const SECRET_SUFFIXES: readonly string[] = [
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.pkcs12',
  '.jks',
  '.keystore',
  '.kdbx',
  '.ppk',
  '.ovpn',
  '.tfstate',
  '.tfstate.backup',
  '.tfvars',
  '.tfvars.json',
  '.kubeconfig',
];

/** A manifest that says it is a secret: one of these words alone in the name (between `-`, `_` and `.`) of a file with one of the extensions. */
export const SECRET_WORDS: readonly string[] = ['secret', 'secrets'];
export const SECRET_WORD_EXTENSIONS: readonly string[] = ['yaml', 'yml', 'json'];

/** Secrets under a name too ordinary to refuse everywhere, known by the folder they are in. */
export const SECRET_IN: readonly (readonly [string, string])[] = [
  ['.docker', 'config.json'],
  ['.kube', 'config'],
  ['.aws', 'config'],
];

/** What a private key says before it says anything else: `KEY_WORDS` within `KEY_REACH` characters after `KEY_OPENING`. */
export const KEY_OPENING = '-----BEGIN ';
export const KEY_WORDS = 'PRIVATE KEY';
export const KEY_REACH = 48;
/** PuTTY's own format has no such line. */
export const KEY_LINES: readonly string[] = ['PuTTY-User-Key-File-'];

/** The longest one name may be, and the longest whole path, in UTF-8 bytes. */
export const MAX_NAME_BYTES = 255;
export const MAX_PATH_BYTES = 1024;

/** Where a file is looked at to tell text from anything else. */
export const BINARY_SAMPLE = 8 * 1024;

/** Entries looked at in one listing, kept or not, and bytes of paths in one: what bounds a walk through folders that list nothing. */
export const MAX_ENTRIES = 400_000;
export const MAX_LISTING_BYTES = 8 * 1024 * 1024;

/** ASCII letters only: `toLowerCase` folds letters of other scripts onto these, which the Rust side does not. */
function lower(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32));
}

/** How many bytes `text` is as UTF-8, without encoding it. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

const RESERVED_DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³])$/;

/**
 * Whether `name` is one name of a path that every platform reads the same way. Not: `.` and `..`,
 * a separator of either kind, a control character, a `:` (a drive, or a second stream of a file on
 * NTFS), a trailing dot or space (which Windows drops), a name Windows keeps for a device, or the
 * characters Windows reads as a pattern.
 */
export function plainName(name: string): boolean {
  if (name === '' || name === '.' || name === '..' || utf8Length(name) > MAX_NAME_BYTES) return false;
  if (name.endsWith('.') || name.endsWith(' ')) return false;
  // oxlint-disable-next-line no-control-regex -- a name must not contain a control character
  if (/[\u0000-\u001f\u007f-\u009f/\\:*?"<>|]/.test(name)) return false;
  const stem = lower(name.split('.')[0] ?? name).trimEnd();
  return !RESERVED_DEVICE.test(stem);
}

/** A path as its names, or `null` when it is not plain names joined by `/`. Nothing is normalized. */
export function plainPath(path: string): string[] | null {
  if (path === '' || utf8Length(path) > MAX_PATH_BYTES) return null;
  const names = path.split('/');
  return names.every(plainName) ? names : null;
}

function secretWord(name: string): boolean {
  const dot = name.lastIndexOf('.');
  if (dot < 0 || !SECRET_WORD_EXTENSIONS.includes(name.slice(dot + 1))) return false;
  return name
    .slice(0, dot)
    .split(/[-_.]/)
    .some((word) => SECRET_WORDS.includes(word));
}

export type Refused = 'vcs' | 'ignored' | 'hidden' | 'secret';

/**
 * Why `name`, in the folder called `parent`, is neither listed nor read; `null` when it may be. The
 * same answer for a file and a folder, and at any depth.
 */
export function refusedName(parent: string | null, name: string): Refused | null {
  const lowered = lower(name);
  if (VCS_DIRS.includes(lowered)) return 'vcs';
  if (IGNORED_DIRS.includes(lowered)) return 'ignored';
  const folder = parent === null ? null : lower(parent);
  if (
    SECRET_NAMES.includes(lowered) ||
    SECRET_PREFIXES.some((prefix) => lowered.startsWith(prefix)) ||
    SECRET_WORD_STARTS.some((word) => lowered.startsWith(word) && !/^[a-z]/.test(lowered.slice(word.length))) ||
    SECRET_SUFFIXES.some((suffix) => lowered.endsWith(suffix)) ||
    secretWord(lowered) ||
    SECRET_IN.some(([inside, called]) => inside === folder && called === lowered)
  ) {
    return 'secret';
  }
  if (lowered.startsWith('.') && !HIDDEN_NAMES_READ.includes(lowered)) return 'hidden';
  return null;
}

/** Whether text holds a private key. */
export function holdsPrivateKey(text: string): boolean {
  if (KEY_LINES.some((line) => text.includes(line))) return true;
  let from = text.indexOf(KEY_OPENING);
  while (from >= 0) {
    const start = from + KEY_OPENING.length;
    if (text.slice(start, start + KEY_REACH).includes(KEY_WORDS)) return true;
    from = text.indexOf(KEY_OPENING, start);
  }
  return false;
}
