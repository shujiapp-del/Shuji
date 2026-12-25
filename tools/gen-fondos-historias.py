#!/usr/bin/env python3
"""Fondos de paisaje para las historias de Shuji: seis escenas de 1080x1920.

Son paisajes ilustrados por código (cielo, sol, capas de montañas, bosque, dunas, mar y
nieve), no fotografías: el entorno no puede descargar fotos. Todo lo que es a tamaño
completo va en OpenCV y en uint8. La niebla, los resplandores y las nubes se calculan a un
cuarto de tamaño y luego se amplían. La luz de cresta y la nieve se miden desde el borde de
cada silueta, a tamaño completo, y nunca en vertical por columna, para no dejar rayas.

Uso: python3 tools/gen-fondos-historias.py web/img/historias [carpeta de revisión]
Salida por escena: <id>.jpg (1080x1920) y <id>-thumb.jpg (216x384).
"""
import os
import sys
import time

import cv2
import numpy as np

W, H = 1080, 1920
QW, QH = W // 4, H // 4
JPG = [cv2.IMWRITE_JPEG_QUALITY, 84, cv2.IMWRITE_JPEG_PROGRESSIVE, 1]


def bgr(hexcol):
    h = hexcol.lstrip("#")
    return (int(h[4:6], 16), int(h[2:4], 16), int(h[0:2], 16))


def stops_image(stops):
    """Cielo: degradado vertical de varias paradas (t de 0 a 1, hex) -> (H, W, 3) uint8."""
    ts = np.array([s[0] for s in stops], np.float32)
    cols = np.array([bgr(s[1]) for s in stops], np.float32)
    t = np.linspace(0.0, 1.0, H, dtype=np.float32)
    rows = np.stack([np.interp(t, ts, cols[:, k]) for k in range(3)], axis=1)
    return np.repeat(np.clip(rows + 0.5, 0, 255).astype(np.uint8)[:, None, :], W, axis=1)


def color_field(top, bot, y0):
    """Degradado vertical entre dos colores que empieza en y0 (píxeles)."""
    t = np.clip((np.arange(H, dtype=np.float32) - y0) / max(H - y0, 1.0), 0, 1)[:, None]
    rows = np.clip(np.array(bgr(top), np.float32) * (1 - t) + np.array(bgr(bot), np.float32) * t + 0.5, 0, 255)
    return np.repeat(rows.astype(np.uint8)[:, None, :], W, axis=1)


def fbm(rng, h, w, cy, cx, octaves=4, gain=0.5):
    """Ruido fractal en [0, 1] de tamaño (h, w). cy y cx son las celdas del primer nivel;
    con cy mucho mayor que cx sale anisótropo (rayas horizontales: arena, agua)."""
    acc = np.zeros((h, w), np.float32)
    norm, amp, gy, gx = 0.0, 1.0, cy, cx
    for _ in range(octaves):
        grid = rng.random((gy + 1, gx + 1), dtype=np.float32)
        acc += amp * cv2.resize(grid, (w, h), interpolation=cv2.INTER_CUBIC)
        norm += amp
        amp *= gain
        gy, gx = gy * 2, gx * 2
    acc /= norm
    lo, hi = float(acc.min()), float(acc.max())
    return (acc - lo) / max(hi - lo, 1e-6)


def blend(dst, src, a8):
    """dst*(1-a) + src*a con la máscara uint8 a8 (H x W). Solo OpenCV."""
    a3 = cv2.merge([a8, a8, a8])
    return cv2.add(cv2.multiply(src, a3, scale=1 / 255.0), cv2.multiply(dst, cv2.bitwise_not(a3), scale=1 / 255.0))


def apply_tex(col, tex, amt):
    """Textura uint8 (H x W) que oscurece o aclara un poco: factor 1 +- amt."""
    f = cv2.addWeighted(tex, 128.0 * amt / 255.0, np.full((H, W), int(round(128 * (1 - amt))), np.uint8), 1.0, 0)
    return cv2.multiply(col, cv2.merge([f, f, f]), scale=1 / 128.0)


