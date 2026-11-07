"""Only Windows command-line guard tests; never imports/executes the operator."""
import ast
import json
import ntpath
import subprocess
import sys
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
SOURCE=ROOT/'.test-tmp/start-reviewed-r2-20261106.py'


def function_source():
    tree=ast.parse(SOURCE.read_text(encoding='utf8'))
    node=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='verify_windows_launch')
    return ast.unparse(node)


class WindowsStartupComparisonTests(unittest.TestCase):
    def setUp(self):
        namespace={'ntpath':ntpath,'subprocess':subprocess}
        exec(compile(function_source(),str(SOURCE),'exec'),namespace)
        self.verify=namespace['verify_windows_launch']
        self.worktree=r'C:\Synthetic ACC\integrated'
        self.argv=[r'C:\Python314\python.exe','-I','-B','-c',
            "import sys;sys.path.insert(0,r'C:/Synthetic ACC/integrated');print('fixture')",
            '--resume',r'C:\Synthetic ACC\isolated','--approve-research-real','a'*64]

    def event(self,argv=None):
        return (self.argv[0],subprocess.list2cmdline(argv or self.argv),self.worktree,None)

    def test_valid_exact_reviewed_serialization(self):
        self.verify(self.event(),self.argv,self.worktree)

    def test_quoted_executable_and_arguments_with_spaces(self):
        self.argv[0]=r'C:\Program Files\Python\python.exe'
        self.assertTrue(self.event()[1].startswith('"C:\\Program Files\\Python\\python.exe"'))
        self.verify(self.event(),self.argv,self.worktree)

    def test_embedded_quotes_and_trailing_backslashes(self):
        self.argv.extend(['a "quoted" value','C:\\directory name\\',''])
        self.verify(self.event(),self.argv,self.worktree)

    def test_wrong_executable_absolute_path_or_worktree_refused(self):
        for exe in [r'C:\Other\python.exe','python.exe','"'+self.argv[0]+'"']:
            with self.subTest(exe=exe),self.assertRaises(PermissionError):
                self.verify((exe,self.event()[1],self.worktree,None),self.argv,self.worktree)
        with self.assertRaises(PermissionError):self.verify((self.argv[0],self.event()[1],r'C:\Other',None),self.argv,self.worktree)
        with self.assertRaises(PermissionError):self.verify(('python.exe','python.exe',self.worktree,None),['python.exe'],self.worktree)

    def test_changed_arguments_paths_or_extra_arguments_refused(self):
        for changed in [self.argv+['--extra'],self.argv[:-1],self.argv[:4]+['different code']+self.argv[5:],
                self.argv[:6]+[r'C:\Other\isolated']+self.argv[7:]]:
            with self.subTest(changed=changed),self.assertRaises(PermissionError):self.verify(self.event(changed),self.argv,self.worktree)

    def test_invalid_or_ambiguous_command_lines_refused(self):
        line=self.event()[1]
        for invalid in [None,self.argv,'',' '+line,line+' ',line+'\x00','"'+line,line+' "',line.replace('"','',1)]:
            with self.subTest(invalid=invalid),self.assertRaises(PermissionError):
                self.verify((self.argv[0],invalid,self.worktree,None),self.argv,self.worktree)
        with self.assertRaises(PermissionError):self.verify(self.event()[:3],self.argv,self.worktree)
        with self.assertRaises(PermissionError):self.verify((*self.event()[:3],{}),self.argv,self.worktree)

    def test_actual_windows_popen_audit_event_before_mocked_process_creation(self):
        # A child confines the irreversible audit hook. Its CreateProcess is
        # mocked to raise before any target process starts, so no service runs.
        code='''import ntpath,subprocess,sys
from unittest.mock import patch
'''+function_source()+'''
reviewed=[r'C:\\Program Files\\Synthetic Python\\python.exe','-I','-c','print("quoted fixture")','trailing space and '+chr(92)]
cwd=r'C:\\Synthetic ACC\\integrated';seen=[]
def audit(event,args):
    if event=='subprocess.Popen':
        verify_windows_launch(args,reviewed,cwd);seen.append(args)
sys.addaudithook(audit)
class StopBeforeCreate(Exception):pass
with patch('subprocess._winapi.CreateProcess',side_effect=StopBeforeCreate):
    try:subprocess.Popen(reviewed,executable=reviewed[0],cwd=cwd)
    except StopBeforeCreate:pass
    else:raise AssertionError('Mocked CreateProcess was not reached')
assert len(seen)==1 and isinstance(seen[0][1],str)
'''
        subprocess.run([sys.executable,'-I','-B','-c',code],check=True,capture_output=True)


if __name__=='__main__':unittest.main()
