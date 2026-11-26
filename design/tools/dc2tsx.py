"""Convert a static ManGo .dc.html screen into a React (TSX) component.

Usage: python3 dc2tsx.py <screens dir> <tokens.css> <out dir> Name [Name ...]

Mapping rules (from the handoff: tokens gain the --mg- prefix, links become routes):
- class -> className, for -> htmlFor, SVG dash attributes -> camelCase, style -> object
- var(--token) -> var(--mg-token) for every design token
- <a href="X.dc.html"> -> <Link href="/route">
- <mango-bot> -> <MangoBot>, .mg-toggle -> <Toggle>, .mg-composer -> <Composer>
- buttons with .mg-chip inside one parent -> <ChipGroup>
- the screen root keeps its classes and gets className "mg mg-screen"; fixed 390x844 size dropped
"""
import html
import json
import re
import sys
from html.parser import HTMLParser

ROUTES = {
    "Main": "/", "MainMenu": "/", "Chat": "/chat", "ChatEdit": "/chat/edit", "Discover": "/discover",
    "Canvas": "/trip", "Place": "/place", "Today": "/today", "Share": "/share", "Profile": "/me",
    "TripShelf": "/trips", "Settings": "/settings", "Memory": "/memory",
}
VOID = {"input", "img", "br", "hr", "meta", "link", "source", "col", "area", "wbr"}
SVG_CASE = {"viewbox": "viewBox", "preserveaspectratio": "preserveAspectRatio", "gradientunits": "gradientUnits",
            "gradienttransform": "gradientTransform", "patternunits": "patternUnits"}
ATTR_RENAME = {"class": "className", "for": "htmlFor", "tabindex": "tabIndex", "readonly": "readOnly",
               "maxlength": "maxLength", "autocomplete": "autoComplete", "enterkeyhint": "enterKeyHint",
               "inputmode": "inputMode", "colspan": "colSpan", "rowspan": "rowSpan", "srcset": "srcSet"}
BOOL = {"disabled", "hidden", "open", "required", "multiple", "autofocus", "readonly", "novalidate"}


class Node:
    def __init__(self, tag, attrs, parent=None):
        self.tag, self.attrs, self.parent, self.children = tag, dict(attrs), parent, []


