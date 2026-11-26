"""dc2tsx v2: static ManGo .dc.html screen -> TSX using components/mango.

Builds on dc2tsx.py (parsing, attribute and style mapping) and adds component mapping:
.mg-icon-btn -> IconButton (更多 in a top bar -> MoreMenuButton, × in a sheet head -> SheetClose),
.mg-topbar -> TopBar, .mg-bubble -> MessageBubble, .mg-notice -> Notice, .mg-timestamp -> Timestamp,
.mg-group -> ListGroup, .mg-cell -> ListCell, .mg-trip -> TripCard, .mg-scrim + .mg-sheet -> Sheet,
painted-open .mg-popover -> dropped (the menu is live), <a href="X.dc.html"> -> NavLink.
"""
import json, re, sys
sys.path.insert(0, sys.argv[0].rsplit('/', 1)[0])
import dc2tsx as base
from dc2tsx import Node, classes, style_obj, jsx_text, ROUTES

PATHS = dict(re.findall(r'^\s+([a-z]+): (".*"),$', open(sys.argv[4], encoding='utf8').read(), re.M))
PATHS = {k: json.loads(v) for k, v in PATHS.items()}

def route(href):
    m = re.fullmatch(r"([A-Za-z]+)\.dc\.html", href or "")
    return ROUTES.get(m.group(1), "/") if m else None

def svg_inner(node):
    out = []
    for k in node.children:
        if isinstance(k, Node):
            attrs = "".join(f' {a}="{v}"' for a, v in k.attrs.items())
            out.append(f"<{k.tag}{attrs}/>")
    return "".join(out)

def icon_name(svg):
    if svg is None or svg.tag != "svg": return None
    sw = svg.attrs.get("stroke-width", "1.8")
    inner = svg_inner(svg)
    for name, path in PATHS.items():
        if path == inner and (sw == "1.8" or name == "up"): return name
    return None

