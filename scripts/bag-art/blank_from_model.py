"""Blank bag from the downloaded Coffee_Bag.glb box pouch.

blender -b --factory-startup --disable-autoexec --python blank_from_model.py -- --out DIR --model FILE [--object NAME] [--aspect 0.62]
    [--yaw 20] [--pitch 6] [--normal 1.0] [--normal_tex PNG] [--flip]

Keeps the model's geometry and normal map, drops its color art, paints it pale warm gray, and adds a front-on
"Art" UV so flat artwork can be printed through print.py. Same outputs as the other model scripts.
"""
import argparse, math, os, sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument("--out", required=True)
ap.add_argument("--model", required=True)
ap.add_argument("--object", default="")
ap.add_argument("--normal_tex", default="")
ap.add_argument("--flip", action="store_true")
ap.add_argument("--swap", action="store_true")
ap.add_argument("--yaw", type=float, default=15)
ap.add_argument("--pitch", type=float, default=6)
ap.add_argument("--aspect", type=float, default=0.62)
ap.add_argument("--samples", type=int, default=192)
ap.add_argument("--scale", type=int, default=100)
ap.add_argument("--only", default="beauty,shade,gloss,uv,shadow")
ap.add_argument("--normal", type=float, default=1.0)
ap.add_argument("--grain", type=float, default=0.03)
ap.add_argument("--sheen", type=float, default=0.1)
ap.add_argument("--exposure", type=float, default=0.84)
ap.add_argument("--subdiv", type=int, default=0)
ap.add_argument("--finish", default="matte", choices=["matte", "satin", "gloss"])
ap.add_argument("--taper", type=float, default=0.02)
ap.add_argument("--crinkle", type=float, default=1.5)
ap.add_argument("--ribs", type=float, default=0.3)
ap.add_argument("--seal", type=float, default=1.905)
ap.add_argument("--film_tex", default="")
ap.add_argument("--seed", type=int, default=0)
ap.add_argument("--flatten", type=float, default=0.18)
ap.add_argument("--film", type=float, default=0.11)
ap.add_argument("--film_tile", type=float, default=3.0)
FINISH = None
args = ap.parse_args(argv)
# roughness, specular, clear coat weight, coat roughness, sheen
FINISH = {"matte": (0.5, 0.35, 0.0, 0.3, 0.1), "satin": (0.32, 0.5, 0.0, 0.3, 0.05), "gloss": (0.16, 0.5, 0.7, 0.04, 0.0)}[args.finish]
os.makedirs(args.out, exist_ok=True)
VR = np.random.default_rng(1000 + args.seed)
if args.seed:
    args.yaw += VR.uniform(-3, 3)
    args.pitch += VR.uniform(-1.2, 1.2)
    args.aspect *= VR.uniform(0.97, 1.03)
    args.taper = VR.uniform(0.0, 0.04)
    args.flatten = VR.uniform(0.1, 0.26)
    print("VARY yaw %.1f pitch %.1f aspect %.3f taper %.3f flatten %.2f" % (args.yaw, args.pitch, args.aspect, args.taper, args.flatten))

ext = os.path.splitext(args.model)[1].lower()
if ext == ".blend":
    bpy.ops.wm.open_mainfile(filepath=args.model, load_ui=False, use_scripts=False)
    print("MODE", bpy.context.mode)
    if bpy.context.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
else:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    {".obj": bpy.ops.wm.obj_import, ".fbx": bpy.ops.import_scene.fbx, ".glb": bpy.ops.import_scene.gltf}[ext](filepath=args.model)
scene = bpy.context.scene
cands = [o for o in scene.objects if o.type == "MESH" and args.object.lower() in o.name.lower()]
bag = max(cands, key=lambda o: len(o.data.vertices))
for o in list(scene.objects):
    if o is not bag:
        bpy.data.objects.remove(o)