class Tree(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("#root", [])
        self.cur = self.root
        self.capture = None  # inside <x-dc>
        self.in_helmet = 0
        self.helmet_css = []

    def handle_starttag(self, tag, attrs):
        if tag == "x-dc":
            self.capture = True
            return
        if not self.capture:
            return
        if tag == "helmet":
            self.in_helmet += 1
            return
        if self.in_helmet:
            self.helmet_tag = tag
            return
        node = Node(tag, attrs, self.cur)
        self.cur.children.append(node)
        if tag not in VOID:
            self.cur = node

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if self.capture and not self.in_helmet and tag not in VOID:
            self.cur = self.cur.parent

    def handle_endtag(self, tag):
        if tag == "x-dc":
            self.capture = False
            return
        if not self.capture:
            return
        if tag == "helmet":
            self.in_helmet -= 1
            return
        if self.in_helmet or tag in VOID:
            return
        n = self.cur
        while n is not self.root and n.tag != tag:
            n = n.parent
        if n is not self.root:
            self.cur = n.parent

    def handle_data(self, data):
        if not self.capture:
            return
        if self.in_helmet:
            self.helmet_css.append(data)
            return
        self.cur.children.append(data)


def token_names(tokens_css):
    return set(re.findall(r"--mg-([a-z0-9-]+)\s*:", open(tokens_css, encoding="utf8").read()))


def prefix_vars(value, tokens):
    return re.sub(r"var\(--([a-z0-9-]+)", lambda m: f"var(--mg-{m.group(1)}" if m.group(1) in tokens else m.group(0), value)


def camel(name):
    return re.sub(r"-([a-z])", lambda m: m.group(1).upper(), name)


def style_obj(css, tokens, drop=()):
    props = []
    for decl in css.split(";"):
        if ":" not in decl:
            continue
        k, v = decl.split(":", 1)
        k, v = k.strip(), prefix_vars(v.strip(), tokens)
        if not k or k in drop:
            continue
        key = json.dumps(k) if k.startswith("--") else camel(k[1:] if k.startswith("-webkit-") else k)
        if k.startswith("-webkit-"):
            key = "Webkit" + key[0].upper() + key[1:]
        props.append(f"{key}: {json.dumps(v, ensure_ascii=False)}")
    return "{ " + ", ".join(props) + " }" if props else None


def jsx_text(text):
    collapsed = re.sub(r"\s+", " ", text)
    if not collapsed.strip():
        return "" if "\n" in text else " "
    if collapsed != collapsed.strip() or any(c in collapsed for c in "{}<>"):
        return "{" + json.dumps(collapsed, ensure_ascii=False) + "}"
    return collapsed


def classes(node):
    return node.attrs.get("class", "").split()


class Emitter:
    def __init__(self, tokens, root_extra=()):
        self.tokens, self.uses = tokens, set()
        self.root_extra = root_extra

    def attrs(self, node, skip=(), root=False):
        out = []
        for k, v in node.attrs.items():
            if k in skip or k.startswith("on"):
                continue
            if root and k == "data-theme":
                continue
            if k == "style":
                obj = style_obj(v or "", self.tokens, drop=("width", "height") if root else ())
                if obj:
                    out.append(f"style={{{obj}}}")
                continue
            if k == "class":
                cls = (v or "")
                if root:
                    cls = " ".join(dict.fromkeys(cls.split() + ["mg-screen", *self.root_extra]))
                out.append(f'className={json.dumps(cls, ensure_ascii=False)}')
                continue
            name = SVG_CASE.get(k) or ATTR_RENAME.get(k) or (k if k.startswith(("aria-", "data-")) else camel(k))
            if node.tag == "input" and k == "value":
                name = "defaultValue"
            if node.tag == "input" and k == "checked":
                out.append("defaultChecked")
                continue
            if k in BOOL and (v is None or v == ""):
                out.append(name)
                continue
            out.append(f"{name}={json.dumps(v if v is not None else '', ensure_ascii=False)}")
        return out

    def emit(self, node, depth=0, root=False):
        pad = "  " * depth
        if isinstance(node, str):
            t = jsx_text(node)
            return pad + t if t.strip() else (pad + t if t == " " else "")
        c = classes(node)
        if node.tag == "mango-bot":
            self.uses.add("MangoBot")
            props = []
            if "static" in node.attrs:
                props.append("static")
            if node.attrs.get("state"):
                props.append(f'state="{node.attrs["state"]}"')
            st = node.attrs.get("style", "")
            m = re.search(r"width:\s*([0-9.]+)px", st)
            if m:
                props.append(f"size={{{m.group(1)}}}")
            rest = style_obj(st, self.tokens, drop=("width", "display"))
            if rest:
                props.append(f"style={{{rest}}}")
            return pad + "<MangoBot " + " ".join(props) + " />"
        if node.tag == "button" and "mg-toggle" in c:
            self.uses.add("Toggle")
            on = node.attrs.get("aria-checked") == "true"
            label = node.attrs.get("aria-label", "")
            extra = [f"label={json.dumps(label, ensure_ascii=False)}"]
            if on:
                extra.append("defaultChecked")
            if node.attrs.get("style"):
                extra.append(f"style={{{style_obj(node.attrs['style'], self.tokens)}}}")
            return pad + "<Toggle " + " ".join(extra) + " />"
        if node.tag == "div" and "mg-composer" in c:
            self.uses.add("Composer")
            inp = self.find(node, lambda n: n.tag == "input")
            ph = inp.attrs.get("placeholder", "") if inp else ""
            return pad + f"<Composer placeholder={json.dumps(ph, ensure_ascii=False)} />"
        kids = [k for k in node.children]
        chip_kids = [k for k in kids if isinstance(k, Node) and k.tag == "button" and "mg-chip" in classes(k)]
        tag = node.tag
        attrs = self.attrs(node, root=root)
        if tag == "a":
            href = node.attrs.get("href", "")
            m = re.fullmatch(r"([A-Za-z]+)\.dc\.html", href)
            if m:
                self.uses.add("Link")
                tag = "Link"
                attrs = [a for a in attrs if not a.startswith("href=")] + [f'href="{ROUTES.get(m.group(1), "/")}"']
        open_tag = f"<{tag}" + ("" if not attrs else " " + " ".join(attrs))
        if node.tag in VOID or (not kids and node.tag in {"path", "circle", "rect", "line", "polyline", "polygon", "ellipse"}):
            return pad + open_tag + " />"
        body_parts = []
        if len(chip_kids) >= 2:
            self.uses.add("ChipGroup")
            selected = next((i for i, k in enumerate(chip_kids) if "is-on" in classes(k)), -1)
            for k in chip_kids:
                k.attrs["class"] = " ".join(x for x in classes(k) if x != "is-on")
            inner = []
            for k in kids:
                s = self.emit(k, depth + 2)
                if s.strip():
                    inner.append(s)
            body_parts.append("  " * (depth + 1) + f"<ChipGroup defaultSelected={{{selected}}}>")
            body_parts += inner
            body_parts.append("  " * (depth + 1) + "</ChipGroup>")
        else:
            for k in kids:
                s = self.emit(k, depth + 1)
                if s.strip() or s == pad + "  ":
                    body_parts.append(s)
        if not body_parts:
            return pad + open_tag + f"></{tag}>"
        inline = all(isinstance(k, str) for k in kids)
        if inline:
            return pad + open_tag + ">" + "".join(p.strip() if p.strip() else " " for p in body_parts).strip() + f"</{tag}>"
        return pad + open_tag + ">\n" + "\n".join(p for p in body_parts if p.strip()) + "\n" + pad + f"</{tag}>"

    def find(self, node, pred):
        for k in node.children:
            if isinstance(k, Node):
                if pred(k):
                    return k
                r = self.find(k, pred)
                if r:
                    return r
        return None


def convert(screens, tokens_css, out_dir, name):
    tree = Tree()
    tree.feed(open(f"{screens}/{name}.dc.html", encoding="utf8").read())
    roots = [k for k in tree.root.children if isinstance(k, Node)]
    assert len(roots) == 1, (name, [r.tag for r in roots])
    em = Emitter(token_names(tokens_css), root_extra=(f"mgs-{name.lower()}",))
    body = em.emit(roots[0], depth=2, root=True)
    imports = []
    if "Link" in em.uses:
        imports.append('import Link from "next/link";')
    comps = sorted(u for u in em.uses if u != "Link")
    if comps:
        imports.append("import { " + ", ".join(comps) + ' } from "@/components/mango";')
    title = re.search(r"<title>(.*?)</title>", open(f"{screens}/{name}.dc.html", encoding="utf8").read()).group(1)
    src = "\n".join(imports) + f"""

/** {title} — from design/mango-design-system/screens/{name}.dc.html */
export function {name}Screen() {{
  return (
{body}
  );
}}
"""
    open(f"{out_dir}/{name}Screen.tsx", "w", encoding="utf8").write(src)
    css = "".join(tree.helmet_css)
    return name, sorted(em.uses), css.strip()


if __name__ == "__main__":
    screens, tokens_css, out_dir, *names = sys.argv[1:]
    for n in names:
        name, uses, css = convert(screens, tokens_css, out_dir, n)
        print(f"{name}: uses={uses} helmet_css={len(css)}b")
        if css and css.replace(" ", "") not in ("body{margin:0}\na{color:inherit;text-decoration:none}".replace(" ", ""),):
            print("   CSS:", re.sub(r"\s+", " ", css)[:300])
