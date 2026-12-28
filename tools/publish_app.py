#!/usr/bin/env python3
"""The Windows apps in the hub.

    tools/publish_app.py enginelab --setup enginelab/dist/EngineLab-Setup-1.3.0.exe [--picture window.jpg] [--dry-run]

The version is in <app>/package.json, name, text and notes in <app>/hub.json. .github/workflows/enginelab.yml runs this on main after it has
built, installed and tried the app. If the version is higher than the one that is out, the installer goes to the release "apps" on GitHub,
and the release's text then says it is out (read by installer/Apps.cs). Until that last step nobody sees anything new.
"""
import argparse, datetime, json, os, re, shutil, sys, tempfile

from publish_kart import REPO, gh, listing, listed, number, release

TAG = 'apps'
INTRO = 'The Windows apps in the BeamNG Mods Hub, under From the maker. The hub installs them and says when there is a newer one.'


def upload(file, name, now, out):
    copy = os.path.join(out, name)
    shutil.copyfile(file, copy)
    gh('release', 'upload', TAG, copy, '--repo', REPO, '--clobber')
    size = os.path.getsize(copy)
    now = release(lambda r: any(a['name'] == name and a['state'] == 'uploaded' and a['size'] == size for a in r['assets']), TAG)
    if not (next(a for a in now['assets'] if a['name'] == name).get('digest') or '').startswith('sha256:'):
        sys.exit(f'GitHub gave no checksum for {name}')   # the hub refuses it then
    return now


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('app')
    p.add_argument('--setup', required=True)
    p.add_argument('--picture')
    p.add_argument('--dry-run', action='store_true')
    o = p.parse_args()
    said = json.load(open(f'{o.app}/hub.json', encoding='utf-8'))
    version = json.load(open(f'{o.app}/package.json', encoding='utf-8'))['version']
    if not re.fullmatch(r'[a-z0-9_]{1,60}', said['id']) or not re.fullmatch(r'\d+\.\d+\.\d+', version) or version not in os.path.basename(o.setup):
        sys.exit('The id, the version or the installer is not right')
    if os.path.getsize(o.setup) < 1 << 20:
        sys.exit('The installer is too small to be one')
    name, picture = f'{said["id"]}-{version}-setup.exe', f'{said["id"]}-{version}.jpg' if o.picture and os.path.exists(o.picture) else None
    new = {'id': said['id'], 'name': said['name'], 'about': said['about'], 'version': version, 'date': datetime.date.today().isoformat(), 'file': name, 'picture': picture, 'notes': said['notes']}
    print(json.dumps(new, indent=2))
    if o.dry_run:
        return
    now = release(tag=TAG)
    if not now:   # never "latest": that is the suite's
        gh('release', 'create', TAG, '--repo', REPO, '--prerelease', '--latest=false', '--title', 'Apps', '--notes', INTRO)
        now = release(lambda r: True, TAG)
    old = next((a for a in listed(now['body'], TAG) if a['id'] == said['id']), None)
    if old and number(old['version']) >= number(version):
        return print(f'{said["name"]} {old["version"]} is out already')
    out = tempfile.mkdtemp()
    now = upload(o.setup, name, now, out)
    if picture:
        now = upload(o.picture, picture, now, out)
    listing([a for a in listed(now['body'], TAG) if a['id'] != said['id']] + [new], TAG, INTRO, out)
    print(f'{said["name"]} {version} is out')
    # The version before stays for hubs that are downloading it right now.
    keep = {name, picture, old and old['file'], old and old.get('picture')}
    for a in now['assets']:
        if re.fullmatch(re.escape(said['id']) + r'-[\d.]+(-setup\.exe|\.jpg)', a['name']) and a['name'] not in keep:
            gh('release', 'delete-asset', TAG, a['name'], '--repo', REPO, '--yes')


if __name__ == '__main__':
    main()
