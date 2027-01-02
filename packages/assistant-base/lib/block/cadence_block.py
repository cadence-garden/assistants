"""One contract for every block: the handler for Python. The same as block.cjs, where the contract is described.

tests/block-cases.json holds the exact answers that both have to give. A change here is a change there.
Scripts that run through `cadence-assistant-base python` find this module by its name.

  BLOCK = describe(Path(__file__).with_suffix('.block.json'))
  faults = BLOCK.check('resolve', record)
  if faults: sys.exit(BLOCK.stop(BLOCK.refusal('resolve', faults)))
  sys.exit(BLOCK.run('resolve', main))  # an error that nobody expected comes out in the same form
"""
import errno
import json
import re
from datetime import datetime
from pathlib import Path

WORDS = ('$ref', 'type', 'const', 'enum', 'format', 'minimum', 'maximum', 'minItems', 'maxItems', 'items', 'properties', 'required', 'additionalProperties', 'allOf', 'description', 'writeOnly', 'given')
TYPES = ('string', 'integer', 'number', 'boolean', 'object', 'array', 'null')
GAP = r'\s\u0085\ufeff\u001c-\u001f'
SHOWN = 100  # more signs of a value are not shown
KNOWN_KEY = re.compile(r'(?:gh[a-z]_|github_pat_|glpat-|npm_|sk-|xox[a-z]-|AKIA|AIza|eyJ)[A-Za-z0-9_-]{8}|-----BEGIN|(?:[Bb]earer|[Bb]asic) [A-Za-z0-9._~+/=-]{8}|://[^' + GAP + r'/@]*:[^' + GAP + '/@]+@')
KEY_NAME = re.compile('passw|passphrase|secret|token|credential|authorization|api[-_]?key|private[-_]?key', re.I | re.A)
ASSIGNED = re.compile('(?:' + KEY_NAME.pattern + ')[a-z0-9_-]*=[^' + GAP + ']', re.I | re.A)
PART = re.compile('[^' + GAP + r']*-----BEGIN[\s\S]*|[^' + GAP + ']*(?:[Bb]earer|[Bb]asic) [^' + GAP + ']+|[^' + GAP + ']+')
INPUT, FILE, NOTHING = '(input)', '(file)', 'nothing'
# What the caller does next, for each case. The same words as in block.cjs.
STOP = 'Stop and report the faults if the same field fails twice in the same way, or after three calls.'
NEXT = {
    'input': lambda _: f'Correct every field in "faults" at once, only with what is true: "expected" and "example" show the form. A fault of the kind "state" is about what is there, not about the form: look there first. Do not invent a value that you do not have; ask whoever gave you the order. Then call again. {STOP}',
    'unknown': lambda names: f"Only whoever gave you the order knows {', '.join(names)}. Look for it in the order, and ask if it is not there; never invent it. Correct the other faults too, then call again. {STOP}",
    'failed': lambda again: 'The input is not the fault: leave it as it is. ' + ('If you see this answer for the first time, call once more. If you see it for the second time, do not call again: stop and report it.' if again else 'Do not call again: a part of the work may be done. Stop and report this answer.'),
    'protection': lambda _: 'This is forbidden, not a mistake in the call. The step ends: do not try it in another form, and take another way only if these words name one. Report these words.',
}
BUSY = ('EBUSY', 'EAGAIN', 'EACCES', 'EPERM', 'EMFILE', 'ENFILE', 'ETXTBSY')  # one more call may pass


def answer(error, faults, example=None, case='input', detail=None):
    """The one answer of every block that did not do its work."""
    return {'ok': False, 'error': error, 'case': case, 'next': NEXT[case](detail), 'faults': faults, 'example': example}


SAFE = 2 ** 53 - 1


def _long_keys(v):
    return [run for run in re.findall('[A-Za-z0-9_+=]{20,}', v) if re.search('[0-9]', run) and re.search('[A-Za-z]', run)]


def _is_key(v):
    return KNOWN_KEY.search(v) is not None or ASSIGNED.search(v) is not None or bool(_long_keys(v))


