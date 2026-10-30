"""Pure release metadata/document rules; package checks use real native artifacts in CI."""
import os
import unittest
from desktop_release import TARGETS, metadata, render


class ReleaseTests(unittest.TestCase):
    def test_versions_and_icons(self):
        _, _, version = metadata()
        self.assertTrue(version)

    def test_complete_matching_builds_are_required(self):
        os.environ.setdefault('GITHUB_REPOSITORY','hyperdimensionalcomputingai/example')
        records=[{'target':t,'platform':label,'commit':'a'*40,'version':'0.1.0','mode':'dry_run','runId':'1'} for t,(label,_) in TARGETS.items()]
        text=render(records,{})
        self.assertIn('without verified publisher signing',text)
        self.assertIn('do not verify the publisher',text)
        with self.assertRaises(AssertionError): render(records[:-1],{})
        records[-1]['commit']='b'*40
        with self.assertRaises(AssertionError): render(records,{})


if __name__=='__main__': unittest.main()
