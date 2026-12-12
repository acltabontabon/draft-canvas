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
export const VCS_DIRS: readonly string[] = ['.git', '.hg', '.svn', '.bzr', '.jj', '_darcs'];

/**
 * Folders of other people's code and of caches. Nothing else is left out by its name alone: build
 * output (`target`, `dist`, `build`) and folders such as `venv` or `Pods` are a project's to declare
 * in its `.gitignore`, and a folder with such a name is as often source.
 */
export const IGNORED_DIRS: readonly string[] = ['node_modules', 'bower_components', 'jspm_packages', '__pycache__'];

/** Every other name that begins with a dot is left out. These folders hold a project's own build and deployment files; folders only. */
export const HIDDEN_DIRS_READ: readonly string[] = ['.github', '.gitlab', '.circleci', '.devcontainer'];

/**
 * What a file's name ends with when it is source or prose: code a person wrote about credentials
 * (`CredentialsProvider.java`, `kubeconfig_loader.py`) rather than a file of them. A name with one
 * of these is refused only by `SECRET_NAMES` and `SECRET_SUFFIXES`.
 */
// One string, split: among these is F#'s extension, and written as a string of its own it reads
// as an import of Node's file system to the check that this folder has none (`tests/privacy.test.ts`).
export const CODE_EXTENSIONS: readonly string[] = (
  'go java kt kts scala groovy py rb rs ts tsx js jsx mjs ' +
  'cjs cs fs vb c h cc cpp hpp m mm swift php ex exs ' +
  'erl clj dart lua pl r jl zig hs ml md mdx rst adoc ' +
  'html htm css scss less vue svelte proto graphql gql'
).split(' ');

/** Files that hold credentials, by their whole name, whatever their extension says. */
export const SECRET_NAMES: readonly string[] = [
  '.npmrc',
  '.yarnrc.yml',
  '.pypirc',
  '.netrc',
  '_netrc',
  '.envrc',
  '.dev.vars',
  '.git-credentials',
  '.htpasswd',
  '.pgpass',
  'pgpass.conf',
  '.my.cnf',
  '.vault-token',
  '.vault_pass',
  '.dockercfg',
  '.boto',
  '.s3cfg',
  '.terraformrc',
  'terraform.rc',
  'application_default_credentials.json',
  'accesstokens.json',
  'azureprofile.json',
  'keystore.properties',
  'key.properties',
  'auth.json',
  'token.json',
  'local.settings.json',
  'wp-config.php',
  'admin.conf',
  'secring.gpg',
  'vault.yml',
  'vault.yaml',
];

/** ...by the name before its first dot. Not by how a longer name starts: `secret-santa.yaml` is read. */
export const SECRET_STEMS: readonly string[] = ['credentials', 'secrets', 'secret', 'htpasswd', 'netrc'];

/** ...by how the name starts, whatever follows. */
export const SECRET_PREFIXES: readonly string[] = ['.env', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'ssh_host_', 'kubeconfig', 'vault_pass', 'terraform.tfstate'];

/** ...by how the name starts when it is a `.json` file: the key files cloud consoles hand out. */
export const SECRET_JSON_PREFIXES: readonly string[] = ['service-account', 'service_account', 'serviceaccount', 'client_secret', 'firebase-adminsdk'];

/** ...by how the name ends. Not `.pem`: a certificate is no secret, and a private key is known by what it says. */
export const SECRET_SUFFIXES: readonly string[] = [
  '.env',
  '.key',
  '.p8',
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
  '.tfrc.json',
  '.kubeconfig',
  'credentials.json',
];

/** ...and by how the name ends before its last extension, after a `-`, `_` or `.`: `db-secret.yaml`, `aws-credentials.ini`. */
export const SECRET_ENDINGS: readonly string[] = ['secret', 'secrets', 'credentials'];

/** Secrets under a name too ordinary to refuse everywhere, known by the folder they are in. */
export const SECRET_IN: readonly (readonly [string, string])[] = [
  ['.docker', 'config.json'],
  ['.kube', 'config'],
  ['.aws', 'config'],
  ['.ssh', 'config'],
  // A repository's own settings: a remote's address there can carry a token.
  ['.git', 'config'],
];

/**
 * What a private key says before it says anything else: `KEY_WORDS` after `KEY_OPENING` on the same
 * line, within `KEY_REACH` characters, in any case and with a dash written as an escape.
 */
