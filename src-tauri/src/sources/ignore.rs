//! `.gitignore`, read the way Git reads it, so what a project keeps out of its repository is kept
//! out of a listing too: local settings, build output, and the files a person was told not to commit.
//!
//! Every folder's own `.gitignore` counts, for what is under that folder. What is not read: a
//! repository's `info/exclude`, a person's global list, and any `.gitignore` above the folder that
//! was connected, which is outside it.
//!
//! Where this differs from Git it hides more, never less. A negation (`!keep.txt`) is skipped, so a
//! file an earlier line hid stays hidden. Case is ignored everywhere, as Git does on Windows and
//! macOS: the same folder then lists the same on every machine. `src/discovery/ignore.ts` is the same
//! matcher for the browser's reader, and `tests/fixtures/source-reader/gitignore.json` is one set
//! of patterns both are run against.

use std::rc::Rc;

/// The most of one `.gitignore` that is read, and the most patterns taken from it. A file past
/// either is read up to there.
pub const MAX_IGNORE_BYTES: u64 = 256 * 1024;
pub const MAX_IGNORE_RULES: usize = 2_000;

/// One `.gitignore` pattern, matched against a path relative to the folder its file is in.
pub struct Ignore {
    /// Its names between slashes, from the folder down; `None` is a `**`, any number of folders. A
    /// pattern written with no slash but a trailing one matches a name at any depth, so it starts
    /// with a `**`.
    parts: Vec<Option<Vec<Token>>>,
    /// Written with a trailing slash: directories only.
    directories: bool,
}

/// A piece of one name in a pattern, as Git's wildmatch reads it.
enum Token {
    /// Itself: any character but `*`, `?` and `[`, or any one escaped with `\`.
    Char(char),
    /// `?`: any one character.
    One,
    /// `*`: any run of characters, or none.
    Any,
    /// `[…]`: one character in the set, or with `!` or `^` first, one not in it.
    Class { negated: bool, members: Vec<Member> },
}

enum Member {
    /// `a-z`, from the first to the last; a lone character is a range of one.
    Range(char, char),
    /// `[:digit:]` and the other POSIX classes.
    Named(fn(&char) -> bool),
}

impl Ignore {
    /// A line as Git reads it: `*`, `**` and `?`, classes (`[Bb]in/`, `*.py[cod]`, ranges, `!` or `^`
    /// to negate, POSIX names such as `[:digit:]`) and `\` escapes, anchored and nested paths. A line
    /// that matches nothing in Git either (a class nothing closes, a `\` at the end) is skipped.
    ///
    /// So is a negation, `!pattern`: honouring one would show a file an earlier line hid, and
    /// skipping it can only hide more than git would, never less.
    pub fn parse(line: &str) -> Option<Self> {
        let line = pattern_text(line);
        if line.is_empty() || line.starts_with(['#', '!']) {
            return None;
        }
        let mut directories = line.ends_with('/');
        let mut line = line.trim_end_matches('/');
        // `build/**` is everything inside `build`: the same as ignoring the directory itself.
        if let Some(inside) = line.strip_suffix("/**") {
            line = inside;
            directories = true;
        }
        // A leading or middle slash anchors the pattern to the folder; a lone name matches anywhere.
        let anchored = line.contains('/');
        let line = line.trim_start_matches('/');
        if line.is_empty() || line.split('/').any(|part| part.is_empty() || part == "..") {
            return None;
        }
        let mut parts = if anchored { Vec::new() } else { vec![None] };
        for part in line.split('/') {
            parts.push(if part == "**" {
                None
            } else {
                Some(tokens(part)?)
            });
        }
        Some(Self { parts, directories })
    }

    /// Whether the path made of `names`, from the folder down, is ignored.
    pub fn matches(&self, names: &[Vec<char>], directory: bool) -> bool {
        if self.directories && !directory {
            return false;
        }
        // Which leading names the parts so far account for: a `**` any number of them.
        let mut matched = vec![false; names.len() + 1];
        matched[0] = true;
        for part in &self.parts {
            let mut next = vec![false; names.len() + 1];
            for i in 0..=names.len() {
                next[i] = match part {
                    None => matched[i] || i > 0 && next[i - 1],
                    Some(tokens) => i > 0 && matched[i - 1] && name_matches(tokens, &names[i - 1]),
                };
            }
            matched = next;
        }
        matched[names.len()]
    }
}

/// A line's pattern, from its first character to its last: Git drops the spaces at the end unless the
/// last is escaped (`name\ `).
fn pattern_text(line: &str) -> &str {
    let line = line.trim_start();
    let kept = line.trim_end();
    let escapes = kept.len() - kept.trim_end_matches('\\').len();
    if escapes % 2 == 1 && line[kept.len()..].starts_with(' ') {
        &line[..=kept.len()]
    } else {
        kept
    }
}

