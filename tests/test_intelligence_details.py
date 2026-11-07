"""Only the changed source-details and existing conversation-details seams."""
import json
import shutil
import subprocess
import unittest

from tools.hosted_runtime import bootstrap
with bootstrap():
    from tools.founder_onboarding.evaluation_ui import native_evaluation_script
    from tools.founder_onboarding.runtime import ROOT


@unittest.skipUnless(shutil.which('node'), 'Node is required for the focused existing-details fixture.')
class IntelligenceDetailsTests(unittest.TestCase):
    def test_existing_details_show_sync_and_provenance_with_escaped_source_text(self):
        source = ROOT / 'tools/founder_onboarding/static/source-context.js'
        native = native_evaluation_script((ROOT / 'src/static/native-brain-dump.js').read_text(encoding='utf8'))
        script = '''
const assert=require('node:assert/strict'), vm=require('node:vm');
const component=require(SOURCE);
new vm.Script(NATIVE);
const elements=new Map();
const host={innerHTML:'',querySelector(selector){if(!elements.has(selector))elements.set(selector,{innerHTML:'',textContent:''});return elements.get(selector);},querySelectorAll(){return [];}};
const request=async path=>path.includes('/usage')?{records:[{model:'gpt-6.1-sol',turn_id:'synthetic',notice:'<script>not HTML</script>',source_context:{entries:[]},intelligence_context:{sync:{state:'partial'},entries:[{ref:'knowledge-1',selection_reason:'explicit framework'}]},declared_used_sources:[],declared_used_approaches:['knowledge-1']}]}:{notice:'synthetic only',sources:[]};
component.mount({host,request,conversationId:'synthetic'});
setImmediate(()=>{const html=elements.get('[data-usage]').innerHTML;assert(html.includes('approved_intelligence'));assert(html.includes('partial'));assert(html.includes('knowledge-1'));assert(html.includes('&lt;script&gt;'));assert(!html.includes('<script>'));assert(NATIVE.includes('ai.intelligence.notice'));console.log('existing source/conversation details: PASS');});
'''.replace('SOURCE', json.dumps(str(source))).replace('NATIVE', json.dumps(native), 1)
        # The second occurrence is a JS variable reference, not another source substitution.
        script = script.replace("assert(NATIVE.includes('ai.intelligence.notice'))", "assert(" + json.dumps('ai.intelligence.notice' in native) + ')')
        result = subprocess.run(['node', '-'], input=script, capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('PASS', result.stdout)


if __name__ == '__main__':
    unittest.main()
