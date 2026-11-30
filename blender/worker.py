"""Blender-Worker: baut aus Fotos einen Box-Raum (GLB) und liefert ihn an das Backend.

Start: blender --background --python blender/worker.py -- [flags]
Nur Standardbibliothek + bpy.
"""
import argparse
import json
import os
import shutil
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

try:
    import bpy
except ImportError:  # erlaubt py_compile / Import ausserhalb von Blender
    bpy = None

ROOM_W, ROOM_D, ROOM_H = 5.0, 4.0, 2.6
MAX_TEX = 1024
IMG_EXT = (".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff")
BLOB_API = "https://vercel.com/api/blob"
BLOB_API_VERSION = "13"


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser(prog="worker.py")
    p.add_argument("--base-url", default=os.environ.get("BASE_URL", "http://localhost:3000"))
    p.add_argument("--secret", default=os.environ.get("WORKER_SECRET", "dev-secret"))
    p.add_argument("--blob-token", default=os.environ.get("BLOB_READ_WRITE_TOKEN", ""))
    p.add_argument("--blob-access", default=os.environ.get("BLOB_ACCESS", "public"),
                   choices=["public", "private"])
    p.add_argument("--poll-seconds", type=float, default=5)
    p.add_argument("--once", action="store_true")
    p.add_argument("--local-test", nargs=2, metavar=("DIR", "OUT_GLB"))
    return p.parse_args(argv)


# ---------------------------------------------------------------- HTTP

def http(method, url, headers=None, data=None, timeout=120):
    req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        body = e.read()[:500].decode("utf-8", "replace")
        raise RuntimeError("HTTP %s bei %s %s: %s" % (e.code, method, url, body))


def api(args, method, path, body=None):
    headers = {"x-worker-secret": args.secret}
    data = None
    if body is not None:
        headers["content-type"] = "application/json"
        data = json.dumps(body).encode()
    raw = http(method, args.base_url.rstrip("/") + path, headers, data, 60)
    return json.loads(raw) if raw else {}


def download_photos(urls, folder):
    paths = []
    for i, url in enumerate(urls[:4]):
        ext = os.path.splitext(urllib.parse.urlparse(url).path)[1].lower()
        if ext not in IMG_EXT:
            ext = ".jpg"
        dest = os.path.join(folder, "photo%d%s" % (i, ext))
        with open(dest, "wb") as f:
            f.write(http("GET", url, {"user-agent": "blender-worker"}))
        paths.append(dest)
    if not paths:
        raise RuntimeError("Job enthaelt keine Fotos")
    return paths


def upload_blob(glb_path, job_id, token, access):
    """Spiegelt put() aus @vercel/blob: PUT https://vercel.com/api/blob/?pathname=...
    mit Bearer-Token, x-api-version und x-vercel-blob-access. Antwort-JSON-Feld: url."""
    if not token:
        raise RuntimeError("Kein Blob-Token konfiguriert (--blob-token oder BLOB_READ_WRITE_TOKEN)")
    pathname = "results/%s/room.glb" % job_id
    parts = token.split("_")
    store_id = parts[3] if len(parts) > 3 else ""
    with open(glb_path, "rb") as f:
        data = f.read()
    headers = {
        "authorization": "Bearer " + token,
        "x-api-version": BLOB_API_VERSION,
        "x-vercel-blob-store-id": store_id,
        "x-vercel-blob-access": access,
        "x-content-type": "model/gltf-binary",
        "x-add-random-suffix": "0",
        "x-allow-overwrite": "1",
        "content-type": "model/gltf-binary",
    }
    url = BLOB_API + "/?" + urllib.parse.urlencode({"pathname": pathname})
    res = json.loads(http("PUT", url, headers, data, 300))
    if not res.get("url"):
        raise RuntimeError("Blob-Antwort ohne url: %s" % res)
    return res["url"]


# ---------------------------------------------------------------- Blender

def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.images):
        for item in list(coll):
            coll.remove(item)


def prepare_image(path):
    img = bpy.data.images.load(path)
    w, h = img.size
    longest = max(w, h)
    if longest > MAX_TEX:
        f = MAX_TEX / float(longest)
        img.scale(max(1, int(w * f)), max(1, int(h * f)))
    img.pack()  # sicher einbetten (auch fuer skalierte Bilder)
    return img


