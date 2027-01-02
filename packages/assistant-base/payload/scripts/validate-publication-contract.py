#!/usr/bin/env python3
"""Validate publication requests and Publisher bindings offline (docs/process/publication-contract.md).

Each document is checked against its JSON schema in schemas/ (a stdlib-only subset
checker; no third-party schema library) and then against the contract rules.

  validate-publication-contract.py request <request.yaml|json>   -> placement plan or precise errors
  validate-publication-contract.py binding <binding.yaml|json>   -> ok or errors

Reads files only. Never contacts a provider, never renders or publishes.
"""
import datetime
import hashlib
import json
from pathlib import Path
import re
import sys

import yaml

sys.path.append(str(Path(__file__).resolve().parents[2] / 'lib' / 'block'))
from cadence_block import describe, show  # noqa: E402: the handler of every block

BLOCK = describe(Path(__file__).with_suffix('.block.json'))

MARKER = re.compile(r'\{\{media:([^{}\s]*)\}\}')
MEDIA_ID = re.compile(r'[a-z0-9][a-z0-9-]*\Z')
BINDING_ID = re.compile(r'[a-z0-9][a-z0-9._-]*\Z')
HASH = re.compile(r'[0-9a-f]{64}\Z')
ACTIONS = {'create', 'update', 'comment', 'send', 'draft', 'upload', 'remove', 'status', 'link',
           'push', 'review', 'merge', 'release'}
# Keys of method.operations: an intent action (`create`) or a provider action
# (`item.create`, `board.add_item`, `taxonomy.ensure_labels`). A pattern, not a list.
OPERATION_KEY = re.compile(r'[a-z]+(\.[a-z]+(_[a-z]+)*)?\Z')
# Keys of method.secondary: steps that run after a main operation (`release_replace`,
# `board.add_item`). Underscores are allowed in both parts.
SECONDARY_KEY = re.compile(r'[a-z]+(_[a-z]+)*(\.[a-z]+(_[a-z]+)*)?\Z')
AUDIENCES = ('public', 'private')
FENCE_OPEN = re.compile(r'(`{3,}|~{3,})(.*)')
# A fence that is indented or stands in a list, a quotation or a footnote.
FENCE_LIKE = re.compile(r'(?:[\s>*+-]|\d{1,9}[.)]|\[\^[^\]]+\]:)+(?:`{3,}|~{3,})')
BACKTICKS = re.compile(r'`+')
FORMAT_SOURCES = ('template_ref', 'inline', 'template_payload')
SCHEMAS = Path(__file__).resolve().parents[1] / 'schemas'
INTERFACES = {'cli', 'api', 'mcp', 'browser'}
MEDIA_MODES = {'inline-upload', 'attachment', 'link', 'unsupported'}
STATUSES = {'verified', 'carried', 'unverified'}
LEARNED_FROM = {'requester', 'gardener', 'user', 'migration'}
SECRET_KEY = re.compile(r'(?i)(^|_)(token|password|passwd|secret|api_?key|private_?key|cookie|credential|bearer)s?($|_)')
SECRET_VALUE = re.compile(
    r'(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|'
    r'\bsk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|ya29\.[A-Za-z0-9_-]{20,}|'
    r'(?i:bearer)\s+[A-Za-z0-9._~+/-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)')


class ContractError(ValueError):
    def __init__(self, errors):
        super().__init__('; '.join(f"{e['code']}: {e['detail']}" for e in errors))
        self.errors = errors


