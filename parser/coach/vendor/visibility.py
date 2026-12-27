"""Line-of-sight checks against map collision meshes.

Rays are traced with trimesh (Embree backend when `embreex` is installed). Smoke clouds are modelled as spheres.
"""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

import numpy as np

# One <map>.npz per map (vertices, faces, in game units). Not included: the geometry is Valve's. See README.md.
MAPS_DIR = Path(os.environ.get("MAP_GEOMETRY_DIR", Path(__file__).resolve().parents[2] / "maps"))
SMOKE_RADIUS = 144.0
SMOKE_SECONDS = 20.0
_EPS = 2.0  # don't count hits right at the target point as blocking


@lru_cache(maxsize=4)
def load(map_name: str):
    """Return a trimesh ray intersector for the map, or None when we have no geometry for it."""
    path = MAPS_DIR / f"{map_name}.npz"
    if not path.exists():
        return None
    import trimesh

    data = np.load(path)
    mesh = trimesh.Trimesh(vertices=data["vertices"], faces=data["faces"], process=False)
    return mesh.ray


def clear(ray, origins: np.ndarray, targets: np.ndarray, batch: int = 200_000) -> np.ndarray:
    """True where nothing in the map blocks the segment origin -> target."""
    origins = np.asarray(origins, dtype=np.float64)
    targets = np.asarray(targets, dtype=np.float64)
    n = len(origins)
    out = np.ones(n, dtype=bool)
    if n == 0:
        return out
    vec = targets - origins
    length = np.linalg.norm(vec, axis=1)
    ok = length > _EPS
    dirs = np.zeros_like(vec)
    dirs[ok] = vec[ok] / length[ok, None]
    for start in range(0, n, batch):
        sl = slice(start, min(start + batch, n))
        idx = np.nonzero(ok[sl])[0] + start
        if len(idx) == 0:
            continue
        locs, ray_ids, _ = ray.intersects_location(origins[idx], dirs[idx], multiple_hits=False)
        if len(ray_ids) == 0:
            continue
        rays = idx[ray_ids]
        hit_dist = np.linalg.norm(locs - origins[rays], axis=1)
        blocked = hit_dist < length[rays] - _EPS
        out[rays[blocked]] = False
    return out


def smoke_blocks(origins: np.ndarray, targets: np.ndarray, ticks: np.ndarray,
                 smokes: list[tuple[int, int, float, float, float]]) -> np.ndarray:
    """True where an active smoke cloud (start_tick, end_tick, x, y, z) intersects the segment."""
    blocked = np.zeros(len(origins), dtype=bool)
    if not smokes or len(origins) == 0:
        return blocked
    d = targets - origins
    dd = np.einsum("ij,ij->i", d, d)
    dd[dd == 0] = 1.0
    for start, end, x, y, z in smokes:
        active = (ticks >= start) & (ticks <= end)
        if not active.any():
            continue
        c = np.array([x, y, z + 64.0])
        f = c - origins[active]
        t = np.clip(np.einsum("ij,ij->i", f, d[active]) / dd[active], 0.0, 1.0)
        closest = origins[active] + d[active] * t[:, None]
        hit = np.linalg.norm(closest - c, axis=1) < SMOKE_RADIUS
        blocked[np.nonzero(active)[0][hit]] = True
    return blocked
