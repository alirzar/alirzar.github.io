# /// script
# requires-python = ">=3.11,<3.13"
# dependencies = [
#   "numpy>=1.26,<2.3",
#   "nibabel==5.2.1",
#   "scipy>=1.11",
#   "pandas>=2",
#   "openpyxl>=3",
#   "pillow>=10",
#   "fast-simplification==0.2.0",
# ]
# ///
"""Build the 3-D brain on Home: a simplified cortical mesh labelled with networks and
with the regions that changed during the 2025 study's task, plus a still image that
matches the first 3-D frame (shown before the mesh loads, and instead of it when the
browser has no WebGL).

    uv run scripts/brain/make_brain.py
    uv run scripts/brain/make_brain.py --check DIR   # also write check renders to DIR

Sources, pinned to a commit and checked by sha256. From github.com/alirzar/motortransfer-figs
(the code and data behind the figures of Rezaei et al. 2025, PLOS Biology):
- S1200.{L,R}.inflated_MSMAll.32k_fs_LR.surf.gii: the HCP S1200 group-average inflated
  cortex the paper's brain figures are drawn on. Derived HCP data, redistributed under
  the WU-Minn HCP Open Access Data Use Terms; the page carries their acknowledgement.
- S1200.sulc_MSMAll.32k_fs_LR.dscalar.nii: sulcal depth, used only for shading.
- Schaefer2018_400Parcels_17Networks_order.dlabel.nii: the Schaefer 400-region atlas the
  paper used; its region numbers are the ones in the paper's data.
- data/5E_data.xlsx: the post-hoc contrasts behind Fig 5E (early vs baseline, late vs
  early) for the regions with a significant main effect of task epoch. Their union is
  checked against the paper's count of 51 regions (47 cortical, 2 subcortical,
  2 cerebellar), and its 47 cortical regions are the "changed" layer.
From github.com/ThomasYeoLab/CBIG, the atlas's home:
- Schaefer2018_400Parcels_7Networks_order.dlabel.nii: the same 400 regions, numbered in
  another order and labelled with the seven networks of Yeo et al. (2011), as used by
  Rezaei et al. 2026. Each region takes its network from this file, matched by vertices.
Both atlas files are MIT-licensed (CBIG); the notice is in public/licenses/brain-data.txt.

The mesh keeps the paper's surface and labels: each hemisphere is decimated to about
mesh.targetVertices points, and each new point takes the atlas label of the nearest
original vertex of the same hemisphere. The hemispheres are moved mesh.midlineGap mm
apart because the inflated surfaces overlap at the midline.

Writes src/data/brain/:
- cortex.bin: little-endian mesh. A 32-byte header: magic "BRN1", uint32 version (1),
  float32 scale (mm per position unit), uint32 vertices and faces for the left then
  the right hemisphere, 4 bytes of padding. Then, for each hemisphere in turn:
  int16 positions (x, y, z per vertex; multiply by scale for mm), uint16 faces
  (3 per face), uint8 info per vertex (low 4 bits: 1-based index into
  brain-view.json's networks, 0 for the medial wall; bit 4: changed region), and
  uint8 shading per vertex (0 = deepest sulcus, 255 = gyral crown).
- cortex-still.webp: the first frame, rendered with the camera, palette and lighting
  in brain-view.json and the same maths as src/scripts/brain-model.ts.
- brain-data.json: counts and provenance used in the page text.

Edit src/data/brain-view.json (networks, palette, view) and rerun; do not edit the
outputs by hand.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import struct
import urllib.request
from pathlib import Path

import fast_simplification
import nibabel as nib
import numpy as np
import pandas as pd
from PIL import Image
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path(__file__).resolve().parent / ".cache"
CONFIG = ROOT / "src" / "data" / "brain-view.json"
OUT = ROOT / "src" / "data" / "brain"

FIGS = ("alirzar/motortransfer-figs", "02a181bf853c49d3f40f723006382a896c6a55fd")
CBIG = ("ThomasYeoLab/CBIG", "09ade4d152767594edb059bb20a7c47867ef2f4a")  # v0.17.1
SCHAEFER = "stable_projects/brain_parcellation/Schaefer2018_LocalGlobal/Parcellations/HCP/fslr32k/cifti"
SOURCES = {
    "lh": (FIGS, "data/resources/S1200.L.inflated_MSMAll.32k_fs_LR.surf.gii",
           "6a66a41a0be0190e252e895677a85181c3805852f71b49c93946105c993aed35"),
    "rh": (FIGS, "data/resources/S1200.R.inflated_MSMAll.32k_fs_LR.surf.gii",
           "6b8a833e32e6a30e40921b0c043a46c4b322ca84b34c8ea038637a0d7e1704dd"),
    "sulc": (FIGS, "data/resources/S1200.sulc_MSMAll.32k_fs_LR.dscalar.nii",
             "55732f2bc81a62157f8b5f8c0ef3a1a3cc2b91b4a1c3d909b985fded405240f0"),
    # Byte-identical to the same file in CBIG at the commit below.
    "atlas": (FIGS, "data/resources/Schaefer2018_400Parcels_17Networks_order.dlabel.nii",
              "0a5c9eb5e408f1570eae3a846c9e5bb664378b0fa5b96b889b8200d15497f78c"),
    "atlas7": (CBIG, f"{SCHAEFER}/Schaefer2018_400Parcels_7Networks_order.dlabel.nii",
               "a567348a2ac3fb344eead6ae1768f889ebb98327985db67b9493476cd3d390d0"),
    "fig5e": (FIGS, "data/5E_data.xlsx",
              "b4045756407fcd528074976b618474714517b761fcc4ce59bf39180d4a345de8"),
}
YEO7 = {"Vis", "SomMot", "DorsAttn", "SalVentAttn", "Limbic", "Cont", "Default"}
# Rezaei et al. (2025), Results: "51 regions (47 in cortex, 2 in subcortex, and 2 in
# cerebellum) exhibited a significant main effect of Task Epoch (Fig 5A)".
PAPER_COUNTS = {"total": 51, "cortex": 47, "subcortex": 2, "cerebellum": 2}
STRUCTURES = {"L": "CIFTI_STRUCTURE_CORTEX_LEFT", "R": "CIFTI_STRUCTURE_CORTEX_RIGHT"}
FSLR_VERTICES = 32492
PAPER_RGB = (0xFB, 0xF8, 0xF3)  # --paper in global.css: faded regions blend toward it


# ---------------------------------------------------------------- inputs

def fetch(key: str) -> Path:
    (repo, commit), rel, digest = SOURCES[key]
    path = CACHE / f"{repo.split('/')[1]}-{commit[:7]}-{Path(rel).name}"
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        url = f"https://raw.githubusercontent.com/{repo}/{commit}/{rel}"
        print(f"  downloading {url}")
        req = urllib.request.Request(url, headers={"User-Agent": "brain-mesh/1.0"})
        with urllib.request.urlopen(req, timeout=120) as r:
            path.write_bytes(r.read())
    got = hashlib.sha256(path.read_bytes()).hexdigest()
    if got != digest:
        raise SystemExit(f"{path.name}: sha256 {got} does not match {digest}; delete it and rerun")
    return path


def surface(path: Path) -> tuple[np.ndarray, np.ndarray]:
    g = nib.load(path)
    coords = g.agg_data("NIFTI_INTENT_POINTSET").astype(np.float64)
    faces = g.agg_data("NIFTI_INTENT_TRIANGLE").astype(np.int64)
    assert coords.shape == (FSLR_VERTICES, 3), coords.shape
    return coords, faces


def per_hemisphere(img, fill) -> dict[str, np.ndarray]:
    """Spread a CIFTI row over all 32k vertices of each hemisphere, using the file's own
    vertex indices (the atlas covers every vertex; sulc leaves out the medial wall)."""
    data = np.asarray(img.get_fdata())[0]
    models = img.header.get_axis(1)
    out = {}
    for hemi, name in STRUCTURES.items():
        found = [(slc, bm) for n, slc, bm in models.iter_structures() if n == name]
        assert len(found) == 1, f"{name} missing"
        slc, bm = found[0]
        assert bm.nvertices[name] == FSLR_VERTICES
        arr = np.full(FSLR_VERTICES, fill, dtype=np.float64)
        arr[bm.vertex] = data[slc]
        out[hemi] = arr
    return out


def label_names(img) -> dict[int, str]:
    table = img.header.get_axis(0).label[0]
    names = {int(k): v[0] for k, v in table.items() if int(k) != 0}
    assert sorted(names) == list(range(1, 401)), "expected labels 1-400"
    return names


def atlas(cfg: dict) -> tuple[dict[str, np.ndarray], dict[int, str], np.ndarray]:
    """Vertex labels per hemisphere and label names (the 17-network file, whose numbers
    the paper's data use), and each label's network (1-based index into brain-view.json),
    read from the 7-network file of the same atlas."""
    img = nib.load(fetch("atlas"))
    labels = {h: a.astype(np.int64) for h, a in per_hemisphere(img, 0).items()}
    names = label_names(img)
    for hemi, side in (("L", "_LH_"), ("R", "_RH_")):
        keys = set(np.unique(labels[hemi])) - {0}
        assert len(keys) == 200 and all(side in names[k] for k in keys), f"{hemi}: wrong labels"

    index = {net["atlasNetwork"]: i for i, net in enumerate(cfg["networks"], start=1)}
    assert len(index) == len(cfg["networks"]) and set(index) == YEO7, \
        f"brain-view.json should list each of {sorted(YEO7)} once"
    img7 = nib.load(fetch("atlas7"))
    labels7 = {h: a.astype(np.int64) for h, a in per_hemisphere(img7, 0).items()}
    names7 = label_names(img7)
    # The two files number the regions differently, so match them by their vertices:
    # each region must be exactly one region of the 7-network file, on the same side.
    network = np.zeros(401, dtype=np.int64)
    for hemi in "LR":
        assert np.array_equal(labels[hemi] == 0, labels7[hemi] == 0), f"{hemi}: medial walls differ"
        matched = set()
        for key in set(np.unique(labels[hemi])) - {0}:
            match = np.unique(labels7[hemi][labels[hemi] == key])
            assert len(match) == 1, f"{names[key]} spans {len(match)} regions of the 7-network file"
            prefix, side, net7 = names7[int(match[0])].split("_")[:3]
            assert prefix == "7Networks" and side == names[key].split("_")[1], names7[int(match[0])]
            network[key] = index[net7]
            matched.add(int(match[0]))
        assert len(matched) == 200, f"{hemi}: regions do not pair up one to one"
    assert (network[1:] > 0).all() and len(set(network[1:])) == len(YEO7)
    return labels, names, network


def changed_regions(names: dict[int, str]) -> tuple[set[int], dict]:
    """Union of the Fig 5E post-hoc contrasts, checked against the paper's counts."""
    sheets = pd.read_excel(fetch("fig5e"), sheet_name=None)
    early = sheets["epoch_effect_early_vs_baseline"]
    late = sheets["epoch_effect_late_vs_early"]
    for df in (early, late):
        assert (df["sig_corrected"] == 1).all(), "sheets should list FDR-significant regions only"
    union = pd.concat([early, late]).drop_duplicates("roi")
    cortex = union[union["roi"].str.startswith("17Networks_")]
    for roi, key in zip(cortex["roi"], cortex["roi_ix"]):
        assert names[int(key)] == roi, f"roi_ix {key} is {names[int(key)]}, not {roi}"
    counts = {
        "total": len(union),
        "cortex": len(cortex),
        "subcortex": int((union["network"] == "Subcortex").sum()),
        "cerebellum": int((union["network"] == "Cerebellum").sum()),
    }
    assert counts == PAPER_COUNTS, f"union {counts} does not match the paper's {PAPER_COUNTS}"
    extra = {
        "earlyVsBaseline": int(early["roi"].str.startswith("17Networks_").sum()),
        "lateVsEarly": int(late["roi"].str.startswith("17Networks_").sum()),
        "notOnCortex": sorted(union.loc[~union["roi"].str.startswith("17Networks_"), "roi"]),
    }
    return {int(k) for k in cortex["roi_ix"]}, {**counts, **extra}


def shading(labels: dict[str, np.ndarray], names: dict[int, str]) -> dict[str, np.ndarray]:
    """Sulcal depth scaled to 0 (deep) .. 1 (crown); the medial wall sits mid-way."""
    sulc = per_hemisphere(nib.load(fetch("sulc")), np.nan)
    both = np.concatenate([sulc["L"], sulc["R"]])
    lo, hi = np.nanpercentile(both, [2, 98])
    # In this file deep folds are negative: the insula, buried in the lateral sulcus,
    # must come out deeper than the cortex as a whole.
    insula = [k for k, n in names.items() if "_Ins_" in n]
    ins = np.concatenate([sulc[h][np.isin(labels[h], insula)] for h in "LR"])
    assert np.nanmean(ins) < np.nanmean(both) - 0.2, "sulc sign looks flipped"
    out = {}
    for h in "LR":
        s = np.clip((sulc[h] - lo) / (hi - lo), 0, 1)
        out[h] = np.where(np.isnan(s), 0.5, s)
    return out


# ---------------------------------------------------------------- mesh

def face_normals(pts: np.ndarray, faces: np.ndarray) -> np.ndarray:
    a, b, c = (pts[faces[:, i]] for i in range(3))
    return np.cross(b - a, c - a)


def outward(pts: np.ndarray, faces: np.ndarray) -> np.ndarray:
    """Return faces wound so that normals point away from the hemisphere's centre."""
    n = face_normals(pts, faces)
    centres = pts[faces].mean(axis=1) - pts.mean(axis=0)
    score = np.einsum("ij,ij->i", n, centres)
    if (score > 0).mean() < 0.5:
        faces = faces[:, [0, 2, 1]]
        score = -score
    assert (score > 0).mean() > 0.9, "faces are not consistently wound"
    return faces


def vertex_normals(pts: np.ndarray, faces: np.ndarray) -> np.ndarray:
    """Area-weighted vertex normals, as computed in brain-model.ts."""
    fn = face_normals(pts, faces)
    vn = np.zeros_like(pts)
    for i in range(3):
        np.add.at(vn, faces[:, i], fn)
    length = np.linalg.norm(vn, axis=1, keepdims=True)
    return vn / np.where(length == 0, 1, length)


def decimate(pts, faces, labels, shade, target):
    new_pts, new_faces = fast_simplification.simplify(
        pts.astype(np.float64), faces.astype(np.int32), target_count=2 * target - 4
    )
    used = np.unique(new_faces)
    remap = np.full(len(new_pts), -1, dtype=np.int64)
    remap[used] = np.arange(len(used))
    new_pts, new_faces = new_pts[used], remap[new_faces]
    tree = cKDTree(pts)
    _, nearest = tree.query(new_pts, k=1)
    _, near6 = tree.query(new_pts, k=6)
    return new_pts, new_faces, labels[nearest], shade[near6].mean(axis=1)


# ---------------------------------------------------------------- camera and colour
# These mirror src/scripts/brain-model.ts; keep the two in step.

def rotation(yaw: float, pitch: float) -> np.ndarray:
    """Model (x right, y anterior, z superior, mm) to view (x right, y up, z toward the
    viewer). yaw 0, pitch 0 looks at the left hemisphere from the left, front to the left."""
    base = np.array([[0, -1, 0], [0, 0, 1], [-1, 0, 0]], dtype=np.float64)
    y, p = math.radians(yaw), math.radians(pitch)
    ry = np.array([[math.cos(y), 0, math.sin(y)], [0, 1, 0], [-math.sin(y), 0, math.cos(y)]])
    rx = np.array([[1, 0, 0], [0, math.cos(p), -math.sin(p)], [0, math.sin(p), math.cos(p)]])
    return rx @ ry @ base


def fit_distance(radius: float, fov: float, aspect: float, margin: float) -> float:
    half = math.radians(fov) / 2
    if aspect < 1:
        half = math.atan(math.tan(half) * aspect)
    return radius * margin / math.sin(half)


def hex_rgb(value: str) -> np.ndarray:
    value = value.lstrip("#")
    return np.array([int(value[i : i + 2], 16) for i in (0, 2, 4)], dtype=np.float64) / 255


def masks(info: np.ndarray, lit: int) -> np.ndarray:
    """Per-vertex 0/1 masks: in the lit network, on the medial wall, a changed region.
    The renderer interpolates them across each triangle and cuts at 0.5, so region
    edges run smoothly through triangles instead of following their edges."""
    network, changed = info & 15, (info >> 4) & 1
    return np.column_stack([network == lit, network == 0, changed == 1]).astype(np.float64)


def compose(m: np.ndarray, palette: dict, layer: bool) -> tuple[np.ndarray, np.ndarray]:
    """Colour and fade from interpolated masks, as the fragment shader in brain-model.ts
    does (there with a one-pixel smoothstep; here a hard cut on a supersampled image)."""
    lit, wall, changed = (m[..., i] >= 0.5 for i in range(3))
    rgb = np.empty(m.shape[:-1] + (3,))
    rgb[:] = hex_rgb(palette["cortex"])
    rgb[wall] = hex_rgb(palette["medialWall"])
    rgb[lit & ~wall] = hex_rgb(palette["lit"])
    fade = np.zeros(m.shape[:-1])
    if layer:
        rgb[changed & ~lit & ~wall] = hex_rgb(palette["changedOther"])
        fade = (~changed).astype(np.float64)
        paper = np.array(PAPER_RGB, dtype=np.float64) / 255
        rgb = rgb + (paper - rgb) * (palette["fade"] * fade)[..., None]
    return rgb, fade


def render(hemis, view: dict, palette: dict, lit: int, layer: bool, width: int, height: int,
           yaw: float, pitch: float, show=("L", "R")) -> Image.Image:
    """Rasterise the mesh with the viewer's camera and lighting (perspective-correct,
    z-buffered, one sample per pixel; supersample by passing a larger size)."""
    parts = [hemis[h] for h in show]
    centre, radius = bounds([p["pts"] for p in parts])
    aspect = width / height
    dist = fit_distance(radius, view["fov"], aspect, view["margin"])
    rot = rotation(yaw, pitch)
    f = 1 / math.tan(math.radians(view["fov"]) / 2)

    zbuf = np.full((height, width), np.inf)
    attrs = np.zeros((height, width, 7))
    for p in parts:
        v = (p["pts"] - centre) @ rot.T
        v[:, 2] -= dist
        w = -v[:, 2]
        sx = ((f / aspect) * v[:, 0] / w + 1) / 2 * width
        sy = (1 - f * v[:, 1] / w) / 2 * height
        sulc = 1 - view["sulcDepth"] * (1 - p["shade"])
        a = np.column_stack([p["normals"] @ rot.T, masks(p["info"], lit), sulc])
        # Skip faces turned away from the camera.
        fn = face_normals(v, p["faces"])
        centres = v[p["faces"]].mean(axis=1)
        front = np.einsum("ij,ij->i", fn, -centres) > 0
        raster(sx, sy, w, a, p["faces"][front], zbuf, attrs)

    covered = np.isfinite(zbuf)
    rgb, fade = compose(attrs[..., 3:6], palette, layer)
    n = attrs[..., 0:3]
    n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-9)
    light = np.array(view["light"], dtype=np.float64)
    light /= np.linalg.norm(light)
    half = light + np.array([0, 0, 1.0])
    half /= np.linalg.norm(half)
    diff = np.clip(n @ light, 0, None)
    spec = view["specular"] * np.clip(n @ half, 0, None) ** view["shininess"]
    shade = (view["ambient"] + view["diffuse"] * diff) * attrs[..., 6]
    contrast = 1 - view["fadeLighting"] * fade
    shade = 1 + (shade - 1) * contrast
    rgb = rgb * shade[..., None] + (spec * contrast)[..., None]
    out = np.zeros((height, width, 4))
    out[..., :3] = np.clip(rgb, 0, 1)
    out[..., 3] = covered
    return Image.fromarray((out * 255 + 0.5).astype(np.uint8), "RGBA")


