#!/usr/bin/env python3
"""Write licenses/THIRD-PARTY-NOTICES.txt: the licenses of everything the installer redistributes.

The installer carries KataGo with its network and the libraries it was built with, llama.cpp, and
echogo.exe, which is built from Rust crates and embeds the front end (three.js, Tauri's JavaScript
API, three fonts). Their licenses ask that the copyright notice and the license text go with every
copy, so the file is installed next to echogo.exe (bundle.resources in src-tauri/tauri.conf.json).

- KataGo, llama.cpp and the code inside them: the texts in licenses/vendor, copied from upstream at
  the versions .github/workflows/release.yml downloads. Refresh them when those versions change.
- Rust crates: every crate compiled into echogo.exe, from `cargo metadata` (cargo must be on PATH)
  and the license files in each crate's package.
- Fonts and JavaScript: the "dependencies" of package.json, from node_modules.

Run it again after changing dependencies:  python scripts/notices.py
"""
import json
import re
import subprocess
import textwrap
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VENDOR = ROOT / 'licenses' / 'vendor'
OUT = ROOT / 'licenses' / 'THIRD-PARTY-NOTICES.txt'

workflow = (ROOT / '.github' / 'workflows' / 'release.yml').read_text(encoding='utf-8')


def env(name):
    return re.search(rf'^\s*{name}:\s*(\S+)\s*$', workflow, re.M).group(1)


KATAGO, LLAMA = env('KATAGO_TAG'), env('LLAMA_TAG')
NETWORK = env('KATAGO_MODEL').rsplit('/', 1)[1].removesuffix('.bin.gz')


def read(path):
    data = Path(path).read_bytes()
    try:
        text = data.decode('utf-8-sig')
    except UnicodeDecodeError:
        text = data.decode('latin-1')
    lines = [l.rstrip() for l in text.replace('\r\n', '\n').replace('\r', '\n').split('\n')]
    while lines and not lines[0]:
        lines.pop(0)
    while lines and not lines[-1]:
        lines.pop()
    return '\n'.join(lines)


# --- The programs in katago\ and llama\ ------------------------------------------------------------
# (name, where it is in the install folder, home page, license, file in licenses/vendor or a note).
# The OpenSSL and zlib versions are those of the DLLs in KataGo's release zip.

MSVC = ("Redistributable code of Microsoft Visual Studio. It comes with KataGo's release and is "
        "distributed under Microsoft's license terms for that code.")

KATAGO_PARTS = [
    (f'KataGo {KATAGO}', r'katago\katago.exe', 'https://github.com/lightvector/KataGo', 'MIT', 'katago.txt'),
    (f'KataGo neural network {NETWORK}', r'katago\model.bin.gz', 'https://katagotraining.org/network_license/',
     'KataGo Neural Network License', 'katago-network.txt'),
    ('CLBlast OpenCL kernels, compiled into KataGo', r'katago\katago.exe', 'https://github.com/CNugteren/CLBlast',
     'Apache-2.0', 'clblast.txt'),
    ('ghc::filesystem 1.5.8, compiled into KataGo', r'katago\katago.exe', 'https://github.com/gulrak/filesystem',
     'MIT', 'ghc-filesystem.txt'),
    ('half 2.2.0, compiled into KataGo', r'katago\katago.exe', 'https://half.sourceforge.net', 'MIT', 'half.txt'),
    ('TCLAP 1.2.5, compiled into KataGo', r'katago\katago.exe', 'https://tclap.sourceforge.net', 'MIT', 'tclap.txt'),
    ('JSON for Modern C++ 3.8.0, compiled into KataGo', r'katago\katago.exe', 'https://github.com/nlohmann/json',
     'MIT', 'nlohmann-json-3.8.0.txt'),
    ('sha2.cpp by Aaron D. Gifford, compiled into KataGo', r'katago\katago.exe', 'http://www.aarongifford.com',
     'BSD-3-Clause', 'sha2.txt'),
    ('cpp-httplib, compiled into KataGo', r'katago\katago.exe', 'https://github.com/yhirose/cpp-httplib', 'MIT',
     'cpp-httplib.txt'),
    ('Mozilla CA certificate bundle', r'katago\cacert.pem', 'https://curl.se/docs/caextract.html', 'MPL-2.0',
     'mozilla-cacerts.txt'),
    ('OpenSSL 3.6.3', r'katago\libcrypto-3-x64.dll, katago\libssl-3-x64.dll', 'https://www.openssl.org',
     'Apache-2.0', 'openssl.txt'),
    ('zlib 1.3.2', r'katago\z.dll', 'https://zlib.net', 'Zlib', 'zlib.txt'),
    ('libzip', r'katago\zip.dll', 'https://libzip.org', 'BSD-3-Clause', 'libzip.txt'),
    ('bzip2', r'katago\bz2.dll', 'https://sourceware.org/bzip2/', 'bzip2 license (BSD-style)', 'bzip2.txt'),
    ('Microsoft Visual C++ runtime', r'katago\msvcp140*.dll, katago\vcruntime140*.dll',
     'https://visualstudio.microsoft.com', 'Microsoft Visual Studio distributable code', MSVC),
]

