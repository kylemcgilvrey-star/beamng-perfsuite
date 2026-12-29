#!/usr/bin/env python3
"""Packs made-up mods with tools/publish_kart.py, in a folder of its own. Publishes nothing."""
import json, os, shutil, subprocess, sys, tempfile, zipfile

here = os.path.dirname(os.path.abspath(__file__))
top = tempfile.mkdtemp()
os.makedirs(f'{top}/tools')
os.makedirs(f'{top}/karts')
shutil.copy(f'{here}/../tools/publish_kart.py', f'{top}/tools')
failed = 0


def that(ok, what):
    global failed
    failed += not ok
    print('ok  ' if ok else 'FAIL', what)


def run(*args):
    r = subprocess.run([sys.executable, f'{top}/tools/publish_kart.py', *args], capture_output=True, text=True)
    return r.returncode, r.stdout + r.stderr


def mod(name, *cars, extra=()):
    file = f'{top}/{name}.zip'
    with zipfile.ZipFile(file, 'w') as z:
        for c in cars:
            z.writestr(f'vehicles/{c}/info.json', json.dumps({'Name': c.title(), 'Description': 'About ' + c}))
            z.writestr(f'vehicles/{c}/default.jpg', c)
        for n in extra:
            z.writestr(n, 'x')
    return file


def packed():
    """The zips a dry run makes, by mod."""
    code, said = run('publish', '--dry-run')
    that(code == 0, 'they are packed' + ('' if code == 0 else ': ' + said))
    files = [line.split('.zip, ')[0] + '.zip' for line in said.splitlines() if '.zip, ' in line]
    return {os.path.basename(f).rsplit('-', 1)[0]: zipfile.ZipFile(f) for f in files}, said


add = lambda file, version, *more: run('add', file, version, '--notes', '- New', *more)

that(add(mod('my_kart', 'my_kart', 'baja'), '1.0')[0] == 0, 'a mod named like its car')
that('vehicle' not in json.load(open(f'{top}/karts/my_kart.json')), 'says nothing about the folder')
that(add(mod('shelby_x', 'x427', extra=['art/sound/a.wav']), '1.0', '--name', 'Shelby X')[0] == 0, 'a mod whose car has another name')
that(json.load(open(f'{top}/karts/shelby_x.json'))['vehicle'] == 'x427', 'its folder is found')
that(open(f'{top}/karts/shelby_x/vehicles/shelby_x/default.jpg').read() == 'x427', "the hub's picture is where it looks for it")

zips, said = packed()
names = zips['shelby_x'].namelist()
that(sorted(names) == ['art/sound/a.wav', 'mod_info/SHELBYX/icon.jpg', 'mod_info/SHELBYX/info.json', 'vehicles/x427/default.jpg', 'vehicles/x427/info.json'], 'the picture is not in the zip twice')
info = json.loads(zips['shelby_x'].read('mod_info/SHELBYX/info.json'))
that(info['version_string'] == '1.0' and info['title'] == 'Shelby X', 'the zip knows its version')
that('mod_info/MYKART/icon.jpg' in zips['my_kart'].namelist() and 'vehicles/my_kart/default.jpg' in zips['my_kart'].namelist(), 'the kart is as before')
that(said.count('Also in it: nothing') == 1 and 'Also in it: Baja' in said, 'only other cars get a card of their own')

that(add(mod('shelby_x', 'x427'), '1.0')[0] != 0, 'the same number again is refused')
that(add(mod('shelby_x', 'x427'), '1.1')[0] == 0, 'a newer one goes in')
now = json.load(open(f'{top}/karts/shelby_x.json'))
that(now['name'] == 'Shelby X' and now['version'] == '1.1' and not os.path.exists(f'{top}/karts/shelby_x/art'), 'keeps its name and drops old files')
that(add(mod('two', 'a1', 'b1'), '1.0')[0] != 0, 'with two cars it asks which')
that(add(mod('two', 'a1', 'b1'), '1.0', '--vehicle', 'b1')[0] == 0, 'and takes the answer')
that('Also in it: A1' in packed()[1], 'the other one has its own card')
that(add(mod('bad', 'c1', extra=['x.exe']), '1.0')[0] != 0, 'programs are refused')

shutil.rmtree(top)
sys.exit(1 if failed else 0)