def plain(value):
    """YAML timestamps become ISO strings, as the schemas describe them."""
    if isinstance(value, dict):
        return {k: plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [plain(v) for v in value]
    if isinstance(value, (datetime.date, datetime.datetime)):
        return value.isoformat().replace('+00:00', 'Z')
    return value


def load(path):
    text = Path(path).read_text(encoding='utf-8')
    data = json.loads(text) if str(path).endswith('.json') else plain(yaml.safe_load(text))
    if not isinstance(data, dict):
        raise ContractError([{'code': 'malformed', 'detail': 'document must be a mapping'}])
    return data


# A stdlib-only subset of JSON Schema (draft 2020-12): exactly the keywords the
# publication schemas use. A schema that uses any other validation keyword is
# refused, so the checker and the schema cannot drift apart silently.
ANNOTATIONS = {'$schema', '$id', '$defs', 'title', 'description', 'default', 'examples', '$comment'}
KEYWORDS = {'type', 'required', 'properties', 'additionalProperties', 'propertyNames', 'minProperties',
            'enum', 'const', 'items', 'minItems', 'oneOf', 'anyOf', 'allOf', '$ref', 'pattern', 'minLength'}
TYPES = {
    'object': lambda v: isinstance(v, dict),
    'array': lambda v: isinstance(v, list),
    'string': lambda v: isinstance(v, str),
    'integer': lambda v: isinstance(v, int) and not isinstance(v, bool),
    'number': lambda v: isinstance(v, (int, float)) and not isinstance(v, bool),
    'boolean': lambda v: isinstance(v, bool),
    'null': lambda v: v is None,
}


def schema_keywords(schema, at='#'):
    """Every validation keyword the schema uses must be one this checker implements."""
    if isinstance(schema, list):
        for i, item in enumerate(schema):
            schema_keywords(item, f'{at}/{i}')
        return
    if not isinstance(schema, dict):
        return
    unknown = set(schema) - KEYWORDS - ANNOTATIONS
    if unknown:
        raise ContractError([{'code': 'schema_unsupported', 'detail': f'{at} uses {", ".join(sorted(unknown))}'}])
    for key, value in schema.items():
        if key in ('properties', '$defs'):
            for name, sub in value.items():
                schema_keywords(sub, f'{at}/{key}/{name}')
        elif key in ('items', 'additionalProperties', 'propertyNames', 'oneOf', 'anyOf', 'allOf'):
            schema_keywords(value, f'{at}/{key}')


def resolve_ref(root, ref):
    if not ref.startswith('#/'):
        raise ContractError([{'code': 'schema_unsupported', 'detail': f'only local $ref is supported: {ref}'}])
    node = root
    for part in ref[2:].split('/'):
        node = node[part.replace('~1', '/').replace('~0', '~')]
    return node


def schema_errors(schema, value, root, at='request'):
    """Return [(path, message)] for every violation of `schema` by `value`."""
    if schema is True or schema == {}:
        return []
    if schema is False:
        return [(at, 'is not allowed')]
    out = []
    if '$ref' in schema:
        out += schema_errors(resolve_ref(root, schema['$ref']), value, root, at)
    for sub in schema.get('allOf', []):
        out += schema_errors(sub, value, root, at)
    if 'anyOf' in schema and not any(not schema_errors(s, value, root, at) for s in schema['anyOf']):
        out.append((at, 'matches none of the allowed shapes (anyOf)'))
    if 'oneOf' in schema:
        matched = sum(1 for s in schema['oneOf'] if not schema_errors(s, value, root, at))
        if matched != 1:
            out.append((at, f'must match exactly one allowed shape (oneOf), matched {matched}'))
    if 'const' in schema and value != schema['const']:
        out.append((at, f'must be {json.dumps(schema["const"])}'))
    if 'enum' in schema and value not in schema['enum']:
        out.append((at, 'must be one of ' + ', '.join(json.dumps(v) for v in schema['enum'])))
    if 'type' in schema:
        types = schema['type'] if isinstance(schema['type'], list) else [schema['type']]
        if not any(TYPES[t](value) for t in types):
            out.append((at, 'must be ' + ' or '.join(types)))
            return out
    if isinstance(value, str):
        if 'minLength' in schema and len(value) < schema['minLength']:
            out.append((at, f'must have at least {schema["minLength"]} character(s)'))
        if 'pattern' in schema and not re.search(schema['pattern'], value):
            out.append((at, f'does not match {schema["pattern"]}'))
    if isinstance(value, dict):
        for key in schema.get('required', []):
            if key not in value:
                out.append((f'{at}.{key}', 'is required'))
        if 'minProperties' in schema and len(value) < schema['minProperties']:
            out.append((at, f'needs at least {schema["minProperties"]} entr(y/ies)'))
        properties = schema.get('properties', {})
        for key, item in value.items():
            if 'propertyNames' in schema:
                for _, message in schema_errors(schema['propertyNames'], key, root, f'{at}.{key}'):
                    out.append((f'{at}.{key}', 'key ' + message))
            if key in properties:
                out += schema_errors(properties[key], item, root, f'{at}.{key}')
            elif 'additionalProperties' in schema:
                extra = schema['additionalProperties']
                out += [(f'{at}.{key}', 'is not a known field')] if extra is False else schema_errors(extra, item, root, f'{at}.{key}')
    if isinstance(value, list):
        if 'minItems' in schema and len(value) < schema['minItems']:
            out.append((at, f'needs at least {schema["minItems"]} item(s)'))
        if 'items' in schema:
            for i, item in enumerate(value):
                out += schema_errors(schema['items'], item, root, f'{at}[{i}]')
    return out


def load_schema(name):
    schema = json.loads((SCHEMAS / name).read_text(encoding='utf-8'))
    schema_keywords(schema)
    return schema


def validate_schema(document, name, label):
    schema = load_schema(name)
    return [{'code': 'malformed', 'detail': f'schema: {path} {message}'} for path, message in schema_errors(schema, document, schema, label)]


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def secrets(value, where, out):
    """Collect credential-like keys or values anywhere in a document."""
    if isinstance(value, dict):
        for key, item in value.items():
            if isinstance(key, str) and SECRET_KEY.search(key) and item not in (None, '', [], {}):
                out.append({'code': 'secret_in_request', 'detail': f'{where}.{key} looks like a credential'})
            secrets(item, f'{where}.{key}', out)
    elif isinstance(value, list):
        for i, item in enumerate(value):
            secrets(item, f'{where}[{i}]', out)
    elif isinstance(value, str) and SECRET_VALUE.search(value):
        out.append({'code': 'secret_in_request', 'detail': f'{where} holds a credential-like value'})


def check_file(ref, label, base, errors, code):
    if not isinstance(ref, dict) or not all(isinstance(ref.get(k), str) and ref.get(k) for k in ('path', 'sha256', 'content_type')):
        errors.append({'code': 'malformed', 'detail': f'{label} needs path, sha256 and content_type'})
        return None
    path = Path(ref['path'])
    if not path.is_absolute():
        path = (base / path)
    if not path.is_file():
        errors.append({'code': 'missing_file', 'detail': f'{label} file not found: {ref["path"]}'})
        return None
    if not HASH.fullmatch(ref['sha256']) or sha(path) != ref['sha256']:
        errors.append({'code': code, 'detail': f'{label} differs from its recorded SHA-256'})
        return None
    return path


def headings(text):
    return [m.group(2).strip() for m in re.finditer(r'^(#{1,6})\s+(.+?)\s*#*\s*$', text, re.M)]


def mask_code(text):
    """Blank out markdown code so a quoted picture marker is a literal, not a placement.

    Only what is code for certain is blanked; in doubt the text stays, and a marker in
    it is real. So these count as text: a fence that is indented, never closed, or comes
    after a fence in a list, a quotation or a footnote; everything after a line that
    begins with `<`; and a code span that is not closed on its own line, holds a table
    border, or follows a stray mark, a backslash before a mark or a `<` in the same
    paragraph. Blanked text keeps its length, so every offset is that of the original.
    A byte order mark at the beginning does not belong to the first line.
    """
    if text.startswith('\ufeff'):
        return text[0] + mask_code(text[1:])
    blank = lambda part: re.sub(r'[^\r\n]', ' ', part)
    lines = re.findall(r'[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+', text)
    out, i, fences, spans, html = [], 0, True, True, False
    while i < len(lines):
        body = lines[i].rstrip('\r\n')
        opening = FENCE_OPEN.fullmatch(body)
        if opening and not html and not (body[0] == '`' and '`' in opening.group(2)):
            mark = opening.group(1)
            closing = re.compile(' {0,3}' + re.escape(mark[0]) + '{%d,}[ \\t]*' % len(mark))
            end = next((j for j in range(i + 1, len(lines)) if closing.fullmatch(lines[j].rstrip('\r\n'))), None)
            if fences and end is not None:
                out += [blank(line) for line in lines[i:end + 1]]
                i, spans = end + 1, True
                continue
            fences = False
        elif FENCE_LIKE.match(body):
            fences = False
        if re.match(r' {0,3}<', body):
            html = True
        if not body.strip():
            spans = True
        if html or not spans:
            out.append(lines[i])
        else:
            line, spans = mask_spans(lines[i], blank)
            out.append(line)
        i += 1
    return ''.join(out)


def mask_spans(line, blank):
    """The line with its certain code spans blanked, and whether the next line of the paragraph is still certain."""
    runs, n, last, out = list(BACKTICKS.finditer(line)), 0, 0, ''
    while n < len(runs):
        run = runs[n]
        before = line[last:run.start()]
        close = next((m for m in range(n + 1, len(runs)) if len(runs[m].group(0)) == len(run.group(0))), None)
        inside = line[run.end():runs[close].start()] if close is not None else '|'
        if '<' in before or before.endswith('\\') or '|' in inside:
            return out + line[last:], False
        out += before + blank(line[run.start():runs[close].end()])
        last, n = runs[close].end(), close + 1
    return out + line[last:], '<' not in line[last:]


def validate_request(request, base=Path('.')):
    """Return the placement plan, or raise ContractError with every precise error found."""
    errors = []
    required = ('schema', 'request_id', 'requester', 'authority_ref', 'intent', 'target', 'content', 'media', 'format')
    missing = [k for k in required if k not in request]
    if missing:
        raise ContractError([{'code': 'malformed', 'detail': 'missing ' + ', '.join(missing)}])
    errors += validate_schema(request, 'publication-request.schema.json', 'request')
    if request['schema'] != 'cadence-publication-request-v1':
        errors.append({'code': 'malformed', 'detail': 'unsupported schema'})
    if not isinstance(request.get('authority_ref'), str) or not request['authority_ref'].strip():
        errors.append({'code': 'malformed', 'detail': 'authority_ref is required'})
    intent = request['intent'] if isinstance(request['intent'], dict) else {}
    if intent.get('action') not in ACTIONS:
        errors.append({'code': 'malformed', 'detail': 'intent.action must be one of ' + ', '.join(sorted(ACTIONS))})
    target = request['target'] if isinstance(request['target'], dict) else {}
    if len(set(target) & {'binding', 'describe'}) != 1 or set(target) - {'binding', 'describe'}:
        errors.append({'code': 'malformed', 'detail': 'target needs exactly one of binding or describe'})
    elif 'binding' in target and not BINDING_ID.fullmatch(str(target['binding'])):
        errors.append({'code': 'malformed', 'detail': 'target.binding is not a binding id'})
    secrets({k: v for k, v in request.items() if k != 'content'}, 'request', errors)

    content_path = check_file(request['content'], 'content', base, errors, 'content_hash_mismatch')
    text = content_path.read_text(encoding='utf-8') if content_path else ''
    if content_path and SECRET_VALUE.search(text):
        errors.append({'code': 'secret_in_request', 'detail': 'content holds a credential-like value'})

    media = request['media'] if isinstance(request['media'], list) else []
    by_id = {}
    for i, item in enumerate(media):
        mid = item.get('id') if isinstance(item, dict) else None
        if not isinstance(mid, str) or not MEDIA_ID.fullmatch(mid):
            errors.append({'code': 'malformed', 'detail': f'media[{i}].id must match [a-z0-9][a-z0-9-]*'})
            continue
        if mid in by_id:
            errors.append({'code': 'duplicate_media', 'detail': f'media id {mid} is attached twice'})
            continue
        by_id[mid] = item
        check_file(item, f'media {mid}', base, errors, 'media_hash_mismatch')

    fmt = request['format'] if isinstance(request['format'], dict) else {}
    # Markers inside markdown code are quoted literals; other markup is scanned whole.
    html = isinstance(request['content'], dict) and request['content'].get('content_type') == 'text/html'
    scanned = mask_code(text) if fmt.get('markup') == 'markdown' or ('markup' not in fmt and not html) else text
    plan, seen = [], set()
    for match in MARKER.finditer(scanned):
        mid = match.group(1)
        if mid in seen:
            errors.append({'code': 'duplicate_marker', 'detail': f'{{{{media:{mid}}}}} appears more than once'})
            continue
        seen.add(mid)
        if mid not in by_id:
            errors.append({'code': 'marker_without_media', 'detail': f'{{{{media:{mid}}}}} at offset {match.start()} names no attached file'})
            continue
        plan.append({'marker': match.group(0), 'media': mid, 'offset': match.start(),
                     'content_type': by_id[mid]['content_type'], 'alt': by_id[mid].get('alt', '')})
    for mid in by_id:
        if mid not in seen:
            errors.append({'code': 'media_without_marker', 'detail': f'media {mid} has no {{{{media:{mid}}}}} marker in the content'})

    sources = [k for k in FORMAT_SOURCES if k in fmt]
    if len(sources) != 1:
        errors.append({'code': 'malformed', 'detail': 'format needs exactly one of template_ref, inline or template_payload'
                       + (f' (got {", ".join(sources)})' if sources else '')})
    elif not isinstance(fmt[sources[0]], str) or not fmt[sources[0]].strip():
        errors.append({'code': 'malformed', 'detail': f'format.{sources[0]} is empty'})
    elif sources[0] == 'template_payload':
        # A hashed template file travels with the request, checked like the content.
        check_file({'path': fmt['template_payload'], 'sha256': fmt.get('template_sha256') or '', 'content_type': 'text/markdown'},
                   'format.template_payload', base, errors, 'template_hash_mismatch')
    found = headings(text)
    lowered = [h.lower() for h in found]
    position = -1
    for section in fmt.get('required_sections') or []:
        name = str(section).lower()
        if name not in lowered:
            errors.append({'code': 'missing_section', 'detail': f'required section "{section}" is absent'})
            continue
        index = lowered.index(name)
        if index < position:
            errors.append({'code': 'section_order', 'detail': f'section "{section}" is out of template order'})
        position = max(position, index)
    fields = request.get('fields') or {}
    for field in fmt.get('required_fields') or []:
        if fields.get(field) in (None, ''):
            errors.append({'code': 'missing_field', 'detail': f'required field "{field}" has no value'})
    allowed = fmt.get('allowed_labels')
    if allowed is not None:
        for label in request.get('labels') or []:
            if label not in allowed:
                errors.append({'code': 'unknown_label', 'detail': f'label "{label}" is not allowed by the format rules'})
    if errors:
        raise ContractError(errors)
    return {'ok': True, 'request_id': request['request_id'], 'target': target,
            'format': {'source': sources[0], **({'template_ref': fmt['template_ref']} if 'template_ref' in fmt else {})},
            'placement': plan, 'sections': found}


def validate_binding(binding):
    errors = []
    required = ('schema', 'id', 'target', 'method', 'format', 'status', 'learned_from', 'evidence')
    missing = [k for k in required if k not in binding]
    if missing:
        raise ContractError([{'code': 'malformed', 'detail': 'missing ' + ', '.join(missing)}])
    errors += validate_schema(binding, 'publisher-binding.schema.json', 'binding')
    if binding['schema'] != 'cadence-publisher-binding-v1':
        errors.append({'code': 'malformed', 'detail': 'unsupported schema'})
    if not BINDING_ID.fullmatch(str(binding['id'])):
        errors.append({'code': 'malformed', 'detail': 'id must match [a-z0-9][a-z0-9._-]*'})
    target, method, fmt = (binding.get(k) if isinstance(binding.get(k), dict) else {} for k in ('target', 'method', 'format'))
    for key in ('kind', 'destination'):
        if not isinstance(target.get(key), str) or not target[key].strip():
            errors.append({'code': 'malformed', 'detail': f'target.{key} is required'})
    if method.get('interface') not in INTERFACES:
        errors.append({'code': 'malformed', 'detail': 'method.interface must be cli, api, mcp or browser'})
    operations = method.get('operations')
    if not isinstance(operations, dict) or not operations:
        errors.append({'code': 'malformed', 'detail': 'method.operations needs at least one operation'})
    else:
        for action, operation in operations.items():
            if not isinstance(action, str) or not OPERATION_KEY.match(action):
                errors.append({'code': 'malformed', 'detail': f'method.operations.{action} is neither an intent action nor a provider action key (word or word.word_with_underscores)'})
            if not isinstance(operation, str) or not operation.strip():
                errors.append({'code': 'malformed', 'detail': f'method.operations.{action} is empty'})
    secondary = method.get('secondary', {})
    if not isinstance(secondary, dict):
        errors.append({'code': 'malformed', 'detail': 'method.secondary must be a mapping'})
        secondary = {}
    for name, step in secondary.items():
        if not isinstance(name, str) or not SECONDARY_KEY.match(name):
            errors.append({'code': 'malformed', 'detail': f'method.secondary.{name} is not a secondary operation key (word_with_underscores or word.word_with_underscores)'})
        step = step if isinstance(step, dict) else {}
        if not isinstance(step.get('operation'), str) or not step['operation'].strip():
            errors.append({'code': 'malformed', 'detail': f'method.secondary.{name}.operation is empty'})
        if not isinstance(operations, dict) or not isinstance(step.get('after'), str) or step['after'] not in operations:
            errors.append({'code': 'malformed', 'detail': f'method.secondary.{name}.after names no operation'})
    if not isinstance(method.get('verify'), str) or not method['verify'].strip():
        errors.append({'code': 'malformed', 'detail': 'method.verify (the read that proves a write) is required'})
    if fmt.get('media') not in MEDIA_MODES or not fmt.get('markup'):
        errors.append({'code': 'malformed', 'detail': 'format needs markup and media (inline-upload, attachment, link, unsupported)'})
    if binding['status'] not in STATUSES:
        errors.append({'code': 'malformed', 'detail': 'status must be verified, carried or unverified'})
    if binding['learned_from'] not in LEARNED_FROM:
        errors.append({'code': 'malformed', 'detail': 'learned_from must be requester, gardener, user or migration'})
    audience = binding.get('audience', 'public')
    if audience not in AUDIENCES:
        errors.append({'code': 'malformed', 'detail': 'audience must be public or private'})
    evidence = binding['evidence'] if isinstance(binding['evidence'], list) else None
    if evidence is None:
        errors.append({'code': 'malformed', 'detail': 'evidence must be a list'})
    elif binding['status'] == 'verified' and not any(isinstance(e, dict) and e.get('remote_ref') and e.get('readback_sha256') for e in evidence):
        errors.append({'code': 'unverified_evidence', 'detail': 'verified needs a readback: remote_ref and readback_sha256'})
    elif binding['status'] == 'carried' and not any(isinstance(e, dict) and e.get('source') for e in evidence):
        errors.append({'code': 'unverified_evidence', 'detail': 'carried needs the source it was carried from'})
    secrets(binding, 'binding', errors)
    for err in errors:
        if err['code'] == 'secret_in_request':
            err['code'] = 'secret_in_binding'
    if errors:
        raise ContractError(errors)
    return {'ok': True, 'id': binding['id'], 'status': binding['status'], 'audience': audience}


def expected_at(name, field):
    """What the schema says about a place, in words; None where it says nothing."""
    root = node = load_schema(name)
    for part in re.findall(r'[^.\[\]]+', field):
        while '$ref' in node:
            node = resolve_ref(root, node['$ref'])
        node = node.get('items') if part.isdigit() and 'items' in node else node.get('properties', {}).get(part)
        if not isinstance(node, dict):
            return None
    while '$ref' in node:
        node = resolve_ref(root, node['$ref'])
    kinds = node.get('type')
    return node.get('description') or (' or '.join(kinds) if isinstance(kinds, list) else kinds)


def refusal(operation, document, errors):
    """The errors in the one form of every block. `errors` stays beside it for whoever reads that list."""
    faults = BLOCK.check(operation, document)
    asked = {one['field'] for one in faults}
    schema = {'request': 'publication-request.schema.json', 'binding': 'publisher-binding.schema.json'}[operation]
    for error in errors:
        detail = error['detail']
        names = detail.removeprefix('missing ').split(', ') if detail.startswith('missing ') else []
        if names and all(one in asked for one in names):
            continue
        wrong = re.fullmatch(r'schema: ' + operation + r'(?:\.(\S+))? ((?:is|must|matches|needs|does not|key) .*)', detail)
        if not wrong:
            # A contract rule: its first word is the place, as far as the document has it.
            place = detail.split(' ')[0]
            if place in {one['field'] for one in faults}:
                continue  # the schema has said it already
            place = place if place.split('.')[0].split('[')[0] in document else None
            one = BLOCK.state(operation, detail, place, document)['faults'][0]
            faults.append(one if place else {**one, 'field': '(input)', 'found': show(document)})
            continue
        field, words = wrong.group(1), wrong.group(2)
        if field in asked:
            continue
        kind = 'missing' if words == 'is required' else 'unknown' if words == 'is not a known field' else 'value'
        says = expected_at(schema, field) if field and kind == 'missing' else None
        words = says or {'is required': 'a value', 'is not a known field': 'no such field'}.get(words, words.removeprefix('must be ').replace('does not match', 'a text that matches'))
        faults.append({**BLOCK.state(operation, words, field, document)['faults'][0], 'field': field or '(input)', 'kind': kind})
    return {**BLOCK.refusal(operation, faults), 'errors': errors}


def main(argv):
    if len(argv) != 3 or argv[1] not in {'request', 'binding'}:
        print(__doc__.strip(), file=sys.stderr)
        right = 'two words: request or binding, and the path of a JSON or YAML file'
        print(json.dumps(BLOCK.refusal(None, [{'field': '(call)', 'kind': 'value', 'found': show(argv[1:]), 'expected': right}]), indent=2))
        return 2
    path, document = Path(argv[2]), {}
    try:
        try:
            document = load(path)
        except (OSError, ValueError, yaml.YAMLError) as error:
            if isinstance(error, ContractError):  # readable, but no record
                fault = {'field': '(file)', 'kind': 'type', 'found': show(str(path)) + ', which holds no record', 'expected': 'a file with one record, as JSON or YAML'}
                return BLOCK.stop({**BLOCK.refusal(argv[1], [fault]), 'errors': error.errors})
            gone = isinstance(error, OSError)
            fault = {'field': '(file)', 'kind': 'value' if gone else 'type', 'found': show(str(path)) + ('' if gone else ', which is neither JSON nor YAML'),
                     'expected': 'the path of a JSON or YAML file that can be read' if gone else 'a file with one record, as JSON or YAML'}
            return BLOCK.stop({**BLOCK.refusal(argv[1], [fault]), 'errors': [{'code': 'malformed', 'detail': 'the file cannot be read as JSON or YAML'}]})
        result = validate_request(document, path.resolve().parent) if argv[1] == 'request' else validate_binding(document)
    except ContractError as error:
        return BLOCK.stop(refusal(argv[1], document, error.errors))
    except (TypeError, AttributeError, KeyError):  # a value of a wrong kind stopped a rule: the schema names it
        schema = {'request': 'publication-request.schema.json', 'binding': 'publisher-binding.schema.json'}[argv[1]]
        errors = validate_schema(document, schema, argv[1]) or [{'code': 'malformed', 'detail': 'a value has a wrong type'}]
        return BLOCK.stop(refusal(argv[1], document, errors))
    print(json.dumps(result, indent=2))
    return 0


if __name__ == '__main__':
    sys.exit(BLOCK.run(sys.argv[1] if len(sys.argv) > 1 else None, lambda: main(sys.argv)))