LLAMA_PARTS = [
    (f'llama.cpp {LLAMA} (llama-server and ggml)', 'llama\\', 'https://github.com/ggml-org/llama.cpp', 'MIT',
     'llama.cpp.txt'),
    ('cpp-httplib, compiled into llama.cpp', 'llama\\', 'https://github.com/yhirose/cpp-httplib', 'MIT',
     'cpp-httplib.txt'),
    ('JSON for Modern C++, compiled into llama.cpp', 'llama\\', 'https://github.com/nlohmann/json', 'MIT',
     'nlohmann-json.txt'),
    ('stb_image, compiled into llama.cpp', r'llama\mtmd.dll', 'https://github.com/nothings/stb',
     'MIT or public domain', 'stb_image.txt'),
    ('miniaudio, compiled into llama.cpp', r'llama\mtmd.dll', 'https://miniaud.io',
     'Public domain (Unlicense) or MIT No Attribution', 'miniaudio.txt'),
    ('subprocess.h, compiled into llama.cpp', 'llama\\', 'https://github.com/sheredom/subprocess.h', 'Unlicense',
     'subprocess-h.txt'),
    ('LLVM OpenMP runtime', r'llama\libomp.dll', 'https://openmp.llvm.org', 'Apache-2.0 WITH LLVM-exception',
     'llvm-openmp.txt'),
]

# The crate webview2-com-sys links Microsoft's WebView2 loader into echogo.exe; the text is the SDK's
# LICENSE.txt and NOTICE.txt (NuGet package Microsoft.Web.WebView2).
APP_PARTS = [
    ('KaTrain stone sounds (stone1.wav to stone5.wav)', 'echogo.exe (embedded)',
     'https://github.com/sanderland/katrain/tree/f4981cf905cece90085ce4e3967415d0c16d525f/katrain/sounds',
     'MIT', 'katrain-stone-sounds.txt'),
    ('Microsoft WebView2 SDK loader (WebView2LoaderStatic), linked into echogo.exe', 'echogo.exe',
     'https://www.nuget.org/packages/Microsoft.Web.WebView2', 'BSD-style license of Microsoft', 'webview2-sdk.txt'),
]

# --- Packages: Rust crates and npm packages --------------------------------------------------------
# Where a package offers a choice of licenses, it is taken under one whose text it carries, the first
# of these if several.
PREFER = ['MIT', 'MIT-0', 'Zlib', 'ISC', 'BSD-3-Clause', 'BSD-2-Clause', 'Apache-2.0', 'Unicode-3.0',
          'OFL-1.1', 'BSL-1.0', 'MPL-2.0', 'CC0-1.0', 'Unlicense']
FREE = {'MIT-0', 'CC0-1.0', 'Unlicense'}  # ask for no notice
LICENSE_FILE = re.compile(r'^(licen[cs]e|copying|copyright|notice|unlicense)', re.I)
# Crates whose package leaves out the license file: the file from their repository.
FROM_REPO = {'alloc-stdlib': 'crate-alloc-stdlib.txt', 'webview2-com': 'crate-webview2-rs.txt',
             'webview2-com-sys': 'crate-webview2-rs.txt'}
