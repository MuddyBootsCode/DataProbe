#!/usr/bin/env python3
"""Exercise the real HTTP host, its query engine and Lance files in an isolated directory."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from start import ROOT, environment


def inventory(root):
    return {str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest()
            for path in root.rglob('*') if path.is_file()}


def main():
    env = environment()
    binary = ROOT / 'target/debug/dataprobe-server'
    with tempfile.TemporaryDirectory(prefix='dataprobe-smoke-') as directory:
        root = Path(directory)
        env['PROBE_ROOT'] = str(root / 'data')
        env['PROBE_CONFIG'] = str(root / 'workspaces')
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        env['PROBE_PORT'] = str(port)
        subprocess.run([binary, '--generate-demo'], cwd=ROOT, env=env, check=True)
        before = inventory(root / 'data')
        process = subprocess.Popen([binary], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        base = f'http://127.0.0.1:{port}'
        try:
            for _ in range(100):
                try:
                    session = json.load(urllib.request.urlopen(base + '/api/session', timeout=1))
                    break
                except OSError:
                    if process.poll() is not None:
                        raise RuntimeError(process.stderr.read().decode())
                    time.sleep(.05)
            else:
                raise RuntimeError('Service did not become ready')
            token = session['token']

            def rpc(body, credential=token, origin=None):
                headers = {'Content-Type': 'application/json', 'X-Probe-Token': credential}
                if origin:
                    headers['Origin'] = origin
                request = urllib.request.Request(base + '/api/rpc', data=json.dumps(body).encode(), headers=headers)
                try:
                    with urllib.request.urlopen(request, timeout=20) as response:
                        return response.status, json.load(response)
                except urllib.error.HTTPError as error:
                    return error.code, json.load(error)

            assert rpc({'op': 'sources'}, credential='invalid')[0] == 403
            assert rpc({'op': 'sources'}, origin='https://other.example')[0] == 403
            status, styles = rpc({'op': 'graph-styles'})
            assert status == 200 and styles[0]['name'] == 'HDC Labs' and styles[0]['palette'][0] == '#CD6F3E', styles
            import uuid
            saved_style = dict(styles[0], id=str(uuid.uuid4()), name='HTTP saved style')
            assert rpc({'op': 'graph-style-save', 'style': saved_style})[0] == 200
            assert len(rpc({'op': 'graph-styles'})[1]) == 2
            assert rpc({'op': 'graph-style-save', 'style': saved_style})[0] == 400
            saved_style['id'] = str(uuid.uuid4())
            saved_style['name'] = 'HDC Labs'
            assert rpc({'op': 'graph-style-save', 'style': saved_style})[0] == 400
            assert rpc({'op': 'settings'})[1] == {'theme': 'system', 'nodeLimit': 500, 'nodeDistance': 30, 'embeddingBudgetMib': 512}
            assert rpc({'op': 'settings', 'settings': {'theme': 'light', 'nodeLimit': 5001}})[0] == 400
            assert rpc({'op': 'open', 'path': str(root)})[0] == 400
            status, source = rpc({'op': 'open', 'path': str(root / 'data/demo')})
            assert status == 200, source
            sid = source['sessionId']
            status, graph = rpc({'op': 'sample', 'sessionId': sid, 'seed': 0})
            assert status == 200 and graph['nodes'] and graph['edges'], graph
            node = graph['nodes'][0]
            status, inspected = rpc({'op': 'inspect', 'sessionId': sid, 'id': node['id']})
            assert status == 200 and inspected['properties']['external_id'] == '9007199254740993'

            def query(text, request_id='smoke', **extra):
                return rpc({'op': 'query', 'sessionId': sid, 'query': text, 'requestId': request_id, **extra})

            assert rpc({'op': 'settings', 'settings': {'theme': 'light', 'nodeLimit': 2}})[0] == 200
            status, limited = rpc({'op': 'sample', 'sessionId': sid, 'seed': 0})
            assert status == 200 and len(limited['nodes']) == 2 and limited['truncated'], limited
            status, limited = query('MATCH (p:Person)-[r:KNOWS]->(f) RETURN p,r,f LIMIT 5')
            assert status == 200 and len(limited['graph']['nodes']) == 2 and limited['graph']['truncated'], limited
            visible = {node['id'] for node in limited['graph']['nodes']}
            assert all(edge['source'] in visible and edge['target'] in visible for edge in limited['graph']['edges'])
            assert rpc({'op': 'settings', 'settings': {'theme': 'dark', 'nodeLimit': 500}})[0] == 200

            status, result = query('MATCH (p:Person)-[r:KNOWS]->(f) RETURN p,r,f LIMIT 5')
            assert status == 200 and len(result['graph']['edges']) == 5, result
            for text in ['MATCH (a)-[]-(b) RETURN a,b', 'MATCH path = (a)-[]-(b) RETURN path']:
                status, result = query(text, 'anonymous-pattern')
                assert status == 200 and result['totalRows'] == 131 and len(result['graph']['nodes']) == 36, result
                if 'path' in text:
                    assert len(result['graph']['edges']) == 66, result
                assert all(node['label'] in {'Person', 'Project', 'Paper'} for node in result['graph']['nodes'])
            status, default_result = query('MATCH path = (a)-[]-(b)\nRETURN path\nLIMIT 50', 'default-explore')
            assert status == 200 and default_result['totalRows'] == 50 and default_result['graph']['edges'], default_result
            status, bound = query('MATCH (p:Person) WHERE p.external_id = $id RETURN p', 'exact-bound',
                                  parameters={'id': {'type': 'integer', 'value': '9007199254740993'}})
            assert status == 200 and len(bound['graph']['nodes']) == 1 and bound['graph']['nodes'][0]['key'] == '1', bound
            assert query('MATCH (a)-[]-(b) RETURN count(*) AS total')[1]['rows'][0]['total'] == '131'
            status, result = query('MATCH (p:Person) RETURN count(*) AS total')
            assert status == 200 and result['rows'][0]['total'] == '24' and not result['graph']['nodes'], result
            status, sql_count = query('SELECT COUNT(*) AS total FROM people', 'sql-count', language='sql')
            assert status == 200 and sql_count['rows'][0]['total'] == '24' and not sql_count['graph']['nodes'], sql_count
            status, sql_bound = query('SELECT id, name FROM people WHERE external_id = $id', 'sql-bound',
                                      language='sql', parameters={'id': {'type': 'integer', 'value': '9007199254740993'}})
            assert status == 200 and sql_bound['totalRows'] == 1 and sql_bound['rows'][0]['id'] == '1', sql_bound
            status, sql_graph = query('SELECT * FROM GRAPH_TABLE (MATCH path = (a:Person)-[r:KNOWS]->(b:Person) COLUMNS (path)) LIMIT 5',
                                      'sql-graph', language='sql')
            assert status == 200 and len(sql_graph['graph']['edges']) == 5 and sql_graph['graph']['nodes'], sql_graph
            assert query('DELETE FROM people', 'sql-write', language='sql')[0] == 400
            status, result = query('UNWIND range(1, 6000) AS value RETURN value')
            assert status == 200 and len(result['rows']) == 100 and result['totalRows'] == 5000 and result['truncated'], result
            status, page = rpc({'op': 'page', 'sessionId': sid, 'requestId': 'smoke', 'offset': 100})
            assert status == 200 and len(page['rows']) == 100 and page['rows'][0]['value'] == '101', page
            first_person = next(item for item in graph['nodes'] if item['label'] == 'Person' and item['key'] == '1')
            first_edge = next(item for item in graph['edges'] if item['label'] == 'KNOWS' and item['key'] == '1')
            pattern = {'nodes': [{'id': 'start', 'label': 'Person', 'entityId': first_person['id']},
                                 {'id': 'friend', 'label': 'Person'}, {'id': 'project', 'label': 'Project'}],
                       'edges': [{'id': 'knows', 'from': 'start', 'to': 'friend', 'label': 'KNOWS',
                                  'direction': 'out', 'entityId': first_edge['id']},
                                 {'id': 'work', 'from': 'start', 'to': 'project', 'label': 'WORKS_ON', 'direction': 'out'}],
                       'filters': [{'targetId': 'start', 'property': 'external_id', 'operator': 'eq',
                                    'value': {'type': 'integer', 'value': '9007199254740993'}}], 'limit': 50}
            status, compiled = rpc({'op': 'expansion-compile', 'sessionId': sid, 'pattern': pattern})
            assert status == 200 and 'RETURN n0, n1, n2, r0, r1' in compiled['query'] and '9007199254740993' not in compiled['query'], compiled
            status, preview = query(compiled['query'], 'expansion-preview', purpose='preview', parameters=compiled['parameters'])
            assert status == 200 and {e['label'] for e in preview['graph']['edges']} == {'KNOWS', 'WORKS_ON'}, preview
            status, retained = rpc({'op': 'page', 'sessionId': sid, 'requestId': 'smoke', 'offset': 100})
            assert status == 200 and retained == page, retained
            pattern['edges'][1]['direction'] = 'in'
            assert rpc({'op': 'expansion-compile', 'sessionId': sid, 'pattern': pattern})[0] == 400
            assert query('MATCH (p:Person) DELETE p')[0] == 400

            expensive = 'UNWIND range(1, 10000000) AS x RETURN sum(sqrt(x)) AS total'
            with ThreadPoolExecutor(max_workers=1) as pool:
                future = pool.submit(query, expensive, 'cancel-test')
                for _ in range(100):
                    if rpc({'op': 'cancel', 'requestId': 'cancel-test'})[1]['cancelled']:
                        break
                    time.sleep(.005)
                else:
                    raise AssertionError('Real query did not enter the cancellable execution state')
                status, cancelled = future.result(timeout=5)
                assert status == 400 and 'cancelled' in cancelled['error'], cancelled
            status, unsupported = query('UNWIND range(1, 10) AS x UNWIND range(1, 10) AS y RETURN count(*) AS total')
            assert status == 400 and 'Multiple UNWIND' in unsupported['error'], unsupported
            assert query('MATCH (p:Person) RETURN count(*) AS total')[0] == 200
            status, project = rpc({'op': 'project-create', 'sessionId': sid, 'name': 'Smoke project',
                                   'settings': {'theme': 'light', 'nodeLimit': 2},
                                   'query': 'MATCH path = (a)-[]-(b) RETURN path',
                                   'layouts': {'schema': 'tree', 'explore': 'chord'},
                                   'savedQueries': [{'id': 'query-1', 'name': 'Exact person',
                                                     'query': 'MATCH (p:Person) WHERE p.external_id = $id RETURN p',
                                                     'parameters': {'id': {'type': 'integer', 'value': '9007199254740993'}}},
                                                    {'id': 'path-by-name', 'name': 'Global path by name',
                                                     'query': 'MATCH path = (a:Person)-[:KNOWS]-(b:Person)-[:AUTHORED]-(c:Paper)\nWHERE a.name CONTAINS $name\nRETURN path\nLIMIT 50',
                                                     'parameters': {'name': {'type': 'string', 'value': 'Ada'}}}]})
            assert status == 200, project
            project_id = project['project']['id']
            sid = project['sessionId']
            status, limited = query('MATCH path = (a)-[]-(b) RETURN path', 'project-limit')
            assert status == 200 and len(limited['graph']['nodes']) == 2, limited
            status, workspace = rpc({'op': 'preferences', 'sessionId': sid, 'revision': 0,
                                     'settings': {'theme': 'dark', 'nodeLimit': 4}, 'query': 'RETURN 42'})
            assert status == 200 and workspace['revision'] == 1, workspace
            status, filtered = query('RETURN 0', 'global-saved-path', savedQueryId='path-by-name',
                                     parameters={'name': {'type': 'string', 'value': 'Ada'}})
            assert status == 200 and filtered['totalRows'] == 3, filtered
            assert len(filtered['graph']['nodes']) == 4 and len(filtered['graph']['edges']) == 5, filtered
            assert rpc({'op': 'project-rename', 'id': project_id, 'name': 'Renamed project'})[0] == 200
            assert rpc({'op': 'close'})[0] == 200
            status, project = rpc({'op': 'project-open', 'id': project_id})
            assert status == 200 and project['project']['name'] == 'Renamed project', project
            assert project['workspace']['settings'] == {'theme': 'dark', 'nodeLimit': 4, 'nodeDistance': 30, 'embeddingBudgetMib': 512}
            assert project['workspace']['query'] == 'RETURN 42' and project['workspace']['layouts']['schema'] == 'tree'
            assert project['workspace']['savedQueries'][0]['name'] == 'Exact person'
            sid = project['sessionId']
            status, limited = query('MATCH path = (a)-[]-(b) RETURN path', 'reopened-project')
            assert status == 200 and len(limited['graph']['nodes']) == 4, limited
            status, exported = rpc({'op': 'project-export', 'id': project_id})
            assert status == 200 and exported['format'] == 'dataprobe-project' and 'revision' not in exported['workspace'], exported
            assert exported['workspace']['savedQueries'][0]['parameters']['id']['value'] == '9007199254740993'
            assert len(rpc({'op': 'projects'})[1]) == 1
            bad = dict(exported)
            bad['version'] = 99
            assert rpc({'op': 'project-import', 'document': bad})[0] == 400
            bad = json.loads(json.dumps(exported))
            bad['workspace']['mapping']['nodes'][0]['table'] = 'missing'
            assert rpc({'op': 'project-import', 'document': bad})[0] == 400
            assert len(rpc({'op': 'projects'})[1]) == 1
            assert rpc({'op': 'sample', 'sessionId': sid})[0] == 200
            status, imported = rpc({'op': 'project-import', 'document': exported, 'name': 'Imported project'})
            assert status == 200 and imported['project']['id'] != project_id, imported
            assert imported['workspace']['savedQueries'] == exported['workspace']['savedQueries']
            assert len(rpc({'op': 'projects'})[1]) == 2
            assert rpc({'op': 'project-delete', 'id': imported['project']['id']})[0] == 200
            assert rpc({'op': 'project-delete', 'id': project_id})[0] == 200
            assert rpc({'op': 'projects'})[1] == []
            assert rpc({'op': 'project-open', 'id': project_id})[0] == 400
            assert rpc({'op': 'open', 'path': str(root / 'data/demo')})[0] == 200
            status, interaction = rpc({'op': 'open', 'path': str(root / 'data/interaction-demo')})
            assert status == 200 and len(interaction['workspace']['savedQueries']) == 8, interaction
            sid = interaction['sessionId']
            status, full = query('MATCH path = (a)-[]-(b) RETURN path LIMIT 50', 'interaction-all')
            assert status == 200 and full['totalRows'] == 32, full
            assert len(full['graph']['nodes']) == 14 and len(full['graph']['edges']) == 16
            for saved_id, expected in [('people-optional', 2), ('people-ids', 1), ('people-map', 1)]:
                saved = next(q for q in interaction['workspace']['savedQueries'] if q['id'] == saved_id)
                status, result = query('RETURN 0', 'parameter-demo-' + saved_id,
                                       savedQueryId=saved_id, parameters=saved['parameters'])
                assert status == 200 and result['totalRows'] == expected, (saved_id, result)
            person = next(n for n in full['graph']['nodes'] if n['label'] == 'Person')
            vehicle = next(n for n in full['graph']['nodes'] if n['label'] == 'Vehicle')
            status, compiled = rpc({'op': 'neighbor-compile', 'sessionId': sid,
                                    'label': 'Person', 'entityId': person['id']})
            assert status == 200, compiled
            status, expanded = query(compiled['query'], 'interaction-neighbor',
                                     parameters=compiled['parameters'], purpose='preview')
            assert status == 200 and expanded['graph']['edges'], expanded
            assert rpc({'op': 'neighbor-compile', 'sessionId': sid,
                        'label': 'Person', 'entityId': vehicle['id']})[0] == 400
            status, compiled = rpc({'op': 'visual-compile', 'sessionId': sid, 'label': 'Person',
                                    'entityIds': [person['id']], 'expression': 'toUpper(n.name)'})
            assert status == 200, compiled
            status, projected = query(compiled['query'], 'interaction-virtual',
                                      parameters=compiled['parameters'], purpose='preview')
            assert status == 200 and projected['rows'][0]['value'] == person['properties']['name'].upper(), projected
            assert rpc({'op': 'visual-compile', 'sessionId': sid, 'label': 'Person',
                        'entityIds': [person['id']], 'expression': '1) AS v MATCH (p) RETURN p //'})[0] == 400
            status, result = query('RETURN 0', 'interaction-form', savedQueryId='people-age',
                                   parameters={'minAge': {'type': 'integer', 'value': '30'},
                                               'maxAge': {'type': 'integer', 'value': '65'}})
            assert status == 200 and len(result['graph']['nodes']) == 3, result
            assert query('RETURN 0', 'interaction-form-invalid', savedQueryId='people-age',
                         parameters={'minAge': {'type': 'integer', 'value': '130'},
                                     'maxAge': {'type': 'integer', 'value': '65'}})[0] == 400
            status, bound = query('RETURN 0', 'interaction-context', savedQueryId='selected-person',
                                  contextEntityId=person['id'], parameters={})
            assert status == 200 and bound['graph']['edges'], bound
            assert query('RETURN 0', 'interaction-context-invalid', savedQueryId='selected-person',
                         contextEntityId=vehicle['id'], parameters={})[0] == 400
            status, project = rpc({'op': 'project-create', 'sessionId': sid, 'name': 'Interaction project',
                                   'settings': {'theme': 'dark', 'nodeLimit': 500, 'nodeDistance': 30},
                                   'query': 'MATCH path = (a)-[]-(b) RETURN path LIMIT 50',
                                   'layouts': {'schema': 'force', 'explore': 'force'}})
            assert status == 200, project
            sid = project['sessionId']
            project_id = project['project']['id']
            assert project['workspace']['visual'] == interaction['workspace']['visual']
            visual = json.loads(json.dumps(project['workspace']['visual']))
            visual['properties'][0]['name'] = 'age'
            assert rpc({'op': 'preferences', 'sessionId': sid, 'revision': 0, 'visual': visual})[0] == 400
            status, document = rpc({'op': 'project-export', 'id': project_id})
            assert status == 200 and document['workspace']['visual']['groups'][0]['value'] == 'Toyota', document
            assert document['workspace']['appearance']['Vehicle']['displayTemplate'] == '{make} {model}'
            assert document['workspace']['savedQueries'][1]['nodeType'] == 'Person'
            invalid = json.loads(json.dumps(document))
            invalid['workspace']['visual']['properties'][0]['name'] = 'age'
            assert rpc({'op': 'project-import', 'document': invalid})[0] == 400
            status, imported = rpc({'op': 'project-import', 'document': document, 'name': 'Interaction copy'})
            assert status == 200 and imported['workspace']['visual'] == document['workspace']['visual'], imported
            assert rpc({'op': 'project-delete', 'id': imported['project']['id']})[0] == 200
            assert rpc({'op': 'project-delete', 'id': project_id})[0] == 200
            assert inventory(root / 'data') == before, 'Browsing changed source files'
            print('PASS: HTTP credentials/origin/path scope, project CRUD/import/export/saved queries, anonymous default LIMIT 50, typed exact parameters, schema expansion branches, isolated previews and retained paging, graph limits, read-only enforcement, query cancellation, scoped query forms, exact node-context binding, virtual projections, visual metadata portability, named graph styles, and unchanged source checksums.')
        finally:
            process.terminate()
            process.wait(timeout=10)


if __name__ == '__main__':
    main()
