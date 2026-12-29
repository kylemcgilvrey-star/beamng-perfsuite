#!/usr/bin/env python3
"""The karts in the hub, and cars.

    tools/publish_kart.py add kyle_gokart.zip 11.0 --notes "- New textures"
    tools/publish_kart.py publish [--dry-run]

add unpacks a mod's zip to karts/<name>/, with its version and notes in karts/<name>.json. <name> is the zip's name, and stays the same
for good: the hub knows an installed mod by it. When the car's folder in vehicles/ is called something else, add finds it, or --vehicle
says which. Once that is on main, .github/workflows/karts.yml runs publish: each mod with a higher number than the one that is out is
packed and goes to the release "karts" on GitHub, and the release's text then says it is out (read by installer/Karts.cs). Until
that last step nobody sees anything new.
"""
import argparse, datetime, json, os, re, shutil, subprocess, sys, tempfile, time, zipfile

REPO = 'kylemcgilvrey-star/beamng-perfsuite'
TAG = 'karts'
PROGRAMS = ('.exe', '.dll', '.bat', '.cmd', '.ps1', '.msi', '.scr', '.vbs', '.com', '.asi', '.addon64')   # the hub refuses these
INTRO = 'The karts and cars in the BeamNG Mods Hub, under From the maker. The hub installs them and keeps them up to date.'


def number(version):
    return tuple(int(n) for n in version.split('.'))


def add(source, version, notes, name, about, vehicle=None):
    kart = os.path.splitext(os.path.basename(source))[0]
    if not re.fullmatch(r'[a-z0-9_]{1,60}', kart):
        sys.exit(f'{kart}: the name may only have small letters, digits and _')
    if not re.fullmatch(r'\d{1,6}(\.\d{1,6}){1,3}', version):
        sys.exit('The version needs two to four numbers, like 11.0')
    about_file, folder = f'karts/{kart}.json', f'karts/{kart}'
    before = json.load(open(about_file, encoding='utf-8')) if os.path.exists(about_file) else {}
    if before and number(before['version']) >= number(version):
        sys.exit(f'Version {before["version"]} is there already. The new one needs a higher number')
    with zipfile.ZipFile(source) as z:
        if z.testzip():
            sys.exit('The zip is damaged')
        names = [n for n in z.namelist() if not n.endswith('/')]
        vehicle = vehicle or before.get('vehicle') or main_vehicle(kart, names)
        check(vehicle, names)
        if vehicle != kart and any(n.startswith(f'vehicles/{kart}/') for n in names):
            sys.exit(f'vehicles/{kart}/ is in the zip, but the car is vehicles/{vehicle}/: the hub needs that first name for its picture')
        car = json.loads(z.read(f'vehicles/{vehicle}/info.json'))
        shutil.rmtree(folder, ignore_errors=True)
        for n in names:
            if not n.startswith('mod_info/'):   # made when it is packed
                z.extract(n, folder)
        if vehicle != kart and f'vehicles/{vehicle}/default.jpg' in names:   # the hub looks for a mod's picture under the mod's name
            os.makedirs(f'{folder}/vehicles/{kart}')
            shutil.copyfile(f'{folder}/vehicles/{vehicle}/default.jpg', f'{folder}/{picture(kart)}')
    said = {'name': name or before.get('name') or car['Name'], 'about': about or before.get('about') or car.get('Description', ''), 'author': car.get('Author', ''), 'version': version, 'notes': notes}
    if vehicle != kart:
        said['vehicle'] = vehicle
    with open(about_file, 'w', encoding='utf-8') as f:
        f.write(json.dumps(said, indent=2, ensure_ascii=False) + '\n')
    print(f'{folder} is version {version}. Commit it; it goes out once it is on main')


def picture(kart):
    return f'vehicles/{kart}/default.jpg'


