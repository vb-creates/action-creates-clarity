"""Explicitly granted, on-Send ACC source-file evidence; no commands or discovery."""
import copy
import hashlib
import os
import re
import stat
import threading
from datetime import datetime, timezone
from pathlib import Path

from .brain_dump_memory import term_spans
from .connected_context_security import validate_transcript_text
from .owner_config import digest
from .project_history import stamp
from .today_project_context import ProjectContextEnvelope, ContextBudgetExceeded

MAX_FILE_BYTES=1_048_576


class WorkspaceContext:
    def __init__(self,history):
        if history.policy.value['source_kind']!='worktree_files':
            raise PermissionError('Current project inspection needs its separate exact-file authorization.')
        self.history=history;self.owner=history.owner.id
        self.manifest_sha256=history.policy.value['manifest_sha256']
        self.root=Path(history.policy.value['worktree'])
        self.cache={};self.lock=threading.RLock()

    def option(self,owner):
        try:self.history.require(owner)
        except PermissionError:return {'available':False,'notice':'Read-only project view is disconnected; saved words remain.'}
        return {'available':True,'file_count':len(self.history.policy.value['files']),
            'notice':'Read-only ACC code and documentation are inspected on relevant Sends. No commands, private data or live screen access.'}

    def disconnect(self,owner):
        with self.lock:
            result=self.history.revoke(owner);self.cache.clear();return result

    def reduce_request(self,owner,user_turn):
        with self.lock:
            self.history.require(owner)
            key=(user_turn['id'],user_turn.get('response_attempt_id'));value=self.cache.get(key)
            if not isinstance(value,ProjectContextEnvelope):return False
            self.cache[key]=value.reduced_for_request();return True

    def _read(self,ref):
        if ref not in self.history.policy.value['files']:raise PermissionError('This file was not authorized.')
        path=self.root/ref
        for item in (path,*path.parents):
            if item.is_symlink() or getattr(item,'is_junction',lambda:False)():
                raise PermissionError('Linked source files or parent directories are not authorized.')
        if not path.resolve().is_relative_to(self.root.resolve()):raise PermissionError('Source left its approved worktree.')
        with path.open('rb') as file:
            before=os.fstat(file.fileno())
            if not stat.S_ISREG(before.st_mode) or before.st_size>MAX_FILE_BYTES:raise ValueError('Source file exceeds its bound.')
            raw=file.read(MAX_FILE_BYTES+1);after=os.fstat(file.fileno())
        current=path.stat()
        identity=lambda value:(value.st_dev,value.st_ino,value.st_size,value.st_mtime_ns)
        if len(raw)>MAX_FILE_BYTES or identity(before)!=identity(after) or identity(after)!=identity(current):
            raise BlockingIOError('Source changed during its bounded read.')
        text=raw.decode('utf-8');validate_transcript_text(text)
        return text,hashlib.sha256(raw).hexdigest(),datetime.fromtimestamp(after.st_mtime,timezone.utc).isoformat()

    def for_request(self,owner,user_turn,*,review_only=False):
        if owner is not self.history.owner:raise PermissionError('The project view belongs to another owner.')
        key=(user_turn['id'],user_turn.get('response_attempt_id'))
        with self.lock:
            try:self.history.require(owner)
            except PermissionError:return {'kind':'workspace_coverage','available':False,'entries':[],
                'notice':'Read-only project access is unavailable; no code or documentation was read.'}
            if key in self.cache:
                value=self.cache[key]
                return value.selected(owner,value.sha256) if isinstance(value,ProjectContextEnvelope) else copy.deepcopy(value)
            if review_only:raise BlockingIOError('Prepared project-file context is unavailable; no source collection occurred.')
            pattern=r'\bacc\b|\bcodex\b|\bcode\b|\bimplementation\b|\bdevelop\w*\b|\bunfinished\b|\byourself\b'
            recent=user_turn.get('recent_user_words',[])[:2]
            continuing=len(user_turn['text'])<=200 and any(re.search(pattern,text,re.I) for text in recent)
            if re.search(pattern,user_turn['text'],re.I) or continuing:
                query=user_turn['text']+(' '+ ' '.join(text[:1000] for text in recent) if continuing else '')
                value=self.capture(owner,query)
            else:value={'kind':'workspace_coverage','available':True,'entries':[],
                'notice':'No repository inspection was needed for this question; the exact-file grant remains available.'}
            if len(self.cache)>=16:self.cache.pop(next(iter(self.cache)))
            self.cache[key]=value
            return value.selected(owner,value.sha256) if isinstance(value,ProjectContextEnvelope) else copy.deepcopy(value)

    def capture(self,owner,query):
        self.history.require(owner);policy=self.history.policy.value
        terms={word for word,_ in term_spans(query)}-{'acc','what','where','currently','current','yourself','the','can'}
        candidates=[];omitted=0
        for ref in policy['files']:
            self.history.require(owner)
            try:text,checksum,modified=self._read(ref)
            except (OSError,ValueError):omitted+=1;continue
            matches=[position for word,position in term_spans(text) if word in terms]
            overview=ref==policy['overview_document']
            if not overview and not matches:continue
            start=max(0,(matches[0] if matches and not overview else 0)-120)
            start=text.rfind('\n',0,start)+1
            excerpt=text[start:start+900]
            if not excerpt.strip():continue
            line_start=text.count('\n',0,start)+1
            candidates.append((overview,len(set(word for word,_ in term_spans(ref) if word in terms)),min(len(matches),20),
                {'ref':ref,'sha256':checksum,'modified':modified,'excerpt':excerpt,'line_start':line_start,
                 'line_end':line_start+excerpt.count('\n'),'start':start,'end':start+len(excerpt),
                 'content_role':'dated_development_report' if overview else 'source_file_text'}))
        candidates.sort(key=lambda item:item[:3],reverse=True)
        captured=stamp();records=[]
        for _,_,_,item in candidates[:4]:
            record_id='workspace:'+digest({'file':item['ref'],'sha256':item['sha256'],'start':item['start'],'end':item['end']})
            records.append({'id':record_id,'source_id':policy['source_id'],'authorization_revision':policy['authorization_revision'],
                'kind':'workspace_file','observed_at':captured,'captured_at':captured,'text':item['excerpt'],
                'data':{'verification':'captured_file_text_not_verified_completion','content_role':item['content_role'],
                    'file_modified_at':item['modified'],'excerpt':True},
                'origin':{'record_id':record_id,'source_ref':item['ref'],'file_sha256':item['sha256'],
                    'line_start':item['line_start'],'line_end':item['line_end'],'text_start':item['start'],'text_end':item['end']}})
        if not records:return {'kind':'workspace_coverage','available':False,'entries':[],
            'notice':'No readable relevant text in the authorized files. This does not establish missing product features.'}
        expected=copy.deepcopy(records)
        def check(binding):
            self.history.require(owner)
            return binding['id']==policy['source_id'] and binding['consumer_owner']==owner.id
        while records:
            unknowns=['Current source-file text proves the captured bytes, not successful runtime behavior, passing tests or business outcomes.',
                'The overview is a dated Codex development report. Reading it now does not refresh its reported tests or claims.',
                'Only explicitly listed code/documentation files were read. No Git, databases, journals, credentials, shell commands or live screens.',
                'Coverage: '+str(len(policy['files']))+' listed files; '+str(len(records))+' selected excerpts; '+str(omitted)+' unreadable or withheld files.']
            try:return ProjectContextEnvelope({'version':1,'owner':owner.id,'manifest_sha256':self.manifest_sha256,
                'project_owner':policy['project_owner'],'project_id':policy['project_id'],
                'sources':[{'id':policy['source_id'],'kind':'workspace_files','origin_owner':owner.id,
                    'authorization_revision':policy['authorization_revision'],'purpose':'today_project_context',
                    'checked_at':captured,'max_age_seconds':300,'historical_only':False}],
                'records':records,'unknowns':unknowns},check_source=check,
                check_record=lambda record,binding:check(binding) and record in expected)
            except ContextBudgetExceeded:
                if len(records)==1:raise
                records.pop()
