#!/usr/bin/env python3
"""Puts a new version of a kart in everyone's hub.

    tools/publish_kart.py kyle_gokart.zip 11.0 --notes "- New textures"

The zip is the mod, named after its folder in vehicles/. Its version goes into the zip, the zip goes to the release "karts" on GitHub, and
the release's text then says that this version is out (read by installer/Karts.cs). Until that last step nobody sees anything new.
--dry-run only makes the zip. Needs the GitHub command line tool, signed in.
"""
import argparse, copy, datetime, json, os, re, subprocess, sys, zipfile

REPO = 'kylemcgilvrey-star/beamng-perfsuite'
TAG = 'karts'
PROGRAMS = ('.exe', '.dll', '.bat', '.cmd', '.ps1', '.msi', '.scr', '.vbs', '.com', '.asi', '.addon64')   # the hub refuses these
INTRO = 'The karts in the BeamNG Mods Hub, under New mods. The hub installs them and keeps them up to date.'


def number(version):
    return tuple(int(n) for n in version.split('.'))


def pack(source, version, out, name=None, about=None):
    """Copies the zip with a mod_info that carries the version. Returns what the release says about it."""
    kart = os.path.splitext(os.path.basename(source))[0]
    if not re.fullmatch(r'[a-z0-9_]{1,60}', kart):
        sys.exit(f'{kart}: the name may only have small letters, digits and _')
    with zipfile.ZipFile(source) as z:
        names = z.namelist()
        if z.testzip():
            sys.exit('The zip is damaged')
        if f'vehicles/{kart}/info.json' not in names:
            sys.exit(f'There is no vehicles/{kart}/info.json in the zip')
        if bad := [n for n in names if n.lower().endswith(PROGRAMS)]:
            sys.exit(f'The hub refuses zips with programs: {bad}')
        car = json.loads(z.read(f'vehicles/{kart}/info.json'))
        name, about = name or car['Name'], about or car.get('Description', '')
        mod = kart.replace('_', '').upper()
        info = {'name': name, 'title': name, 'tagid': mod, 'version_string': version, 'username': car.get('Author', ''), 'tag_line': about, 'message': about}
        file = os.path.join(out, f'{kart}-{version}.zip')
        os.makedirs(out, exist_ok=True)
        with zipfile.ZipFile(file, 'w', zipfile.ZIP_DEFLATED) as to:
            for i in z.infolist():
                if not i.filename.startswith('mod_info/'):
                    to.writestr(copy.copy(i), z.read(i), zipfile.ZIP_DEFLATED)   # writing changes the entry
            to.writestr(f'mod_info/{mod}/info.json', json.dumps(info, indent=2))
            if f'vehicles/{kart}/default.jpg' in names:
                to.writestr(f'mod_info/{mod}/icon.jpg', z.read(f'vehicles/{kart}/default.jpg'))
    return file, {'id': kart, 'name': name, 'about': about, 'version': version, 'date': datetime.date.today().isoformat(), 'file': os.path.basename(file)}


def listed(body):
    m = re.search(r'<!--\s*karts:(.*?)-->', body or '', re.S)
    return json.loads(m[1]) if m else []


def text(karts):
    # A > would let the notes end the comment early.
    data = json.dumps(karts).replace('<', '\\u003c').replace('>', '\\u003e')
    return INTRO + ''.join(f'\n\n### {k["name"]} {k["version"]}\n\n{k["notes"]}' for k in karts) + f'\n\n<!-- karts:{data} -->\n'


def api(method, path, data=None, file=None, kind=None):
    cmd = ['gh', 'api', '-X', method, path]
    if file:
        cmd += ['-H', f'Content-Type: {kind}', '--input', file]
    elif data is not None:
        cmd += ['--input', '-']
    r = subprocess.run(cmd, input=json.dumps(data).encode() if data is not None else None, capture_output=True)
    if r.returncode:
        if method == 'GET' and b'404' in r.stderr:
            return None
        sys.exit(f'{method} {path}: {r.stderr.decode()}')
    return json.loads(r.stdout) if r.stdout.strip() else None


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('zip')
    p.add_argument('version', help='like 11.0, higher than the last one')
    p.add_argument('--notes', required=True, help="what's new, shown in the hub")
    p.add_argument('--name')
    p.add_argument('--about')
    p.add_argument('--out', default='out')
    p.add_argument('--dry-run', action='store_true')
    a = p.parse_args()
    if not re.fullmatch(r'\d{1,6}(\.\d{1,6}){1,3}', a.version):
        sys.exit('The version needs two to four numbers, like 11.0')
    file, kart = pack(a.zip, a.version, a.out, a.name, a.about)
    kart['notes'] = a.notes
    print(f'{file}, {os.path.getsize(file) / 1e6:.1f} MB')
    if a.dry_run:
        return print(text([kart]))

    release = api('GET', f'repos/{REPO}/releases/tags/{TAG}') or api('POST', f'repos/{REPO}/releases', {
        'tag_name': TAG, 'name': 'Karts', 'body': INTRO, 'prerelease': True, 'make_latest': 'false'})   # never "latest": that is the suite's
    karts = listed(release['body'])
    old = next((k for k in karts if k['id'] == kart['id']), None)
    if old and number(old['version']) >= number(a.version):
        sys.exit(f'Version {old["version"]} is out already. The new one needs a higher number')
    for left in release['assets']:   # from a try that stopped halfway
        if left['name'] == kart['file']:
            api('DELETE', f'repos/{REPO}/releases/assets/{left["id"]}')
    up = api('POST', f'https://uploads.github.com/repos/{REPO}/releases/{release["id"]}/assets?name={kart["file"]}', file=file, kind='application/zip')
    if up['state'] != 'uploaded' or up['size'] != os.path.getsize(file) or not (up.get('digest') or '').startswith('sha256:'):
        sys.exit(f'The upload went wrong: {up}')
    api('PATCH', f'repos/{REPO}/releases/{release["id"]}', {'body': text([k for k in karts if k['id'] != kart['id']] + [kart]), 'prerelease': True, 'make_latest': 'false'})
    print(f'{kart["name"]} {a.version} is out')
    # The version before stays for hubs that are downloading it right now.
    for gone in release['assets']:
        if re.fullmatch(re.escape(kart['id']) + r'-[\d.]+\.zip', gone['name']) and gone['name'] not in (kart['file'], old and old['file']):
            api('DELETE', f'repos/{REPO}/releases/assets/{gone["id"]}')


if __name__ == '__main__':
    main()
