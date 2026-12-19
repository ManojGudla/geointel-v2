#!/usr/bin/env python3
"""
Builds the Cricket Arena players' bodies: public/play/cricket/humans-v1.bin.

Source: MakeHuman's hm08 base mesh, its default skeleton and weights, and its
macro targets (body shape by build and ancestry), all explicitly released as
CC0 by Data Collection AB, Joel Palmius and Jonas Hauquier (September 2020 and
2021; see the headers of base.obj, default.mhskel and default_weights.mhw).
https://github.com/makehumancommunity/makehuman

    git clone --depth 1 --filter=blob:none --sparse https://github.com/makehumancommunity/makehuman.git mh
    (cd mh && git sparse-checkout set makehuman/data/3dobjs makehuman/data/rigs makehuman/data/targets/macrodetails)
    pip install numpy scipy fast-simplification
    python3 scripts/cricket-humans/build_humans.py --mh mh/makehuman/data

What it makes, for src/features/play/games/cricket/three/humans3d.ts:
  - The body (13,380 vertices, 26,756 triangles) and its eyes, in metres,
    standing on y = 0 and facing +z, with MakeHuman's own skin weights
    merged onto the 19 bones the game's poses drive (hips, spine, chest,
    neck, head, and each side's clavicle, upper arm, forearm, hand, thigh,
    shin and foot).
  - A lighter version (about 6,000 triangles) for players far from the
    camera and for low graphics.
  - Shape differences ("morphs") for build and ancestry, and where each
    joint moves with each, so every player can be a different person.
  - A region for each vertex (skin, hair, shirt, sleeve, forearm, hand,
    trousers, shoe, eye, iris, lips, brow), how far down the arm it is (so a
    shirt can have short or long sleeves) and where it falls on the shirt's
    print (the name and number on the back).

The file: "MNH1", a uint32 length, that much JSON describing the arrays
(little-endian, each 4-byte aligned), then the arrays.
"""

import argparse
import json
import math
import struct
from pathlib import Path

import fast_simplification
import numpy as np
from scipy.spatial import cKDTree

GAME_BONES = [
    "hips", "spine", "chest", "neck", "head",
    "lClavicle", "lUpperArm", "lForearm", "lHand",
    "rClavicle", "rUpperArm", "rForearm", "rHand",
    "lThigh", "lShin", "lFoot",
    "rThigh", "rShin", "rFoot",
]
BONE_INDEX = {b: i for i, b in enumerate(GAME_BONES)}

REGIONS = ["skin", "hair", "shirt", "sleeve", "forearm", "hand", "trousers", "shoe", "eye", "iris", "lips", "brow"]
R = {r: i for i, r in enumerate(REGIONS)}

# The body shapes a player can be blended from, as MakeHuman macro targets for a young man.
MORPHS = {
    "african": "macrodetails/african-male-young.target",
    "asian": "macrodetails/asian-male-young.target",
    "caucasian": "macrodetails/caucasian-male-young.target",
    "muscular": "macrodetails/universal-male-young-maxmuscle-averageweight.target",
    "heavy": "macrodetails/universal-male-young-averagemuscle-maxweight.target",
    "slim": "macrodetails/universal-male-young-averagemuscle-minweight.target",
    "tall": "macrodetails/height/male-young-averagemuscle-averageweight-maxheight.target",
    "short": "macrodetails/height/male-young-averagemuscle-averageweight-minheight.target",
}
# Everyone starts from an even mix of the three ancestries, as MakeHuman's default person does.
BASE_RACE = {"african": 1 / 3, "asian": 1 / 3, "caucasian": 1 / 3}

POSITION_STEP = 1 / 16000  # metres per unit of the int16 positions and deltas
TARGET_HIP_HEIGHT = 0.99  # body3d.ts HIP_HEIGHT: the game's people stand with hips this high