class Emitter(base.Emitter):
    def __init__(self, tokens, root_extra=()):
        super().__init__(tokens, root_extra)
        self.need_css_type = False

    def style(self, node, drop=()):
        st = node.attrs.get("style")
        if not st: return None
        obj = style_obj(st, self.tokens, drop=drop)
        if obj and '"--' in obj:
            self.need_css_type = True
            return f"{{{obj} as CSSProperties}}"
        return f"{{{obj}}}" if obj else None

    def attrs(self, node, skip=(), root=False):
        out = super().attrs(node, skip, root)
        st = node.attrs.get("style")
        if st and not root:
            obj = style_obj(st, self.tokens)
            if obj and '"--' in obj:
                self.need_css_type = True
                out = [a if not a.startswith("style=") else f"style={{{obj} as CSSProperties}}" for a in out]
        return out

    def kids(self, node, depth):
        parts = []
        for k in node.children:
            s = self.emit(k, depth)
            if s.strip(): parts.append(s)
        return parts

    def inline(self, node, depth):
        """Children as one JSX expression for a prop (fragment when several)."""
        parts = [p.strip() for p in self.kids(node, depth)]
        if not parts: return None
        if len(parts) == 1:
            p = parts[0]
            return p if p.startswith("<") else ("{" + json.dumps(p.strip("{}").strip('"'), ensure_ascii=False) + "}" if p.startswith("{") else json.dumps(p, ensure_ascii=False))
        return "<>" + "".join(parts) + "</>"

    def prop(self, name, value):
        if value is None: return None
        if value.startswith('"'): return f"{name}={value}"
        if value.startswith("{"): return f"{name}={value}"
        return f"{name}={{{value}}}"

    def tag(self, name, props, children=None, pad=""):
        props = [p for p in props if p]
        head = f"<{name}" + ("" if not props else " " + " ".join(props))
        if not children: return pad + head + " />"
        return pad + head + ">\n" + "\n".join(children) + "\n" + pad + f"</{name}>"

    def emit(self, node, depth=0, root=False):
        pad = "  " * depth
        if isinstance(node, str) or root:
            return super().emit(node, depth, root)
        c = classes(node)
        parent_c = classes(node.parent) if isinstance(node.parent, Node) else []
        # painted-open menu: the live PopoverMenu replaces it
        if "mg-popover" in c: return ""
        # resident sheet scrim is drawn by Sheet
        if "mg-scrim" in c and node.attrs.get("data-in") is not None: return ""
        if "mg-icon-btn" in c and node.tag in ("a", "button"):
            label = node.attrs.get("aria-label", "")
            if label == "更多" and "mg-topbar__trail" in parent_c:
                self.uses.add("MoreMenuButton"); return pad + "<MoreMenuButton />"
            if label == "关闭" and "mg-sheet__head" in parent_c:
                self.uses.add("SheetClose"); return pad + "<SheetClose />"
            self.uses.add("IconButton")
            svg = next((k for k in node.children if isinstance(k, Node)), None)
            name = icon_name(svg)
            variant = "solid" if "mg-icon-btn--solid" in c else "plain" if "mg-icon-btn--plain" in c else None
            props = [f'label={json.dumps(label, ensure_ascii=False)}', f'icon="{name}"' if name else None,
                     f'variant="{variant}"' if variant else None, 'size="sm"' if "mg-icon-btn--sm" in c else None,
                     f'href="{route(node.attrs.get("href"))}"' if route(node.attrs.get("href")) else None,
                     self.prop("style", self.style(node))]
            extra = [x for x in c if x not in ("mg-icon-btn", "mg-icon-btn--solid", "mg-icon-btn--plain", "mg-icon-btn--sm", "mg-press")]
            if extra: props.append(f'className="{" ".join(extra)}"')
            return self.tag("IconButton", props, None if name else self.kids(node, depth + 1), pad)
        if "mg-topbar" in c and node.tag == "div":
            self.uses.add("TopBar")
            els = [k for k in node.children if isinstance(k, Node)]
            lead = next((k for k in els if "mg-topbar__lead" in classes(k)), None)
            trail = next((k for k in els if "mg-topbar__trail" in classes(k)), None)
            mid = [k for k in els if k not in (lead, trail)]
            title = None
            if mid and not (mid[0].tag == "span" and not mid[0].children):
                title = self.emit(mid[0], depth + 1).strip()
            props = [self.prop("lead", self.inline(lead, depth + 1) if lead else None),
                     self.prop("title", title), self.prop("trail", self.inline(trail, depth + 1) if trail else None),
                     self.prop("style", self.style(node))]
            return self.tag("TopBar", props, None, pad)
        if "mg-bubble" in c:
            self.uses.add("MessageBubble")
            who = "user" if "mg-bubble--user" in c else "bot"
            typing = any(isinstance(k, Node) and "mg-typing" in classes(k) for k in node.children)
            props = [f'from="{who}"', "typing" if typing else None, "enter" if "mg-enter" in c else None, self.prop("style", self.style(node))]
            return self.tag("MessageBubble", props, None if typing else self.kids(node, depth + 1), pad)
        if "mg-notice" in c:
            self.uses.add("Notice")
            svg = next((k for k in node.children if isinstance(k, Node) and k.tag == "svg"), None)
            span = next((k for k in node.children if isinstance(k, Node) and k.tag == "span"), None)
            name = icon_name(svg)
            props = [f'icon="{name}"' if name and name != "clock" else None,
                     f'href="{route(node.attrs.get("href"))}"' if route(node.attrs.get("href")) else None,
                     self.prop("style", self.style(node))]
            return self.tag("Notice", props, self.kids(span, depth + 1), pad)
        if "mg-timestamp" in c:
            self.uses.add("Timestamp")
            return self.tag("Timestamp", [], self.kids(node, depth + 1), pad)
        if "mg-group" in c:
            self.uses.add("ListGroup")
            return self.tag("ListGroup", [self.prop("style", self.style(node))], self.kids(node, depth + 1), pad)
        if "mg-cell" in c and node.tag in ("a", "button", "div"):
            cell = self.cell(node, depth)
            if cell: return cell
        if "mg-trip" in c:
            self.uses.add("TripCard")
            props = ["live" if "mg-trip--live" in c else None, self.prop("style", self.style(node))]
            return self.tag("TripCard", props, self.kids(node, depth + 1), pad)
        if "mg-sheet" in c and node.attrs.get("data-in") is not None:
            self.uses.add("Sheet")
            els = [k for k in node.children if isinstance(k, Node)]
            head = next((k for k in els if "mg-sheet__head" in classes(k)), None)
            body = next((k for k in els if "mg-sheet__body" in classes(k)), None)
            rest = [k for k in els if k not in (head, body) and "mg-sheet__grabber" not in classes(k)]
            close = None
            if head:
                close = next((route(k.attrs.get("href")) for k in head.children if isinstance(k, Node) and k.attrs.get("aria-label") == "关闭"), None)
            top = re.search(r"top:\s*([0-9]+)px", node.attrs.get("style", ""))
            props = [f'label={json.dumps(node.attrs.get("aria-label", ""), ensure_ascii=False)}',
                     f"top={{{top.group(1)}}}" if top else None,
                     self.prop("head", self.inline(head, depth + 1) if head else None),
                     self.prop("headStyle", self.style(head) if head else None),
                     self.prop("bodyStyle", self.style(body) if body else None),
                     self.prop("footer", ("<>" + "".join(self.emit(k, depth + 1).strip() for k in rest) + "</>") if rest else None),
                     f'closeHref="{close}"' if close else None]
            return self.tag("Sheet", props, self.kids(body, depth + 1) if body else None, pad)
        if node.tag == "a" and route(node.attrs.get("href")):
            self.uses.add("NavLink")
            attrs = [a for a in self.attrs(node) if not a.startswith("href=")] + [f'href="{route(node.attrs["href"])}"']
            return self.tag("NavLink", attrs, self.kids(node, depth + 1) or None, pad).replace("<NavLink", "<NavLink", 1) if self.kids(node, depth + 1) else pad + "<NavLink " + " ".join(attrs) + "></NavLink>"
        return super().emit(node, depth, root)

    def cell(self, node, depth):
        """Structured ListCell when the row is the standard shape; None to keep the markup."""
        els = [k for k in node.children if isinstance(k, Node)]
        if any(k.strip() for k in node.children if isinstance(k, str)): return None
        main = next((k for k in els if "mg-cell__main" in classes(k)), None)
        if not main: return None
        i = els.index(main)
        leading, after = els[:i], els[i + 1:]
        if len(leading) > 1: return None
        title = next((k for k in main.children if isinstance(k, Node) and "mg-cell__title" in classes(k)), None)
        sub = next((k for k in main.children if isinstance(k, Node) and "mg-cell__sub" in classes(k)), None)
        if not title or any(isinstance(k, Node) and k not in (title, sub) for k in main.children): return None
        value = arrow = trailing = None
        for k in after:
            kc = classes(k)
            if "mg-cell__value" in kc and value is None and arrow is None and trailing is None: value = k
            elif "mg-cell__chev" in kc and arrow is None:
                svg = next((x for x in k.children if isinstance(x, Node)), None)
                arrow = icon_name(svg)
                if arrow not in ("chevron", "external"): return None
            elif ("mg-toggle" in kc or "mg-icon-btn" in kc) and trailing is None: trailing = k
            else: return None
        self.uses.add("ListCell")
        href = route(node.attrs.get("href"))
        props = [self.prop("title", self.inline(title, depth + 1)),
                 self.prop("subtitle", self.inline(sub, depth + 1) if sub else None),
                 self.prop("value", self.inline(value, depth + 1) if value else None),
                 self.prop("leading", self.emit(leading[0], depth + 1).strip() if leading else None),
                 self.prop("trailing", self.emit(trailing, depth + 1).strip() if trailing else None),
                 f'arrow="{arrow}"' if arrow else ('arrow="none"' if (href or node.tag in ("button", "a")) and not trailing else None),
                 f'href="{href}"' if href else None, "tappable" if node.tag == "button" or (node.tag == "a" and not href) else None,
                 "danger" if "mg-cell--danger" in classes(node) else None, self.prop("style", self.style(node))]
        return self.tag("ListCell", props, None, "  " * depth)

