"""Compile the authorized Notion metadata/card export. Offline; no user stores."""
import argparse
import hashlib
import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'knowledge'
SNAPSHOT = '2026-11-05.r1'


def sha(value):
    return hashlib.sha256(value.encode('utf8')).hexdigest()


def plain(value):
    value = re.sub(r'<mention url="([^"]+)"[^>]*>(.*?)</mention>', r'\2 (\1)', value, flags=re.S)
    value = re.sub(r'<mention url="([^"]+)"\s*/>', r'\1', value)
    value = re.sub(r'<[^>]+>', ' ', value)
    value = re.sub(r'\\([\[\]_$*])', r'\1', value)
    return re.sub(r'\s+', ' ', html.unescape(value)).strip()


def fields(value):
    result = []
    matches = list(re.finditer(r'<b>([^<]*:)</b>', value))
    for i, match in enumerate(matches):
        end = matches[i + 1].start() if i + 1 < len(matches) else len(value)
        result.append({'label': plain(match[1]).rstrip(':'), 'text': plain(value[match.end():end])})
    return result


def get_field(items, pattern):
    return next((v['text'] for v in items if re.search(pattern, v['label'], re.I)), '')


def evidence(source):
    raw = source['metadata_excerpt']
    # Remove a legend defining all evidence tiers: it is not evidence that this
    # particular record contains each of those kinds of material.
    text = plain(re.sub(r'(?ms)^## Evidence (?:rules|classes).*?(?=^## |\Z)', '', raw))
    if source['id'] in {'DK-075', 'DK-077', 'DK-081'}:
        return {'basis': 'unresolved_intake', 'usable_for_preview': False, 'video': 'unverified', 'limitations': text}
    if source['id'] in {'DK-001', 'DK-002'}:
        basis = 'secondary_acc_analysis'
    elif source['id'] == 'DK-003':
        basis = 'supplied_article_identity_unverified'
    elif int(source['id'][-3:]) <= 22:
        basis = 'research_reports_original_captions'
    elif source['id'] == 'DK-078':
        basis = 'related_article_video_match_unverified'
    elif re.search(r'\[D-article\]|(?:full|complete|original|author.?s|dan.authored).{0,65}(?:article|letter)|(?:article|letter).{0,60}(?:read|studied)', text, re.I):
        basis = 'research_reports_author_text'
    elif re.search(r'(?:third.party|mirror|partial).{0,80}(?:caption|transcript)', text, re.I):
        basis = 'partial_or_third_party'
    else:
        basis = 'secondary_or_unresolved'
    # These are reports in the research record, not independent verification of
    # the original media by this import. Partial material remains discoverable.
    return {'basis': basis, 'usable_for_preview': basis in {
        'supplied_article_identity_unverified', 'research_reports_original_captions', 'research_reports_author_text'},
        'video': 'reported_full_captions' if basis == 'research_reports_original_captions' else 'not_full_verified',
        'limitations': text}