def bounds(point_sets: list[np.ndarray]) -> tuple[np.ndarray, float]:
    """Centre of the bounding box, and the radius of the sphere around it that holds
    every point: the camera fits this sphere so no turn can clip the brain."""
    pts = np.concatenate(point_sets)
    centre = (pts.min(axis=0) + pts.max(axis=0)) / 2
    return centre, float(np.linalg.norm(pts - centre, axis=1).max())


def read_mesh(path: Path) -> dict:
    """Read cortex.bin back, as the browser does (see the format in the docstring)."""
    blob = path.read_bytes()
    magic, version, scale, nl, fl, nr, fr = struct.unpack_from("<4sIf4I", blob, 0)
    assert magic == b"BRN1" and version == 1
    at, hemis = 32, {}
    for h, n, nf in (("L", nl, fl), ("R", nr, fr)):
        q = np.frombuffer(blob, "<i2", n * 3, at).reshape(n, 3); at += n * 6
        faces = np.frombuffer(blob, "<u2", nf * 3, at).reshape(nf, 3).astype(np.int64); at += nf * 6
        info = np.frombuffer(blob, np.uint8, n, at).astype(np.int64); at += n
        shade = np.frombuffer(blob, np.uint8, n, at) / 255; at += n
        pts = q.astype(np.float64) * np.float64(np.float32(scale))
        hemis[h] = {"pts": pts, "faces": faces, "info": info, "shade": shade,
                    "normals": vertex_normals(pts, faces)}
    assert at == len(blob), "trailing bytes in cortex.bin"
    return hemis


