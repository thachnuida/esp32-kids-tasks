"""Chibi pixel-art "Cortis" (fluffy mint pom-pom mascot): 20 levels x 12 states.
Same style/grid as kid1/gen_leopard.py and reuses its canvas + prop helpers.

Usage: python gen_cortis.py [out_dir] [preview.png]   (out_dir defaults to this folder)
Writes animal_lv{NN}_{state}.png for every state, animation frames animal_lv{NN}_{state}_f1/_f2.png,
plus animal_lv{NN}.png (= normal).
"""
import math, os, sys
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "kid1"))
import gen_leopard as base  # noqa: E402
from gen_leopard import (Canvas, ellipse_mask, capsule_mask, lerp, mix, G, CX, BOTTOM, STATES, LYING,  # noqa: E402
                         ANIMATION_FRAMES,
                         GOLD, GOLD_D, CYAN, WHITE, DARK, TEAR, BLUSH, TONGUE)

INK = (26, 24, 30)              # embroidered eyes / mouth
PATCH = (232, 230, 222)         # grey patch around the right eye
PATCH_OUT = (150, 150, 146)

THEMES = {
    "baby":   dict(fur=(176, 236, 212), light=(214, 248, 232), dark=(128, 196, 168), out=(46, 92, 76),
                   pom=(252, 252, 250), pom_d=(214, 222, 220)),
    "mint":   dict(fur=(146, 228, 194), light=(194, 246, 222), dark=(98, 186, 152), out=(36, 82, 64),
                   pom=(252, 252, 250), pom_d=(210, 220, 218)),
    "ice":    dict(fur=(190, 228, 250), light=(232, 246, 255), dark=(128, 180, 222), out=(40, 70, 112),
                   pom=(255, 255, 255), pom_d=(180, 222, 250)),
    "gold":   dict(fur=(250, 206, 80), light=(255, 236, 156), dark=(212, 150, 40), out=(112, 70, 10),
                   pom=(255, 252, 230), pom_d=(250, 220, 150)),
    "cosmic": dict(fur=(100, 64, 186), light=(150, 112, 232), dark=(66, 36, 140), out=(28, 12, 58),
                   pom=(255, 214, 250), pom_d=(220, 150, 230)),
}


def level_spec(lv):
    sp = base.level_spec(lv)          # same power-up schedule as the leopard
    sp["theme"] = ("baby" if lv <= 3 else "mint" if lv <= 11 else "ice" if lv <= 15
                   else "gold" if lv <= 19 else "cosmic")
    sp["poms"] = 3 if lv <= 4 else 5
    return sp


def h01(x, y):
    v = (x * 73856093) ^ (y * 19349663)
    return (v & 0xFFFF) / 65535.0


