import io
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import receive


class PublishTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.live = root / 'current'
        self.old = root / 'releases' / 'manual'
        self.old.mkdir(parents=True)
        self.live.symlink_to(self.old)
        patches = patch.multiple(receive, ROOT=root, RELEASES=self.old.parent, LIVE=self.live)
        patches.start()
        self.addCleanup(patches.stop)

    def archive(self):
        stream = io.BytesIO()
        with tarfile.open(fileobj=stream, mode='w:gz') as tar:
            for name in ('index.html', 'style.css', 'games.js', 'app.js', 'play/test/index.html'):
                entry = tarfile.TarInfo(name)
                entry.size = 4
                tar.addfile(entry, io.BytesIO(b'game'))
        stream.seek(0)
        return stream

    def test_invalid_package_keeps_previous_release(self):
        with self.assertRaises(tarfile.TarError):
            receive.publish('a' * 40, io.BytesIO(b'broken'))
        self.assertEqual(self.live.resolve(), self.old.resolve())

    def test_mismatch_rolls_back(self):
        with patch.object(receive.subprocess, 'check_output', return_value=b'wrong'):
            with self.assertRaisesRegex(ValueError, 'Live content differs'):
                receive.publish('b' * 40, self.archive())
        self.assertEqual(self.live.resolve(), self.old.resolve())

    def test_verified_release_becomes_live(self):
        with patch.object(receive.subprocess, 'check_output', return_value=b'game'):
            receive.publish('c' * 40, self.archive())
        self.assertNotEqual(self.live.resolve(), self.old.resolve())
        self.assertTrue((self.live / 'play/test/index.html.gz').is_file())


if __name__ == '__main__':
    unittest.main()