/// One name of a pattern, in pieces; `None` where Git matches nothing with it: a `\` that escapes
/// nothing, or a class that nothing closes.
fn tokens(name: &str) -> Option<Vec<Token>> {
    let chars: Vec<char> = name.chars().collect();
    let mut tokens = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let token = match chars[i] {
            '\\' => {
                i += 1;
                Token::Char(*chars.get(i)?)
            }
            '?' => Token::One,
            '*' if matches!(tokens.last(), Some(Token::Any)) => {
                i += 1;
                continue;
            }
            '*' => Token::Any,
            '[' => {
                let (class, close) = class(&chars, i + 1)?;
                i = close;
                class
            }
            c => Token::Char(c),
        };
        tokens.push(token);
        i += 1;
    }
    Some(tokens)
}

/// A class, read from just inside its `[` as Git reads one: `!` or `^` first negates it, a `]` first
/// is a member, `a-z` is a range unless its `-` comes first or last, `\` escapes, and `[:name:]` is a
/// POSIX class. With it, where its `]` is; `None` when nothing closes it or the POSIX name is unknown.
fn class(chars: &[char], mut i: usize) -> Option<(Token, usize)> {
    let negated = matches!(chars.get(i), Some('!' | '^'));
    if negated {
        i += 1;
    }
    let first = i;
    let mut members = Vec::new();
    loop {
        let mut c = *chars.get(i)?;
        if c == ']' && i > first {
            return Some((Token::Class { negated, members }, i));
        }
        if c == '[' && chars.get(i + 1) == Some(&':') {
            // Up to the first `]`; without a `:` just before it, the `[` is only a member.
            let close = i + 2 + chars[i + 2..].iter().position(|c| *c == ']')?;
            if close > i + 2 && chars[close - 1] == ':' {
                let name: String = chars[i + 2..close - 1].iter().collect();
                members.push(Member::Named(posix_class(&name)?));
                i = close + 1;
                continue;
            }
        }
        if c == '\\' {
            i += 1;
            c = *chars.get(i)?;
        }
        if chars.get(i + 1) == Some(&'-') && chars.get(i + 2).is_some_and(|next| *next != ']') {
            i += 2;
            let mut last = chars[i];
            if last == '\\' {
                i += 1;
                last = *chars.get(i)?;
            }
            members.push(Member::Range(c, last));
        } else {
            members.push(Member::Range(c, c));
        }
        i += 1;
    }
}

fn posix_class(name: &str) -> Option<fn(&char) -> bool> {
    let test: fn(&char) -> bool = match name {
        "alnum" => char::is_ascii_alphanumeric,
        "alpha" => char::is_ascii_alphabetic,
        "blank" => |c| matches!(c, ' ' | '\t'),
        "cntrl" => char::is_ascii_control,
        "digit" => char::is_ascii_digit,
        "graph" => char::is_ascii_graphic,
        "lower" => char::is_ascii_lowercase,
        "print" => |c| c.is_ascii_graphic() || *c == ' ',
        "punct" => char::is_ascii_punctuation,
        "space" => |c| c.is_ascii_whitespace() || *c == '\x0b',
        "upper" => char::is_ascii_uppercase,
        "xdigit" => char::is_ascii_hexdigit,
        _ => return None,
    };
    Some(test)
}

impl Token {
    /// Whether this piece takes the one character `c`, in either case. (Where Git ignores case it
    /// lowercases only the name, so its `[B]` takes neither `B` nor `b`; here it takes both, which
    /// can only hide more.)
    fn takes(&self, c: char) -> bool {
        match self {
            Token::Char(own) => own.eq_ignore_ascii_case(&c),
            Token::One | Token::Any => true,
            Token::Class { negated, members } => {
                let has = |c: char| {
                    members.iter().any(|member| match member {
                        Member::Range(first, last) => (*first..=*last).contains(&c),
                        Member::Named(test) => test(&c),
                    })
                };
                let found = has(c) || has(c.to_ascii_lowercase()) || has(c.to_ascii_uppercase());
                found != *negated
            }
        }
    }
}

/// Whether a name matches one name of a pattern: each piece takes one character, a `*` any run.
fn name_matches(tokens: &[Token], name: &[char]) -> bool {
    let (mut p, mut t, mut star, mut retry) = (0, 0, None, 0);
    while t < name.len() {
        match tokens.get(p) {
            Some(Token::Any) => {
                star = Some(p);
                p += 1;
                retry = t;
            }
            Some(token) if token.takes(name[t]) => {
                p += 1;
                t += 1;
            }
            _ => match star {
                Some(at) => {
                    retry += 1;
                    t = retry;
                    p = at + 1;
                }
                None => return false,
            },
        }
    }
    tokens[p..].iter().all(|token| matches!(token, Token::Any))
}