def main_vehicle(kart, names):
    """The mod's folder in vehicles/. Only a zip with several cars, none named like the zip, has to say which one."""
    all_ = sorted(m[1] for n in names if (m := re.fullmatch(r'vehicles/([^/]+)/info\.json', n)))
    if kart in all_ or not all_:
        return kart
    if len(all_) > 1:
        sys.exit(f'Say which one is the main car with --vehicle: {", ".join(all_)}')
    return all_[0]


def check(vehicle, names):
    if f'vehicles/{vehicle}/info.json' not in names:
        sys.exit(f'There is no vehicles/{vehicle}/info.json')
    if bad := [n for n in names if n.lower().endswith(PROGRAMS)]:
        sys.exit(f'The hub refuses mods with programs: {bad}')


def pack(kart, said, out):
    """Makes the zip, with a mod_info that carries the version: the hub compares that."""
    folder, mod, vehicle = f'karts/{kart}', kart.replace('_', '').upper(), said.get('vehicle', kart)
    names = sorted(os.path.relpath(os.path.join(d, f), folder).replace(os.sep, '/') for d, _, files in os.walk(folder) for f in files)
    if vehicle != kart:   # the hub's picture, not the game's: a second folder would look like another car
        names = [n for n in names if n != picture(kart)]
    check(vehicle, names)
    info = {'name': said['name'], 'title': said['name'], 'tagid': mod, 'version_string': said['version'], 'username': said['author'], 'tag_line': said['about'], 'message': said['about']}
    file = os.path.join(out, f'{kart}-{said["version"]}.zip')
    with zipfile.ZipFile(file, 'w', zipfile.ZIP_DEFLATED) as z:
        for n in names:
            if n.endswith(('.dae', '.cdae')):
                # The game uses the ready-made .cdae only when it isn't older than its .dae, and converts the model again when their time is
                # in the future, as this machine's UTC time is on a PC in America. So both always get the same old one.
                i = zipfile.ZipInfo(n, (2013, 7, 3, 12, 0, 0))
                i.compress_type, i.external_attr = zipfile.ZIP_DEFLATED, 0o644 << 16
                with open(os.path.join(folder, n), 'rb') as model:
                    z.writestr(i, model.read())
            else:
                z.write(os.path.join(folder, n), n)
        z.writestr(f'mod_info/{mod}/info.json', json.dumps(info, indent=2))
        if picture(vehicle) in names:
            z.write(f'{folder}/{picture(vehicle)}', f'mod_info/{mod}/icon.jpg')
    print(f'{file}, {os.path.getsize(file) / 1e6:.1f} MB')
    return file


def listed(body, tag=TAG):
    m = re.search(rf'<!--\s*{tag}:(.*?)-->', body or '', re.S)
    return json.loads(m[1]) if m else []


def text(karts, tag=TAG, intro=INTRO):
    # A > would let the notes end the comment early.
    data = json.dumps(karts).replace('<', '\\u003c').replace('>', '\\u003e')
    return intro + ''.join(f'\n\n### {k["name"]} {k["version"]}\n\n{k["notes"]}' for k in karts) + f'\n\n<!-- {tag}:{data} -->\n'


def listing(karts, tag, intro, out):
    with open(os.path.join(out, 'notes.md'), 'w', encoding='utf-8') as f:
        f.write(text(karts, tag, intro))
    gh('release', 'edit', tag, '--repo', REPO, '--prerelease', '--notes-file', f.name)


def cars(kart, vehicle=None):
    """The other cars in the same mod. The hub shows each of them."""
    all_ = []
    for c in sorted(os.listdir(f'karts/{kart}/vehicles')):
        file = f'karts/{kart}/vehicles/{c}/info.json'
        if c not in (kart, vehicle) and re.fullmatch(r'[a-z0-9_]{1,60}', c) and os.path.exists(file):
            i = json.load(open(file, encoding='utf-8'))
            all_.append({'id': c, 'name': i['Name'], 'about': i.get('Description', '')})
    return all_


