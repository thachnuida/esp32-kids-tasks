"""Chibi front-facing pixel-art leopard: 20 levels x 12 states.
Drawn on a 40x40 logical grid, upscaled x2 -> 80x80 RGBA (transparent bg).

Usage: python gen_leopard.py [out_dir] [preview.png]   (out_dir defaults to this folder)
Writes animal_lv{NN}_{state}.png for every state, animation frames animal_lv{NN}_{state}_f1/_f2.png,
plus animal_lv{NN}.png (= normal).
"""
import math, os, sys
from PIL import Image

G = 40          # logical grid
SCALE = 2       # -> 80x80
CX = 20         # symmetry column
BOTTOM = 35     # last row of paws

# stat-driven states (requirement.md) + temporary reactions
STATES = ["normal", "happy", "ecstatic", "bored", "sad", "hungry", "starving", "sick", "sleep",
          "eating", "playing", "healing"]
LYING = {"sick", "starving", "sleep"}
# Animation frames per state: 0 = base pose, 1 = breathe in (body up one art pixel, stars
# twinkle), 2 = blink. Frame 0 keeps the plain file name; others get a _f<N> suffix.
ANIMATION_FRAMES = (0, 1, 2)


def lerp(a, b, t):
    return a + (b - a) * t


def mix(c1, c2, t):
    return tuple(int(round(a + (b - a) * t)) for a, b in zip(c1[:3], c2[:3]))


class Canvas:
    def __init__(self):
        self.px = [[None] * G for _ in range(G)]

    def get(self, x, y):
        return self.px[y][x] if 0 <= x < G and 0 <= y < G else None

    def set(self, x, y, c):
        if 0 <= x < G and 0 <= y < G:
            self.px[y][x] = c if len(c) == 4 else tuple(c) + (255,)

    def set_if_empty(self, x, y, c):
        if 0 <= x < G and 0 <= y < G and self.px[y][x] is None:
            self.set(x, y, c)

    def part(self, mask, fill, outline):
        """Paint a part: outline ring (4-neighbour) first, then fill."""
        ring = set()
        for (x, y) in mask:
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                q = (x + dx, y + dy)
                if q not in mask:
                    ring.add(q)
        for (x, y) in ring:
            self.set(x, y, outline)
        for (x, y) in mask:
            self.set(x, y, fill(x, y) if callable(fill) else fill)

    def sprite(self, rows, x0, y0, colors, outline=None):
        """Blit a character pattern; '.' is transparent. Optional auto-outline."""
        cells = {(x0 + i, y0 + j): ch for j, row in enumerate(rows) for i, ch in enumerate(row) if ch != "."}
        if outline:
            self.part(set(cells), lambda x, y: colors[cells[(x, y)]], outline)
        else:
            for (x, y), ch in cells.items():
                self.set(x, y, colors[ch])

    def shift_up(self, n):
        self.px = self.px[n:] + [[None] * G for _ in range(n)]

    def image(self):
        im = Image.new("RGBA", (G, G), (0, 0, 0, 0))
        for y in range(G):
            for x in range(G):
                if self.px[y][x]:
                    im.putpixel((x, y), self.px[y][x])
        return im.resize((G * SCALE, G * SCALE), Image.NEAREST)


def ellipse_mask(cx, cy, rx, ry):
    m = set()
    for y in range(int(cy - ry) - 1, int(cy + ry) + 2):
        for x in range(int(cx - rx) - 1, int(cx + rx) + 2):
            if ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1.0:
                m.add((x, y))
    return m


def capsule_mask(a, b, r):
    m = set()
    x0, x1 = int(min(a[0], b[0]) - r) - 1, int(max(a[0], b[0]) + r) + 2
    y0, y1 = int(min(a[1], b[1]) - r) - 1, int(max(a[1], b[1]) + r) + 2
    for y in range(y0, y1):
        for x in range(x0, x1):
            px, py = x + 0.5, y + 0.5
            dx, dy = b[0] - a[0], b[1] - a[1]
            L = dx * dx + dy * dy
            t = 0 if L == 0 else max(0, min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / L))
            if math.hypot(px - a[0] - dx * t, py - a[1] - dy * t) <= r:
                m.add((x, y))
    return m