/// The patterns of one `.gitignore`, from its text.
pub fn rules_of(text: &str) -> Vec<Ignore> {
    text.lines()
        .filter_map(Ignore::parse)
        .take(MAX_IGNORE_RULES)
        .collect()
}

/// The `.gitignore` files that apply where a walk stands: each with how many names deep its folder
/// is, since its patterns are about paths from there.
#[derive(Clone, Default)]
pub struct Ignores {
    files: Vec<(usize, Rc<Vec<Ignore>>)>,
}

impl Ignores {
    /// These, and the patterns of the folder `depth` names down.
    pub fn with(&self, depth: usize, rules: Vec<Ignore>) -> Self {
        let mut files = self.files.clone();
        if !rules.is_empty() {
            files.push((depth, Rc::new(rules)));
        }
        Self { files }
    }

    /// Whether the path made of `names`, from the connected folder down, is ignored by any of them.
    pub fn ignored(&self, names: &[Vec<char>], directory: bool) -> bool {
        self.files.iter().any(|(depth, rules)| {
            names.len() > *depth
                && rules
                    .iter()
                    .any(|rule| rule.matches(&names[*depth..], directory))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CORPUS: &str = include_str!("../../../tests/fixtures/source-reader/gitignore.json");

    fn names(path: &str) -> Vec<Vec<char>> {
        path.split('/').map(|name| name.chars().collect()).collect()
    }

    /// A path is ignored when a pattern takes it as a file, or any folder above it as a folder:
    /// how a walk meets it.
    fn ignored(ignores: &Ignores, path: &str) -> bool {
        let names = names(path);
        (1..=names.len()).any(|end| ignores.ignored(&names[..end], end < names.len()))
    }

    /// The same cases `tests/sources/ignore.test.ts` holds the browser's matcher to.
    #[test]
    fn the_shared_patterns_hide_and_keep_what_they_say() {
        let json: serde_json::Value = serde_json::from_str(CORPUS).unwrap();
        for case in json["cases"].as_array().unwrap() {
            // As a walk holds them: the patterns of the folders a path is under, and no others.
            let under = |path: &str| {
                let mut ignores = Ignores::default();
                for file in case["files"].as_array().unwrap() {
                    let folder = file["in"].as_str().unwrap();
                    if folder.is_empty() {
                        ignores = ignores.with(0, rules_of(file["text"].as_str().unwrap()));
                    } else if path.starts_with(&format!("{folder}/")) {
                        let depth = folder.split('/').count();
                        ignores = ignores.with(depth, rules_of(file["text"].as_str().unwrap()));
                    }
                }
                ignores
            };
            let name = case["name"].as_str().unwrap();
            for path in case["ignored"].as_array().unwrap() {
                let path = path.as_str().unwrap();
                assert!(
                    ignored(&under(path), path),
                    "{name}: {path} should be ignored"
                );
            }
            for path in case["kept"].as_array().unwrap() {
                let path = path.as_str().unwrap();
                assert!(
                    !ignored(&under(path), path),
                    "{name}: {path} should be kept"
                );
            }
        }
    }

    #[test]
    fn a_nested_file_speaks_only_for_its_own_folder() {
        let ignores = Ignores::default()
            .with(0, rules_of("*.log\n"))
            .with(2, rules_of("/local.yml\nout/\n"));
        assert!(ignored(&ignores, "a/b/local.yml"));
        assert!(ignored(&ignores, "a/b/out/x.txt"));
        assert!(ignored(&ignores, "a/b/c/out/x.txt"));
        assert!(!ignored(&ignores, "a/local.yml"));
        assert!(!ignored(&ignores, "a/b/c/local.yml"));
        assert!(!ignored(&ignores, "out/x.txt"));
        assert!(ignored(&ignores, "x.log") && ignored(&ignores, "a/b/c/x.log"));
    }

    #[test]
    fn a_long_file_is_read_up_to_its_limit_of_patterns() {
        let text = (0..MAX_IGNORE_RULES + 50)
            .map(|n| format!("f{n}.txt\n"))
            .collect::<String>();
        assert_eq!(rules_of(&text).len(), MAX_IGNORE_RULES);
    }

    #[test]
    fn a_negation_is_skipped_so_nothing_hidden_comes_back() {
        let ignores = Ignores::default().with(0, rules_of("*.env\n!keep.env\n"));
        assert!(ignored(&ignores, "keep.env"));
    }
}