def render(lv, state="normal", frame=0):
    sp = level_spec(lv)
    s = sp["s"]
    T = dict(THEMES[sp["theme"]])
    if state == "sick":   # dull, greyish
        for k in ("fur", "light", "dark"):
            T[k] = mix(T[k], (186, 190, 168), 0.45)
    cv = Canvas()
    lie = state in LYING

    r = lerp(6.5, 12, s)
    rx, ry = r, r * 0.95
    if lie:
        rx, ry = r * 1.22, r * 0.72
    if state == "eating":
        rx *= 1.08
    cy = BOTTOM + 0.6 - ry
    top = int(cy - ry)

    # -------- magic ring
    if sp["ring"]:
        rcol = (255, 214, 90, 150) if lv < 20 else (230, 160, 255, 170)
        for y in range(G):
            for x in range(G):
                v = ((x + 0.5 - CX - 0.5) / 18.3) ** 2 + ((y + 0.5 - (cy - 1)) / 16.5) ** 2
                if 0.86 <= v <= 1.0 and (x + y) % 3:
                    cv.set(x, y, rcol)

    # -------- wings
    if sp["wings"]:
        big = sp["wings"] == 2
        wf = {"ice": (196, 230, 255), "gold": (255, 244, 200), "mint": (250, 250, 255),
              "cosmic": (255, 236, 150)}[sp["theme"]]
        wo = {"ice": (40, 90, 160), "gold": (190, 130, 20), "mint": (110, 120, 150),
              "cosmic": (200, 140, 20)}[sp["theme"]]
        droop = 3 if state in ("sad", "sick", "starving", "sleep") else 0
        for sg in (-1, 1):
            root = (CX + 0.5 + sg * (rx - 2.5), cy - 1)
            ext = 7 if big else 5
            tips = [(sg * ext, (-4 if big else -2.5) + droop), (sg * (ext + 1), 0.5 + droop), (sg * (ext - 1), 3.5 + droop)]
            if big:
                tips.insert(0, (sg * (ext - 2), -7 + droop * 1.5))
            m = set()
            for i, (tx, ty) in enumerate(tips):
                m |= capsule_mask(root, (root[0] + tx, root[1] + ty), 1.3 if i else 1.5)
            cv.part(m, wf, wo)
            for i in range(1, len(tips)):
                tx, ty = tips[i]
                cv.set(int(root[0] + tx * 0.55), int(root[1] + ty * 0.55 - 0.9), wo)

    # -------- fluffy ball
    bm = ellipse_mask(CX + 0.5, cy, rx, ry)
    fuzz = set()
    for (x, y) in bm:
        for dx, dy in ((1, 0), (-1, 0), (0, -1)):
            q = (x + dx, y + dy)
            if q not in bm and q[1] < BOTTOM - 1 and h01(*q) < 0.2:
                fuzz.add(q)
    bm |= fuzz

    def ffill(x, y):
        u, v = (x + 0.5 - CX - 0.5) / rx, (y + 0.5 - cy) / ry
        c = T["fur"]
        if u + v < -0.85:
            c = T["light"]
        elif 0.35 * u + v > 0.62:
            c = T["dark"]
        n = h01(x * 3 + 1, y * 5 + 2)
        if n < 0.10:
            c = mix(c, T["light"], 0.6)
        elif n > 0.93:
            c = mix(c, T["dark"], 0.5)
        return c
    cv.part(bm, ffill, T["out"])

    if sp["theme"] == "cosmic":   # stars in the fluff
        for (x, y) in bm:
            if h01(x * 7, y * 11) > 0.94:
                cv.set(x, y, WHITE)

    # -------- pom-poms on the rim (sit on top of the rim, in front of the fluff)
    hat = state == "sleep" or sp["crown"]
    if sp["poms"] == 3:
        angles = [-50, 0, 50]
    else:
        angles = [-68, -34, 0, 34, 68]
    if hat:
        angles = [a for a in angles if a != 0]
    if state in ("sad", "sick", "starving"):     # droop outward
        angles = [a * 1.15 for a in angles]
    pr = lerp(1.5, 2.3, s)
    for a in angles:
        t = math.radians(a)
        px = CX + 0.5 + math.sin(t) * (rx - pr * 0.1)
        py = cy - math.cos(t) * (ry - pr * 0.1)
        m = ellipse_mask(px, py, pr, pr)
        cv.part(m, lambda x, y, px=px, py=py: T["pom_d"] if (x + 0.5 - px) + (y + 0.5 - py) > pr * 0.6 else T["pom"], T["out"])

    top = min(y for y in range(G) for x in range(G) if cv.get(x, y) and cv.get(x, y)[3] == 255 and abs(x - CX) < rx)

    # -------- face
    d = max(2, round(r * 0.3))
    ew, eh = (2, 3) if r < 9 else (3, 4)
    ey = round(cy - r * 0.15) if not lie else round(cy - ry * 0.2)
    eyes = {-1: CX - d - ew + 1, 1: CX + d}     # left x of each eye
    y0 = ey - eh // 2

    # grey patch around the right eye (signature)
    patch = ellipse_mask(eyes[1] + ew / 2 + 0.6, y0 + eh / 2 - 0.2, ew / 2 + 1.8, eh / 2 + 1.3)
    cv.part(patch, PATCH, PATCH_OUT)

    eye_style = {"happy": "joy", "ecstatic": "joy", "eating": "joy", "healing": "joy",
                 "sleep": "closed", "bored": "half", "sick": "half", "starving": "dizzy"}.get(state, "open")
    if frame == 2 and eye_style == "open":   # animation frame 2: blink
        eye_style = "closed"
    eye_col = sp["eye"]
    for sg, x0 in eyes.items():
        xs = range(x0, x0 + ew)
        ym = y0 + eh // 2
        if eye_style == "open":
            for x in xs:
                for y in range(y0, y0 + eh):
                    if eh == 4 and ew == 3 and x != x0 + 1 and y in (y0, y0 + eh - 1):
                        continue
                    cv.set(x, y, INK)
            if ew == 3:
                cv.set(x0 + 1, y0 + 1, WHITE)
                if sp["eye_glow"]:
                    cv.set(x0 + 1, y0 + 2, eye_col)
                if state == "playing":
                    cv.set(x0, y0 + 2, WHITE)
            else:
                cv.set(x0 + 1, y0, WHITE)
                if state == "playing":
                    cv.set(x0, y0 + 2, WHITE)
        elif eye_style == "joy":
            cv.set(x0 - 1, ym, INK); cv.set(x0 + ew, ym, INK)
            for x in xs:
                cv.set(x, ym - 1, INK)
        elif eye_style == "closed":
            cv.set(x0 - 1, ym - 1, INK); cv.set(x0 + ew, ym - 1, INK)
            for x in xs:
                cv.set(x, ym, INK)
        elif eye_style == "half":
            for x in range(x0 - 1, x0 + ew + 1):
                cv.set(x, ym - 1, INK)
            for x in xs:
                cv.set(x, ym, INK)
            if sp["eye_glow"]:
                cv.set(x0, ym, eye_col)
        elif eye_style == "dizzy":
            xc = x0 + ew // 2
            for dx, dy in ((-1, -1), (0, -1), (1, -1), (1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0)):
                cv.set(xc + dx, ym + dy, INK)
            cv.set(xc, ym, WHITE)
        if state == "sad":
            inner = x0 + (ew - 1 if sg < 0 else 0)
            outer = x0 + (0 if sg < 0 else ew - 1)
            cv.set(inner, y0 - 2, INK); cv.set(outer, y0 - 1, INK)
            cv.set(outer, y0 + eh, TEAR); cv.set(outer, y0 + eh + 1, TEAR)
        if state in ("happy", "ecstatic", "eating", "healing", "playing"):
            bx = x0 - 1 if sg < 0 else x0 + ew
            cv.set(bx - sg * 0 + (-1 if sg < 0 else 1), y0 + eh + 1, BLUSH)
            cv.set(bx, y0 + eh + 1, BLUSH)

    # -------- mouth (the famous shocked triangle)
    k = max(2, round(r * 0.28))
    my = y0 + eh + (2 if r >= 9 else 1)
    mouth = {"bored": "flat", "sad": "frown", "sick": "thermo", "sleep": "small",
             "eating": "chew", "starving": "tongue", "hungry": "shock_drool",
             "happy": "smile", "ecstatic": "smile", "healing": "smile", "playing": "smile"}.get(state, "shock")
    if mouth in ("shock", "shock_drool"):
        h = k + 1
        for i in range(h):
            for x in range(CX - 1 - i, CX + i + 1):
                cv.set(x, my + i, INK)
        cv.set(CX - 1 + h // 2, my + h - 1, mix(INK, (90, 90, 100), 0.6))   # embroidery speck
        if mouth == "shock_drool":
            cv.set(CX + h, my + h - 1, (180, 225, 255)); cv.set(CX + h, my + h, (180, 225, 255))
    elif mouth == "smile":       # wide D
        for x in range(CX - k, CX + k + 1):
            cv.set(x, my, INK)
        for x in range(CX - k + 1, CX + k):
            cv.set(x, my + 1, INK)
        for x in range(CX - k + 2, CX + k - 1):
            cv.set(x, my + 2, INK)
        cv.set(CX, my + 1, TONGUE)
        if k >= 3:
            cv.set(CX - 1, my + 1, TONGUE); cv.set(CX + 1, my + 1, TONGUE)
    elif mouth == "flat":
        for x in range(CX - k + 1, CX + k):
            cv.set(x, my + 1, INK)
    elif mouth == "frown":
        for x in range(CX - k + 1, CX + k):
            cv.set(x, my + (0 if abs(x - CX) < k - 1 else 1), INK)
    elif mouth == "small":
        cv.set(CX, my + 1, INK); cv.set(CX + 1, my + 1, INK)
    elif mouth == "chew":
        for i, x in enumerate(range(CX - k + 1, CX + k)):
            cv.set(x, my + 1 + (i % 2), INK)
        cv.set(CX + k + 1, my + 2, (176, 98, 46)); cv.set(CX - k - 1, my + 3, (176, 98, 46))
    elif mouth == "tongue":
        for x in (CX - 1, CX, CX + 1):
            cv.set(x, my, INK)
        cv.set(CX - 1, my + 1, INK); cv.set(CX, my + 1, TONGUE); cv.set(CX + 1, my + 1, INK)
        cv.set(CX, my + 2, TONGUE)
    elif mouth == "thermo":
        cv.set(CX - 1, my + 1, INK); cv.set(CX, my + 1, INK); cv.set(CX + 1, my + 1, (230, 40, 50))
        for i in range(2, 6):
            cv.set(CX + i, my + 1 - (i // 3), (245, 245, 250))

    # forehead gem
    if sp["gem"] and state != "sick":
        gc = {"mint": GOLD, "ice": CYAN, "gold": (60, 200, 255), "cosmic": (255, 120, 220)}[sp["theme"]]
        gx, gy = CX, y0 - 3 if not lie else y0 - 2
        cv.set(gx, gy - 1, gc); cv.set(gx - 1, gy, gc); cv.set(gx + 1, gy, gc); cv.set(gx, gy + 1, gc)
        cv.set(gx, gy, WHITE)

    # glowing base
    if sp["glow_paws"]:
        gcol = CYAN if sp["theme"] != "cosmic" else (255, 140, 230)
        for x in range(CX - int(rx * 0.6), CX + int(rx * 0.6) + 2):
            cv.set(x, BOTTOM + 1, gcol)

    # -------- body props
    if state == "sick":
        tw = 7 if r >= 9 else 5
        cv.sprite(["t" * tw, "Tt" * (tw // 2) + "T"], CX - tw // 2, y0 - 3,
                  {"t": (235, 245, 255), "T": (150, 200, 240)}, outline=(60, 100, 160))
        base.draw_sweat(cv, int(CX + rx) + 1, top + 2)
    if state == "starving":
        base.draw_bowl(cv, max(0, int(CX - rx) - 13), BOTTOM - 3, food=False)
        base.draw_sweat(cv, int(CX + rx) + 1, top + 1)
    if state == "eating":
        base.draw_bowl(cv, CX - 5, BOTTOM - 3, food=True)
    if state == "playing":
        base.draw_yarn(cv, int(CX - rx) - 5, BOTTOM - 6)
    if state == "healing":
        cv.sprite(["pp...", "pdpp.", ".ppdp", "...pp"], eyes[-1] - 3, y0 + eh,
                  {"p": (244, 200, 150), "d": (210, 150, 100)}, outline=(150, 100, 60))

    # -------- crown / nightcap / halo
    ctop = top - 1
    if state == "sleep":
        cv.sprite(["........ww", ".......cww", "......cc..", ".....ccc..", "...cccccc.", ".cccccccc.", "SSSSSSSSSS"],
                  CX - 5, int(cy - ry) - 4, {"c": (70, 110, 220), "w": WHITE, "S": (235, 240, 255)}, outline=(30, 40, 100))
        ctop = min(top, int(cy - ry) - 5)
    elif sp["crown"]:
        t0 = int(cy - ry) + 1
        cm = {(x, t0) for x in range(CX - 3, CX + 4)} | {(x, t0 - 1) for x in range(CX - 3, CX + 4)}
        cm |= {(CX - 3, t0 - 2), (CX, t0 - 2), (CX, t0 - 3), (CX + 3, t0 - 2)}
        cv.part(cm, GOLD, GOLD_D if lv < 20 else (150, 80, 0))
        cv.set(CX, t0, (230, 40, 60)); cv.set(CX - 2, t0, CYAN); cv.set(CX + 2, t0, CYAN)
        ctop = t0 - 4
    else:
        ctop = top
    if sp["halo"]:
        hy = ctop - 3
        hc = GOLD if lv < 20 else (240, 180, 255)
        hd = GOLD_D if lv < 20 else (170, 90, 210)
        for x in range(CX - 4, CX + 5):
            cv.set(x, hy - 1, (255, 248, 190) if lv < 20 and abs(x - CX) < 4 else hc)
            cv.set(x, hy + 1, hd)
        cv.set(CX - 5, hy, hc); cv.set(CX + 5, hy, hc)

    # -------- level sparkles
    stars = [(5, 12), (34, 10), (3, 22), (36, 24), (7, 31), (33, 32)]
    sc = {"mint": GOLD, "ice": (150, 230, 255), "gold": GOLD, "cosmic": (255, 200, 255)}.get(sp["theme"], GOLD)
    for (x, y) in stars[:sp["sparkles"]]:
        # animation frame 1: stars twinkle down to a single dot
        for dx, dy in ((0, 0),) if frame == 1 else ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)):
            if cv.get(x + dx, y + dy) is None or cv.get(x + dx, y + dy)[3] < 255:
                cv.set(x + dx, y + dy, WHITE if (dx, dy) == (0, 0) else sc)
    if lv == 20:
        for (x, y) in [(10, 5), (30, 4), (2, 15), (37, 17), (12, 38), (28, 38)]:
            cv.set_if_empty(x, y, (255, 255, 255, 200))

    # -------- corner props anchored to the head
    left_x = max(0, int(CX - rx) - 9)
    right_x = min(G - 12, int(CX + rx) - 2)
    prop_y = max(0, top - 10)
    if state == "sad":
        base.draw_cloud(cv, left_x, prop_y)
    if state == "bored":
        base.draw_bubble(cv, right_x, prop_y + 1, 11, 6)
        for x in (right_x + 3, right_x + 5, right_x + 7):
            cv.set(x, prop_y + 4, DARK)
    if state == "hungry":
        base.draw_bubble(cv, right_x - 1, prop_y, 12, 9)
        cv.sprite(["..BB.", ".BBBB", ".BBBB", "w.BB.", "ww..."], right_x + 2, prop_y + 2,
                  {"B": (196, 104, 44), "w": (250, 248, 240)})
        cv.set(right_x + 4, prop_y + 3, (236, 150, 80))
    if state == "sleep":
        base.draw_z(cv, CX + 7, top - 4, False)
        base.draw_z(cv, min(G - 5, CX + 11), max(0, top - 10), True)
    if state == "healing":
        for (x, y) in [(3, 10), (35, 7), (2, 25), (36, 20)]:
            base.draw_cross(cv, x, y)
    if state == "ecstatic":
        for (x, y) in [(2, 9), (33, 6), (0, 22), (35, 19)]:
            base.draw_heart(cv, x, y)
        cv.shift_up(3)
    if frame == 1:   # breathe in
        cv.shift_up(1)

    # -------- ground shadow
    sw = int(rx * (0.75 if state == "ecstatic" else 1.0)) + 1
    for x in range(CX - sw, CX + sw + 2):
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
    if len(sys.argv) > 2:
        z = 2
        levels = list(range(1, 21))
        sheet = Image.new("RGBA", (len(STATES) * 80 * z, len(levels) * 80 * z), (250, 250, 250, 255))
        for rr, lv in enumerate(levels):
            for c, st in enumerate(STATES):
                sheet.alpha_composite(grid[lv, st].resize((80 * z, 80 * z), Image.NEAREST), (c * 80 * z, rr * 80 * z))
        sheet.save(sys.argv[2])
        normals = Image.new("RGBA", (5 * 240, 4 * 240), (250, 250, 250, 255))
        for i, lv in enumerate(levels):
            normals.alpha_composite(grid[lv, "normal"].resize((240, 240), Image.NEAREST), ((i % 5) * 240, (i // 5) * 240))
        normals.save(sys.argv[2].replace(".png", "_levels.png"))


if __name__ == "__main__":
    main()