export const KEY_OPENING = '-----BEGIN';
export const KEY_WORDS = 'PRIVATE KEY';
export const KEY_REACH = 256;
/** Ways a `-` is written inside a string of JSON or of code. */
export const KEY_DASHES: readonly string[] = ['\\U002D', '\\X2D'];
/** Formats with no such line: PuTTY's own, and an age identity. Looked for in upper case. */
export const KEY_LINES: readonly string[] = ['PUTTY-USER-KEY-FILE-', 'AGE-SECRET-KEY-1'];
/** A private key's opening line as base64, the way a Kubernetes Secret or a CI variable carries one. */
export const KEY_BASE64: readonly string[] = [
  'LS0tLS1CRUdJTiBQUklWQVRFIEtF',
  'LS0tLS1CRUdJTiBSU0EgUFJJVkFURSBL',
  'LS0tLS1CRUdJTiBFQyBQUklWQVRFIEtF',
  'LS0tLS1CRUdJTiBEU0EgUFJJVkFURSBL',
  'LS0tLS1CRUdJTiBPUEVOU1NIIFBSSVZBVEUgS0VZ',
  'LS0tLS1CRUdJTiBFTkNSWVBURUQgUFJJVkFURSBL',
  'LS0tLS1CRUdJTiBQR1AgUFJJVkFURSBL',
];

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

/** ASCII letters only, as `lower` is. */
function upper(text: string): string {
  return text.replace(/[a-z]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) - 32));
}

/** Whether a name (in lower case) says it holds credentials. */
function secret(parent: string | null, name: string): boolean {
  if (SECRET_NAMES.includes(name) || SECRET_SUFFIXES.some((suffix) => name.endsWith(suffix)) || (parent !== null && SECRET_IN.some(([inside, called]) => inside === parent && called === name))) return true;
  const dot = name.lastIndexOf('.');
  const rest = dot < 0 ? name : name.slice(0, dot);
  const extension = dot < 0 ? '' : name.slice(dot + 1);
  // Source and prose about credentials is not a file of them.
  if (extension !== '' && CODE_EXTENSIONS.includes(extension)) return false;
  const stem = name.split('.')[0] ?? name;
  // A name with no extension ends where it ends; one with an extension, before it.
  const before = rest === '' ? name : rest;
  return (
    SECRET_STEMS.includes(stem) ||
    SECRET_PREFIXES.some((prefix) => name.startsWith(prefix)) ||
    (extension === 'json' && SECRET_JSON_PREFIXES.some((prefix) => name.startsWith(prefix))) ||
    [before, name].some((whole) => SECRET_ENDINGS.some((ending) => whole.endsWith(ending) && /[-_.]$/.test(whole.slice(0, whole.length - ending.length))))
  );
}

export type Refused = 'vcs' | 'ignored' | 'hidden' | 'secret';

/**
 * Why `name`, in the folder called `parent`, is neither listed nor read; `null` when it may be. The
 * same answer at any depth. `directory` says whether it is a folder, which matters for one thing:
 * the dot-folders that are read are read as folders only.
 */
export function refusedName(parent: string | null, name: string, directory: boolean): Refused | null {
  const lowered = lower(name);
  if (VCS_DIRS.includes(lowered)) return 'vcs';
  if (IGNORED_DIRS.includes(lowered)) return 'ignored';
  if (secret(parent === null ? null : lower(parent), lowered)) return 'secret';
  if (lowered.startsWith('.') && !(directory && HIDDEN_DIRS_READ.includes(lowered))) return 'hidden';
  return null;
}

/** Why a path of plain names is not read for one of its names: every name but the last is a folder. */
export function refusedPath(names: readonly string[]): Refused | null {
  for (let i = 0; i < names.length; i += 1) {
    const why = refusedName(i === 0 ? null : names[i - 1]!, names[i]!, i + 1 < names.length);
    if (why !== null) return why;
  }
  return null;
}

/** Whether text holds a private key (`KEY_OPENING`, `KEY_LINES`, `KEY_BASE64`). */
export function holdsPrivateKey(original: string): boolean {
  if (KEY_BASE64.some((line) => original.includes(line))) return true;
  // In upper case, with a dash that was written as an escape put back.
  let text = upper(original);
  for (const dash of KEY_DASHES) text = text.split(dash).join('-');
  if (KEY_LINES.some((line) => text.includes(line))) return true;
  let from = text.indexOf(KEY_OPENING);
  while (from >= 0) {
    const start = from + KEY_OPENING.length;
    const reach = text.slice(start, start + KEY_REACH);
    const end = reach.indexOf('\n');
    if ((end < 0 ? reach : reach.slice(0, end)).includes(KEY_WORDS)) return true;
    from = text.indexOf(KEY_OPENING, start);
  }
  return false;
}