def _say(words):  # without the words that may be a key; sums stay
    def one(m):
        part = m.group()
        hide = KNOWN_KEY.search(part) or ASSIGNED.search(part) or any(not re.fullmatch('[0-9a-f]{64}', run) for run in _long_keys(part))
        return f'({len(part)} signs, not shown)' if hide else part
    return PART.sub(one, words)


def _name_of(v):
    return f'(a name of {len(v)} signs, not shown)' if _is_key(v) else v


def _blank(v):
    return re.fullmatch(f'[{GAP}]*', v) is not None


def _time(v):
    if not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z', v):
        return False
    try:
        datetime.fromisoformat(('2000' if v[:4] == '0000' else v[:4]) + v[4:-1])
        return True
    except ValueError:
        return False


FORMATS = {
    'text': ('a text', lambda v: not _blank(v)),
    'line': ('a text in one line', lambda v: not _blank(v) and not re.search(r'[\u0000-\u001f\u007f]', v)),
    'word': ('one word without blanks', lambda v: v != '' and not re.search(f'[{GAP}]', v)),
    'id': ('an ID: small letters, digits and hyphens, at most 80 signs', lambda v: re.fullmatch(r'[a-z0-9][a-z0-9-]{0,79}', v) is not None),
    'sha256': ('a SHA-256: 64 signs from 0 to 9 and a to f', lambda v: re.fullmatch(r'[0-9a-f]{64}', v) is not None),
    'time': ('a UTC time such as 2026-12-31T10:00:00.000Z', _time),
}


def _type(v):
    if v is None:
        return 'null'
    if isinstance(v, bool):
        return 'boolean'
    if isinstance(v, (int, float)):
        return 'integer' if v == v and abs(v) <= SAFE and v == int(v) else 'number'
    return 'string' if isinstance(v, str) else 'array' if isinstance(v, list) else 'object' if isinstance(v, dict) else 'other'


def _json(v):
    words = json.dumps(int(v) if _type(v) == 'integer' else v, ensure_ascii=False, separators=(',', ':'))
    return re.sub('[\ud800-\udfff]', lambda m: f'\\u{ord(m.group()):04x}', words)


def _same(a, b):
    return _type(a) == _type(b) and a == b


def _order(names):  # as JavaScript sorts
    return sorted(map(str, names), key=lambda v: v.encode('utf-16-be', 'surrogatepass'))


def _below(field, name):
    return name if field == INPUT else f'{field}.{name}'


def _many(n, one, more):
    return f'{n} {one if n == 1 else more}'


def _cut(words):
    return words[:SHOWN] + '…' if len(words) > SHOWN else words


def show(value, schema=None, name=''):
    """What stood there, short enough for an answer. Records and lists are named, not repeated."""
    if (schema or {}).get('writeOnly') and not (value is None or (isinstance(value, str) and not value.strip())):  # that it is empty is no secret
        return '(not shown)'
    kind = _type(value)
    if kind == 'other':
        return _json(_cut(str(value)))  # such as a day in YAML
    if kind == 'object':
        return _cut(f"a record with {', '.join(map(_name_of, _order(value)))}") if value else 'an empty record'
    if kind == 'array':
        return f'a list of {len(value)}' if value else 'an empty list'
    if kind == 'string' and value != '' and (_is_key(value) or KEY_NAME.search(name)):
        return f'a text of {len(value)} signs, not shown: it may be a key or a token'
    if kind in ('number', 'integer') and KEY_NAME.search(name):
        return 'a number, not shown: it may be a key or a token'
    if kind == 'number':
        if abs(value) > SAFE:
            return 'a very large number'
        return repr(value) if re.fullmatch(r'-?[0-9]+\.[0-9]{1,4}', repr(value)) else 'a number that is not whole'
    return _json(_cut(value) if kind == 'string' else value)


def _list(v):
    return [] if v is None else v if isinstance(v, list) else [v]


def _range(s):
    low, high = s.get('minimum'), s.get('maximum')
    return ('' if low is None else f' from {low}') + ('' if high is None else f" {'up ' if low is None else ''}to {high}")


def _length(s):
    low, high = s.get('minItems'), s.get('maxItems')
    if high == 0:
        return 'an empty list'
    words = f" with at least {_many(low, 'entry', 'entries')}" if low else ''
    return 'a list' + words + ('' if high is None else f"{' and' if low else ' with'} at most {_many(high, 'entry', 'entries')}")


