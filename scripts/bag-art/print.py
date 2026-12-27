"""Print flat art onto the rendered bag.

blender -b --factory-startup --python print.py -- RENDER_DIR ART.png OUT.png [--bg HEX | --transparent] [--ref REF.webp] [--cutout PATH]

color = art (linear) x shade + gloss, sampled through the UV layer, so the art follows every crease.
"""
import sys
import numpy as np
import OpenImageIO as oiio

a = sys.argv[sys.argv.index("--") + 1:]
rdir, art_path, out = a[:3]
pairs = [x for x in a[3:] if x != "--transparent"]
opts = dict(zip(pairs[0::2], pairs[1::2]))


def read(path):
    img = oiio.ImageInput.open(path)
    px = img.read_image(format="float")
    img.close()
    return np.asarray(px)


def to_lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


shade, gloss, uv = read(f"{rdir}/shade.exr"), read(f"{rdir}/gloss.exr"), read(f"{rdir}/uv.exr")
alpha = shade[..., 3:4]
art = to_lin(read(art_path)[..., :3])
ah, aw = art.shape[:2]

# uv.exr is unpremultiplied only inside the bag; divide out the edge coverage.
cov = np.maximum(uv[..., 3:4], 1e-6)
u = np.clip(uv[..., 0] / cov[..., 0], 0, 1)
v = np.clip(uv[..., 1] / cov[..., 0], 0, 1)
fx, fy = u * (aw - 1), (1 - v) * (ah - 1)
x0, y0 = np.floor(fx).astype(int), np.floor(fy).astype(int)
x1, y1 = np.minimum(x0 + 1, aw - 1), np.minimum(y0 + 1, ah - 1)
tx, ty = (fx - x0)[..., None], (fy - y0)[..., None]
sample = (art[y0, x0] * (1 - tx) + art[y0, x1] * tx) * (1 - ty) + (art[y1, x0] * (1 - tx) + art[y1, x1] * tx) * ty
if "--side" in opts:
    # side panels show their own strip (background and any solid ground), not the art's edge column
    side_img = to_lin(read(opts["--side"])[..., :3])
    sh_, sw_ = side_img.shape[:2]
    sy = np.clip(((1 - v) * (sh_ - 1)).round().astype(int), 0, sh_ - 1)
    sx = np.where(u < 0.5, 0, sw_ - 1)
    sflag = np.clip(uv[..., 2] / cov[..., 0], 0, 1)[..., None]
    sample = sample * (1 - sflag) + side_img[sy, sx] * sflag

a_ = np.maximum(alpha, 1e-6)
k = float(opts.get("--exposure", 1))
lit = k * (sample * (shade[..., :3] / a_) + gloss[..., :3] / a_)
# soft shoulder: highlights roll off instead of clipping to white
kn = 0.72
lum = np.maximum(lit @ np.array([0.2126, 0.7152, 0.0722]), 1e-6)[..., None]
lum2 = np.where(lum < kn, lum, kn + (1 - kn) * (1 - np.exp(-(lum - kn) / (1 - kn))))
lit = lit * (lum2 / lum)  # compress brightness, keep the hue
rgb = to_srgb(lit)

h, w = rgb.shape[:2]
if "--bg" in opts or True:
    bg = np.array([int(opts.get("--bg", "f2ecdf")[i:i + 2], 16) / 255 for i in (0, 2, 4)])
    def blur(img, r):
        for _ in range(3):
            for ax in (0, 1):
                c = np.cumsum(np.pad(img, [(r + 1, r) if i == ax else (0, 0) for i in range(img.ndim)], mode="edge"), axis=ax)
                img = (np.take(c, range(2 * r + 1, c.shape[ax]), axis=ax) - np.take(c, range(0, c.shape[ax] - 2 * r - 1), axis=ax)) / (2 * r + 1)
        return img

    m = alpha[..., 0]
    rows = np.nonzero(m.max(1) > 0.5)[0]
    cols = np.nonzero(m.max(0) > 0.5)[0]
    yb, cx, half = rows[-1], (cols[0] + cols[-1]) / 2, (cols[-1] - cols[0]) / 2
    yy, xx = np.mgrid[0:m.shape[0], 0:m.shape[1]]
    import os
    if os.path.exists(f"{rdir}/shadow.exr"):
        shadow = read(f"{rdir}/shadow.exr")[..., 3] * 0.7
        m_ = alpha[..., 0]
        rows_ = np.nonzero(m_.max(1) > 0.5)[0]; cols_ = np.nonzero(m_.max(0) > 0.5)[0]
        cy_, cx_, hw_ = rows_[-1], (cols_[0] + cols_[-1]) / 2, (cols_[-1] - cols_[0]) / 2
        yy_, xx_ = np.mgrid[0:m_.shape[0], 0:m_.shape[1]]
        d_ = np.sqrt(((xx_ - cx_) / (hw_ * 1.25)) ** 2 + ((yy_ - cy_) / (hw_ * 0.35)) ** 2)
        shadow *= np.clip(1.3 - d_, 0, 1) ** 1.5  # fade the cast shadow out close to the bag
    else:
      contact = np.clip(1 - ((xx - cx) / (half * 1.02)) ** 2 - ((yy - yb) / (half * 0.06)) ** 2, 0, 1)
      drop = np.roll(m, int(half * 0.03), axis=0)
      shadow = 0.5 * blur(contact, max(2, int(half * 0.04))) + 0.18 * blur(drop, max(2, int(half * 0.08)))
    bgimg = bg * (1 - np.clip(shadow, 0, 0.75))[..., None]
    comp = rgb * alpha + bgimg * (1 - alpha)
    canvas = [comp]
    if "--ref" in opts:
        ref = read(opts["--ref"])[..., :3]
        rh, rw = ref.shape[:2]
        # scale the reference to the same height with nearest sampling, good enough for a side-by-side
        ys = (np.arange(h) * rh / h).astype(int)
        xs = (np.arange(int(rw * h / rh)) * rh / h).astype(int)
        canvas = [ref[ys][:, xs], np.ones((h, 24, 3)), comp]
    full = np.concatenate(canvas, axis=1)

if "--transparent" in a:
    # bag plus its shadow on a clear background
    sh_a = np.clip(shadow, 0, 0.75)[..., None] * (1 - alpha)
    out_a = alpha + sh_a
    full = np.concatenate([rgb * alpha / np.maximum(out_a, 1e-6), out_a], axis=2)


def write(path, pixels):
    spec = oiio.ImageSpec(pixels.shape[1], pixels.shape[0], pixels.shape[2], "uint8")
    image = oiio.ImageOutput.create(path)
    image.open(path, spec)
    image.write_image((pixels * 255 + 0.5).astype(np.uint8))
    image.close()
    print("wrote", path)


write(out, full)
if "--cutout" in opts:
    write(opts["--cutout"], np.concatenate([rgb, alpha], axis=2))