evm = bpy.data.meshes.new_from_object(bag.evaluated_get(bpy.context.evaluated_depsgraph_get()))
bag.modifiers.clear()
bag.shape_key_clear() if bag.data.shape_keys else None
bag.data = evm
normal_img = None
for m in bag.data.materials:
    if m and m.node_tree:
        for nd in m.node_tree.nodes:
            if nd.type == "TEX_IMAGE" and nd.image and "normal" in nd.image.name.lower() and nd.image.size[0] > 0:
                normal_img = nd.image
if args.normal_tex:
    normal_img = bpy.data.images.load(args.normal_tex)
UVSRC = bag.data.uv_layers[0].name if bag.data.uv_layers else None
if not UVSRC:
    normal_img = None
print("MODEL", bag.name, len(bag.data.vertices), "normal", normal_img.name if normal_img else None, "uv", UVSRC)

# Bake the object transform into the mesh, then turn it so the front faces +Z with y up, height 2.
me = bag.data
n = len(me.vertices)
co = np.empty(n * 3)
me.vertices.foreach_get("co", co)
co = co.reshape(-1, 3)
M = np.array(bag.matrix_world)
co = co @ M[:3, :3].T + M[:3, 3]
# Line the bag up by its widest horizontal direction (some files have it turned on the floor).
xy = co[:, :2] - co[:, :2].mean(0)
w_, v_ = np.linalg.eigh(np.cov(xy.T))
major = v_[:, np.argmax(w_)]
ang = math.atan2(major[1], major[0])
c_, s_ = math.cos(-ang), math.sin(-ang)
co = np.stack([c_ * co[:, 0] - s_ * co[:, 1], s_ * co[:, 0] + c_ * co[:, 1], co[:, 2]], 1)
print("ALIGN turned %.1f deg" % math.degrees(-ang))
if args.swap:
    co = np.stack([co[:, 1], -co[:, 0], co[:, 2]], 1)
co = np.stack([co[:, 0], co[:, 2], -co[:, 1]], 1)  # front at -Y, up +Z  ->  front +Z, up +Y
if args.flip:
    co[:, 0] *= -1
    co[:, 2] *= -1
lo, hi = co.min(0), co.max(0)
s = 2.0 / (hi[1] - lo[1])
co = (co - [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2]) * s
co[:, 0] *= args.aspect / ((co[:, 0].max() - co[:, 0].min()) / (co[:, 1].max() - co[:, 1].min()))
if args.seed:
    # how this bag settled: a slight lean, a little sag below the seal, and a few soft dents
    co[:, 0] += VR.uniform(-0.015, 0.015) * (co[:, 1] / 2.0)
    sag_ = np.exp(-((co[:, 1] - 1.55) / 0.18) ** 2)
    co[:, 2] *= 1 - VR.uniform(0.0, 0.06) * sag_
    for _ in range(3):
        cx_, cy_, r_ = VR.uniform(-0.25, 0.25), VR.uniform(0.3, 1.5), VR.uniform(0.15, 0.3)
        d_ = np.exp(-((co[:, 0] - cx_) ** 2 + (co[:, 1] - cy_) ** 2) / (2 * r_ ** 2))
        co[:, 2] -= np.sign(co[:, 2]) * VR.uniform(0.005, 0.014) * d_
    # top seal flap: bent forward or back, one side a touch higher, a soft wave, maybe a dog-eared corner
    xn_ = co[:, 0] / np.abs(co[:, 0]).max()
    tt_ = np.clip((co[:, 1] - 1.84) / 0.16, 0, 1) ** 2
    co[:, 2] += VR.uniform(-0.05, 0.08) * tt_
    co[:, 1] += VR.uniform(-0.025, 0.025) * xn_ * tt_
    co[:, 2] += VR.uniform(0.0, 0.014) * np.sin(xn_ * VR.uniform(4, 9) + VR.uniform(0, 6.28)) * tt_
    if VR.random() < 0.6:
        side_ = VR.choice([-1, 1])
        ear_ = np.clip((xn_ * side_ - 0.6) / 0.4, 0, 1) ** 2 * np.clip((co[:, 1] - 1.9) / 0.1, 0, 1)
        co[:, 2] += VR.uniform(0.03, 0.07) * ear_
    # bottom lip: flares out or tucks in a little, with a gentle wave along its edge
    bb_ = np.clip((0.08 - co[:, 1]) / 0.08, 0, 1) ** 1.5
    flare_ = 1 + VR.uniform(-0.015, 0.035) * bb_
    co[:, 0] *= flare_
    co[:, 2] *= flare_
    co[:, 2] += np.sign(co[:, 2]) * VR.uniform(0.0, 0.012) * np.sin(xn_ * VR.uniform(5, 11) + VR.uniform(0, 6.28)) * bb_
