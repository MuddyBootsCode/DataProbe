#!/usr/bin/env python3
"""Exercise the real HTTP host, query workers and Lance files in an isolated directory."""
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
    binary = ROOT / 'target/debug/explorer-server'
    with tempfile.TemporaryDirectory(prefix='graph-explorer-smoke-') as directory:
        root = Path(directory)
        env['GRAPH_EXPLORER_ROOT'] = str(root / 'data')
        env['GRAPH_EXPLORER_CONFIG'] = str(root / 'workspaces')
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        env['GRAPH_EXPLORER_PORT'] = str(port)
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
                headers = {'Content-Type': 'application/json', 'X-Explorer-Token': credential}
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
            assert rpc({'op': 'settings'})[1] == {'theme': 'dark', 'nodeLimit': 500}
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

            def query(text, request_id='smoke'):
                return rpc({'op': 'query', 'sessionId': sid, 'query': text, 'requestId': request_id})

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
            assert query('MATCH (a)-[]-(b) RETURN count(*) AS total')[1]['rows'][0]['total'] == '131'
            status, result = query('MATCH (p:Person) RETURN count(*) AS total')
            assert status == 200 and result['rows'][0]['total'] == '24' and not result['graph']['nodes'], result
            status, result = query('UNWIND range(1, 6000) AS value RETURN value')
            assert status == 200 and len(result['rows']) == 100 and result['totalRows'] == 5000 and result['truncated'], result
            status, page = rpc({'op': 'page', 'sessionId': sid, 'requestId': 'smoke', 'offset': 100})
            assert status == 200 and len(page['rows']) == 100 and page['rows'][0]['value'] == '101', page
            assert query('MATCH (p:Person) DELETE p')[0] == 400

            expensive = 'UNWIND range(1, 10000000) AS x RETURN sum(sin(x)) AS total'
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
                                   'layouts': {'schema': 'tree', 'explore': 'chord'}})
            assert status == 200, project
            project_id = project['project']['id']
            sid = project['sessionId']
            status, limited = query('MATCH path = (a)-[]-(b) RETURN path', 'project-limit')
            assert status == 200 and len(limited['graph']['nodes']) == 2, limited
            status, workspace = rpc({'op': 'preferences', 'sessionId': sid, 'revision': 0,
                                     'settings': {'theme': 'dark', 'nodeLimit': 4}, 'query': 'RETURN 42'})
            assert status == 200 and workspace['revision'] == 1, workspace
            assert rpc({'op': 'project-rename', 'id': project_id, 'name': 'Renamed project'})[0] == 200
            assert rpc({'op': 'close'})[0] == 200
            status, project = rpc({'op': 'project-open', 'id': project_id})
            assert status == 200 and project['project']['name'] == 'Renamed project', project
            assert project['workspace']['settings'] == {'theme': 'dark', 'nodeLimit': 4}
            assert project['workspace']['query'] == 'RETURN 42' and project['workspace']['layouts']['schema'] == 'tree'
            sid = project['sessionId']
            status, limited = query('MATCH path = (a)-[]-(b) RETURN path', 'reopened-project')
            assert status == 200 and len(limited['graph']['nodes']) == 4, limited
            assert len(rpc({'op': 'projects'})[1]) == 1
            assert rpc({'op': 'project-delete', 'id': project_id})[0] == 200
            assert rpc({'op': 'projects'})[1] == []
            assert rpc({'op': 'project-open', 'id': project_id})[0] == 400
            assert rpc({'op': 'open', 'path': str(root / 'data/demo')})[0] == 200
            assert inventory(root / 'data') == before, 'Browsing changed source files'
            print('PASS: HTTP credentials/origin/path scope, project CRUD/preferences/reopening/query limits, persisted settings and graph limits, real graph inspection, anonymous/entity/scalar queries, bounded paging, read-only enforcement, real worker cancellation, unsupported-query recovery, and unchanged source checksums.')
        finally:
            process.terminate()
            process.wait(timeout=10)


if __name__ == '__main__':
    main()
