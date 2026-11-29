#!/usr/bin/env python3
"""Checks start.py's stale-service detection without starting anything."""
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import start


class StaleTest(unittest.TestCase):
    def test_binary_newer_than_process_is_stale(self):
        with tempfile.NamedTemporaryFile() as binary:
            path = Path(binary.name)
            started = time.strftime('%a %b %d %H:%M:%S %Y', time.localtime(time.time() - 3600))
            self.assertTrue(start.stale({'started': started}, path))
            os.utime(path, (time.time() - 7200, time.time() - 7200))
            self.assertFalse(start.stale({'started': started}, path))

    def test_padded_day_parses(self):
        self.assertFalse(start.stale({'started': 'Tue Nov  3 10:30:48 2099'}, Path(__file__)))

    def test_missing_binary_is_not_stale(self):
        self.assertFalse(start.stale({'started': 'Fri Oct 30 07:03:16 2026'}, Path('/nonexistent/dataprobe-server')))


if __name__ == '__main__':
    unittest.main()
