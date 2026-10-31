"""Pure release metadata/document rules; package checks use real native artifacts in CI."""
import os
import unittest
from desktop_release import START, END, TARGETS, metadata, render, update_readme, transient_bundle_failure


class ReleaseTests(unittest.TestCase):
    def test_readme_preserves_main_and_replaces_only_generated_builds(self):
        original = '# App\n\nHuman documentation.\n'
        first = update_readme(original, 'first')
        self.assertIn(original.strip(), first)
        self.assertEqual(first.count(START), 1)
        second = update_readme(first+'\nHuman footer.\n', 'second')
        self.assertNotIn('first', second)
        self.assertIn('second', second)
        self.assertTrue(second.endswith('Human footer.\n'))
        with self.assertRaises(AssertionError): update_readme(START, 'unsafe')
        with self.assertRaises(AssertionError): update_readme(END+START, 'unsafe')

    def test_only_macos_disk_eject_races_are_retryable(self):
        detail = 'hdiutil: could not eject disk2 - Resource busy'
        self.assertTrue(transient_bundle_failure('x86_64-apple-darwin',detail))
        self.assertFalse(transient_bundle_failure('x86_64-pc-windows-msvc',detail))
        self.assertFalse(transient_bundle_failure('x86_64-apple-darwin','invalid code signature'))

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