# ------------------------------------------------------------------ themes
THEMES = {
    "cub":    dict(fur=(196, 172, 132), spot=(96, 80, 68),  rose=(176, 150, 112), cream=(238, 228, 208), out=(62, 42, 30)),
    "young":  dict(fur=(226, 172, 84),  spot=(74, 48, 28),  rose=(204, 140, 58),  cream=(248, 234, 204), out=(62, 38, 22)),
    "adult":  dict(fur=(236, 168, 60),  spot=(66, 40, 20),  rose=(200, 126, 40),  cream=(252, 238, 206), out=(58, 34, 18)),
    "snow":   dict(fur=(222, 228, 238), spot=(92, 104, 128), rose=(188, 198, 214), cream=(250, 252, 255), out=(44, 54, 78)),
    "gold":   dict(fur=(246, 196, 56),  spot=(176, 104, 18), rose=(255, 226, 120), cream=(255, 246, 206), out=(112, 66, 8)),
    "cosmic": dict(fur=(92, 58, 176),   spot=(42, 22, 96),   rose=(196, 130, 255), cream=(188, 164, 244), out=(28, 12, 58)),
}
PINK = (240, 150, 160)
BLUSH = (255, 128, 150)
NOSE = (52, 30, 24)
TONGUE = (236, 96, 110)
GOLD = (255, 212, 40)
GOLD_D = (214, 140, 0)
CYAN = (80, 224, 255)
WHITE = (255, 255, 255)
DARK = (24, 20, 30)
TEAR = (110, 190, 255)
PROP_OUT = (50, 40, 50)


def level_spec(lv):
    s = min(1.0, (lv - 1) / 9.0)
    sp = dict(s=s)
    sp["theme"] = ("cub" if lv <= 3 else "young" if lv <= 7 else "adult" if lv <= 11
                   else "snow" if lv <= 15 else "gold" if lv <= 19 else "cosmic")
    sp["eye"] = ((90, 170, 240) if lv <= 4 else (176, 200, 60) if lv <= 8
                 else CYAN if lv <= 15 else (90, 210, 255) if lv <= 19 else (255, 140, 230))
    sp["eye_glow"] = lv >= 9
    sp["collar"] = (None if lv <= 2 else
                    {3: (220, 52, 52), 4: (60, 170, 80), 5: (220, 52, 52), 6: (50, 90, 220),
                     7: (40, 40, 48)}.get(lv, (50, 60, 100) if lv <= 11 else (40, 90, 200) if lv <= 15
                                              else (170, 40, 40) if lv <= 19 else GOLD))
    sp["tag"] = None if lv <= 2 else (GOLD if lv <= 7 or lv >= 16 else CYAN)
    sp["studs"] = lv == 7
    sp["gem"] = lv >= 10
    sp["sparkles"] = 0 if lv < 11 else min(6, 2 + (lv - 11))
    sp["wings"] = 0 if lv < 13 else 1 if lv < 17 else 2
    sp["halo"] = lv >= 14
    sp["glow_paws"] = lv >= 15
    sp["crown"] = lv >= 18
    sp["ring"] = lv >= 19
    return sp


# ------------------------------------------------------------------ props
def draw_heart(cv, x, y):
    cv.sprite(["RR.RR", "RwRRR", ".RRR.", "..R.."], x, y, {"R": (255, 84, 128), "w": (255, 200, 215)})


def draw_cross(cv, x, y):
    cv.sprite([".g.", "gwg", ".g."], x, y, {"g": (60, 200, 90), "w": (200, 255, 210)}, outline=(20, 90, 40))


def draw_sweat(cv, x, y):
    cv.sprite([".b", "bb", "bb"], x, y, {"b": (160, 215, 255)}, outline=(60, 110, 180))


def draw_cloud(cv, x, y):
    m = ellipse_mask(x + 4, y + 3, 4, 2.2) | ellipse_mask(x + 7.5, y + 2.4, 3, 2.4) | ellipse_mask(x + 10, y + 3.4, 2.5, 1.6)
    cv.part(m, lambda px, py: (215, 220, 232) if py > y + 2 else (238, 242, 250), (90, 96, 116))
    for i, (dx, dy) in enumerate([(3, 7), (6, 8), (9, 7), (4, 10), (8, 11)]):
        cv.set(x + dx, y + dy, TEAR); cv.set(x + dx, y + dy + 1, (70, 140, 230))