def convert(screens, tokens_css, out_dir, name):
    tree = base.Tree()
    src = open(f"{screens}/{name}.dc.html", encoding="utf8").read()
    tree.feed(src)
    root = [k for k in tree.root.children if isinstance(k, Node)][0]
    em = Emitter(base.token_names(tokens_css), root_extra=(f"mgs-{name.lower()}",))
    body = em.emit(root, depth=2, root=True)
    imports = []
    if em.need_css_type: imports.append('import type { CSSProperties } from "react";')
    if "Link" in em.uses: imports.append('import Link from "next/link";')
    comps = sorted(u for u in em.uses if u != "Link")
    if comps: imports.append("import { " + ", ".join(comps) + ' } from "@/components/mango";')
    title = re.search(r"<title>(.*?)</title>", src).group(1)
    open(f"{out_dir}/{name}Screen.tsx", "w", encoding="utf8").write("\n".join(imports) + f"""

/** {title} — from design/mango-design-system/screens/{name}.dc.html */
export function {name}Screen() {{
  return (
{body}
  );
}}
""")
    return sorted(em.uses)

if __name__ == "__main__":
    screens, tokens_css, out_dir, _paths, *names = sys.argv[1:]
    for n in names: print(n, convert(screens, tokens_css, out_dir, n))
