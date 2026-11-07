"""Focused Windows NUL correction checks; no Git repositories or private sources."""
import json,os,subprocess,sys,tempfile,unittest
from pathlib import Path
from tools.git_capture_audit import read_only_capture_audit as audit


class CaptureAuditTests(unittest.TestCase):
    def child(self,code,*args):
        return subprocess.run([sys.executable,'-B','-c',code,*args],capture_output=True,text=True,check=True,cwd=Path(__file__).resolve().parent.parent)

    @unittest.skipUnless(os.name=='nt','Windows NUL exception only')
    def test_real_subprocess_nul_redirection_runs_under_installed_guard(self):
        result=self.child("""import sys,subprocess
from tools.git_capture_audit import read_only_capture_audit
sys.addaudithook(read_only_capture_audit)
r=subprocess.run([sys.executable,'-I','-S','-B','-c','print(12345)'],stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,check=True)
assert r.stdout.strip()==b'12345'
print('NUL redirection passed; no ordinary write allowed')
""")
        self.assertIn('NUL redirection passed',result.stdout)

    def test_real_existing_and_new_file_writes_are_rejected_before_modification(self):
        parent=Path(__file__).resolve().parent.parent/'.test-tmp';parent.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='nul-audit-',dir=parent) as folder:
            existing=Path(folder)/'existing.txt';existing.write_text('preserve this original',encoding='utf8')
            new=Path(folder)/'new.txt'
            result=self.child("""import os,sys
from pathlib import Path
from tools.git_capture_audit import read_only_capture_audit
sys.addaudithook(read_only_capture_audit)
existing,new=sys.argv[1:]
for action in (lambda:open(existing,'w'),lambda:open(existing,'a'),lambda:open(new,'x'),lambda:os.open(existing,os.O_RDWR),lambda:os.open(new,os.O_WRONLY|os.O_CREAT)):
 try:action();raise AssertionError('a real file write was allowed')
 except RuntimeError:pass
assert Path(existing).read_text()=='preserve this original' and not Path(new).exists()
print('five actual write attempts rejected')
""",str(existing),str(new))
            self.assertIn('five actual write attempts rejected',result.stdout)
            self.assertEqual(existing.read_text(),'preserve this original');self.assertFalse(new.exists())

    def test_no_general_device_path_or_flag_exemption(self):
        for path in ('NUL.txt','./NUL',r'C:\NUL',r'\\.\NUL',r'\\?\NUL','CON','COM1','PRN','regular.txt'):
            with self.subTest(path=path),self.assertRaises(RuntimeError):audit('open',(path,None,os.O_RDWR))
        for mode,flags in [('w',os.O_RDWR),(None,os.O_WRONLY),(None,os.O_RDWR|os.O_CREAT),(None,os.O_RDWR|os.O_TRUNC),(None,os.O_RDWR|os.O_APPEND),(None,os.O_RDWR|0x40000000)]:
            with self.subTest(mode=mode,flags=flags),self.assertRaises(RuntimeError):audit('open',('nul',mode,flags))
        if os.name=='nt':
            audit('open',('nul',None,os.O_RDWR|getattr(os,'O_NOINHERIT',0)))
            audit('open',('NUL',None,os.O_RDWR))

    def test_credentials_journals_databases_and_network_remain_denied(self):
        for path in ('.env','other/.env.private','auth.json','credentials.json','OPENAI.KEY','private.jsonl','private.sqlite3','private.db'):
            with self.subTest(path=path),self.assertRaises(RuntimeError):audit('open',(path,'r',os.O_RDONLY))
        for event in ('sqlite3.connect','socket.connect','socket.getaddrinfo'):
            with self.assertRaises(RuntimeError):audit(event,())
        audit('open',('ordinary-source.py','r',os.O_RDONLY))


if __name__=='__main__':unittest.main()