# Calm the pillowy lower bulge: pull depth in over the lower body, and narrow the base a touch.
yl_ = co[:, 1] / 2.0
bulge_ = np.clip(np.sin(np.clip(yl_ / 0.75, 0, 1) * math.pi), 0, 1)
zmid_ = (co[:, 2].max() + co[:, 2].min()) / 2
co[:, 2] = zmid_ + (co[:, 2] - zmid_) * (1 - args.flatten * bulge_)
t_ = np.clip((co[:, 1] - 1.1) / 0.9, 0, 1)  # gentle narrowing over the top 45%
co[:, 0] *= 1 - args.taper * t_ ** 1.5
me.vertices.foreach_set("co", co.ravel())
bag.matrix_world = Matrix.Identity(4)
me.update()
H = 2.0
lo, hi = co.min(0), co.max(0)
print("SIZE", (hi - lo).round(3))

# Art UV: the artwork spans the front panel only; side panels take the artwork's edge column.
# Classified per face so no triangle blends front and side coordinates across the fold.
me.update()
npoly = len(me.polygons)
pn = np.empty(npoly * 3); me.polygons.foreach_get("normal", pn); pn = pn.reshape(-1, 3)
pc = np.empty(npoly * 3); me.polygons.foreach_get("center", pc); pc = pc.reshape(-1, 3)
ptot = np.empty(npoly, dtype=np.int64); me.polygons.foreach_get("loop_total", ptot)
# The tucked gusset's rear leaf also faces forward: keep only faces near the front surface at their height.
facing = pn[:, 2] > 0.5
bins = np.clip((pc[:, 1] / H * 60).astype(int), 0, 59)
zmax_b = np.full(60, -np.inf); zmin_b = np.full(60, np.inf)
np.maximum.at(zmax_b, bins[facing], pc[facing, 2])
np.minimum.at(zmin_b, bins, pc[:, 2])
depth_b = np.maximum(zmax_b - zmin_b, 1e-6)
front_p = facing & (pc[:, 2] > zmax_b[bins] - 0.3 * depth_b[bins])
WMAX = np.percentile(np.abs(pc[front_p, 0]), 99.5)
NB = 48
fb = np.clip((pc[front_p, 1] / H * NB).astype(int), 0, NB - 1)
wb = np.zeros(NB)
for b_ in range(NB):
    xs_ = np.abs(pc[front_p, 0][fb == b_])
    wb[b_] = np.percentile(xs_, 98) if len(xs_) > 8 else np.nan
ok_ = ~np.isnan(wb)
wb = np.interp(np.arange(NB), np.nonzero(ok_)[0], wb[ok_])
wb = np.convolve(np.pad(wb, 3, mode="edge"), np.ones(7) / 7, mode="valid")
uv = me.uv_layers.new(name="Art")
li = np.empty(len(me.loops), dtype=np.int64)
me.loops.foreach_get("vertex_index", li)
lp = np.repeat(np.arange(npoly), ptot)  # polygon of each corner (loops are stored in polygon order)
lco = co[li]
wl = np.interp(lco[:, 1] / H * NB - 0.5, np.arange(NB), wb)
uvv = np.stack([np.clip(0.5 + lco[:, 0] / (2 * wl), 0, 1), np.clip(lco[:, 1] / H, 0, 1)], 1)
side_l = ~front_p[lp]
uvv[side_l, 0] = np.where(pc[lp[side_l], 0] < 0, 0.0, 1.0)
print("ART front faces", int(front_p.sum()), "side faces", int((~front_p).sum()), "front half width %.3f" % WMAX)
uv = me.uv_layers["Art"]
if len(uv.data) != len(me.loops):  # some meshes hand back an empty layer; write the corner attribute directly
    me.attributes.remove(me.attributes["Art"])
    attr = me.attributes.new("Art", "FLOAT2", "CORNER")
    attr.data.foreach_set("vector", uvv.ravel())