def raster(sx, sy, w, attrs, faces, zbuf, out):
    height, width = zbuf.shape
    inv_w = 1 / w

    def edge(ax, ay, bx, by, px, py):
        return (bx - ax) * (py - ay) - (by - ay) * (px - ax)

    for a, b, c in faces:
        xa, ya, xb, yb, xc, yc = sx[a], sy[a], sx[b], sy[b], sx[c], sy[c]
        x0 = max(int(math.floor(min(xa, xb, xc))), 0)
        x1 = min(int(math.ceil(max(xa, xb, xc))), width - 1)
        y0 = max(int(math.floor(min(ya, yb, yc))), 0)
        y1 = min(int(math.ceil(max(ya, yb, yc))), height - 1)
        if x0 > x1 or y0 > y1:
            continue
        area = edge(xa, ya, xb, yb, xc, yc)
        if abs(area) < 1e-12:
            continue
        px, py = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        la = edge(xb, yb, xc, yc, px, py) / area
        lb = edge(xc, yc, xa, ya, px, py) / area
        lc = 1 - la - lb
        inside = (la >= 0) & (lb >= 0) & (lc >= 0)
        if not inside.any():
            continue
        iw = la * inv_w[a] + lb * inv_w[b] + lc * inv_w[c]
        depth = 1 / iw
        zb = zbuf[y0 : y1 + 1, x0 : x1 + 1]
        win = inside & (depth < zb)
        if not win.any():
            continue
        zb[win] = depth[win]
        pa = (la * inv_w[a] / iw)[win]
        pb = (lb * inv_w[b] / iw)[win]
        pc = 1 - pa - pb
        out[y0 : y1 + 1, x0 : x1 + 1][win] = pa[:, None] * attrs[a] + pb[:, None] * attrs[b] + pc[:, None] * attrs[c]