def game_bone(name: str) -> str:
    side = name[-2:] if name.endswith((".L", ".R")) else ""
    s = {"": "", ".L": "l", ".R": "r"}[side]
    base = name[:-2] if side else name
    if base in ("root", "spine05") or base.startswith("pelvis"):
        return "hips"
    if base in ("spine04", "spine03"):
        return "spine"
    if base in ("spine02", "spine01") or base.startswith("breast"):
        return "chest"
    if base.startswith("neck"):
        return "neck"
    if base in ("clavicle", "shoulder01"):
        return s + "Clavicle"
    if base.startswith("upperarm"):
        return s + "UpperArm"
    if base.startswith("lowerarm"):
        return s + "Forearm"
    if base == "wrist" or base.startswith(("finger", "metacarpal", "thumb")):
        return s + "Hand"
    if base.startswith("upperleg"):
        return s + "Thigh"
    if base.startswith("lowerleg"):
        return s + "Shin"
    if base == "foot" or base.startswith("toe"):
        return s + "Foot"
    return "head"  # the head and every face bone: jaw, eyes, tongue, the face's muscles


def load_obj(path: Path):
    verts, faces = [], []
    group = None
    for line in path.open():
        if line.startswith("v "):
            verts.append([float(x) for x in line.split()[1:4]])
        elif line.startswith("g "):
            group = line.split()[1]
        elif line.startswith("f "):
            faces.append((group, [int(t.split("/")[0]) - 1 for t in line.split()[1:]]))
    return np.array(verts, dtype=np.float64), faces


