# Rebuilds design/tuantuan/moves-preview.html from the live MangoBot.tsx figure and the .mg-tt rules in mango.css.
#   python3 scripts/build-tuantuan-moves-preview.py
import os, re
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
d = os.path.join(root, "components/mango/")
p = os.path.join(root, "design/tuantuan/moves-preview.html")
html = open(p, encoding="utf8").read()
css = open(d + "mango.css", encoding="utf8").read()
block = css[css.index(".mg-tt { position: relative;"):css.index(':root[data-mg-reduced="true"] .mg-tt,')]
tsx = open(d + "MangoBot.tsx", encoding="utf8").read()
svg = tsx[tsx.index("<svg"):tsx.index("</svg>") + 6]
svg = re.sub(r"\{/\*.*?\*/\}", "", svg, flags=re.S).replace("className=", "class=").replace('aria-hidden="true" focusable="false"', "")
svg = svg.replace("id={mouthClip}", 'id="mg-tt-mouth-preview"').replace("clipPath={`url(#${mouthClip})`}", 'clip-path="url(#mg-tt-mouth-preview)"')
s0 = html.index(".mg-tt { position: relative;"); s1 = html.index("</style>")
html = html[:s0] + block + html[s1:]
tag = '<span class="mg-tt" id="big" data-state="idle">'
a = html.index(tag) + len(tag); b = html.index("</svg>", a) + 6
html = html[:a] + svg + html[b:]
open(p, "w", encoding="utf8").write(html)
print("moves-preview.html rebuilt")