def apply_haze(col, hexcol, amt):
    """Perspectiva atmosférica: mezcla hacia el color de la niebla."""
    if amt <= 0:
        return col
    return cv2.addWeighted(col, 1.0 - amt, np.full((H, W, 3), bgr(hexcol), np.uint8), amt, 0)


def ridge(rng, octaves=5, cells=4, gain=0.5, power=2.0, smooth=False):
    """Perfil de cresta en [0, 1] por columna. smooth=True da colinas suaves (dunas, bosques)."""
    total = np.zeros(W, np.float32)
    norm, amp, n = 0.0, 1.0, cells
    for _ in range(octaves):
        pts = rng.random((1, n + 1), dtype=np.float32)
        row = np.clip(cv2.resize(pts, (W, 1), interpolation=cv2.INTER_CUBIC).reshape(-1), 0, 1)
        total += amp * (row if smooth else (1.0 - np.abs(2.0 * row - 1.0)) ** power)
        norm += amp
        amp *= gain
        n *= 2
    p = total / norm
    return ((p - p.min()) / max(float(p.max() - p.min()), 1e-6)).astype(np.float32)


def layer(c, prof, base, amp, top, bot, *, haze="#FFFFFF", haze_amt=0.0, light=0.0, sun_x=0.5,
          snow=0.0, snow_col="#F4F8FD", rng=None, tex=None, tex_amt=0.0):
    """Capa de montaña o colina: silueta con antialias, degradado, borde de luz de cresta,
    textura, niebla y nieve. prof: perfil [0, 1] (1 = cresta más alta); base y amp son
    fracciones de la altura. sun_x: fracción horizontal de donde viene la luz."""
    top_y = (base - amp * prof) * H
    pts = np.stack([np.arange(W, dtype=np.float32), top_y], axis=1)
    poly = np.vstack([pts, [[W - 1, H + 4], [0, H + 4]]])
    m = np.zeros((H, W), np.uint8)
    cv2.fillPoly(m, [np.round(poly * 16).astype(np.int32)], 255, lineType=cv2.LINE_AA, shift=4)
    # Distancia de cada píxel al borde de la silueta, a tamaño completo. Luz de cresta y nieve se miden
    # desde ese borde, no en vertical desde la cresta: así siguen la forma de cada pico y no dejan
    # columnas ni carámbanos verticales.
    dist = cv2.distanceTransform((m > 127).astype(np.uint8), cv2.DIST_L2, 5)
    x = np.arange(W, dtype=np.float32)
    top_s = cv2.GaussianBlur(top_y.reshape(1, W).astype(np.float32), (0, 0), 3).reshape(-1)
    # Luz de cresta: una banda fina junto al borde, solo en las laderas que miran al sol.
    slope = np.gradient(top_s)                                  # px por px; negativo = la cresta sube a la derecha
    side = np.clip((sun_x * W - x) / (0.30 * W), -1.0, 1.0)     # +1 si el sol está a la derecha
    face = np.clip(0.5 + 0.8 * (-slope) * side, 0.0, 1.0)
    toward = 0.55 + 0.45 * np.exp(-((x / W - sun_x) ** 2) / (2 * 0.32 ** 2))
    band = np.exp(-dist / (0.012 * H))
    rim = light * band * ((0.30 + 0.70 * face) * toward)[None, :]
    lit8 = np.clip((1.0 + rim) * 128 + 0.5, 0, 255).astype(np.uint8)
    col = color_field(top, bot, float(top_y.min()))             # el degradado vertical ya es el de la capa
    col = cv2.multiply(col, cv2.merge([lit8, lit8, lit8]), scale=1 / 128.0)
    if tex is not None:
        col = apply_tex(col, tex, tex_amt)
    col = apply_haze(col, haze, haze_amt)
    if snow > 0:
        # Nieve: lo que queda de la silueta por encima de una línea de nieve horizontal, con una ondulación
        # suave y un borde irregular. Así los picos altos quedan nevados sin regueros verticales por sus laderas.
        yy = np.arange(H, dtype=np.float32)[:, None]
        n_f = fbm(rng, H, W, 28, 12, 3, 0.5)                    # borde irregular, a tamaño completo
        wav = ridge(rng, 3, 3, 0.5, smooth=True)                # ondulación suave de la línea (W,)
        line = (base - amp) * H + snow * amp * H + (wav - 0.5) * 0.06 * H
        s8 = np.where(yy < line[None, :] + (n_f - 0.5) * 0.05 * H, 255, 0).astype(np.uint8)
        s8 = cv2.GaussianBlur(s8, (0, 0), 1.0)                  # borde suave, sin escalones
        col = blend(col, np.full((H, W, 3), bgr(snow_col), np.uint8), s8)
    return blend(c, col, m)


