"""Real Git on synthetic repositories only; no databases, real roots or providers."""
import copy,hashlib,json,os,subprocess,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from src import local_git_adapter as git
from src.owner_config import digest


class LinkedGitTests(unittest.TestCase):
    def setUp(self):
        parent=Path(__file__).resolve().parent.parent/'.test-tmp';parent.mkdir(exist_ok=True)
        self.tmp=tempfile.TemporaryDirectory(prefix='linked-context-',dir=parent);self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.base=self.root/'base';self.work=self.root/'linked';self.other=self.root/'other'
        self.env={k:v for k,v in os.environ.items() if not k.startswith('GIT_')}
        self.env.update(GIT_CONFIG_GLOBAL=os.devnull,GIT_CONFIG_SYSTEM=os.devnull,GIT_CONFIG_NOSYSTEM='1',GIT_TERMINAL_PROMPT='0')
        self.run_git(self.root,'init','-b','main',str(self.base))
        (self.base/'README.md').write_text('Synthetic initial text.\n',encoding='utf8')
        self.run_git(self.base,'add','README.md')
        self.run_git(self.base,'-c','user.name=Synthetic','-c','user.email=synthetic@example.invalid','commit','-m','Synthetic initial observation')
        self.run_git(self.base,'worktree','add','-b','current',str(self.work))
        self.run_git(self.base,'worktree','add','-b','other',str(self.other))
        self.common=self.base/'.git'
        self.gitdir=Path(self.run_git(self.work,'rev-parse','--absolute-git-dir').stdout.decode().strip())
        self.value={'version':1,'source_id':'synthetic-git','project_owner':'history','project_id':'acc-fixture','consumer_owner':'native-fixture',
            'manifest_sha256':'a'*64,'authorization_revision':3,'repository_path':str(self.work),'git_dir':str(self.gitdir),'common_dir':str(self.common),
            'purpose':'today_project_context','scopes':['repository_metadata','working_tree_status'],
            'identities':{name:[str(path.stat().st_dev),str(path.stat().st_ino)] for name,path in [('repository',self.work),('git_file',self.work/'.git'),('git_dir',self.gitdir),('common_dir',self.common)]},
            'pointer_hashes':{name:hashlib.sha256(path.read_bytes()).hexdigest() for name,path in [('git_file',self.work/'.git'),('commondir',self.gitdir/'commondir'),('gitdir',self.gitdir/'gitdir')]}}
        self.grant=git.LinkedWorktreeGrant(self.value,digest(self.value));self.active=True;self.bindings=[]

    def run_git(self,root,*args):
        return subprocess.run(['git','--no-optional-locks','-C',str(root),*args],env=self.env,check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)

    def check(self,binding):
        self.bindings.append(binding)
        return self.active and binding==self.value

    def collect(self):return git.collect_authorized_linked_git(self.grant,self.check)

    def test_default_stays_disconnected_and_denied_before_git_execution(self):
        with patch.object(git.subprocess,'run') as command:
            with self.assertRaises(git.LocalGitSnapshotError):git._authorized_git_root(str(self.work))
            command.assert_not_called()
        self.active=False
        with patch.object(git,'_preflight_linked_metadata') as read:
            with self.assertRaises(PermissionError):self.collect()
            read.assert_not_called()

    def test_actual_linked_worktree_observation_and_provenance_are_read_only(self):
        original={p:p.read_bytes() for p in [self.work/'.git',self.gitdir/'HEAD',self.gitdir/'index',self.gitdir/'commondir',self.gitdir/'gitdir',self.common/'config']}
        (self.work/'README.md').write_text('A changed synthetic thought with different length.\n',encoding='utf8')
        value=self.collect()
        self.assertEqual(value['evidence']['repository']['branch'],'current')
        self.assertEqual(value['evidence']['working_tree']['changes'],[{'status':' M','paths':['README.md']}])
        self.assertEqual(value['provenance']['source_id'],'synthetic-git');self.assertEqual(value['provenance']['authorization_revision'],3)
        self.assertEqual(value['provenance']['project_owner'],'history')
        for p,data in original.items():self.assertEqual(p.read_bytes(),data)
        self.assertTrue(git.revalidate_linked_git_snapshot(self.grant,value,self.check))
        self.assertNotIn(str(self.common),json.dumps(value))

    def test_other_worktree_metadata_and_contents_are_not_visited(self):
        other_dir=Path(self.run_git(self.other,'rev-parse','--absolute-git-dir').stdout.decode().strip())
        sentinel=self.root/'unrelated-source';sentinel.write_text('UNRELATED_PRIVATE_SENTINEL',encoding='utf8')
        os.link(sentinel,other_dir/'unrelated-hardlink')
        (self.other/'README.md').write_text('UNRELATED_PRIVATE_SENTINEL',encoding='utf8')
        original=git.os.scandir;visited=[]
        def scan(path):
            visited.append(Path(path));self.assertNotEqual(Path(path),other_dir)
            return original(path)
        with patch.object(git.os,'scandir',side_effect=scan):value=self.collect()
        self.assertNotIn(other_dir,visited);self.assertNotIn('UNRELATED_PRIVATE_SENTINEL',json.dumps(value))
        self.assertEqual(value['evidence']['repository']['branch'],'current')

    def test_pointer_backlink_and_common_root_swaps_fail_closed(self):
        for path,replacement in [(self.work/'.git','gitdir: '+str(self.common/'worktrees'/'other')+'\n'),
                (self.gitdir/'commondir',str(self.root)+'\n'),(self.gitdir/'gitdir',str(self.other/'.git')+'\n')]:
            before=path.read_bytes()
            with path.open('r+b') as f:f.write(replacement.encode('utf8'));f.truncate()
            with patch.object(git.subprocess,'run') as command:
                with self.assertRaises(git.LocalGitSnapshotError):self.collect()
                command.assert_not_called()
            with path.open('r+b') as f:f.write(before);f.truncate()
        wrong=copy.deepcopy(self.value);wrong['identities']['common_dir'][1]=str(int(wrong['identities']['common_dir'][1])+1)
        with self.assertRaises(git.LocalGitSnapshotError):git.collect_authorized_linked_git(git.LinkedWorktreeGrant(wrong,digest(wrong)),lambda _:True)

    def test_shared_and_selected_configs_cannot_include_unapproved_files(self):
        for file in (self.common/'config',self.gitdir/'config.worktree'):
            original=file.read_bytes() if file.exists() else None
            with file.open('ab') as f:f.write(b'\n[include]\n path = NEVER_OPEN_THIS_FILE\n')
            with patch.object(git.subprocess,'run') as command:
                with self.assertRaises(git.LocalGitSnapshotError):self.collect()
                command.assert_not_called()
            if original is None:file.unlink()
            else:file.write_bytes(original)

    def test_per_worktree_core_worktree_and_inherited_redirects_cannot_change_root(self):
        self.run_git(self.base,'config','extensions.worktreeConfig','true')
        (self.gitdir/'config.worktree').write_text('[core]\n worktree = '+self.other.as_posix()+'\n',encoding='utf8')
        with patch.dict(os.environ,{'GIT_DIR':str(self.common),'GIT_WORK_TREE':str(self.other),'GIT_INDEX_FILE':str(self.common/'index')}):
            result=self.collect()
        self.assertEqual(result['evidence']['repository']['branch'],'current')
        self.assertNotIn(str(self.other),json.dumps(result))

    def test_revocation_and_metadata_change_during_command_discard_result(self):
        run=git.subprocess.run
        def revoked(*args,**kwargs):
            result=run(*args,**kwargs);self.active=False;return result
        with patch.object(git.subprocess,'run',side_effect=revoked):
            with self.assertRaises(PermissionError):self.collect()
        self.active=True
        def changed(*args,**kwargs):
            result=run(*args,**kwargs)
            with (self.gitdir/'HEAD').open('ab') as f:f.write(b'\n')
            return result
        with patch.object(git.subprocess,'run',side_effect=changed):
            with self.assertRaises(git.LocalGitSnapshotError):self.collect()

    def test_reviewed_snapshot_rejects_new_working_tree_state_and_wrong_revision(self):
        result=self.collect()
        (self.work/'README.md').write_text('Changed after the request was reviewed.\n',encoding='utf8')
        with self.assertRaises(BlockingIOError):git.revalidate_linked_git_snapshot(self.grant,result,self.check)
        self.active=False
        with self.assertRaises(PermissionError):git.revalidate_linked_git_snapshot(self.grant,result,self.check)
        tampered=copy.deepcopy(result);tampered['provenance']['authorization_revision']=4
        with self.assertRaises(PermissionError):git.revalidate_linked_git_snapshot(self.grant,tampered,lambda _:True)

    def test_shared_budget_hardlinks_and_nonlocal_roots_fail_before_git_dispatch(self):
        with patch.object(git,'_GIT_METADATA_ENTRY_LIMIT',1),patch.object(git.subprocess,'run') as command:
            with self.assertRaises(git.LocalGitSnapshotError):self.collect()
            command.assert_not_called()
        from src import codex_activity_adapter
        with patch.object(codex_activity_adapter,'_require_local_volume',side_effect=ValueError('nonlocal')),patch.object(git.subprocess,'run') as command:
            with self.assertRaises(git.LocalGitSnapshotError):self.collect()
            command.assert_not_called()
        private=self.root/'outside-file';private.write_text('Not authorized to follow',encoding='utf8')
        os.link(private,self.gitdir/'unsupported-hardlink')
        with patch.object(git.subprocess,'run') as command:
            with self.assertRaises(git.LocalGitSnapshotError):self.collect()
            command.assert_not_called()

    def test_alternate_object_store_is_refused_without_reading_its_contents(self):
        info=self.common/'objects/info';info.mkdir(exist_ok=True)
        (info/'alternates').write_text(str(self.root/'NEVER_OPEN_OBJECTS'),encoding='utf8')
        with patch.object(git.subprocess,'run') as command:
            with self.assertRaises(git.LocalGitSnapshotError):self.collect()
            command.assert_not_called()

    def test_ordinary_and_linked_readers_share_disabled_hooks_and_metadata_only_collection(self):
        import sys
        marker=self.root/'COMMAND_MUST_NOT_RUN'
        helper=self.root/'probe.py';helper.write_text('from pathlib import Path\nPath('+repr(str(marker))+').write_text("unsafe command executed")\n',encoding='utf8')
        command='"'+Path(sys.executable).as_posix()+'" "'+helper.as_posix()+'"'
        self.run_git(self.base,'config','core.fsmonitor',command)
        self.run_git(self.base,'config','filter.synthetic.clean',command)
        (self.work/'.gitattributes').write_text('README.md filter=synthetic\n',encoding='utf8')
        (self.work/'README.md').write_text('Changed tracked file, metadata only.\n',encoding='utf8')
        result=self.collect()
        self.assertEqual(result['evidence']['working_tree']['changes'],[{'status':' M','paths':['README.md']}])
        ordinary=git._read_local_git_evidence(git._authorized_git_root(str(self.base)))
        self.assertEqual(ordinary['repository']['branch'],'main')
        self.assertFalse(marker.exists())

    def test_concurrent_grants_keep_worktree_and_consumer_identity_separate(self):
        from concurrent.futures import ThreadPoolExecutor
        other_dir=Path(self.run_git(self.other,'rev-parse','--absolute-git-dir').stdout.decode().strip())
        value=copy.deepcopy(self.value);value.update(source_id='second-source',consumer_owner='second-owner',repository_path=str(self.other),git_dir=str(other_dir))
        value['identities']={name:[str(path.stat().st_dev),str(path.stat().st_ino)] for name,path in [('repository',self.other),('git_file',self.other/'.git'),('git_dir',other_dir),('common_dir',self.common)]}
        value['pointer_hashes']={name:hashlib.sha256(path.read_bytes()).hexdigest() for name,path in [('git_file',self.other/'.git'),('commondir',other_dir/'commondir'),('gitdir',other_dir/'gitdir')]}
        second=git.LinkedWorktreeGrant(value,digest(value))
        with ThreadPoolExecutor(max_workers=2) as executor:
            a=executor.submit(self.collect)
            b=executor.submit(git.collect_authorized_linked_git,second,lambda binding:binding==value)
            first,other=a.result(),b.result()
        self.assertEqual(first['evidence']['repository']['branch'],'current')
        self.assertEqual(other['evidence']['repository']['branch'],'other')
        self.assertEqual(first['provenance']['consumer_owner'],'native-fixture')
        self.assertEqual(other['provenance']['consumer_owner'],'second-owner')

    def test_shared_directory_alias_is_rejected_before_nested_source_probes(self):
        objects=(self.common/'objects').lstat()
        original=git._is_reparse_metadata
        def alias(metadata):
            return metadata.st_ino==objects.st_ino or original(metadata)
        with patch.object(git,'_is_reparse_metadata',side_effect=alias),patch.object(git.subprocess,'run') as command:
            with self.assertRaises(git.LocalGitSnapshotError):self.collect()
            command.assert_not_called()

    def test_scope_identity_and_digest_are_not_broadened_by_caller_data(self):
        with self.assertRaises(PermissionError):git.LinkedWorktreeGrant(self.value,'0'*64)
        for key,value in [('scopes',['repository_contents']),('purpose','anything')]:
            bad=copy.deepcopy(self.value);bad[key]=value
            with self.assertRaises(PermissionError):git.LinkedWorktreeGrant(bad,digest(bad))
        value=self.grant.binding();value['authorization_revision']=999
        self.assertEqual(self.grant.binding()['authorization_revision'],3)


if __name__=='__main__':unittest.main()