def expected(s):
    """The words for what a description expects."""
    if s.get('description'):
        return s['description']
    if 'const' in s:
        return _json(s['const'])
    if s.get('enum'):
        return 'one of ' + ', '.join(_json(v) for v in s['enum'])
    words = {
        'string': FORMATS[s['format']][0] if s.get('format') else 'a text, which may be empty', 'integer': 'a whole number' + _range(s), 'number': 'a number' + _range(s), 'boolean': 'true or false',
        'object': 'a record' if s.get('additionalProperties') or 'properties' not in s else f"a record with {', '.join(s['properties'])}", 'array': _length(s), 'null': 'null',
    }
    return ' or '.join(words[one] for one in _list(s.get('type'))) or 'any value'


def _placeholder(s):
    return f'<{expected(s)}>'


def _distance(a, b):
    row = list(range(len(b) + 1))
    for i, one in enumerate(a, 1):
        after = [i]
        for j, other in enumerate(b, 1):
            after.append(min(after[j - 1] + 1, row[j] + 1, row[j - 1] + (one != other)))
        row = after
    return row[-1]


def _meant(name, names):
    """The described field that a wrong name was probably meant to be, among those that are not there."""
    def plain(v):
        return re.sub('[^a-z0-9]', '', v.lower())
    a = plain(name)
    best = min(((_distance(a, plain(other)), i, other) for i, other in enumerate(names)), default=None)
    return best[2] if best and best[0] <= (2 if len(a) > 4 else 1 if len(a) > 2 else 0) else None