def glow(c, cx, cy, r1, a1, r2, a2, color):
    """Resplandor del sol: halo amplio (r1) y núcleo (r2). cx, cy en fracción; radios en alturas."""
    xs = (np.arange(QW, dtype=np.float32) * 4 + 2 - cx * W) / H
    ys = (np.arange(QH, dtype=np.float32) * 4 + 2 - cy * H) / H
    d2 = xs[None, :] ** 2 + ys[:, None] ** 2
    g = np.clip(a1 * np.exp(-np.sqrt(d2) / r1) + a2 * np.exp(-d2 / (r2 * r2)), 0, 1)
    gq = (g[..., None] * np.array(bgr(color), np.float32)).astype(np.uint8)
    return cv2.add(c, cv2.resize(gq, (W, H), interpolation=cv2.INTER_LINEAR))


def clouds(rng, c, y0, thick, color, alpha, thr=0.5, cells=(6, 3)):
    """Bancos de nubes horizontales: ruido a un cuarto de tamaño, umbral suave, en una franja."""
    f = fbm(rng, QH, QW, cells[0], cells[1], 4, 0.55)
    yy = (np.arange(QH, dtype=np.float32) * 4 + 2) / H
    band = np.exp(-((yy - y0) / thick) ** 2)[:, None]
    a = np.clip((f - thr) * 2.4, 0, 1) * band * alpha
    a8 = cv2.resize((a * 255).astype(np.uint8), (W, H), interpolation=cv2.INTER_LINEAR)
    return blend(c, np.full((H, W, 3), bgr(color), np.uint8), a8)


def mist(c, y0, thick, color, alpha):
    """Banda de niebla horizontal (solo depende de la altura)."""
    yy = (np.arange(H, dtype=np.float32) + 0.5) / H
    a = np.clip(np.exp(-((yy - y0) / thick) ** 2) * alpha * 255, 0, 255).astype(np.uint8)
    am = np.repeat(a[:, None], W, axis=1)
    return blend(c, np.full((H, W, 3), bgr(color), np.uint8), am)


def milky(rng, c, cy, ang, width, alpha, color):
    """Franja de la Vía Láctea: diagonal suave con grumos de ruido, a un cuarto de tamaño."""
    f = fbm(rng, QH, QW, 9, 6, 5, 0.55)
    xs = (np.arange(QW, dtype=np.float32) * 4 + 2) / W
    ys = (np.arange(QH, dtype=np.float32) * 4 + 2) / H
    X, Y = np.meshgrid(xs, ys)
    d = Y - (cy + ang * (X - 0.5))
    g = np.exp(-(d / width) ** 2) * (0.2 + 1.3 * f ** 1.6) * alpha
    gq = np.clip(g[..., None] * np.array(bgr(color), np.float32), 0, 255).astype(np.uint8)
    return cv2.add(c, cv2.resize(gq, (W, H), interpolation=cv2.INTER_LINEAR))