def gh(*args):
    r = subprocess.run(['gh', *args], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(f'gh {" ".join(args[:3])}: {r.stderr.strip()}')
    return r.stdout


def release(ready=None, tag=TAG):
    # From the whole list, so that a failed question never looks like a release that isn't there. GitHub shows a change after a moment:
    # with ready, it is asked again until that is true.
    for _ in range(12):
        r = next((r for r in json.loads(gh('api', f'repos/{REPO}/releases?per_page=100')) if r['tag_name'] == tag), None)
        if not ready or r and ready(r):
            return r
        time.sleep(5)
    sys.exit("GitHub doesn't show the change to the release")


def publish(dry):
    karts = {f[:-5]: json.load(open(f'karts/{f}', encoding='utf-8')) for f in sorted(os.listdir('karts')) if f.endswith('.json')}
    out = tempfile.mkdtemp()
    if dry:
        for kart, said in karts.items():
            pack(kart, said, out)
            print('Also in it:', ', '.join(c['name'] for c in cars(kart, said.get('vehicle'))) or 'nothing')
        return
    now = release()
    if not now:   # never "latest": that is the suite's
        gh('release', 'create', TAG, '--repo', REPO, '--prerelease', '--latest=false', '--title', 'Karts', '--notes', INTRO)
        now = release(lambda r: True)
    for kart, said in karts.items():
        others = cars(kart, said.get('vehicle'))
        all_ = listed(now['body'])
        old = next((k for k in all_ if k['id'] == kart), None)
        if old and number(old['version']) >= number(said['version']):
            print(f'{kart} {old["version"]} is out already')
            if old['version'] == said['version'] and old.get('cars', []) != others:
                listing([{**k, 'cars': others} if k is old else k for k in all_], TAG, INTRO, out)
                now = release(lambda r: any(k['id'] == kart and k.get('cars') == others for k in listed(r['body'])))
                print('Its list of cars is new')
            continue
        file = pack(kart, said, out)
        name = os.path.basename(file)
        gh('release', 'upload', TAG, file, '--repo', REPO, '--clobber')
        now = release(lambda r: any(a['name'] == name and a['state'] == 'uploaded' and a['size'] == os.path.getsize(file) for a in r['assets']))
        up = next(a for a in now['assets'] if a['name'] == name)
        if up['state'] != 'uploaded' or up['size'] != os.path.getsize(file) or not (up.get('digest') or '').startswith('sha256:'):
            sys.exit(f'The upload went wrong: {up}')   # the hub needs the checksum
        new = {'id': kart, 'name': said['name'], 'about': said['about'], 'version': said['version'], 'date': datetime.date.today().isoformat(), 'file': name, 'cars': others, 'notes': said['notes']}
        listing([k for k in all_ if k['id'] != kart] + [new], TAG, INTRO, out)
        print(f'{said["name"]} {said["version"]} is out')
        # The version before stays for hubs that are downloading it right now.
        for a in now['assets']:
            if re.fullmatch(re.escape(kart) + r'-[\d.]+\.zip', a['name']) and a['name'] not in (name, old and old['file']):
                gh('release', 'delete-asset', TAG, a['name'], '--repo', REPO, '--yes')
        now = release(lambda r: any(k['id'] == kart and k['version'] == said['version'] for k in listed(r['body'])))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    what = p.add_subparsers(dest='what', required=True)
    a = what.add_parser('add')
    a.add_argument('zip')
    a.add_argument('version', help='like 11.0, higher than the last one')
    a.add_argument('--notes', required=True, help="what's new, shown in the hub")
    a.add_argument('--name')
    a.add_argument('--about')
    a.add_argument('--vehicle', help='the main car\'s folder in vehicles/, when the zip has several and none is named like it')
    what.add_parser('publish').add_argument('--dry-run', action='store_true', help='only make the zips')
    o = p.parse_args()
    source = os.path.abspath(o.zip) if o.what == 'add' else None
    os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
    add(source, o.version, o.notes, o.name, o.about, o.vehicle) if source else publish(o.dry_run)


if __name__ == '__main__':
    main()