def draw_bubble(cv, x, y, w, h, tail_dir=-1):
    """Thought bubble: rounded box + two little circles toward the pet (tail_dir=-1 -> bottom-left)."""
    m = ellipse_mask(x + w / 2, y + h / 2, w / 2, h / 2)
    cv.part(m, WHITE, PROP_OUT)
    bx = x + (1 if tail_dir < 0 else w - 2)
    cv.part({(bx, y + h + 1)}, WHITE, PROP_OUT)
    cv.set(bx + tail_dir * 2, y + h + 3, PROP_OUT)


def draw_bowl(cv, x, y, food):
    rows = ["." + ("fFfFfFfFf" if food else "kkkkkkkkk") + ".",
            "bbbbbbbbbbb", "BbbbbbbbbbB", ".BBBBBBBBB."]
    cv.sprite(rows, x, y, {"f": (176, 98, 46), "F": (226, 150, 80), "k": (120, 40, 50),
                           "b": (230, 70, 80), "B": (190, 45, 60)}, outline=PROP_OUT)
    cv.set(x + 2, y + 1, (255, 170, 170))


def draw_yarn(cv, x, y):
    m = ellipse_mask(x + 3, y + 3, 3.2, 3.2)

    def f(px, py):
        return (200, 60, 120) if (px - py) % 3 == 0 else (245, 120, 170)
    cv.part(m, f, (110, 30, 70))
    for i, (dx, dy) in enumerate([(-1, 5), (-2, 5), (-3, 6), (-4, 6), (-5, 6)]):
        cv.set(x + dx, y + dy, (200, 60, 120))


def draw_z(cv, x, y, big):
    rows = ["zzzz", "..z.", ".z..", "zzzz"] if big else ["zzz", ".z.", "zzz"]
    cv.sprite(rows, x, y, {"z": (130, 170, 255)}, outline=(40, 60, 140))