class Block:
    def __init__(self, description):
        self.name = description['block']
        self.operations = description['operations']
        self._definitions = description.get('definitions', {})

    def _real(self, s):
        while s and '$ref' in s:
            s = {**self._definitions[s['$ref'][len('#/definitions/'):]], **{k: v for k, v in s.items() if k != '$ref'}}
        return s

    def _operation(self, op):
        if op not in self.operations:
            raise KeyError(f'{self.name}: the description has no operation {op}')
        return self.operations[op]

    def example(self, op):
        return self._operation(op).get('example')

    def check(self, op, value):
        """All faults of an input, in the order of the description."""
        operation = self._operation(op)
        return self._check(operation['input'], value, INPUT, operation.get('elsewhere', {}))

    def _check(self, schema, value, field=INPUT, elsewhere=None):
        s = self._real(schema)
        kind, types = _type(value), _list(s.get('type'))

        def fault(what, words=None):
            return [{'field': field, 'kind': what, 'found': show(value, s, field), 'expected': words or expected(s)}]
        if value == _placeholder(s):
            return fault('value', f'the placeholder replaced by {expected(s)}')
        if types and kind not in types and not (kind == 'integer' and 'number' in types):
            return fault('type')
        if 'const' in s and not _same(value, s['const']):
            return fault('value')
        if s.get('enum') and not any(_same(v, value) for v in s['enum']):
            return fault('value')
        if kind == 'string' and s.get('format') and not FORMATS[s['format']][1](value):
            return fault('value')
        if kind in ('integer', 'number') and (('minimum' in s and value < s['minimum']) or ('maximum' in s and value > s['maximum'])):
            return fault('value')
        if kind == 'array':
            if ('minItems' in s and len(value) < s['minItems']) or ('maxItems' in s and len(value) > s['maxItems']):
                return fault('value')
            return [x for i, one in enumerate(value) for x in self._check(s['items'], one, f'{field}[{i}]')] if s.get('items') else []
        return self._record(s, value, field, elsewhere or {}) if kind == 'object' and 'properties' in s else []

    def _record(self, s, value, field, elsewhere):
        names, faults = s['properties'], []
        for one, sub in names.items():
            if one in value:
                faults += self._check(sub, value[one], _below(field, one))
            elif one in s.get('required', []):
                faults.append({'field': _below(field, one), 'kind': 'missing', 'found': NOTHING, 'expected': expected(self._real(sub))})
        if not s.get('additionalProperties'):
            for one in _order(one for one in value if isinstance(one, str) and one not in names):
                other = _meant(one, [known for known in names if known not in value])
                words = f'not here: it comes from {elsewhere[one]}' if one in elsewhere else 'no such field' + (f'; did you mean {other}?' if other else '')
                faults.append({'field': _below(field, _name_of(one)), 'kind': 'unknown', 'found': show(value[one], None, one), 'expected': words})
        for rule in s.get('allOf', []):
            on, then = rule['if']['properties'], rule['then']
            if not all(one in value and not self._check(sub, value[one]) for one, sub in on.items()):
                continue
            because = ', because ' + ' and '.join(f'{one} is {show(value[one], self._real(names[one]), one)}' for one in on)
            for one, sub in then.get('properties', {}).items():
                at = _below(field, one)
                if any(known['field'] == at or known['field'].startswith((at + '.', at + '[')) for known in faults):
                    continue
                if one not in value:
                    if one in then.get('required', []):
                        faults.append({'field': at, 'kind': 'conflict', 'found': NOTHING, 'expected': expected(self._real(sub)) + because})
                elif sub is False:
                    faults.append({'field': at, 'kind': 'conflict', 'found': show(value[one], self._real(names[one]), one), 'expected': 'no such field' + because})
                else:
                    faults += [{**found, 'kind': 'conflict', 'expected': found['expected'] + because} for found in self._check(sub, value[one], at)]
        return faults

    def refusal(self, op, faults, example=None):
        """The one form of a refusal. `op` is None where no operation is known."""
        words = '; '.join(f"{one['field']}: {'missing' if one['found'] == NOTHING else one['found']}, expected {one['expected']}" for one in faults)
        head = self.name + ('' if op is None else f' {op}')
        if example is None and op is not None:
            example = self.example(op)
        ask = [one['field'] for one in faults if one['field'] and self._is_given(op, one)]
        return answer(f"{head}: {_many(len(faults), 'fault', 'faults')}. {words}", faults, example, 'unknown' if ask else 'input', ask)

    def _is_given(self, op, fault):
        """Whether only whoever gave the order can fill this field."""
        if not (re.fullmatch(r'nothing|null|"\s*"', fault['found'] or '') or fault['expected'].startswith('the placeholder replaced by ')):
            return False
        s = self._real(self.operations.get(op, {}).get('input'))
        for part in re.findall(r'[^.\[\]]+', fault['field']):
            s = self._real((s or {}).get('items') if re.fullmatch('[0-9]+', part) else ((s or {}).get('properties') or {}).get(part))
        return bool(s and s.get('given'))

    def state(self, op, words, field=None, value=None, case='input', again=False):
        """What only the block itself can know. `words` is one sentence, `field` the place in the input or None.
        `case`: input, or failed or protection where the block knows that; `again`: whether one more call may help after a failure."""
        found = None if field is None else NOTHING
        if field is not None:
            s, there = self._real(self.operations.get(op, {}).get('input')), True
            for part in re.findall(r'[^.\[\]]+', field):
                if isinstance(value, dict) and part in value:
                    value, s = value[part], self._real(((s or {}).get('properties') or {}).get(part))
                elif isinstance(value, list) and re.fullmatch('[0-9]+', part) and int(part) < len(value):
                    value, s = value[int(part)], self._real((s or {}).get('items'))
                else:
                    there = False
                    break
            if there:
                found = show(value, s, field)
        words = _say(words)
        example = self.operations[op].get('example') if case == 'input' and op in self.operations else None
        return answer(words, [{'field': field, 'kind': 'state', 'found': found, 'expected': words}], example, case, again)

    def failed(self, op, error, again=None):
        """An error that nobody expected. Its own words may hold inner paths or a key, so only its code or its name comes out."""
        code = errno.errorcode.get(error.errno) if isinstance(error, OSError) else None
        words = f"{self.name}{'' if op is None else f' {op}'}: the program failed ({code or type(error).__name__})"
        return self.state(None, words, case='failed', again=code in BUSY if again is None else again)

    def run(self, op, work):
        """Runs the work of a block and gives its exit code. What it throws comes out as the one answer."""
        try:
            return work()
        except Exception as error:  # noqa: BLE001: every one of them
            return self.stop(self.failed(op, error))

    def template(self, op, known=None):
        """The empty form: each field says what belongs there. What the program knows already is filled in."""
        return {**self._blank(self._operation(op)['input']), **(known or {})}

    def _blank(self, schema):
        s = self._real(schema)
        kind = (_list(s.get('type')) or [None])[0]
        if 'const' in s:
            return s['const']
        if kind == 'object' and 'properties' in s:
            return {one: self._blank(sub) for one, sub in s['properties'].items()}
        if kind == 'array' and s.get('items') and s.get('maxItems') != 0:
            return [self._blank(s['items'])]
        return _placeholder(s)

    def read(self, file):
        """The input from its file: {'input'} or {'faults'}."""
        def wrong(kind, found, words):
            return {'faults': [{'field': FILE, 'kind': kind, 'found': found, 'expected': words}]}
        if file is None:
            return wrong('missing', NOTHING, 'the path of a JSON file')
        try:
            text = Path(file).read_bytes().decode('utf-8', 'replace')
        except OSError:
            return wrong('value', show(str(file)), 'the path of a JSON file that can be read')
        try:
            return {'input': json.loads(text.removeprefix('\ufeff'), parse_constant=_no_constant)}
        except ValueError:
            return wrong('type', f'{show(str(file))}, which is no JSON', 'a file with one JSON record')

    def stop(self, refusal):
        """Prints a refusal; gives the exit code."""
        print(json.dumps(refusal, indent=2))
        return 1


