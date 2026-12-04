#!/usr/bin/env python3
"""重建官网的标题字体子集。

标题字体是 Noto Serif SC 的子集：只含两页标题用到的字，字重轴定到 600，内部改名 "Noto Serif SC Web"。
标题改了用字（主页的 h1 / h2 / 「为什么」一节的引语，或使用手册的一、二级标题）就重跑一次——
新字不在子集里会掉到系统宋体；render-docs.mjs 在镜像构建期会拿字表核对，缺字就让构建停下。

用法（在仓库根目录）：
    python website/scripts/build-font.py [--font <NotoSerifSC-VF.ttf 路径>]

写出三个文件（都入 git）：
    website/assets/fonts/noto-serif-sc-web.woff2      字体子集
    website/assets/fonts/noto-serif-sc-web.chars.txt  字表（一行，渲染器核对用）
    website/assets/fonts/LICENSE-NotoSerifSC.txt      许可声明与 SIL Open Font License 1.1 全文

需要 fontTools + brotli（子集与 woff2 编码），不进仓库依赖、不参与站点构建。
"""
import html as htmlmod
import io
import re
import sys
from pathlib import Path

SITE = Path(__file__).resolve().parent.parent
REPO = SITE.parent
FONT_DIR = SITE / "assets" / "fonts"
DEFAULT_FONT = Path(r"C:\Windows\Fonts\NotoSerifSC-VF.ttf")
FAMILY = "Noto Serif SC Web"
STEM = "noto-serif-sc-web"
# 用标题字体的位置：主页的 h1 / h2 与「为什么」一节的引语。文档页只有正文的一、二级标题（docs.css 的 .md h1 / .md h2）。
DISPLAY_TAGS = re.compile(r"<(?:h1|h2)\b[^>]*>(.*?)</(?:h1|h2)>|<\w+\b[^>]*class=\"[^\"]*\bfail-quote\b[^\"]*\"[^>]*>(.*?)</\w+>", re.S)
DISPLAY_HEADINGS = re.compile(r"^#{1,2} (.*)$")

OFL_TEXT = """SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide development of collaborative font projects,
to support the font creation efforts of academic and linguistic communities, and to provide a free and open
framework in which fonts may be shared and improved in partnership with others.

The OFL allows the licensed fonts to be used, studied, modified and redistributed freely as long as they are not
sold by themselves. The fonts, including any derivative works, can be bundled, embedded, redistributed and
sold with any software provided that any reserved names are not used by derivative works. The fonts and
derivatives, however, cannot be released under any other type of license. The requirement for fonts to remain
under this license does not apply to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright Holder(s) under this license and clearly
marked as such. This may include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the copyright statement(s).

"Original Version" refers to the collection of Font Software components as distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting, or substituting -- in part or in whole --
any of the components of the Original Version, by changing formats or by porting the Font Software to a new
environment.

"Author" refers to any designer, engineer, programmer, technical writer or other person who contributed to the
Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining a copy of the Font Software, to use, study,
copy, merge, embed, modify, redistribute, and sell modified and unmodified copies of the Font Software, subject
to the following conditions:

1) Neither the Font Software nor any of its components, in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled, redistributed and/or sold with any
software, provided that each copy contains the above copyright notice and this license. These can be included
either as stand-alone text files, human-readable headers or in the appropriate machine-readable metadata fields
within text or binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font Name(s) unless explicit written permission
is granted by the corresponding Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font Software shall not be used to promote,
endorse or advertise any Modified Version, except to acknowledge the contribution(s) of the Copyright Holder(s)
and the Author(s) or with their explicit written permission.

5) The Font Software, modified or unmodified, in part or in whole, must be distributed entirely under this
license, and must not be distributed under any other license. The requirement for fonts to remain under this
license does not apply to any document created using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
LIMITED TO ANY WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL DAMAGES,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF THE USE OR INABILITY TO USE THE FONT
SOFTWARE OR FROM OTHER DEALINGS IN THE FONT SOFTWARE.
"""


def display_charset() -> str:
    chars = set(chr(c) for c in range(0x20, 0x7F))  # 基本 ASCII：拉丁字母、数字、标点
    home = (SITE / "index.html").read_text(encoding="utf-8")
    for m in DISPLAY_TAGS.finditer(home):
        chars.update(htmlmod.unescape(re.sub(r"<[^>]+>", "", m.group(1) or m.group(2) or "")))
    for line in (REPO / "docs" / "usage.md").read_text(encoding="utf-8").splitlines():
        h = DISPLAY_HEADINGS.match(line)
        if h:
            chars.update(re.sub(r"[*_`]", "", h.group(1)))
    chars.discard("\n")
    return "".join(sorted(chars))


def build_headline_font(text: str, font_path: Path) -> bytes:
    from fontTools import subset
    from fontTools.varLib import instancer

    opts = subset.Options()
    opts.layout_features = ["*"]
    opts.name_IDs = ["*"]  # name 表全留：许可与版权记录随字体走（OFL 第 2 条）
    opts.notdef_outline = True
    opts.hinting = False
    opts.drop_tables += ["DSIG"]
    font = subset.load_font(str(font_path), opts)
    sub = subset.Subsetter(options=opts)
    sub.populate(text=text)
    sub.subset(font)
    static = instancer.instantiateVariableFont(font, {"wght": 600})
    name = static["name"]
    license_line = name.getDebugName(13) or ""
    for rec in list(name.names):
        if rec.nameID in (1, 3, 4, 6, 16, 17):  # OFL 第 3 条：修改版不得沿用保留字体名
            name.setName(FAMILY if rec.nameID in (1, 16) else f"{FAMILY}-SemiBold", rec.nameID, rec.platformID, rec.platEncID, rec.langID)
    buf = io.BytesIO()
    static.flavor = "woff2"
    static.save(buf)
    notice = [
        "Noto Serif SC（Source Han Serif）— SIL Open Font License 1.1",
        "",
        license_line.replace("\r", "").strip(),
        "",
        f"{STEM}.woff2 是它的子集（仅本站两页标题用到的字，wght 600，内部改名 {FAMILY}）。",
        "随站点再分发时，请把本文件与字体放在一处。",
        "",
        OFL_TEXT,
    ]
    (FONT_DIR / "LICENSE-NotoSerifSC.txt").write_text("\n".join(notice), encoding="utf-8", newline="\n")
    print(f"标题字体子集：{len(text)} 字 → woff2 {len(buf.getvalue()) // 1024} KB")
    return buf.getvalue()


def main() -> None:
    args = sys.argv[1:]
    if "--help" in args or "-h" in args:
        sys.exit(__doc__)
    font_path = DEFAULT_FONT
    if "--font" in args:
        font_path = Path(args[args.index("--font") + 1])
    if not font_path.is_file():
        sys.exit(f"找不到字体文件：{font_path}（用 --font 指定 Noto Serif SC 可变字体的路径）")

    text = display_charset()
    FONT_DIR.mkdir(parents=True, exist_ok=True)
    (FONT_DIR / f"{STEM}.woff2").write_bytes(build_headline_font(text, font_path))
    (FONT_DIR / f"{STEM}.chars.txt").write_text(text + "\n", encoding="utf-8", newline="\n")
    print(f"已写入 {FONT_DIR / (STEM + '.woff2')}、{(STEM + '.chars.txt')}、LICENSE-NotoSerifSC.txt")


if __name__ == "__main__":
    main()