NAME_HINTS = [('apache', 'Apache-2.0'), ('unlicense', 'Unlicense'), ('mit', 'MIT'), ('zlib', 'Zlib'),
              ('unicode', 'Unicode-3.0'), ('bsd', 'BSD-3-Clause'), ('mpl', 'MPL-2.0'), ('boost', 'BSL-1.0'),
              ('ofl', 'OFL-1.1')]

MIT = '''MIT License

Copyright (c) {holders}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.'''
APACHE = read(VENDOR / 'openssl.txt')  # the Apache License 2.0, as OpenSSL ships it
MPL = read(VENDOR / 'MPL-2.0.txt')


def choose(expr, carried=frozenset()):
    """The licenses a package is taken under: one choice from each OR, every part of an AND."""
    chosen = []
    for part in re.split(r'\s+AND\s+', expr.replace('/', ' OR ')):
        options = [o.strip(' ()') for o in re.split(r'\s+OR\s+', part.strip())]
        rank = lambda o: (not any(same(o, k) for k in carried), PREFER.index(o) if o in PREFER else len(PREFER))
        chosen.append(min(options, key=rank))
    return chosen


def kinds(text):
    t = ' '.join(text.lower().split())
    found = set()
    if 'apache license' in t and 'version 2.0' in t:
        found.add('Apache-2.0')
    if 'permission is hereby granted, free of charge' in t:
        found.add('MIT' if 'the above copyright notice and this permission notice shall be included' in t else 'MIT-0')
    if 'mozilla public license' in t:
        found.add('MPL-2.0')
    if 'unicode license' in t or 'unicode, inc' in t:
        found.add('Unicode-3.0')
    if 'redistribution and use in source and binary forms' in t:
        found.add('BSD-3-Clause' if 'endorse or promote' in t else 'BSD-2-Clause')
    if "provided 'as-is'" in t or 'altered source versions must be plainly marked' in t:
        found.add('Zlib')
    if 'permission to use, copy, modify, and/or distribute this software for any purpose' in t:
        found.add('ISC')
    if 'sil open font license' in t:
        found.add('OFL-1.1')
    if 'boost software license' in t:
        found.add('BSL-1.0')
    if 'this is free and unencumbered software released into the public domain' in t:
        found.add('Unlicense')
    if 'cc0 1.0 universal' in t:
        found.add('CC0-1.0')
    return found


def same(a, b):
    family = lambda x: 'BSD' if x.startswith('BSD') else 'MIT' if x in ('MIT', 'MIT-0') else x
    return family(a) == family(b)


def holders(name, folder, authors):
    spdx = folder / 'LICENSE.spdx'
    if spdx.is_file():
        m = re.search(r'^PackageCopyrightText:\s*(.+?)\s*$', read(spdx), re.M)
        if m:
            return m.group(1)
    names = [re.sub(r'\s*<[^>]*>', '', a).strip() for a in authors if a]
    return ', '.join(n for n in names if n) or f'The {name} authors'


def package_notice(name, version, expr, folder, authors=(), license_file=None):
    """(license, texts): the license a package is taken under and the texts to reproduce."""
    files = [p for p in sorted(folder.iterdir())
             if p.is_file() and LICENSE_FILE.match(p.name) and p.suffix.lower() != '.spdx']
    if license_file and (folder / license_file).is_file() and (folder / license_file).resolve() not in files:
        files.append((folder / license_file).resolve())
    if not files and name in FROM_REPO:
        files = [VENDOR / FROM_REPO[name]]
    info = {}
    for p in files:
        text = read(p)
        hint = next((lic for key, lic in NAME_HINTS if key in p.name.lower()), None)
        info[p] = (text, hint, kinds(text) | ({hint} if hint else set()))
    if not expr:
        if not files:
            raise SystemExit(f'{name} {version}: neither a license expression nor a license file')
        return 'see the text', [info[p][0] for p in files]
    chosen, texts = choose(expr, set().union(*(k for _, _, k in info.values()))), []
    for lic in chosen:
        hits = [p for p in files if any(same(lic, k) for k in info[p][2])]
        hits = [p for p in hits if info[p][1] and same(lic, info[p][1])] or hits
        if hits:
            texts += [info[p][0] for p in hits]
        elif lic == 'MIT':
            texts.append(MIT.format(holders=holders(name, folder, authors)))
        elif lic == 'Apache-2.0':
            texts.append(APACHE)
        elif lic == 'MPL-2.0':
            texts.append(MPL)
        elif lic in FREE:
            texts.append(f'{name} is offered under {lic}, which asks for no notice.')
        else:
            raise SystemExit(f'{name} {version}: no {lic} text in {folder}')
        if lic == 'Apache-2.0':
            texts += [info[p][0] for p in files if p.name.lower().startswith('notice')]
    return ' AND '.join(chosen), list(dict.fromkeys(texts))


