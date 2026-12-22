"""Packs the game mod. Usage: pack_mod.py <out.zip>. Forward slashes and fixed dates: BeamNG needs the first, repeatable builds the second."""
import os, sys, zipfile
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
version = open(os.path.join(root, "VERSION")).read().strip()
with zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED) as z:
    for folder, dirs, files in sorted(os.walk(os.path.join(root, "mod"))):
        for f in sorted(files):
            path = os.path.join(folder, f)
            info = zipfile.ZipInfo(os.path.relpath(path, os.path.join(root, "mod")).replace(os.sep, "/"), (2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, open(path, encoding="utf-8").read().replace("@VERSION@", version).encode())
