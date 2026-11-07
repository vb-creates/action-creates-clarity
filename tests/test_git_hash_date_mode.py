"""Only new hash/date projection checks; synthetic repositories and in-memory envelopes."""
import json,unittest
from unittest.mock import patch
from test_linked_git_context import LinkedGitTests
from test_today_project_context import EnvelopeTests
from src import local_git_adapter as git


class HashDateTests(unittest.TestCase):
    def test_dispatched_command_never_requests_subject_and_legacy_profile_is_preserved(self):
        f=LinkedGitTests();f.setUp();self.addCleanup(f.doCleanups)
        allowlist=git._ALLOWED_GIT_COMMANDS;run=git.subprocess.run;commands=[]
        def observe(*args,**kwargs):
            command=args[0];commands.append(command)
            self.assertFalse(any('%s' in str(part) or '%B' in str(part) or '%b' in str(part) for part in command))
            return run(*args,**kwargs)
        with patch.object(git.subprocess,'run',side_effect=observe):
            result=git.collect_authorized_linked_git(f.grant,f.check,hash_and_date_only=True)
        self.assertEqual(set(result['evidence']['repository']['latest_commit']),{'hash','timestamp'})
        self.assertEqual(result['provenance']['collection_mode'],'hash_date_only')
        self.assertTrue(any('--format=%H%x00%cI' in command for command in commands))
        self.assertNotIn('Synthetic initial observation',json.dumps(result))
        self.assertEqual(git._ALLOWED_GIT_COMMANDS,allowlist)
        self.assertIn('message',f.collect()['evidence']['repository']['latest_commit'])

    def test_projection_cannot_add_an_operation_or_arbitrary_format(self):
        with patch.object(git.subprocess,'run') as execute:
            for args in [('rev-parse','HEAD'),('log','-1','--format=%H%x00%cI'),('show','HEAD')]:
                with self.assertRaises(git.LocalGitSnapshotError):git._git_bytes(None,*args,hash_and_date_only=True)
            execute.assert_not_called()

    def test_subject_free_observation_is_accepted_without_invented_message(self):
        f=EnvelopeTests();f.setUp()
        del f.value['records'][0]['data']['repository']['latest_commit']['message']
        e=f.envelope();payload=e.selected(f.owner,e.sha256)
        commit=payload['entries'][0]['data']['repository']['latest_commit']
        self.assertEqual(set(commit),{'hash','timestamp'})


if __name__=='__main__':unittest.main()