def rust_crates():
    """The crates compiled into echogo.exe: normal dependencies, without build scripts and proc macros."""
    run = subprocess.run(['cargo', 'metadata', '--format-version', '1', '--filter-platform', 'x86_64-pc-windows-msvc'],
                         cwd=ROOT / 'src-tauri', capture_output=True, text=True, encoding='utf-8', check=True)
    meta = json.loads(run.stdout)
    pkgs = {p['id']: p for p in meta['packages']}
    nodes = {n['id']: n for n in meta['resolve']['nodes']}
    macro = lambda p: any('proc-macro' in t['kind'] for t in p['targets'])
    root = meta['resolve']['root']
    seen, todo = set(), [root]
    while todo:
        i = todo.pop()
        if i not in seen:
            seen.add(i)
            todo += [d['pkg'] for d in nodes[i]['deps']
                     if any(k['kind'] is None for k in d['dep_kinds']) and not macro(pkgs[d['pkg']])]
    seen.discard(root)
    return sorted((pkgs[i] for i in seen), key=lambda p: (p['name'], p['version']))


FONTS = {'@fontsource-variable/noto-serif-sc': 'Noto Serif SC', '@fontsource/hanken-grotesk': 'Hanken Grotesk',
         '@fontsource/dm-mono': 'DM Mono'}
NAMES = {'three': 'three.js'}


def npm_packages():
    deps = json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))['dependencies']
    out = []
    for name in sorted(deps):
        folder = ROOT / 'node_modules' / name
        pj = json.loads((folder / 'package.json').read_text(encoding='utf-8'))
        author = pj.get('author')
        authors = [author if isinstance(author, str) else author.get('name', '')] if author else []
        lic, texts = package_notice(name, pj['version'], pj.get('license'), folder, authors)
        title = f"{FONTS.get(name) or NAMES.get(name) or name} {pj['version']}"
        if name in FONTS:
            title += f' ({name})'
        out.append((name, title, pj.get('homepage') or f'https://www.npmjs.com/package/{name}', lic, '\n\n'.join(texts)))
    return out


# --- The file ------------------------------------------------------------------------------------

HEAVY, RULE, THIN = '#' * 80, '=' * 80, '-' * 80


def wrap(text, indent=''):
    return textwrap.fill(text, 80, subsequent_indent=indent, break_on_hyphens=False, break_long_words=False)


def section(title):
    return f'{HEAVY}\n{title}\n{HEAVY}\n\n'


def entry(title, where, home, lic, body):
    return '\n'.join([RULE, title, f'Location: {where}', f'Home: {home}', f'License: {lic}', THIN, '', body, '', ''])