else:
    uv.data.foreach_set("uv", uvv.ravel())
sattr = me.attributes.new("Side", "FLOAT", "CORNER")
sattr.data.foreach_set("value", side_l.astype(float))
me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
bag.rotation_mode = "XYZ"
bag.rotation_euler = (0, math.radians(args.yaw), 0)
if args.subdiv:
    sub = bag.modifiers.new("Smooth", "SUBSURF")
    sub.levels = sub.render_levels = args.subdiv


def paper(name, base, spec, sheen, rough=None):
    rough = FINISH[0] if rough is None else rough
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*base, 1)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Specular IOR Level"].default_value = spec
    bsdf.inputs["Sheen Weight"].default_value = sheen
    bsdf.inputs["Sheen Roughness"].default_value = 0.4
    if spec > 0:
        bsdf.inputs["Coat Weight"].default_value = FINISH[2]
        bsdf.inputs["Coat Roughness"].default_value = FINISH[3]
    nm = None
    if normal_img:
        uvn = nt.nodes.new("ShaderNodeUVMap")
        uvn.uv_map = UVSRC
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = normal_img
        tex.image.colorspace_settings.name = "Non-Color"
        nt.links.new(uvn.outputs["UV"], tex.inputs["Vector"])
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nm.uv_map = UVSRC
        nm.inputs["Strength"].default_value = args.normal
        nt.links.new(tex.outputs["Color"], nm.inputs["Color"])
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["Object"], sep.inputs["Vector"])
    # fine paper grain
    grain = nt.nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 1800
    grain.inputs["Detail"].default_value = 4
    nt.links.new(tc.outputs["Object"], grain.inputs["Vector"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = args.grain
    bump.inputs["Distance"].default_value = 0.0005
    nt.links.new(grain.outputs["Fac"], bump.inputs["Height"])
    # film creases: ridged noise gives thin, sharp folds with flat film between them
    crk = nt.nodes.new("ShaderNodeTexNoise")
    crk.noise_type = "RIDGED_MULTIFRACTAL"
    crk.inputs["Scale"].default_value = 3.2
    crk.inputs["Detail"].default_value = 3
    crk.inputs["Roughness"].default_value = 0.5
    crk.inputs["Lacunarity"].default_value = 2.3
    crk.inputs["Distortion"].default_value = 0.25
    stretch = nt.nodes.new("ShaderNodeVectorMath")
    stretch.operation = "MULTIPLY"
    stretch.inputs[1].default_value = (2.4, 0.55, 2.4)  # creases run mostly up and down
    nt.links.new(tc.outputs["Object"], stretch.inputs[0])
    nt.links.new(stretch.outputs["Vector"], crk.inputs["Vector"])
    sharp = nt.nodes.new("ShaderNodeMath"); sharp.operation = "POWER"; sharp.inputs[1].default_value = 3.0
    nt.links.new(crk.outputs["Fac"], sharp.inputs[0])
    ax = nt.nodes.new("ShaderNodeMath"); ax.operation = "ABSOLUTE"
    nt.links.new(sep.outputs["X"], ax.inputs[0])
    edge = nt.nodes.new("ShaderNodeMapRange")
    edge.inputs["From Min"].default_value = 0.15
    edge.inputs["From Max"].default_value = 0.5
    edge.inputs["To Min"].default_value = 0.35
    edge.inputs["To Max"].default_value = 1.0
    nt.links.new(ax.outputs[0], edge.inputs["Value"])
    low = nt.nodes.new("ShaderNodeMapRange")
    low.inputs["From Min"].default_value = 0.5
    low.inputs["From Max"].default_value = 0.0
    low.inputs["To Min"].default_value = 0.0
    low.inputs["To Max"].default_value = 0.6
    nt.links.new(sep.outputs["Y"], low.inputs["Value"])
    msk = nt.nodes.new("ShaderNodeMath"); msk.operation = "ADD"; msk.use_clamp = True
    nt.links.new(edge.outputs[0], msk.inputs[0]); nt.links.new(low.outputs[0], msk.inputs[1])
    crease = nt.nodes.new("ShaderNodeMath"); crease.operation = "MULTIPLY"
    nt.links.new(sharp.outputs[0], crease.inputs[0]); nt.links.new(msk.outputs[0], crease.inputs[1])
    bump2 = nt.nodes.new("ShaderNodeBump")
    bump2.inputs["Strength"].default_value = args.crinkle
    bump2.inputs["Distance"].default_value = 0.01
    nt.links.new(crease.outputs[0], bump2.inputs["Height"])
    # horizontal ribs on the heat seal above the zipper
    ax_seal = nt.nodes.new("ShaderNodeMath"); ax_seal.operation = "ABSOLUTE"
    nt.links.new(sep.outputs["X"], ax_seal.inputs[0])
    mul = nt.nodes.new("ShaderNodeMath"); mul.operation = "MULTIPLY"; mul.inputs[1].default_value = 760
    wob = nt.nodes.new("ShaderNodeTexNoise"); wob.inputs["Scale"].default_value = 6
    nt.links.new(tc.outputs["Object"], wob.inputs["Vector"])
    wobm = nt.nodes.new("ShaderNodeMath"); wobm.operation = "MULTIPLY_ADD"
    wobm.inputs[1].default_value = 0.006; wobm.inputs[2].default_value = 0.0
    nt.links.new(wob.outputs["Fac"], wobm.inputs[0])
    yw = nt.nodes.new("ShaderNodeMath"); yw.operation = "ADD"
    nt.links.new(sep.outputs["Y"], yw.inputs[0]); nt.links.new(wobm.outputs[0], yw.inputs[1])
    nt.links.new(yw.outputs[0], mul.inputs[0])
    sine = nt.nodes.new("ShaderNodeMath"); sine.operation = "SINE"
    nt.links.new(mul.outputs[0], sine.inputs[0])
    band = nt.nodes.new("ShaderNodeMapRange"); band.interpolation_type = "SMOOTHSTEP"
    band.inputs["From Min"].default_value = SEAL_LO
    band.inputs["From Max"].default_value = SEAL_LO + 0.015
    nt.links.new(sep.outputs["Y"], band.inputs["Value"])
    base = nt.nodes.new("ShaderNodeMapRange"); base.interpolation_type = "SMOOTHSTEP"
    base.inputs["From Min"].default_value = 0.05
    base.inputs["From Max"].default_value = 0.035
    base.inputs["To Max"].default_value = 0.6
    nt.links.new(sep.outputs["Y"], base.inputs["Value"])
    bands = nt.nodes.new("ShaderNodeMath"); bands.operation = "ADD"; bands.use_clamp = True
    nt.links.new(band.outputs[0], bands.inputs[0]); nt.links.new(base.outputs[0], bands.inputs[1])
    corner = nt.nodes.new("ShaderNodeMapRange"); corner.interpolation_type = "SMOOTHSTEP"
    corner.inputs["From Min"].default_value = 0.44
    corner.inputs["From Max"].default_value = 0.5
    corner.inputs["To Min"].default_value = 1.0
    corner.inputs["To Max"].default_value = 0.2
    nt.links.new(ax_seal.outputs[0], corner.inputs["Value"])
    bm = nt.nodes.new("ShaderNodeMath"); bm.operation = "MULTIPLY"
    nt.links.new(bands.outputs[0], bm.inputs[0]); nt.links.new(corner.outputs[0], bm.inputs[1])
    rib = nt.nodes.new("ShaderNodeMath"); rib.operation = "MULTIPLY"
    nt.links.new(sine.outputs[0], rib.inputs[0]); nt.links.new(bm.outputs[0], rib.inputs[1])
    bump3 = nt.nodes.new("ShaderNodeBump")
    bump3.inputs["Strength"].default_value = args.ribs
    bump3.inputs["Distance"].default_value = 0.0008
    nt.links.new(rib.outputs[0], bump3.inputs["Height"])
    if FILM_IMG and UVSRC:
        # fine film crinkles from a tiled normal map on the model's own UVs
        fuv = nt.nodes.new("ShaderNodeUVMap"); fuv.uv_map = UVSRC
        fmap = nt.nodes.new("ShaderNodeMapping")
        fmap.inputs["Scale"].default_value = (args.film_tile, args.film_tile, 1)
        rng_ = np.random.default_rng(args.seed)
        fmap.inputs["Location"].default_value = (float(rng_.random()), float(rng_.random()), 0)
        fmap.inputs["Rotation"].default_value = (0, 0, math.radians(float(rng_.choice([0, 90, 180, 270]))))
        nt.links.new(fuv.outputs["UV"], fmap.inputs["Vector"])
        ftex = nt.nodes.new("ShaderNodeTexImage"); ftex.image = FILM_IMG
        nt.links.new(fmap.outputs["Vector"], ftex.inputs["Vector"])
        fnm = nt.nodes.new("ShaderNodeNormalMap"); fnm.uv_map = UVSRC
        fnm.inputs["Strength"].default_value = args.film
        nt.links.new(ftex.outputs["Color"], fnm.inputs["Color"])
        nt.links.new(fnm.outputs["Normal"], bump2.inputs["Normal"])
    elif nm:
        nt.links.new(nm.outputs["Normal"], bump2.inputs["Normal"])
    nt.links.new(bump2.outputs["Normal"], bump.inputs["Normal"])
    nt.links.new(bump.outputs["Normal"], bump3.inputs["Normal"])
    nt.links.new(bump3.outputs["Normal"], bsdf.inputs["Normal"])
    return m


def uv_mat():
    m = bpy.data.materials.new("UV")
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.remove(nt.nodes["Principled BSDF"])
    uvn = nt.nodes.new("ShaderNodeUVMap")
    uvn.uv_map = "Art"
    sep_ = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(uvn.outputs["UV"], sep_.inputs["Vector"])
    sa = nt.nodes.new("ShaderNodeAttribute"); sa.attribute_name = "Side"
    comb = nt.nodes.new("ShaderNodeCombineXYZ")
    nt.links.new(sep_.outputs["X"], comb.inputs["X"]); nt.links.new(sep_.outputs["Y"], comb.inputs["Y"])
    nt.links.new(sa.outputs["Fac"], comb.inputs["Z"])
    em = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(comb.outputs["Vector"], em.inputs["Color"])
    nt.links.new(em.outputs["Emission"], nt.nodes["Material Output"].inputs["Surface"])
    return m


GRAY = (0.50, 0.47, 0.43)
FILM_IMG = None
if args.film_tex:
    FILM_IMG = bpy.data.images.load(args.film_tex)
    FILM_IMG.colorspace_settings.name = "Non-Color"
SEAL_LO = args.seal  # height (of 2) where the ribbed heat seal starts, above the zipper
MATS = {
    "beauty": paper("Film", GRAY, FINISH[1], FINISH[4]),
    "shade": paper("Shade", (1, 1, 1), 0.0, 0.0),
    "gloss": paper("Gloss", (0, 0, 0), FINISH[1], FINISH[4]),
    "uv": uv_mat(),
    "shadow": paper("ShadowBag", GRAY, 0.0, 0.0),
}

# Floor that only catches the bag's shadow, rendered in its own pass.
bpy.ops.mesh.primitive_plane_add(size=30, location=(0, float(co[:, 1].min()) - 0.002, 0), rotation=(math.radians(90), 0, 0))
floor = bpy.context.active_object
floor.is_shadow_catcher = True
floor.hide_render = True


def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam"))
cam.data.lens = 135
cam.location = (0, H * 0.5 + 9.6 * math.tan(math.radians(args.pitch)), 9.6)
cam.rotation_euler = (-math.radians(args.pitch), 0, 0)  # look down at the bag's middle, no roll
scene.collection.objects.link(cam)
scene.camera = cam
center = (0, H * 0.48, 0)


def area(name, loc, size, energy, size_y=None):
    li_ = bpy.data.lights.new(name, "AREA")
    li_.size, li_.energy = size, energy
    if size_y:
        li_.shape, li_.size_y = "RECTANGLE", size_y
    li_.spread = math.radians(70)
    ob = bpy.data.objects.new(name, li_)
    ob.location = loc
    aim(ob, center)
    scene.collection.objects.link(ob)


area("Key", (-2.6, H + 4.2, 4.2), 1.6, 1000, 4.5)
area("Fill", (6, H * 0.35, 5), 1.4, 45, 4)
bounce = bpy.data.lights.new("Bounce", "AREA")
bounce.shape, bounce.size, bounce.size_y, bounce.energy = "RECTANGLE", 6, 3, 60
bob = bpy.data.objects.new("Bounce", bounce)
bob.location = (0, -0.6, 3.5)
aim(bob, (0, 0.15, 0))
scene.collection.objects.link(bob)
world = bpy.data.worlds.new("World")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.8, 0.8, 0.8, 1)
world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.06
scene.world = world

r = scene.render
r.engine = "CYCLES"
r.resolution_x, r.resolution_y, r.resolution_percentage = 1024, 1536, args.scale
r.film_transparent = True
scene.view_settings.view_transform = "Standard"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "METAL"
prefs.get_devices()
for dev in prefs.devices:
    dev.use = True
scene.cycles.device = "GPU"


def render(kind):
    floor.hide_render = kind != "shadow"
    bag.data.materials.clear()
    bag.data.materials.append(MATS[kind])
    scene.cycles.samples = 16 if kind == "uv" else args.samples
    scene.cycles.use_denoising = kind != "uv"
    scene.cycles.pixel_filter_type = "BOX" if kind == "uv" else "BLACKMAN_HARRIS"
    ims = r.image_settings
    if kind == "beauty":
        ims.file_format, ims.color_mode, ims.color_depth = "PNG", "RGBA", "16"
        r.filepath = os.path.join(args.out, "beauty.png")
    else:
        ims.file_format, ims.color_mode, ims.color_depth = "OPEN_EXR", "RGBA", "32"
        r.filepath = os.path.join(args.out, f"{kind}.exr")
    bpy.ops.render.render(write_still=True)


def calibrate(target):
    pct = r.resolution_percentage
    r.resolution_percentage = 25
    path = os.path.join(args.out, "_cal.exr")
    bag.data.materials.clear()
    bag.data.materials.append(MATS["shade"])
    scene.cycles.samples, scene.cycles.use_denoising = 16, False
    ims = r.image_settings
    ims.file_format, ims.color_mode, ims.color_depth = "OPEN_EXR", "RGBA", "32"
    r.filepath = path
    bpy.ops.render.render(write_still=True)
    import OpenImageIO as oiio
    img = oiio.ImageInput.open(path)
    p = np.asarray(img.read_image(format="float"))
    img.close()
    os.remove(path)
    a = p[..., 3] > 0.99
    med = float(np.median(p[..., :3][a].mean(1)))
    k = target / med
    for ob in scene.objects:
        if ob.type == "LIGHT":
            ob.data.energy *= k
    world.node_tree.nodes["Background"].inputs["Strength"].default_value *= k
    r.resolution_percentage = pct
    print("CAL median %.3f scale %.3f" % (med, k))


calibrate(args.exposure)
for kind in args.only.split(","):
    render(kind)
print("DONE", args.out)