# ------------------------------------------------------------------ render
def render(lv, state="normal", frame=0):
    sp = level_spec(lv)
    s = sp["s"]
    T = dict(THEMES[sp["theme"]])
    if state == "sick":   # greenish, pale
        T["fur"] = mix(T["fur"], (160, 200, 130), 0.35)
        T["cream"] = mix(T["cream"], (200, 230, 190), 0.35)
    cv = Canvas()
    lie = state in LYING

    hk = round(lerp(6, 10, s))      # head half width
    hh = round(lerp(10, 14, s))     # head height
    bk = round(lerp(4, 8, s))       # body half width
    bh = round(lerp(6, 11, s))      # body height
    pw = 3 if s < 0.5 else 4        # paw width
    ph = 2 if s < 0.5 else 3

    if lie:
        bh, ph = 6, 2
        blk = bk + 3                # lying body is a wide low loaf
        by0 = BOTTOM - bh + 1
        hb = BOTTOM - 1
    else:
        blk = bk
        by0 = BOTTOM - bh + 1
        hb = by0 + 1
    ht = hb - hh + 1
    ey = ht + round(hh * 0.45)
    ed = round(lerp(3, 4, s))

    # -------- magic ring (behind everything)
    if sp["ring"]:
        rcol = (255, 214, 90, 150) if lv < 20 else (230, 160, 255, 170)
        rx, ry, rcx, rcy = 18.3, 16.5, CX + 0.5, 21.5 if not lie else 25
        for y in range(G):
            for x in range(G):
                v = ((x + 0.5 - rcx) / rx) ** 2 + ((y + 0.5 - rcy) / ry) ** 2
                if 0.86 <= v <= 1.0 and (x + y) % 3:
                    cv.set(x, y, rcol)

    # -------- wings
    if sp["wings"]:
        big = sp["wings"] == 2
        wf = {"snow": (196, 230, 255), "gold": (255, 244, 200), "adult": (250, 250, 255),
              "cosmic": (255, 236, 150)}[sp["theme"]]
        wo = {"snow": (40, 90, 160), "gold": (190, 130, 20), "adult": (110, 120, 150),
              "cosmic": (200, 140, 20)}[sp["theme"]]
        wy = by0 - 2 if not lie else by0 - 3
        droop = 3 if state in ("sad", "sick", "starving", "sleep") else 0
        for sg in (-1, 1):
            root = (CX + 0.5 + sg * (bk - 1), wy + 1.5)
            ext = hk - bk + (7 if big else 5)
            tips = [(sg * ext, (-4 if big else -2.5) + droop), (sg * (ext + 1), 0.5 + droop), (sg * (ext - 1), 3.5 + droop)]
            if big:
                tips.insert(0, (sg * (ext - 2), -7 + droop * 1.5))
            m = set()
            for i, (tx, ty) in enumerate(tips):
                m |= capsule_mask(root, (root[0] + tx, root[1] + ty), 1.3 if i else 1.5)
            cv.part(m, wf, wo)
            for i in range(1, len(tips)):   # feather separation
                tx, ty = tips[i]
                cv.set(int(root[0] + tx * 0.55), int(root[1] + ty * 0.55 - 0.9), wo)

    # -------- tail
    B = BOTTOM
    if lie:   # lies along the ground on the right
        tx0 = CX + blk + 1
        tail = [(tx0, B - 1), (tx0 + 1, B - 1), (tx0 + 2, B - 1), (tx0 + 3, B - 2), (tx0 + 3, B - 3)]
        if s > 0.5:
            tail += [(tx0 + 2, B - 4)]
        ring_ys = set()
        ring_xs = {tx0 + 1}
        tip = set(tail[-2:])
    else:
        tx0 = CX + bk + 2
        tail = [(tx0, B - 1), (tx0 + 1, B - 1), (tx0 + 2, B - 2), (tx0 + 2, B - 3), (tx0 + 2, B - 4), (tx0 + 3, B - 5)]
        if s > 0.3:
            tail += [(tx0 + 3, B - 6), (tx0 + 3, B - 7)]
        if s > 0.7:
            tail += [(tx0 + 3, B - 8), (tx0 + 2, B - 9)]
        else:
            tail += [(tx0 + 2, tail[-1][1] - 1)]
        if state in ("happy", "ecstatic", "playing"):   # wagging: tip flicks outward
            tail[-1] = (tail[-1][0] + 1, tail[-1][1])
        ring_ys = {y for _, y in tail[2:-2:2]}
        ring_xs = set()
        tip = set(tail[-2:])
    tm = set(tail)

    def tfill(x, y):
        if (x, y) in tip or y in ring_ys or x in ring_xs:
            return T["spot"]
        return T["fur"]
    cv.part(tm, tfill, T["out"])
    if sp["theme"] in ("snow", "cosmic") or lv >= 15:
        for (x, y) in tip:
            cv.set(x, y, CYAN if sp["theme"] != "cosmic" else (255, 140, 230))
    if state in ("happy", "ecstatic") and not lie:   # wag motion marks
        tx, ty = tail[-1]
        cv.set_if_empty(tx + 2, ty - 1, T["out"]); cv.set_if_empty(tx + 2, ty + 1, T["out"])

    # -------- body
    bm = set()
    for y in range(by0, BOTTOM + 1):
        w = blk
        if y == by0:
            w -= 2
        elif y == by0 + 1:
            w -= 1
        if y >= BOTTOM - 2 and not lie:
            w += 1
        for x in range(CX - w, CX + w + 1):
            bm.add((x, y))
    belly_k = max(1, bk - 3)

    def bfill(x, y):
        if not lie and abs(x - CX) <= belly_k and y > by0 + 1:
            return T["cream"]
        return T["fur"]
    cv.part(bm, bfill, T["out"])
    if lie:
        for sg in (-1, 1):
            for (dx, dy) in ((blk - 1, 1), (blk - 3, 3), (blk - 2, 4)):
                x, y = CX + sg * dx, by0 + dy
                cv.set(x, y, T["spot"]); cv.set(x + sg, y, T["spot"])
    else:
        for k, yy in enumerate(range(by0 + 2, BOTTOM - 2, 3)):
            for sg in (-1, 1):
                x = CX + sg * (bk - 1 - (k % 2))
                if s < 0.35:
                    cv.set(x, yy, T["spot"]); cv.set(x + sg, yy + 1, T["spot"])
                    cv.set(CX + sg * (bk - 3), yy + 1, T["spot"])
                else:
                    cv.set(x, yy, T["spot"]); cv.set(x + sg, yy, T["spot"]); cv.set(x, yy + 1, T["spot"])
                    if abs(x - sg - CX) > belly_k:
                        cv.set(x - sg, yy + 1, T["rose"])
        if bh >= 8:
            cv.set(CX - 1, BOTTOM - 4, T["rose"]); cv.set(CX + 1, BOTTOM - 6, T["rose"])

    paw_fill = T["cream"] if sp["theme"] != "cosmic" else T["fur"]
    paw_cells = []

    def draw_paws(raise_left=False):
        for sg in (-1, 1):
            if lie:
                xs = [CX + sg * (hk - 3 + i) for i in range(pw)]
                ys = range(BOTTOM - ph + 1, BOTTOM + 1)
            else:
                xs = [CX + sg * i for i in range(1, pw + 1)]
                lift = 4 if (raise_left and sg < 0) else 0
                xs = [x - (2 if lift else 0) for x in xs]
                ys = range(BOTTOM - ph + 1 - lift, BOTTOM + 1 - lift)
            pm = {(x, y) for x in xs for y in ys}
            cv.part(pm, paw_fill, T["out"])
            for i in range(1, pw, 2):      # toe lines
                cv.set(sorted(xs)[i], max(ys), T["out"])
            paw_cells.append((xs, max(ys)))

    # -------- paws (sitting: in front of body, under head)
    if not lie:
        draw_paws(raise_left=False)

    # -------- collar
    if sp["collar"] and not lie:
        cy = hb + 2
        for x in range(CX - bk + 1, CX + bk):
            if cv.get(x, cy) and cv.get(x, cy)[:3] != T["out"]:
                cv.set(x, cy, sp["collar"])
        if sp["studs"]:
            for x in range(CX - bk + 2, CX + bk - 1, 2):
                cv.set(x, cy, (200, 200, 210))
        if sp["tag"]:
            cv.set(CX, cy + 1, sp["tag"])

    # -------- ears (behind head); droop when unwell
    er = lerp(2.6, 3.2, s)
    droopy = state in ("sad", "sick", "starving")
    for sg in (-1, 1):
        ex = CX + 0.5 + sg * (hk - 2.2 + (1.2 if droopy else 0))
        ecy = ht + (2.4 if droopy else 0.8)
        cv.part(ellipse_mask(ex, ecy, er, er * (0.85 if droopy else 1)), T["fur"], T["out"])
        for (x, y) in ellipse_mask(ex, ecy + 0.4, er * 0.5, er * 0.55):
            cv.set(x, y, PINK)

    # -------- head
    puff = state == "eating"
    hm = set()
    for y in range(ht, hb + 1):
        r = y - ht
        w = hk
        if r == 0:
            w -= 3
        elif r == 1:
            w -= 1
        if y == hb:
            w -= 3
        elif y == hb - 1:
            w -= 1
        if hb - 4 <= y <= hb - 2:   # fluffy cheeks (puffed when chewing)
            w += 2 if puff else 1
        for x in range(CX - w, CX + w + 1):
            hm.add((x, y))
    mz_w = 3 if s < 0.5 else 4

    def hfill(x, y):
        if y >= ey + 2 and abs(x - CX) <= mz_w - (1 if y == hb else 0):
            return T["cream"]
        return T["fur"]
    cv.part(hm, hfill, T["out"])

    fore = [(-3, 2), (3, 2), (-2, 4), (2, 4)] if not sp["gem"] else [(-3, 2), (3, 2), (-3, 4), (3, 4)]
    fore += [(-5, 3), (5, 3), (-1, 1), (1, 6) if not sp["gem"] else (2, 6), (-4, 6) if not sp["gem"] else (-2, 6)]
    for dx, dy in fore:
        if (CX + dx, ht + dy) in hm:
            cv.set(CX + dx, ht + dy, T["spot"])
    for sg in (-1, 1):   # cheek dots
        cv.set(CX + sg * (hk - 1), ey + 2, T["spot"])
        cv.set(CX + sg * (hk - 2), ey + 3, T["spot"])
        if s >= 0.5:
            cv.set(CX + sg * hk, ey + 3, T["spot"])

    # -------- eyes
    eye = sp["eye"]
    tall = s < 0.35
    eye_style = {"happy": "joy", "ecstatic": "joy", "eating": "joy", "healing": "joy",
                 "sleep": "closed", "bored": "half", "sick": "half", "starving": "dizzy"}.get(state, "open")
    if frame == 2 and eye_style == "open":   # animation frame 2: blink
        eye_style = "closed"
    for sg in (-1, 1):
        x_in, x_out = CX + sg * ed, CX + sg * (ed + 1)
        if eye_style == "open":
            rows = [ey - 1, ey] if not tall else [ey - 1, ey, ey + 1]
            if sp["eye_glow"]:
                for y in rows:
                    cv.set(x_in, y, eye); cv.set(x_out, y, eye)
                cv.set(x_out, ey - 1, WHITE)
            else:
                for y in rows:
                    cv.set(x_in, y, DARK); cv.set(x_out, y, DARK)
                cv.set(x_out, ey - 1, WHITE)
                cv.set(x_in, ey if tall else rows[-1], eye)
            if state == "playing":       # extra sparkle in the eye
                cv.set(x_in, rows[-1], WHITE)
        elif eye_style == "joy":         # ^ ^
            cv.set(x_in - sg, ey, DARK); cv.set(x_in, ey - 1, DARK)
            cv.set(x_out, ey - 1, DARK); cv.set(x_out + sg, ey, DARK)
        elif eye_style == "closed":      # sleepy curve
            cv.set(x_in - sg, ey - 1, DARK); cv.set(x_in, ey, DARK)
            cv.set(x_out, ey, DARK); cv.set(x_out + sg, ey - 1, DARK)
        elif eye_style == "half":        # heavy lids
            for x in (x_in - sg, x_in, x_out, x_out + sg):
                cv.set(x, ey - 1, DARK)
            cv.set(x_in, ey, eye if sp["eye_glow"] else DARK)
            cv.set(x_out, ey, eye if sp["eye_glow"] else DARK)
        elif eye_style == "dizzy":       # @ @
            xc = CX + sg * (ed + 1)
            for dx, dy in ((-1, -1), (0, -1), (1, -1), (1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0)):
                cv.set(xc + dx, ey + dy, DARK)
            cv.set(xc, ey, WHITE)
        if state == "sad":               # worried brows + tears
            cv.set(x_in, ey - 3, DARK); cv.set(x_out, ey - 2, DARK)
            cv.set(x_out, ey + 1, TEAR); cv.set(x_out, ey + 2, TEAR)
        if state in ("happy", "ecstatic", "eating", "healing", "playing"):   # blush
            cv.set(CX + sg * (ed + 2), ey + 1, BLUSH)
            if s >= 0.5:
                cv.set(CX + sg * (ed + 1), ey + 1, BLUSH)

    # -------- nose + mouth
    ny = ey + 2
    for x in (CX - 1, CX, CX + 1):
        cv.set(x, ny, NOSE if sp["theme"] != "cosmic" else (230, 120, 200))
    mouth = {"bored": "flat", "sad": "frown", "sick": "thermo", "sleep": "closed",
             "eating": "chew", "starving": "tongue", "hungry": "drool"}.get(state, "open")
    cv.set(CX, ny + 1, T["out"])
    if mouth == "open":
        cv.set(CX - 1, ny + 2, T["out"]); cv.set(CX + 1, ny + 2, T["out"]); cv.set(CX, ny + 2, TONGUE)
    elif mouth == "drool":
        cv.set(CX - 1, ny + 2, T["out"]); cv.set(CX + 1, ny + 2, T["out"]); cv.set(CX, ny + 2, TONGUE)
        cv.set(CX + 2, ny + 2, (180, 225, 255)); cv.set(CX + 2, ny + 3, (180, 225, 255))
    elif mouth == "flat":
        cv.set(CX, ny + 1, T["cream"])
        cv.set(CX - 1, ny + 2, T["out"]); cv.set(CX, ny + 2, T["out"]); cv.set(CX + 1, ny + 2, T["out"])
    elif mouth == "frown":
        cv.set(CX, ny + 1, T["cream"])
        cv.set(CX, ny + 2, T["out"]); cv.set(CX - 1, ny + 3 if ny + 3 < hb else ny + 2, T["out"])
        cv.set(CX + 1, ny + 3 if ny + 3 < hb else ny + 2, T["out"])
        if ny + 3 < hb:
            cv.set(CX - 1, ny + 2, T["cream"]); cv.set(CX + 1, ny + 2, T["cream"])
    elif mouth in ("closed", "chew"):
        cv.set(CX - 1, ny + 2, T["out"]); cv.set(CX + 1, ny + 2, T["out"])
        if mouth == "chew":
            cv.set(CX + 3, ny + 2, (176, 98, 46)); cv.set(CX - 3, ny + 3, (176, 98, 46))
    elif mouth == "tongue":
        cv.set(CX - 1, ny + 2, T["out"]); cv.set(CX + 1, ny + 2, T["out"])
        cv.set(CX, ny + 2, TONGUE); cv.set(CX, ny + 3, TONGUE); cv.set(CX + 1, ny + 3, T["out"])
    elif mouth == "thermo":
        cv.set(CX - 1, ny + 2, T["out"]); cv.set(CX + 1, ny + 2, (230, 40, 50))
        for i in range(2, 6):
            cv.set(CX + i, ny + 2 - (i // 3), (245, 245, 250))
        cv.set(CX + 5, ny + 1 - 1, (150, 160, 180))

    # forehead gem (hidden under sick towel)
    if sp["gem"] and state != "sick":
        gc = {"adult": GOLD, "snow": CYAN, "gold": (60, 200, 255), "cosmic": (255, 120, 220)}[sp["theme"]]
        cv.set(CX, ht + 2, gc); cv.set(CX - 1, ht + 3, gc); cv.set(CX + 1, ht + 3, gc); cv.set(CX, ht + 4, gc)
        cv.set(CX, ht + 3, WHITE)

    if sp["theme"] == "cosmic":
        for (x, y) in [(CX - 4, ht + 5), (CX + 5, ht + 6), (CX - 6, by0 + 4), (CX + 6, by0 + 7),
                       (CX - 2, by0 + 6), (CX + 3, BOTTOM - 3), (CX - 7, ht + 7)]:
            c = cv.get(x, y)
            if c and c[:3] in (T["fur"], T["cream"]):
                cv.set(x, y, WHITE)

    # -------- paws in front of the chin when lying
    if lie:
        draw_paws()
    if sp["glow_paws"]:
        gcol = CYAN if sp["theme"] != "cosmic" else (255, 140, 230)
        for xs, yb in paw_cells:
            for x in xs:
                if yb + 1 == BOTTOM + 1:
                    cv.set(x, yb + 1, gcol)

    # -------- state props on/around the body
    if state == "sick":   # cold towel on forehead + sweat
        cv.sprite(["ttttttt", "TtTtTtT"], CX - 3, ht + 1, {"t": (235, 245, 255), "T": (150, 200, 240)}, outline=(60, 100, 160))
        draw_sweat(cv, CX + hk + 1, ht + 2)
    if state == "starving":
        draw_bowl(cv, max(0, CX - blk - 13), BOTTOM - 3, food=False)
        draw_sweat(cv, CX + hk + 1, ht + 1)
    if state == "eating":
        draw_bowl(cv, CX - 5, BOTTOM - 3, food=True)
    if state == "playing":
        draw_yarn(cv, CX - pw - 8, BOTTOM - 6)
        # left paw batting the ball
        lp = {(x, y) for x in range(CX - pw - 3, CX - 2) for y in range(BOTTOM - 7, BOTTOM - 5)}
        cv.part(lp, paw_fill, T["out"])
    if state == "healing":   # band-aid on the cheek
        cv.sprite(["pp...", "pdpp.", ".ppdp", "...pp"], CX - hk + 1, ey - 2,
                  {"p": (244, 200, 150), "d": (210, 150, 100)}, outline=(150, 100, 60))

    # -------- crown / nightcap
    top = ht - 1
    if state == "sleep":
        cv.sprite(["........ww", ".......cww", "......cc..", ".....ccc..", "...cccccc.", ".cccccccc.", "SSSSSSSSSS"],
                  CX - 5, ht - 5, {"c": (70, 110, 220), "w": WHITE, "S": (235, 240, 255)}, outline=(30, 40, 100))
        top = ht - 6
    elif sp["crown"]:
        cm = {(x, top) for x in range(CX - 3, CX + 4)} | {(x, top - 1) for x in range(CX - 3, CX + 4)}
        cm |= {(CX - 3, top - 2), (CX, top - 2), (CX, top - 3), (CX + 3, top - 2)}
        cv.part(cm, GOLD, GOLD_D if lv < 20 else (150, 80, 0))
        cv.set(CX, top, (230, 40, 60)); cv.set(CX - 2, top, CYAN); cv.set(CX + 2, top, CYAN)
        top -= 4

    # -------- halo
    if sp["halo"]:
        hy = top - (3 if top < ht - 1 else 4)
        hc = GOLD if lv < 20 else (240, 180, 255)
        hd = GOLD_D if lv < 20 else (170, 90, 210)
        ring = {(x, hy - 1) for x in range(CX - 4, CX + 5)} | {(x, hy + 1) for x in range(CX - 4, CX + 5)}
        ring |= {(CX - 5, hy), (CX + 5, hy)}
        for (x, y) in ring:
            cv.set(x, y, hc)
        for x in range(CX - 3, CX + 4):
            cv.set(x, hy - 1, (255, 248, 190) if lv < 20 else (255, 230, 255))
        for x in range(CX - 4, CX + 5):
            cv.set(x, hy + 1, hd)

    # -------- level sparkles (4-point stars)
    stars = [(5, 12), (34, 10), (3, 22), (36, 24), (7, 31), (33, 32)]
    sc = {"adult": GOLD, "snow": (150, 230, 255), "gold": GOLD, "cosmic": (255, 200, 255)}.get(sp["theme"], GOLD)
    for (x, y) in stars[:sp["sparkles"]]:
        # animation frame 1: stars twinkle down to a single dot
        for dx, dy in ((0, 0),) if frame == 1 else ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)):
            if cv.get(x + dx, y + dy) is None or cv.get(x + dx, y + dy)[3] < 255:
                cv.set(x + dx, y + dy, WHITE if (dx, dy) == (0, 0) else sc)
    if lv == 20:
        for (x, y) in [(10, 5), (30, 4), (2, 15), (37, 17), (12, 38), (28, 38)]:
            cv.set_if_empty(x, y, (255, 255, 255, 200))

    # -------- state props in the corners (drawn over level sparkles)
    # anchor corner props to the head so they stay close at every size
    left_x = max(0, CX - hk - 9)
    right_x = min(G - 12, CX + hk - 1)
    prop_y = max(0, ht - 11)
    if state == "sad":
        draw_cloud(cv, left_x, prop_y)
    if state == "bored":
        draw_bubble(cv, right_x, prop_y + 1, 11, 6)
        for x in (right_x + 3, right_x + 5, right_x + 7):
            cv.set(x, prop_y + 4, DARK)
    if state == "hungry":
        draw_bubble(cv, right_x - 1, prop_y, 12, 9)
        cv.sprite(["..BB.", ".BBBB", ".BBBB", "w.BB.", "ww..."], right_x + 2, prop_y + 2,
                  {"B": (196, 104, 44), "w": (250, 248, 240)})
        cv.set(right_x + 4, prop_y + 3, (236, 150, 80))
    if state == "sleep":
        draw_z(cv, CX + 7, ht - 5, False)
        draw_z(cv, min(G - 5, CX + 11), max(0, ht - 11), True)
    if state == "healing":
        for (x, y) in [(3, 10), (35, 7), (2, 25), (36, 20)]:
            draw_cross(cv, x, y)
    if state == "ecstatic":
        for (x, y) in [(2, 9), (33, 6), (0, 22), (35, 19)]:
            draw_heart(cv, x, y)
        cv.shift_up(3)
    if frame == 1:   # breathe in
        cv.shift_up(1)

    # -------- ground shadow (after jump shift so it stays on the floor)
    sw = (blk + 4) if lie else (bk + 3 if state != "ecstatic" else bk)
    for x in range(CX - sw, CX + sw + 1):
        if cv.get(x, BOTTOM + 2) is None:
            cv.set(x, BOTTOM + 2, (0, 0, 0, 55 if state != "ecstatic" else 35))
    return cv.image()


def main():
    out_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))
    os.makedirs(out_dir, exist_ok=True)
    grid = {}
    for lv in range(1, 21):
        for st in STATES:
            im = render(lv, st)
            im.save(os.path.join(out_dir, f"animal_lv{lv:02d}_{st}.png"))
            grid[lv, st] = im
            for frame in ANIMATION_FRAMES[1:]:   # extra frames for the device animation
                render(lv, st, frame).save(os.path.join(out_dir, f"animal_lv{lv:02d}_{st}_f{frame}.png"))
            if st == "normal":
                im.save(os.path.join(out_dir, f"animal_lv{lv:02d}.png"))
    if len(sys.argv) > 2:   # preview: rows = sample levels, cols = states
        z, lvs = 2, [1, 5, 9, 12, 16, 20]
        sheet = Image.new("RGBA", (len(STATES) * 80 * z, len(lvs) * 80 * z), (250, 250, 250, 255))
        for r, lv in enumerate(lvs):
            for c, st in enumerate(STATES):
                sheet.alpha_composite(grid[lv, st].resize((80 * z, 80 * z), Image.NEAREST), (c * 80 * z, r * 80 * z))
        sheet.save(sys.argv[2])


if __name__ == "__main__":
    main()
