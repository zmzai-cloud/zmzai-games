#!/usr/bin/python3 -I
"""Forced command for the games-only SSH account. Never execute uploaded code."""
import fcntl
import gzip
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path('/var/www/games')
RELEASES = ROOT / 'releases'
LIVE = ROOT / 'current'
HOST = 'games.zmzai.cloud'


def unpack(stream, target):
    remaining = 256 * 1024 * 1024
    with tarfile.open(fileobj=stream, mode='r|gz') as archive:
        for count, member in enumerate(archive, 1):
            name = Path(member.name)
            if count > 10000 or name.is_absolute() or '..' in name.parts:
                raise ValueError('Invalid path or too many entries')
            path = target / name
            if member.isdir():
                path.mkdir(parents=True, exist_ok=True)
                continue
            remaining -= member.size
            if not member.isfile() or member.size < 0 or remaining < 0:
                raise ValueError('Only regular files up to 256 MiB total allowed')
            path.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(member) as src, path.open('xb') as out:
                shutil.copyfileobj(src, out)
    for name in ('index.html', 'games.js', 'app.js', 'style.css'):
        if not (target / name).is_file() or not (target / name).stat().st_size:
            raise ValueError('Missing ' + name)
    games = list((target / 'play').glob('*/index.html'))
    if not games:
        raise ValueError('No game entries')
    for game in games:
        with game.open('rb') as src, gzip.open(str(game) + '.gz', 'xb', compresslevel=6) as out:
            shutil.copyfileobj(src, out)
    return ['index.html', 'games.js', 'app.js', 'style.css', str(games[0].relative_to(target))]


def switch(target):
    link = ROOT / ('.next-' + str(os.getpid()))
    link.symlink_to(target)
    link.replace(LIVE)


def publish(revision, stream):
    release = Path(tempfile.mkdtemp(prefix='ci-' + revision + '-', dir=RELEASES))
    previous = LIVE.resolve(strict=True)
    try:
        pages = unpack(stream, release)
        release.chmod(0o755)
        switch(release)
        for name in pages:
            url = 'https://' + HOST + '/' + ('' if name == 'index.html' else name.removesuffix('index.html'))
            content = subprocess.check_output([
                'curl', '--resolve', HOST + ':443:127.0.0.1', '--max-time', '15',
                '-fsS', '--compressed', url])
            if hashlib.sha256(content).digest() != hashlib.sha256((release / name).read_bytes()).digest():
                raise ValueError('Live content differs at ' + url)
    except BaseException:
        if LIVE.resolve() == release.resolve():
            switch(previous)
        shutil.rmtree(release)
        raise
    print('Verified', release.name, flush=True)
    old = sorted(RELEASES.glob('ci-*'), key=lambda p: p.stat().st_mtime, reverse=True)
    for path in old[5:]:
        if path not in (release, previous):
            shutil.rmtree(path, ignore_errors=True)


if __name__ == '__main__':
    match = re.fullmatch(r'publish ([0-9a-f]{40})', os.environ.get('SSH_ORIGINAL_COMMAND', ''))
    if not match:
        sys.exit('Only games publishing is enabled')
    os.umask(0o022)
    with (ROOT / '.publish.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        publish(match[1], sys.stdin.buffer)