def stars(rng, c, n, maxy):
    """Estrellas: muchas tenues y pocas brillantes, solo en la parte alta (maxy es fracción)."""
    lay = np.zeros((H, W, 3), np.uint8)
    xs = rng.integers(0, W, n)
    ys = (rng.random(n) ** 1.2 * maxy * H).astype(int)
    bs = (40 + 215 * rng.random(n) ** 3.5).astype(int)
    for x, y, b in zip(xs, ys, bs):
        col = (int(b), int(b * 0.93), int(b * 0.86))
        if b > 200:
            cv2.circle(lay, (int(x), int(y)), 2, col, -1, cv2.LINE_AA)
        elif b > 120:
            cv2.circle(lay, (int(x), int(y)), 1, col, -1, cv2.LINE_AA)
        else:
            lay[y, x] = col
    return cv2.add(c, lay)


def moon(c, cx, cy, rad):
    c = glow(c, cx, cy, 0.16, 0.22, 0.05, 0.5, "#CFDBFF")
    lay = np.zeros((H, W, 3), np.uint8)
    cv2.circle(lay, (int(cx * W), int(cy * H)), int(rad * H), (246, 244, 236), -1, cv2.LINE_AA)
    return cv2.add(c, lay)


def lake(rng, c, hy, strength, rip, tint_top, tint_bot):
    """Agua desde la línea hy: espejo de lo de arriba con ondas horizontales."""
    base = c.copy()
    ys = np.arange(H, dtype=np.float32)
    srcy = np.where(ys >= hy, 2.0 * hy - ys, ys).astype(np.float32)
    mapy = np.repeat(srcy[:, None], W, axis=1)
    dx = (fbm(rng, H, W, 110, 12, 3, 0.5) - 0.5) * 2.0 * rip
    wet = (ys >= hy).astype(np.float32)[:, None]
    mapx = (np.arange(W, dtype=np.float32)[None, :] + dx * wet).astype(np.float32)
    refl = cv2.remap(base, mapx, mapy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    water = cv2.addWeighted(refl, strength, color_field(tint_top, tint_bot, hy), 1.0 - strength, 0)
    base[hy:] = water[hy:]
    return base


def glitter(rng, c, cx, hy, n, spread):
    """Destellos del sol (o la luna) sobre el agua: se abren hacia abajo."""
    lay = np.zeros((H, W, 3), np.uint8)
    for _ in range(n):
        t = rng.random() ** 1.5
        y = hy + t * (H - hy) * 0.92
        x = cx * W + rng.normal(0, spread * (0.2 + t) * W)
        L = int(4 + 22 * (1 - t) * (0.5 + rng.random()))
        th = 1 + int(3 * (1 - t))
        b = int(140 + 110 * rng.random())
        cv2.ellipse(lay, (int(x), int(y)), (L, th), 0, 0, 360, (b, b, b), -1, cv2.LINE_AA)
    return cv2.add(c, lay)


def spruces(rng, c, base, n, hmin, hmax, top, bot, haze, haze_amt, width=0.22):
    """Abetos: siluetas con pisos escalonados, sobre la línea base."""
    m = np.zeros((H, W), np.uint8)
    tiers = 4
    for _ in range(n):
        x = rng.random() * W
        hh = (hmin + rng.random() * (hmax - hmin)) * H
        yb = (base + rng.normal(0, 0.005)) * H
        w = hh * width * (0.75 + 0.5 * rng.random())
        steps = []  # (punta derecha, base derecha, base izquierda, punta izquierda) por piso, de arriba abajo
        for k in range(1, tiers + 1):
            f = k / tiers
            y_tip = yb - hh * (1 - 0.80 * f)
            w_tip = w * (0.30 + 0.70 * f) * (0.9 + 0.2 * rng.random())
            y_low = yb if k == tiers else y_tip + (yb - y_tip) * 0.22
            w_low = w_tip * 0.78
            steps.append(((x + w_tip, y_tip), (x + w_low, y_low), (x - w_low, y_low), (x - w_tip, y_tip)))
        right = [p for s in steps for p in (s[0], s[1])]               # de arriba abajo
        left = [p for s in reversed(steps) for p in (s[2], s[3])]      # de abajo arriba
        poly = np.array([(x, yb - hh)] + right + left, np.float32)
        cv2.fillPoly(m, [np.round(poly * 16).astype(np.int32)], 255, lineType=cv2.LINE_AA, shift=4)
    col = apply_haze(color_field(top, bot, (base - hmax) * H), haze, haze_amt)
    return blend(c, col, m)


def vignette(c, amt):
    xs = (np.arange(QW, dtype=np.float32) * 4 + 2 - W / 2) / (W / 2)
    ys = (np.arange(QH, dtype=np.float32) * 4 + 2 - H / 2) / (H / 2)
    r = np.sqrt(0.55 * xs[None, :] ** 2 + 0.45 * ys[:, None] ** 2)
    v = 1.0 - amt * np.clip(r - 0.45, 0, 1) ** 1.4
    v8 = cv2.resize(np.clip(v * 255 + 0.5, 0, 255).astype(np.uint8), (W, H), interpolation=cv2.INTER_LINEAR)
    return cv2.multiply(c, cv2.merge([v8, v8, v8]), scale=1 / 255.0)


# ---------- las seis escenas ----------

def scene_amanecer(rng):
    c = stops_image([(0.00, "#1B1F4B"), (0.28, "#4A3A7C"), (0.50, "#A65F8E"), (0.66, "#E98C86"),
                     (0.74, "#FFB58F"), (0.82, "#FFD6AE"), (1.00, "#FFE7CC")])
    c = glow(c, 0.50, 0.74, 0.45, 0.50, 0.13, 0.80, "#FFE7B8")
    c = clouds(rng, c, 0.45, 0.07, "#F4B4AE", 0.55)
    c = clouds(rng, c, 0.60, 0.05, "#FFD0B5", 0.35)
    c = layer(c, ridge(rng, 4, 3, 0.5, 1.7), 0.66, 0.16, "#A596C4", "#6E5F9E",
              haze="#F3C6B6", haze_amt=0.55, light=0.22, sun_x=0.5)
    c = layer(c, ridge(rng, 4, 4, 0.5, 1.8), 0.745, 0.13, "#5C4F8E", "#352F6B",
              haze="#C98FA5", haze_amt=0.35, light=0.35, sun_x=0.5)
    c = mist(c, 0.80, 0.035, "#FFC7A6", 0.35)
    c = layer(c, ridge(rng, 4, 4, 0.5, 1.8), 0.84, 0.08, "#2B2759", "#16153C",
              haze="#7A618F", haze_amt=0.15, light=0.42, sun_x=0.5,
              tex=(fbm(rng, H, W, 40, 24, 3, 0.5) * 255 + 0.5).astype(np.uint8), tex_amt=0.05)
    c = layer(c, ridge(rng, 3, 3, 0.5, smooth=True), 0.935, 0.05, "#100F28", "#08081C", light=0.20)
    return c


def scene_noche(rng):
    c = stops_image([(0.00, "#010208"), (0.42, "#060B21"), (0.72, "#0F1B43"), (1.00, "#1C2E60")])
    c = milky(rng, c, cy=0.30, ang=-0.5, width=0.10, alpha=0.5, color="#B9C8FF")
    c = stars(rng, c, 2400, 0.80)
    c = moon(c, 0.74, 0.20, 0.03)
    c = layer(c, ridge(rng, 4, 4, 0.5, 1.9), 0.70, 0.19, "#2C3D72", "#18244B",
              haze="#34477F", haze_amt=0.30, light=0.45, sun_x=0.74, snow=0.30, snow_col="#D2DEF2", rng=rng)
    c = layer(c, ridge(rng, 4, 5, 0.5, 1.8), 0.79, 0.10, "#172550", "#0D1734",
              haze="#1F2F5D", haze_amt=0.20, light=0.35, sun_x=0.74)
    hy = int(0.83 * H)
    c = lake(rng, c, hy, 0.80, 9, "#0E1A3E", "#050A1A")
    c = glitter(rng, c, 0.74, hy, 260, 0.02)
    c = layer(c, ridge(rng, 3, 3, 0.5, 2.0), 0.90, 0.06, "#070B1A", "#050815", light=0.20, sun_x=0.74)
    return c


def scene_bosque(rng):
    c = stops_image([(0.00, "#B5CABD"), (0.45, "#D6E3D4"), (0.75, "#E8F0E4"), (1.00, "#EFF3EA")])
    c = glow(c, 0.18, 0.14, 0.40, 0.22, 0.12, 0.28, "#FFF3D0")
    c = layer(c, ridge(rng, 4, 3, 0.5, smooth=True), 0.56, 0.07, "#9CB5A6", "#8BA698",
              haze="#E6EEE3", haze_amt=0.60, light=0.25, sun_x=0.18)
    c = spruces(rng, c, 0.60, 170, 0.02, 0.05, "#7E9C8C", "#6C8A7A", "#DCE7DA", 0.45, width=0.20)
    c = layer(c, ridge(rng, 4, 4, 0.5, smooth=True), 0.70, 0.06, "#5F8371", "#4B6F5F",
              haze="#CCDACD", haze_amt=0.35, light=0.50, sun_x=0.18)
    c = spruces(rng, c, 0.72, 110, 0.05, 0.10, "#3F6251", "#2F4F41", "#C5D6C8", 0.25, width=0.22)
    c = mist(c, 0.74, 0.05, "#E9F0E4", 0.40)
    c = spruces(rng, c, 0.93, 26, 0.16, 0.30, "#1F3B2E", "#132A20", "#3A5A4B", 0.05, width=0.20)
    c = layer(c, ridge(rng, 3, 3, 0.5, smooth=True), 0.96, 0.03, "#10251B", "#0A1812", light=0.30, sun_x=0.18)
    return c


def scene_costa(rng):
    c = stops_image([(0.00, "#243463"), (0.30, "#5A4A92"), (0.50, "#C96F8E"), (0.63, "#FFA67A"),
                     (0.69, "#FFD7A6"), (1.00, "#FFD7A6")])
    c = glow(c, 0.50, 0.69, 0.55, 0.70, 0.13, 1.00, "#FFEBC4")
    c = clouds(rng, c, 0.30, 0.06, "#E98FA0", 0.45)
    c = clouds(rng, c, 0.44, 0.04, "#FFB08E", 0.40)
    hy = int(0.69 * H)
    c = layer(c, ridge(rng, 3, 3, 0.5, smooth=True), 0.685, 0.03, "#4B3E74", "#3A2E60",
              haze="#E8A391", haze_amt=0.50, light=0.10, sun_x=0.5)
    c = lake(rng, c, hy, 0.55, 7, "#C57A70", "#131936")
    c = glitter(rng, c, 0.50, hy, 900, 0.05)
    x = np.arange(W, dtype=np.float32) / W
    rocks = ridge(rng, 4, 3, 0.5, 2.0) * np.clip((0.42 - x) / 0.22, 0, 1)
    c = layer(c, rocks.astype(np.float32), 1.00, 0.30, "#0C0E22", "#070818", light=0.35, sun_x=0.3)
    return c


def scene_dunas(rng):
    c = stops_image([(0.00, "#6AA3D6"), (0.42, "#A7CBE6"), (0.66, "#F5DEBD"), (0.80, "#FFECD2"), (1.00, "#FFECD2")])
    c = glow(c, 0.78, 0.20, 0.30, 0.24, 0.09, 0.30, "#FFF3DC")
    c = layer(c, ridge(rng, 3, 3, 0.5, smooth=True), 0.64, 0.09, "#F2CDA0", "#E4AE78",
              haze="#FFE6C8", haze_amt=0.45, light=0.45, sun_x=0.78)
    c = layer(c, ridge(rng, 3, 3, 0.5, smooth=True), 0.74, 0.11, "#EAB27C", "#D28E5A",
              haze="#F6D5B1", haze_amt=0.22, light=0.50, sun_x=0.78)
    tex = (fbm(rng, H, W, 260, 10, 3, 0.5) * 255 + 0.5).astype(np.uint8)
    c = layer(c, ridge(rng, 3, 3, 0.5, smooth=True), 0.85, 0.12, "#CF8A58", "#A65A3B",
              haze="#E9AD80", haze_amt=0.10, light=0.50, sun_x=0.78, tex=tex, tex_amt=0.06)
    c = layer(c, ridge(rng, 3, 3, 0.5, smooth=True), 0.96, 0.07, "#8F4B33", "#663224", light=0.35, sun_x=0.78)
    return c


def scene_nieve(rng):
    c = stops_image([(0.00, "#4F74A3"), (0.45, "#A9C6E2"), (0.75, "#E4EFFA"), (1.00, "#F4F9FF")])
    c = glow(c, 0.30, 0.22, 0.30, 0.12, 0.08, 0.20, "#FFFFFF")
    c = layer(c, ridge(rng, 5, 3, 0.5, 2.0), 0.50, 0.32, "#A3B7CE", "#7D93B1",
              haze="#D6E5F2", haze_amt=0.50, light=0.55, sun_x=0.30, snow=0.55, snow_col="#E9F1FA", rng=rng)
    c = layer(c, ridge(rng, 4, 4, 0.55, 2.0), 0.66, 0.22, "#60748F", "#3E4F69",
              haze="#C8DAEA", haze_amt=0.30, light=0.60, sun_x=0.30, snow=0.45, snow_col="#E9F1FA", rng=rng)
    c = mist(c, 0.70, 0.05, "#F2F7FC", 0.40)
    c = layer(c, ridge(rng, 4, 4, 0.5, 1.8), 0.82, 0.10, "#3B4B64", "#27344B",
              haze="#AFC3D6", haze_amt=0.12, light=0.70, sun_x=0.30, snow=0.25, snow_col="#E9F1FA", rng=rng)
    c = layer(c, ridge(rng, 4, 3, 0.5, smooth=True), 0.925, 0.075, "#EAF2FB", "#AFC3DB", light=0.50, sun_x=0.30)
    return c


SCENES = [("amanecer", scene_amanecer), ("noche", scene_noche), ("bosque", scene_bosque),
          ("costa", scene_costa), ("dunas", scene_dunas), ("nieve", scene_nieve)]


def main(out_dir, review_dir=None):
    os.makedirs(out_dir, exist_ok=True)
    made, t_all = {}, time.time()
    for i, (name, fn) in enumerate(SCENES):
        t0 = time.time()
        img = vignette(fn(np.random.default_rng(1000 + i)), 0.22)
        path = os.path.join(out_dir, f"{name}.jpg")
        cv2.imwrite(path, img, JPG)
        small = cv2.resize(img, (216, 384), interpolation=cv2.INTER_AREA)
        cv2.imwrite(os.path.join(out_dir, f"{name}-thumb.jpg"), small, [cv2.IMWRITE_JPEG_QUALITY, 88])
        made[name] = img
        print(f"{name:9s} {time.time() - t0:6.2f} s  {os.path.getsize(path) // 1024} KB", flush=True)
    print(f"total {time.time() - t_all:.2f} s", flush=True)
    if review_dir:
        os.makedirs(review_dir, exist_ok=True)
        names = [n for n, _ in SCENES]
        for k in (0, 3):
            tiles = [cv2.resize(made[n], (360, 640), interpolation=cv2.INTER_AREA) for n in names[k:k + 3]]
            cv2.imwrite(os.path.join(review_dir, f"sheet-{k}.jpg"), cv2.hconcat(tiles), [cv2.IMWRITE_JPEG_QUALITY, 90])


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