def downsample(img: Image.Image, size: tuple[int, int]) -> Image.Image:
    return img.convert("RGBa").resize(size, Image.Resampling.LANCZOS).convert("RGBA")


# ---------------------------------------------------------------- main

def build(cfg: dict) -> None:
    """Write cortex.bin and brain-data.json from the sources."""
    mesh = cfg["mesh"]
    labels, names, network = atlas(cfg)
    changed, counts = changed_regions(names)
    shade = shading(labels, names)
    (lp, lf), (rp, rf) = surface(fetch("lh")), surface(fetch("rh"))

    # Pull the hemispheres apart at the midline, then centre the pair.
    overlap = lp[:, 0].max() - rp[:, 0].min()
    lp[:, 0] += -mesh["midlineGap"] / 2 - lp[:, 0].max()
    rp[:, 0] += mesh["midlineGap"] / 2 - rp[:, 0].min()
    centre, _ = bounds([lp, rp])
    lp -= centre
    rp -= centre

    hemis = {}
    for h, pts, faces in (("L", lp, lf), ("R", rp, rf)):
        faces = outward(pts, faces)
        dp, df, dl, ds = decimate(pts, faces, labels[h], shade[h], mesh["targetVertices"])
        df = outward(dp, df)
        kept = set(np.unique(dl)) - {0}
        lost = set(np.unique(labels[h])) - {0} - kept
        assert not lost, f"{h}: parcels lost in decimation: {sorted(lost)}"
        assert len(dp) < 65536
        sizes = np.bincount(dl, minlength=401)
        small = min(int(sizes[k]) for k in kept)
        small_changed = min(int(sizes[k]) for k in changed if k in kept)
        print(f"  {h}: {len(pts)} -> {len(dp)} vertices, {len(df)} faces; smallest region "
              f"{small} vertices, smallest changed region {small_changed}")
        info = network[dl] | (np.isin(dl, list(changed)).astype(np.int64) << 4)
        hemis[h] = {"pts": dp, "faces": df, "info": info, "shade": ds}

    scale = max(float(np.abs(hemis[h]["pts"]).max()) for h in "LR") / 32767
    blob = bytearray(struct.pack("<4sIf4I4x", b"BRN1", 1, scale,
                                 len(hemis["L"]["pts"]), len(hemis["L"]["faces"]),
                                 len(hemis["R"]["pts"]), len(hemis["R"]["faces"])))
    for h in "LR":
        blob += np.round(hemis[h]["pts"] / scale).astype("<i2").tobytes()
        blob += hemis[h]["faces"].astype("<u2").tobytes()
        blob += hemis[h]["info"].astype(np.uint8).tobytes()
        blob += np.round(hemis[h]["shade"] * 255).astype(np.uint8).tobytes()
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "cortex.bin").write_bytes(bytes(blob))

    by_network = {}
    for i, net in enumerate(cfg["networks"], start=1):
        keys = [k for k in names if network[k] == i]
        by_network[net["id"]] = {"regions": len(keys), "changed": sum(k in changed for k in keys)}
    assert sum(v["changed"] for v in by_network.values()) == counts["cortex"]
    data = {
        "_about": "Generated by scripts/brain/make_brain.py; do not edit by hand. Counts are atlas regions (Schaefer 400) by their network among the seven of Yeo et al. (2011), from the atlas's 7-network version; changed regions are the union of the Fig 5E contrasts in Rezaei et al. (2025), whose Fig 5B groups them by Yeo's 17 networks instead.",
        "mesh": {
            "bytes": len(blob),
            "vertices": [len(hemis[h]["pts"]) for h in "LR"],
            "faces": [len(hemis[h]["faces"]) for h in "LR"],
            "midlineOverlapMm": round(float(overlap), 2),
        },
        "changed": counts,
        "networks": by_network,
        "sources": {
            key: {"repository": f"https://github.com/{repo}", "commit": commit, "path": rel, "sha256": digest}
            for key, ((repo, commit), rel, digest) in SOURCES.items()
        },
    }
    (OUT / "brain-data.json").write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print(f"  wrote cortex.bin ({len(blob) / 1024:.0f} KiB) and brain-data.json")
    print(f"  changed: {counts['cortex']} cortical regions; by network "
          + ", ".join(f"{k} {v['changed']}/{v['regions']}" for k, v in by_network.items()))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--still-only", action="store_true",
                        help="only re-render the still from the existing cortex.bin (after changing palette or view)")
    parser.add_argument("--check", type=Path, help="also write check renders to this folder")
    args = parser.parse_args()
    cfg = json.loads(CONFIG.read_text(encoding="utf-8"))
    view, palette, still = cfg["view"], cfg["palette"], cfg["still"]
    lit = [n["id"] for n in cfg["networks"]].index(cfg["initialNetwork"]) + 1

    if not args.still_only:
        build(cfg)
    # Render from the file just written, as the browser will read it.
    hemis = read_mesh(OUT / "cortex.bin")
    ss = still["supersample"]
    big = render(hemis, view, palette, lit, False, still["width"] * ss, still["height"] * ss,
                 view["yaw"], view["pitch"])
    downsample(big, (still["width"], still["height"])).save(
        OUT / "cortex-still.webp", "WEBP", quality=86, method=6)
    print(f"  wrote cortex-still.webp ({(OUT / 'cortex-still.webp').stat().st_size / 1024:.0f} KiB)")

    if args.check:
        args.check.mkdir(parents=True, exist_ok=True)
        views = {"left-lateral": ("L", 0, 0), "left-medial": ("L", 180, 0),
                 "right-lateral": ("R", 180, 0), "right-medial": ("R", 0, 0),
                 "top": (("L", "R"), 0, 90), "front": (("L", "R"), 90, 0)}
        for layer in (False, True):
            tiles = []
            for name, (show, yaw, pitch) in views.items():
                show = show if isinstance(show, tuple) else (show,)
                tile = render(hemis, view, palette, lit, layer, 1000, 800, yaw, pitch, show)
                tiles.append(downsample(tile, (500, 400)))
            sheet = Image.new("RGBA", (1500, 800), (*PAPER_RGB, 255))
            for i, t in enumerate(tiles):
                sheet.alpha_composite(t, ((i % 3) * 500, (i // 3) * 400))
            sheet.save(args.check / f"sheet-{'layer' if layer else 'networks'}.png")
        print(f"  check renders in {args.check}")


if __name__ == "__main__":
    main()