def load_target(path: Path, n: int) -> np.ndarray:
    delta = np.zeros((n, 3))
    for line in path.open():
        if not line.strip() or line.startswith("#"):
            continue
        parts = line.split()
        delta[int(parts[0])] = [float(parts[1]), float(parts[2]), float(parts[3])]
    return delta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mh", required=True, help="the makehuman/data folder of a MakeHuman checkout")
    ap.add_argument("--out", default=str(Path(__file__).resolve().parents[2] / "public/play/cricket/humans-v1.bin"))
    ap.add_argument("--lod1-triangles", type=int, default=6000)
    args = ap.parse_args()
    mh = Path(args.mh)

    verts, faces = load_obj(mh / "3dobjs/base.obj")
    n_all = len(verts)
    skel = json.loads((mh / "rigs/default.mhskel").read_text())
    weights_mh = json.loads((mh / "rigs/default_weights.mhw").read_text())["weights"]
    # Every input must say it is CC0: the mesh in its header, the rig and weights in their own fields.
    assert "CC0" in (mh / "3dobjs/base.obj").read_text()[:2000], "base.obj is not marked CC0"
    assert skel.get("license") == "CC0", "default.mhskel is not marked CC0"
    assert json.loads((mh / "rigs/default_weights.mhw").read_text()).get("license") == "CC0", "default_weights.mhw is not marked CC0"

    morph_deltas = {k: load_target(mh / "targets" / rel, n_all) for k, rel in MORPHS.items()}
    for rel in MORPHS.values():
        assert "CC0" in (mh / "targets" / rel).read_text()[:600], rel

    # The base person: MakeHuman's young man (hm08 is that shape) with the even ancestry mix.
    base = verts + sum(w * morph_deltas[k] for k, w in BASE_RACE.items())

    def joint(name: str, pos: np.ndarray) -> np.ndarray:
        return pos[skel["joints"][name]].mean(axis=0)

    def joints_of(pos: np.ndarray) -> dict:
        j = {}
        for s, side in (("l", "L"), ("r", "R")):
            j[s + "Hip"] = joint(f"upperleg01.{side}____head", pos)
            j[s + "Knee"] = joint(f"lowerleg01.{side}____head", pos)
            j[s + "Ankle"] = joint(f"foot.{side}____head", pos)
            j[s + "Toe"] = joint(f"foot.{side}____tail", pos)
            j[s + "Shoulder"] = joint(f"upperarm01.{side}____head", pos)
            j[s + "Elbow"] = joint(f"lowerarm01.{side}____head", pos)
            wrist = joint(f"wrist.{side}____head", pos)
            knuckle = joint(f"finger3-1.{side}____head", pos)
            j[s + "Wrist"] = wrist
            j[s + "Hand"] = wrist + 0.5 * (knuckle - wrist)  # the middle of the palm, where a hand grips
            j[s + "ClavicleHead"] = joint(f"clavicle.{side}____head", pos)
        j["pelvis"] = (j["lHip"] + j["rHip"]) / 2
        j["chest"] = (j["lShoulder"] + j["rShoulder"]) / 2
        j["neckTop"] = joint("head____head", pos)
        j["head"] = (joint("head____head", pos) + joint("head____tail", pos)) / 2
        j["spineHead"] = joint("spine04____head", pos)
        j["chestHead"] = joint("spine02____head", pos)
        j["neckHead"] = joint("neck01____head", pos)
        return j

    # Metres, standing on the ground, hips as high as the game's people's.
    j0 = joints_of(base)
    feet_y = base[: 13380, 1].min()
    scale = TARGET_HIP_HEIGHT / (j0["pelvis"][1] - feet_y)
    to_m = lambda p: (p - np.array([0, feet_y, 0])) * scale  # noqa: E731
    base_m = to_m(base)
    deltas_m = {k: d * scale for k, d in morph_deltas.items()}
    joints_m = {k: to_m(v) for k, v in j0.items()}

    # Which faces: the body, and the two eyes.
    keep_groups = {"body", "helper-l-eye", "helper-r-eye"}
    kept = [(g, f) for g, f in faces if g in keep_groups]
    used = sorted({v for _, f in kept for v in f})
    remap = {v: i for i, v in enumerate(used)}
    is_eye = np.zeros(len(used), dtype=bool)
    tris = []
    for g, f in kept:
        idx = [remap[v] for v in f]
        if g != "body":
            for v in idx:
                is_eye[v] = True
        # Quads to two triangles, wound as MakeHuman winds them.
        tris.append([idx[0], idx[1], idx[2]])
        if len(idx) == 4:
            tris.append([idx[0], idx[2], idx[3]])
    tris = np.array(tris, dtype=np.int64)
    used = np.array(used)
    pos = base_m[used]
    n = len(used)

    # Skin weights, merged onto the game's bones, the four strongest kept.
    w = np.zeros((n, len(GAME_BONES)))
    for bone, pairs in weights_mh.items():
        gb = BONE_INDEX[game_bone(bone)]
        for vi, wt in pairs:
            if vi in remap:
                w[remap[vi], gb] += wt
    # A few eye vertices carry no weight in MakeHuman: they follow the head.
    w[w.sum(1) == 0, BONE_INDEX["head"]] = 1
    order = np.argsort(-w, axis=1)[:, :4]
    top = np.take_along_axis(w, order, axis=1)
    top = top / top.sum(1, keepdims=True)
    q = np.floor(top * 255 + 0.5).astype(np.int64)
    q[:, 0] += 255 - q.sum(1)  # exactly 255 each, the remainder on the strongest
    skin_index = order.astype(np.uint8)
    skin_weight = np.clip(q, 0, 255).astype(np.uint8)
    dominant = order[:, 0]
    D = lambda name: dominant == BONE_INDEX[name]  # noqa: E731

    J = joints_m
    region = np.full(n, R["skin"], dtype=np.uint8)
    limb_t = np.zeros(n)
    jersey_uv = np.zeros((n, 2))

    # A cricket shirt hangs untucked to the hips: its hem level with the hip joints.
    waist_y = J["pelvis"][1] - 0.005
    shoulder_y = J["chest"][1]
    y = pos[:, 1]

    torso = D("hips") | D("spine") | D("chest") | D("lClavicle") | D("rClavicle")
    region[torso] = np.where(y[torso] > waist_y, R["shirt"], R["trousers"])
    # The shirt's collar comes up round the bottom of the neck.
    neck = D("neck")
    neck_base, neck_top = J["neckHead"][1], J["neckTop"][1]
    region[neck & (y < neck_base + 0.3 * (neck_top - neck_base))] = R["shirt"]
    for s in ("l", "r"):
        sh, el, wr = J[s + "Shoulder"], J[s + "Elbow"], J[s + "Wrist"]
        up = D(s + "UpperArm")
        fa = D(s + "Forearm")
        hd = D(s + "Hand")
        region[up] = R["sleeve"]
        region[fa] = R["forearm"]
        region[hd] = R["hand"]

        def along(a, b, sel):
            ab = b - a
            return np.clip(((pos[sel] - a) @ ab) / (ab @ ab), 0, 1)

        limb_t[up] = along(sh, el, up)
        limb_t[fa] = 1 + along(el, wr, fa)
        limb_t[hd] = 2
        # The top of the arm, just past the shoulder, is still shirt.
        region[(D(s + "Clavicle")) & (y > waist_y)] = R["shirt"]
        for leg in ("Thigh", "Shin"):
            region[D(s + leg)] = R["trousers"]
        region[D(s + "Foot")] = R["shoe"]
        region[D(s + "Shin") & (y < J[s + "Ankle"][1] + 0.03)] = R["shoe"]

    # The shirt's print, wrapped round the torso as the old lathe torso wrapped it:
    # u = 0 the middle of the back, 0.25 the right side, 0.5 the chest; v = 0 the waist, 1 the shoulders.
    shirt = region == R["shirt"]
    axis_x = (J["lHip"][0] + J["rHip"][0]) / 2
    axis_z = np.where(y > J["pelvis"][1], np.interp(y, [J["pelvis"][1], shoulder_y], [J["pelvis"][2], J["chest"][2]]), J["pelvis"][2])
    xr = pos[:, 0] - axis_x  # +x is the person's left (MakeHuman faces +z)
    zr = pos[:, 2] - axis_z
    u = (np.arctan2(-xr, -zr) / (2 * math.pi)) % 1.0
    v = np.clip((y - waist_y) / (shoulder_y - waist_y), 0, 1)
    jersey_uv[shirt, 0] = u[shirt]
    jersey_uv[shirt, 1] = v[shirt]

    # The face: hair on the scalp, brows, lips; the eyes' whites and irises.
    head = D("head") & ~is_eye
    eye_c = {s: pos[is_eye & (pos[:, 0] > axis_x if s == "l" else pos[:, 0] < axis_x)].mean(0) for s in ("l", "r")}
    eye_y = (eye_c["l"][1] + eye_c["r"][1]) / 2
    head_pts = pos[head]
    head_mid_z = (head_pts[:, 2].max() + head_pts[:, 2].min()) / 2
    dy = y - eye_y
    dz = pos[:, 2] - head_mid_z
    ax = np.abs(xr)
    front = head_pts[:, 2].max()
    hair = head & (
        ((dy > 0.045) & ~((dz > 0.055) & (dy < 0.07)))  # the crown, but not the forehead
        | ((dz < -0.015) & (dy > -0.06))  # the back of the head, down to the nape
        | ((ax > 0.062) & (dy > 0.005) & (dz < 0.035))  # above the ears
    )
    region[hair] = R["hair"]
    brow = head & (dy > 0.013) & (dy < 0.03) & (ax > 0.012) & (ax < 0.056) & (dz > 0.065)
    region[brow] = R["brow"]
    nose_tip_y = head_pts[np.argmax(head_pts[:, 2]), 1]
    chin_y = pos[head & (ax < 0.015) & (dz > 0.04), 1].min()
    mouth_y = nose_tip_y - 0.36 * (nose_tip_y - chin_y)
    lips = head & (np.abs(y - mouth_y) < 0.0095) & (ax < 0.024) & (pos[:, 2] > front - 0.035)
    region[lips] = R["lips"]
    # Where facial hair grows, for stubble, a beard or a moustache: 1 the upper lip, 2 the chin, jaw and cheeks.
    face_zone = np.zeros(n, dtype=np.uint8)
    beard = head & (region == R["skin"]) & (y < nose_tip_y - 0.012) & (y > chin_y - 0.045) & (dz > -0.012) & ~((y > mouth_y - 0.005) & (y < nose_tip_y) & (ax < 0.03)) & ~((y > nose_tip_y - 0.03) & (ax < 0.045) & (y > mouth_y + 0.004))
    face_zone[beard] = 2
    moustache = head & (region == R["skin"]) & (y < nose_tip_y - 0.012) & (y > mouth_y + 0.004) & (ax < 0.032) & (pos[:, 2] > front - 0.045)
    face_zone[moustache] = 1
    for s in ("l", "r"):
        sel = is_eye & ((pos[:, 0] > axis_x) if s == "l" else (pos[:, 0] < axis_x))
        rel = pos[sel] - eye_c[s]
        r = np.linalg.norm(rel, axis=1)
        facing = rel[:, 2] / np.maximum(r, 1e-9)
        region[np.where(sel)[0]] = np.where(facing > 0.86, R["iris"], R["eye"])

    # Hands: a grip, the fingers curled round towards the palm, for each hand. MakeHuman's hands are open,
    # fingers straight; a player's hands are curled round a bat, a ball, or loosely at rest.
    def grip_delta(side: str) -> np.ndarray:
        P0 = base  # the base shape, in MakeHuman's units
        Jm = lambda name: P0[skel["joints"][name]].mean(axis=0)  # noqa: E731
        k2, k5 = Jm(f"finger2-1.{side}____head"), Jm(f"finger5-1.{side}____head")
        wrist_c = Jm(f"wrist.{side}____head")
        lateral = (k5 - k2) / np.linalg.norm(k5 - k2)
        mid_dir = Jm(f"finger3-3.{side}____tail") - Jm(f"finger3-1.{side}____head")
        palm = np.cross(lateral, mid_dir / np.linalg.norm(mid_dir))
        palm /= np.linalg.norm(palm)
        # The palm faces the body in MakeHuman's rest pose (checked: the thumb is on that side too).
        if palm @ np.array([-np.sign(wrist_c[0]), 0, 0]) < 0:
            palm = -palm
        out = np.zeros_like(P0)
        moved_weight = np.zeros(len(P0))
        accum = np.zeros_like(P0)

        def rot(axis, angle):
            axis = axis / np.linalg.norm(axis)
            x, y, z = axis
            c, s_, C = math.cos(angle), math.sin(angle), 1 - math.cos(angle)
            return np.array([[c + x * x * C, x * y * C - z * s_, x * z * C + y * s_], [y * x * C + z * s_, c + y * y * C, y * z * C - x * s_], [z * x * C - y * s_, z * y * C + x * s_, c + z * z * C]])

        for finger in range(1, 6):
            angles = [math.radians(a) for a in ((14, 28, 32) if finger == 1 else (58, 82, 48))]
            heads = [Jm(f"finger{finger}-{k}.{side}____head") for k in (1, 2, 3)]
            tip = Jm(f"finger{finger}-3.{side}____tail")
            direction = (tip - heads[0]) / np.linalg.norm(tip - heads[0])
            axis = np.cross(direction, palm)
            # Each joint's transform carries the ones before it: x -> M x + t.
            M = np.eye(3)
            t = np.zeros(3)
            for k in range(3):
                Rk = rot(axis, angles[k])
                h = heads[k]
                # new = prev( Rk (x - h) + h )
                M, t = M @ Rk, M @ (h - Rk @ h) + t
                bone = f"finger{finger}-{k + 1}.{side}"
                for vi, wt in weights_mh.get(bone, []):
                    accum[vi] += wt * (M @ P0[vi] + t)
                    moved_weight[vi] += wt
        moved = moved_weight > 0
        out[moved] = accum[moved] + (1 - moved_weight[moved])[:, None] * P0[moved] - P0[moved]
        return out * scale

    grips = {"lGrip": grip_delta("L"), "rGrip": grip_delta("R")}
    RELAXED_GRIP = 0.45
    # Everyone's hands at rest are loosely curled; the grip morph takes a hand from there to a full grip.
    pos = pos + RELAXED_GRIP * (grips["lGrip"][used] + grips["rGrip"][used])
    grip_pos = {k: (1 - RELAXED_GRIP) * d[used] for k, d in grips.items()}

    # Shapes: what each morph moves, vertices and joints.
    morph_pos = {k: d[used] for k, d in deltas_m.items()}
    morph_joints = {}
    for k, d in deltas_m.items():
        moved = joints_of(base + d / scale)
        morph_joints[k] = {name: (to_m(p) - joints_m[name]).tolist() for name, p in moved.items()}

    # The lighter body: the body simplified (the eyes kept), everything else carried over from the nearest vertex.
    body_tris = tris[~is_eye[tris].any(1)]
    eye_tris = tris[is_eye[tris].all(1)]
    body_vids = np.unique(body_tris)
    target_reduction = 1 - args.lod1_triangles / len(body_tris)
    p1, f1 = fast_simplification.simplify(pos[body_vids].astype(np.float32), np.searchsorted(body_vids, body_tris).astype(np.int32), target_reduction=target_reduction)
    nearest = body_vids[cKDTree(pos[body_vids]).query(p1)[1]]
    eye_vids = np.unique(eye_tris)
    lod1_src = np.concatenate([nearest, eye_vids])
    lod1_pos = np.concatenate([p1.astype(np.float64), pos[eye_vids]])
    lod1_tris = np.concatenate([f1, len(p1) + np.searchsorted(eye_vids, eye_tris)])

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    blobs = []
    layout = {}

    def add(name: str, arr: np.ndarray):
        data = arr.tobytes()
        offset = sum(len(b) for b in blobs)
        blobs.append(data + b"\0" * ((-len(data)) % 4))
        layout[name] = {"offset": offset, "length": arr.size, "type": str(arr.dtype)}

    def quant(p):
        qv = np.round(p / POSITION_STEP)
        assert np.abs(qv).max() < 32767, "position out of range"
        return qv.astype(np.int16)

    lods = []
    for li, (src, lp, lt) in enumerate([(np.arange(n), pos, tris), (lod1_src, lod1_pos, lod1_tris)]):
        pre = f"lod{li}."
        add(pre + "position", quant(lp))
        add(pre + "skinIndex", skin_index[src])
        add(pre + "skinWeight", skin_weight[src])
        add(pre + "region", region[src])
        add(pre + "limbT", np.round(limb_t[src] * 100).astype(np.uint8))
        add(pre + "jerseyUv", np.round(jersey_uv[src] * 65535).astype(np.uint16))
        add(pre + "faceZone", face_zone[src])
        add(pre + "index", lt.astype(np.uint16 if len(lp) < 65536 else np.uint32))
        for k in MORPHS:
            add(pre + "morph." + k, quant(morph_pos[k][src]))
        for k in grip_pos:
            add(pre + "grip." + k, quant(grip_pos[k][src]))
        lods.append({"vertexCount": int(len(lp)), "triangleCount": int(len(lt)), "prefix": pre})

    rest_joints = {k: v.tolist() for k, v in joints_m.items()}
    header = {
        "format": "MNH1",
        "about": "Cricket Arena players: MakeHuman hm08 base mesh, default skeleton, weights and macro targets, CC0 (Data Collection AB, Joel Palmius, Jonas Hauquier). Built by scripts/cricket-humans/build_humans.py.",
        "license": "CC0-1.0",
        "positionStep": POSITION_STEP,
        "bones": GAME_BONES,
        "regions": REGIONS,
        "morphs": list(MORPHS.keys()),
        "grips": ["lGrip", "rGrip"],
        "relaxedGrip": RELAXED_GRIP,
        "baseRace": BASE_RACE,
        "joints": rest_joints,
        "morphJoints": morph_joints,
        "lods": lods,
        "arrays": layout,
    }
    head_bytes = json.dumps(header, separators=(",", ":")).encode()
    head_bytes += b" " * ((-len(head_bytes)) % 4)
    with out.open("wb") as fh:
        fh.write(b"MNH1")
        fh.write(struct.pack("<I", len(head_bytes)))
        fh.write(head_bytes)
        for b in blobs:
            fh.write(b)
    counts = {r: int((region == i).sum()) for r, i in R.items()}
    counts["moustache"] = int((face_zone == 1).sum())
    counts["beard"] = int((face_zone == 2).sum())
    print(f"wrote {out} ({out.stat().st_size / 1024:.0f} KB): lod0 {n} verts {len(tris)} tris, lod1 {len(lod1_pos)} verts {len(lod1_tris)} tris")
    print("height", round(float(pos[:, 1].max()), 3), "m; regions", counts)


if __name__ == "__main__":
    main()
