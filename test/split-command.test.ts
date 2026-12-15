import { describe, expect, it } from 'vitest'
import { COMMANDS_MAX_CHARS, splitCommands } from '../electron/splitCommand'

const bash = (s: string) => splitCommands(s)
const ps = (s: string) => splitCommands(s, true)

describe('splitCommands', () => {
  it('&&, ||, ; et retours à la ligne ; && et || restent devant la commande introduite', () => {
    expect(bash('cd app && pnpm test || echo ko; git status\nls')).toEqual(['cd app', '&& pnpm test', '|| echo ko', 'git status', 'ls'])
  })
  it('un pipeline, une redirection et un & restent sur la ligne', () => {
    expect(bash('pnpm test 2>&1 | tail -20 && ls')).toEqual(['pnpm test 2>&1 | tail -20', '&& ls'])
    expect(bash('sleep 1 & wait')).toEqual(['sleep 1 & wait'])
  })
  it('rien entre guillemets, ni échappé', () => {
    expect(bash(`echo "a && b; c" 'd; e' && ls`)).toEqual([`echo "a && b; c" 'd; e'`, '&& ls'])
    expect(bash('echo "a \\"; b" ; ls')).toEqual(['echo "a \\"; b"', 'ls'])
    expect(bash('find . -exec rm {} \\; ; ls')).toEqual(['find . -exec rm {} \\;', 'ls'])
  })
  it('rien dans un sous-shell, un bloc ou une substitution', () => {
    expect(bash('(cd a; ls) && x=$(a; b) && { c; d; }')).toEqual(['(cd a; ls)', '&& x=$(a; b)', '&& { c; d; }'])
    expect(bash('echo "$(a "x; y"; b)"; ls')).toEqual(['echo "$(a "x; y"; b)"', 'ls'])
  })
  it('une boucle ou une condition bash reste entière', () => {
    expect(bash('for f in a b; do echo $f; done; ls')).toEqual(['for f in a b; do echo $f; done', 'ls'])
    expect(bash('if a; then b; else c; fi && ls')).toEqual(['if a; then b; else c; fi', '&& ls'])
    expect(bash('while a; do if b; then c; fi; done; ls')).toEqual(['while a; do if b; then c; fi; done', 'ls'])
    expect(bash('echo for me; ls')).toEqual(['echo for me', 'ls'])
  })
  it('ligne continuée : \\ en bash, ` en PowerShell, | ou opérateur en fin ou en début de ligne', () => {
    expect(bash('curl \\\n  -s x\nls')).toEqual(['curl -s x', 'ls'])
    expect(ps('curl `\n  -s x\nls')).toEqual(['curl -s x', 'ls'])
    expect(bash('a |\n b &&\n c\n')).toEqual(['a | b', '&& c'])
    expect(ps('a\n  | b\n&& c')).toEqual(['a | b', '&& c'])
  })
  it('corps de heredoc et de here-string remplacés par …', () => {
    expect(bash("cat > f <<'EOF'\nsecret; don't\nEOF\nls")).toEqual(["cat > f <<'EOF' …", 'ls'])
    expect(bash('cat <<-X && ls\n a\n\tX\npwd')).toEqual(['cat <<-X …', '&& ls', 'pwd'])
    expect(bash(`git commit -m "$(cat <<'EOF'\nc'est "cité"; fin\nEOF\n)" && git push`)).toEqual([`git commit -m "$(cat <<'EOF' … )"`, '&& git push'])
    expect(ps(`$x = @'\nsecret; don't\n'@; ls`)).toEqual([`$x = @'…'@`, 'ls'])
    expect(ps('git commit -m @"\na "b"; c\n"@\nls')).toEqual(['git commit -m @"…"@', 'ls'])
  })
  it('<<< et un décalage ne sont pas des heredocs', () => {
    expect(bash('cat <<< x\nls')).toEqual(['cat <<< x', 'ls'])
    expect(bash('echo $((1 << n))\nls')).toEqual(['echo $((1 << n))', 'ls'])
  })
  it('PowerShell : \\ est un caractère ordinaire, & appelle un programme', () => {
    expect(ps('cd "C:\\a\\"; & "C:\\b c\\x.exe" -y; ls')).toEqual(['cd "C:\\a\\"', '& "C:\\b c\\x.exe" -y', 'ls'])
    expect(ps('foreach ($f in $l) { a; b }; ls')).toEqual(['foreach ($f in $l) { a; b }', 'ls'])
  })
  it('l’apostrophe d’un commentaire n’ouvre pas de chaîne', () => {
    expect(bash("# c'est ici\nls && pwd")).toEqual(["# c'est ici", 'ls', '&& pwd'])
    expect(bash('echo a#b; ls')).toEqual(['echo a#b', 'ls'])
  })
  it('espaces réduits, vides ignorés, séquences de terminal retirées', () => {
    expect(bash('  a\t  b ;; \r\n\r\n c ; ')).toEqual(['a b', 'c'])
    expect(bash('\x1b[31mls\x1b[0m && pwd')).toEqual(['ls', '&& pwd'])
    expect(bash('  ')).toEqual([])
  })
  it('guillemet jamais fermé : la suite reste sur la ligne', () => {
    expect(bash("ls; echo 'a; b")).toEqual(['ls', "echo 'a; b"])
  })
  it('borné à COMMANDS_MAX_CHARS caractères, la coupe est marquée', () => {
    const one = bash('x'.repeat(9000))
    expect(one).toHaveLength(1)
    expect(one[0]).toHaveLength(COMMANDS_MAX_CHARS)
    expect(one[0].endsWith('…')).toBe(true)
    const many = bash(Array(3000).fill('abcd').join(';'))
    expect(many.join('').length).toBeLessThanOrEqual(COMMANDS_MAX_CHARS + 1)
    expect(many.at(-1)!.endsWith('…')).toBe(true)
  })
})