def main():
    crates = rust_crates()
    npm = npm_packages()
    fonts = [n for n in npm if n[0] in FONTS]
    js = [n for n in npm if n[0] not in FONTS]

    groups = {}
    for p in crates:
        lic, texts = package_notice(p['name'], p['version'], p['license'], Path(p['manifest_path']).parent,
                                    p.get('authors') or [], p.get('license_file'))
        body = '\n\n'.join(texts)
        groups.setdefault((lic, ' '.join(body.split())), (lic, body, []))[2].append(p)

    vendor = lambda text: read(VENDOR / text) if text.endswith('.txt') else text
    parts = [
        ('1. KataGo (katago\\)', [entry(t, w, h, l, vendor(x)) for t, w, h, l, x in KATAGO_PARTS],
         [t for t, *_ in KATAGO_PARTS]),
        ('2. llama.cpp (llama\\)', [entry(t, w, h, l, vendor(x)) for t, w, h, l, x in LLAMA_PARTS],
         [t for t, *_ in LLAMA_PARTS]),
    ]

    built_in = [entry(t, w, h, l, vendor(x)) for t, w, h, l, x in APP_PARTS]
    built_in += [entry(t, r'echogo.exe (embedded)', h, l, b) for _, t, h, l, b in fonts + js]
    built_in.append(RULE + '\n' + wrap(
        f'Rust crates compiled into echogo.exe ({len(crates)}). Where a crate offers a choice of licenses, '
        'it is redistributed under the one named here. Crates that share the same license text are listed together.')
        + '\n\n')
    for lic, body, members in sorted(groups.values(), key=lambda g: (g[0], g[2][0]['name'])):
        names = ', '.join(f"{p['name']} {p['version']}" for p in members)
        lines = [THIN, wrap(f'{lic}: {names}', '    ')]
        if 'MPL-2.0' in lic:
            lines += [f"Source code: https://crates.io/crates/{p['name']}/{p['version']}" for p in members]
        built_in.append('\n'.join(lines + ['', body, '', '']))
    parts.append(('3. echogo.exe: WebView2 loader, fonts, JavaScript and Rust crates', built_in,
                  [t for t, *_ in APP_PARTS] + [t for _, t, *_ in fonts + js] + [f'Rust crates ({len(crates)})']))

    tail = '\n'.join([
        '场景素材都是 CC0（公有领域），不要求署名，列在这里以示感谢。',
        'The scene assets are CC0 (public domain). They need no notice and are listed with thanks.',
        '',
        '- lebombo_1k.hdr, plywood_*, rosewood_veneer1_*: Poly Haven, https://polyhaven.com',
        '- leaf-red.webp, leaf-momiji.webp: cut out of the CC0 photographs "Red maple leaf on a white',
        '  background" and "Japanese Maple Leaf" on Wikimedia Commons',
        '',
        '讲解模型 echogo_4b 不在安装包里，第一次使用时从 ModelScope 或 Hugging Face 下载。它按',
        'Apache License 2.0 发布，原文见模型页面。',
        'The commentary model echogo_4b is not in the installer: the app downloads it from ModelScope or',
        'Hugging Face. It is released under the Apache License 2.0, whose text is on the model pages:',
        '- https://www.modelscope.cn/models/scarick/echogo4b',
        '- https://huggingface.co/Scarick2003buffalo/echogo_4b',
        '',
    ])
    parts.append(('4. Assets and the commentary model', [tail], []))

    head = '\n'.join([
        '弈秋 EchoGo 第三方软件许可证',
        'Third-party notices for 弈秋 EchoGo',
        '',
        '弈秋 EchoGo 的安装包里带有下列开源软件和字体。它们的版权属于各自的作者，按各自的许可证',
        '分发；每一项的来源和许可证原文都附在下面。位置是相对于安装目录的路径。',
        wrap('The EchoGo installer includes the open-source software and fonts listed below. They belong to '
             'their authors and are redistributed under their own licenses, reproduced here in full with where '
             'each one comes from. Locations are relative to the install folder.'),
        '',
        'Contents',
        '',
        '',
    ])
    contents = []
    for title, _, names in parts:
        contents.append('  ' + title)
        contents += ['      ' + n for n in names]
    text = head + '\n'.join(contents) + '\n\n\n' + ''.join(section(t) + ''.join(b) for t, b, _ in parts)
    text = text.rstrip('\n') + '\n'
    OUT.write_text(text, encoding='utf-8-sig', newline='\r\n')  # BOM and CRLF, so any Notepad shows it right
    print(f'{OUT.relative_to(ROOT)}: {len(crates)} crates in {len(groups)} license groups, '
          f'{len(npm)} npm packages, {len(text.splitlines())} lines')


if __name__ == '__main__':
    main()