def _no_constant(name):
    raise ValueError(name)


def _check_description(description):
    """A fault of the description itself: the programmer's, never the caller's."""
    def wrong(where, words):
        name = description.get('block', 'a block') if isinstance(description, dict) else 'a block'
        raise ValueError(f'description of {name}: {where}: {words}')
    if not isinstance(description, dict) or not isinstance(description.get('block'), str) or not isinstance(description.get('operations'), dict):
        wrong('(whole)', 'block and operations are needed')
    definitions = description.get('definitions', {})

    def walk(s, where, part=False):
        if not isinstance(s, dict):
            wrong(where, 'not a record')
        for word in s:
            if word not in WORDS:
                wrong(where, f'unknown word {word}')
        if '$ref' in s and str(s['$ref'])[len('#/definitions/'):] not in definitions:
            wrong(where, f"unknown definition {s['$ref']}")
        for kind in _list(s.get('type')):
            if kind not in TYPES:
                wrong(where, f'unknown type {kind}')
        if 'format' in s and s['format'] not in FORMATS:
            wrong(where, f"unknown format {s['format']}")
        if not part and not any(s.get(word) for word in ('type', '$ref', 'enum', 'description')) and 'const' not in s:
            wrong(where, 'says nothing about the value')
        properties = s.get('properties', {})
        for one in s.get('required', []):
            if one not in properties:
                wrong(where, f'required {one} is not described')
        for one, sub in properties.items():
            walk(sub, f'{where}.{one}')
        if s.get('items'):
            walk(s['items'], f'{where}[]')
        for rule in s.get('allOf', []):
            if not isinstance(rule, dict) or set(rule) != {'if', 'then'} or not isinstance(rule['if'].get('properties'), dict) or not isinstance(rule['then'], dict):
                wrong(where, 'each entry of allOf is one if and one then with properties')
            then = rule['then'].get('properties', {})
            for one, sub in [*rule['if']['properties'].items(), *then.items()]:
                if one not in properties:
                    wrong(where, f'allOf names {one}, which is not described')
                if sub is not False:
                    walk(sub, f'{where}.{one}', True)
            for one in rule['then'].get('required', []):
                if one not in then:
                    wrong(where, f'allOf requires {one} without describing it')

    for one, s in definitions.items():
        walk(s, one)
    block = Block(description)
    for op, operation in description['operations'].items():
        if not isinstance(operation.get('about'), str):
            wrong(op, 'about is needed')
        if operation.get('input') is None:
            continue  # an operation without an input
        walk(operation['input'], op)
        faults = block.check(op, operation.get('example'))
        if faults:
            wrong(op, f"its own example does not pass: {faults[0]['field']}, expected {faults[0]['expected']}")
    return block


def describe(source):
    """The block of a description or of its file: check, refusal, state, template, example and read."""
    return _check_description(source if isinstance(source, dict) else json.loads(Path(source).read_text('utf-8')))