def make_material(name, image=None, color=(0.8, 0.8, 0.78, 1.0)):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = 0.9
    if image is not None:
        tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
        tex.image = image
        mat.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = color
    return mat


def make_quad(name, verts, uvs, mat):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], [(0, 1, 2, 3)])
    mesh.update()
    uv = mesh.uv_layers.new(name="UVMap")
    for loop, coord in zip(mesh.loops, uvs):
        uv.data[loop.index].uv = coord
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def build_room(photo_paths, out_glb):
    reset_scene()
    W, D, H = ROOM_W, ROOM_D, ROOM_H
    images = [prepare_image(p) for p in photo_paths]
    uv_full = [(0, 0), (1, 0), (1, 1), (0, 1)]

    c = [(0, 0), (W, 0), (W, D), (0, D)]  # Ecken von oben gesehen, gegen den Uhrzeigersinn
    # Boden (Normale +z) und Decke (Normale -z)
    make_quad("floor", [(x, y, 0) for x, y in c], uv_full,
              make_material("floor", color=(0.55, 0.45, 0.35, 1)))
    make_quad("ceiling", [(x, y, H) for x, y in reversed(c)], uv_full,
              make_material("ceiling", color=(0.92, 0.92, 0.9, 1)))
    # Waende: von innen gesehen ist links = Ecke i+1, rechts = Ecke i.
    # Windung A,B,B',A' ergibt dann eine nach innen zeigende Normale, u laeuft links->rechts (nicht gespiegelt).
    for i in range(4):
        ax, ay = c[(i + 1) % 4]
        bx, by = c[i]
        verts = [(ax, ay, 0), (bx, by, 0), (bx, by, H), (ax, ay, H)]
        img = images[i % len(images)]
        make_quad("wall%d" % i, verts, uv_full, make_material("wall%d" % i, image=img))

    bpy.ops.export_scene.gltf(filepath=out_glb, export_format="GLB",
                              export_image_format="AUTO", use_selection=False)
    if not os.path.isfile(out_glb) or os.path.getsize(out_glb) == 0:
        raise RuntimeError("GLB-Export hat keine Datei erzeugt")
    return out_glb


# ---------------------------------------------------------------- Loop

def process_job(args, job):
    jid = job["id"]
    tmp = tempfile.mkdtemp(prefix="room_%s_" % jid)
    try:
        photos = download_photos(job.get("photoUrls", []), tmp)
        glb = build_room(photos, os.path.join(tmp, "room.glb"))
        url = upload_blob(glb, jid, args.blob_token, args.blob_access)
        api(args, "POST", "/api/jobs/%s/result" % jid,
            {"source": "blender", "type": "glb", "url": url})
        print("[%s] fertig: %s" % (jid, url), flush=True)
    except Exception as e:  # noqa: BLE001
        print("[%s] Fehler: %s" % (jid, e), flush=True)
        try:
            api(args, "POST", "/api/jobs/%s/result" % jid,
                {"source": "blender", "error": str(e)[:500]})
        except Exception as e2:  # noqa: BLE001
            print("[%s] Fehler beim Melden: %s" % (jid, e2), flush=True)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    args = parse_args()
    if args.local_test:
        folder, out = args.local_test
        files = sorted(os.path.join(folder, f) for f in os.listdir(folder)
                       if f.lower().endswith(IMG_EXT))[:4]
        if not files:
            raise SystemExit("Keine Bilder in " + folder)
        build_room(files, os.path.abspath(out))
        print("GLB geschrieben: %s (%d Bytes)" % (out, os.path.getsize(out)), flush=True)
        return
    print("Worker gestartet, Backend %s" % args.base_url, flush=True)
    while True:
        try:
            jobs = api(args, "GET", "/api/jobs?pending=blender").get("jobs", [])
            for job in jobs:
                process_job(args, job)
        except Exception as e:  # noqa: BLE001
            print("Polling-Fehler: %s" % e, flush=True)
        if args.once:
            break
        time.sleep(args.poll_seconds)


if __name__ == "__main__":
    main()