def build(*, check=False):
    input_path = DATA / 'notion-extract-2026-11-05.json'
    raw = input_path.read_text(encoding='utf8')
    source = json.loads(raw)
    assert {s['id'] for s in source['sources']} == {f'DK-{i:03}' for i in range(1, 82)}
    assert {m['id'] for m in source['methods']} == {f'M{i:02}' for i in range(1, 103)}
    sources = []
    for item in source['sources']:
        urls = sorted(set(re.findall(r'https?://[^\s<>"\)]+', item['metadata_excerpt'])))
        identity_fields = fields(item['metadata_excerpt'])
        attribution = ('Creator/attribution unverified; intake only.' if item['id'] in {'DK-075', 'DK-077', 'DK-081'} else
            'Joint Dan Koe / Dickie Bush conversation; do not attribute every assertion to one speaker.' if item['id'] == 'DK-020' else
            'Supplied article attributed to Dan Koe; original publication identity unverified.' if item['id'] == 'DK-003' else
            'Dan Koe source research; preserve separately named guests/borrowed thinkers in metadata')
        sources.append({**item, 'evidence': evidence(item), 'links': urls,
            'publication_context': get_field(identity_fields, r'^Published|^Publication|^Video metadata|^Date$') or None,
            'attribution': attribution,
            'metadata_sha256': sha(item['metadata_excerpt']), 'review_status': 'research_pending',
            'rights': 'Links and research metadata only. No transcript copied; commercial reuse review outstanding.'})
    known = {s['id']: s for s in sources}
    methods = []
    for item in source['methods']:
        assert item['source_ids'] and all(s in known for s in item['source_ids'])
        sections = fields(item['card_excerpt'])
        title = re.match(r'<b>(.*?)</b>', item['heading'])
        heading = plain(title[1] if title else item['heading']).lstrip('# ').split(' — ', 1)[-1]
        action = get_field(sections, r'^ACC(?: application| action| adaptation| interpretation)?(?: \[A[^\]]*\])?$|^Action \[A\]$|^Trigger for future ACC')
        applicability = get_field(sections, r'When useful|Trigger|Problem|Applicability')
        principle = get_field(sections, r'Teaching recorded|Teaching|Core claim|Core$|Source method')
        if not principle:
            if title:
                principle = plain(re.split(r'<b>(?:Trigger|ACC|Guardrail|Related|Refines|Links)', item['card_excerpt'][title.end():], maxsplit=1)[0])
            else:
                principle = get_field(sections, r'^Source$|^Direct source|^Direct author source') or heading
        limits = [v['text'] for v in sections if re.search(r'Guardrail|Boundary|Never|Not$|Limits|Contraindication', v['label'], re.I)]
        methods.append({**item, 'title': heading, 'sections': sections, 'principle': principle,
            'applicability': applicability, 'acc_adaptation': action, 'limitations': limits,
            'prerequisites': get_field(sections, r'Prerequisite|Precondition|Applicability and') or 'Not separately specified in this card; applicability and limitations must be reviewed.',
            'source_procedure': get_field(sections, r'^Source method') or [plain(line) for line in item['card_excerpt'].splitlines() if re.match(r'^\d+\. ', line)],
            'examples': get_field(sections, r'Example') or None,
            'related_method_ids': sorted(set(re.findall(r'\bM\d{2,3}\b', item['card_excerpt'])) - {item['id']}),
            'attribution': 'Dan Koe teaching as recorded; ACC application is a distinct research proposal.',
            'card_sha256': sha(item['card_excerpt']), 'production_eligible': False,
            'evidence_basis': [known[s]['evidence']['basis'] for s in item['source_ids']],
            'source_supported_preview': any(known[s]['evidence']['usable_for_preview'] for s in item['source_ids']),
            'rights': 'ACC-authored research card/paraphrase; no complete source transcript or voice imitation.'})
    catalog = {'schema_version': 1, 'version': SNAPSHOT, 'input_sha256': sha(raw),
        'source_master': source['source_master'], 'sources': sources, 'methods': methods,
        'runtime_mode': 'offline_founder_research_proposals_only',
        'approval_notice': 'No method has been promoted to founder-approved production policy.'}
    encoded = json.dumps(catalog, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    catalog['catalog_sha256'] = sha(encoded)
    catalog_path = DATA / 'catalog-2026-11-05.json'
    catalog_text = json.dumps(catalog, ensure_ascii=False, indent=2) + '\n'
    if catalog_path.exists():
        previous = json.loads(catalog_path.read_text(encoding='utf8'))
        if previous['input_sha256'] != catalog['input_sha256']:
            raise ValueError('Research export changed. Prepare a new versioned snapshot; do not overwrite the reviewed one.')
    # Client index has the entire source/method graph and decision metadata, not
    # whole study pages or transcript bodies. Existing authenticated asset path;
    # no server restart, connector, new source grant or owner-store read needed.
    index = {k: catalog[k] for k in ('version', 'catalog_sha256', 'runtime_mode')}
    index['sources'] = [{k: s[k] for k in ('id', 'notion_url', 'evidence', 'metadata_sha256')} for s in sources]
    for s in index['sources']:
        s['evidence'] = {k: s['evidence'][k] for k in ('basis', 'usable_for_preview', 'video')}
    index['methods'] = [{k: m[k] for k in ('id', 'title', 'source_ids', 'principle', 'applicability', 'acc_adaptation', 'limitations', 'review_status', 'production_eligible', 'source_supported_preview', 'card_sha256')} for m in methods]
    static = ROOT / 'static'
    prefix = '// Generated by build_knowledge.py. Read-only shared research; no personal records.\n'
    prefix += 'globalThis.ACCResearchCatalog=' + json.dumps(index, ensure_ascii=False, separators=(',', ':')) + ';\n'
    code = prefix + (static / 'method-selector.js').read_text(encoding='utf8') + '\n' + (static / 'compact-context-view.js').read_text(encoding='utf8')
    if check:
        assert catalog_path.read_text(encoding='utf8') == catalog_text, 'Catalog does not match its exported evidence.'
        assert (static / 'compact-context.js').read_text(encoding='utf8') == code, 'Browser bundle is stale.'
    else:
        catalog_path.write_text(catalog_text, encoding='utf8')
        (static / 'compact-context.js').write_text(code, encoding='utf8')
    return {'version': SNAPSHOT, 'sources': len(sources), 'methods': len(methods), 'catalog_sha256': catalog['catalog_sha256'],
        'source_supported_research_cards': sum(m['source_supported_preview'] for m in methods),
        'with_explicit_acc_adaptation': sum(bool(m['acc_adaptation']) for m in methods), 'approved_production_methods': 0}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Verify deterministic output without writing files.')
    args = parser.parse_args()
    print(json.dumps(build(check=args.check), indent=2))
