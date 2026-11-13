"""Exercise graph review through the real HTTP host and disposable query workers."""
import json
import copy
from concurrent.futures import ThreadPoolExecutor
import uuid
import os
from pathlib import Path
import shutil
import socket
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request


def main():
    command = [str(Path(sys.argv[1]).resolve())] if len(sys.argv) > 1 else ["mbx", "run", "--locked", "-p", "explorer-server", "--"]
    with tempfile.TemporaryDirectory(prefix="probe-discovery-") as scratch:
        root = Path(scratch)
        env = {**os.environ, "GRAPH_EXPLORER_ROOT": str(root), "GRAPH_EXPLORER_CONFIG": str(root / "config")}
        subprocess.run(command + ["--generate-demo"], env=env, check=True, capture_output=True)
        demo = root / "demo"
        descriptor = demo / "probe.json"
        mapping = json.loads(descriptor.read_text())
        for edge in mapping["edges"]:
            edge.pop("key")
        descriptor.unlink()
        (demo / "hdc-demo-workspace.json").unlink()
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
        env["GRAPH_EXPLORER_PORT"] = str(port)
        process = subprocess.Popen(command, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, start_new_session=os.name != "nt")
        base = f"http://127.0.0.1:{port}"
        try:
            for _ in range(200):
                try:
                    with urllib.request.urlopen(base + "/api/session", timeout=1) as response:
                        token = json.load(response)["token"]
                    break
                except (OSError, urllib.error.URLError):
                    if process.poll() is not None:
                        raise RuntimeError(process.stderr.read().decode())
                    time.sleep(0.05)
            else:
                raise RuntimeError("HTTP host did not start")

            def rpc(op, **body):
                request = urllib.request.Request(base + "/api/rpc", data=json.dumps({"op": op, **body}).encode(), headers={"Content-Type": "application/json", "X-Explorer-Token": token})
                try:
                    with urllib.request.urlopen(request, timeout=60) as response:
                        return json.load(response)
                except urllib.error.HTTPError as error:
                    return json.load(error)

            opened = rpc("open", path=str(demo))
            session = opened["sessionId"]
            assert opened["mapping"] is None
            status = rpc("review-status", sessionId=session)
            assert not status["validated"]
            suggestions = rpc("review-discover", sessionId=session, requestId="discover")
            assert suggestions["profiles"] and suggestions["references"], suggestions
            checked = rpc("review-validate", sessionId=session, requestId="validate", mapping=mapping)
            assert not checked["findings"], checked
            accepted = rpc("review-accept", sessionId=session, validationId=checked["validationId"])
            session = accepted["sessionId"]
            assert accepted["workspace"]["review"]["checks"]
            assert not descriptor.exists()
            assert rpc("review-status", sessionId=session)["validated"]
            graph = rpc("sample", sessionId=session, seed=0)
            assert graph["nodes"] and graph["edges"], graph
            edge = graph["edges"][0]
            records = rpc("relationship-records", sessionId=session, requestId="records", id=edge["id"], offset=0)
            assert records["totalRows"] >= 1 and records["rows"], records
            result = rpc("query", sessionId=session, requestId="query", query="MATCH p = (a:Person)-[:KNOWS]->(b:Person) RETURN p LIMIT 5")
            assert result["graph"]["edges"], result
            # Record reads stay available during a query and while other pages load.
            with ThreadPoolExecutor(max_workers=7) as pool:
                running = pool.submit(rpc, "query", sessionId=session, requestId="records-concurrent", query="UNWIND range(1, 10000000) AS x RETURN sum(sqrt(x)) AS total")
                time.sleep(0.02)
                assert not running.done(), f"Concurrency query completed before record reads: {running.result()}"
                pages = [pool.submit(rpc, "relationship-records", sessionId=session, requestId=f"page-{i}", id=edge["id"], offset=0) for i in range(5)]
                rpc("cancel", requestId="page-0")
                for page in pages:
                    assert page.result()["rows"]
                cancelled = rpc("cancel", requestId="records-concurrent")
                assert cancelled["cancelled"], cancelled
                assert "cancelled" in running.result().get("error", "")

            three = "MATCH (a:Person) RETURN a LIMIT 3"
            result = rpc("query", sessionId=session, requestId="three", query=three)
            assert len(result["graph"]["nodes"]) == 3, result
            project = rpc("project-create", sessionId=session, name="Reviewed project", settings={"theme":"light","nodeLimit":500}, query=three, layouts={}, visual={"version":1,"groups":[],"properties":[{"id":str(uuid.uuid4()),"label":"Person","name":"age_next","expression":"n.age + 1"}]})
            assert project["sessionId"] != session, project
            session = project["sessionId"]
            assert len(rpc("page", sessionId=session, requestId="three", offset=0)["rows"]) == 3
            exported = rpc("project-export", id=project["project"]["id"])
            imported = rpc("project-import", document=exported, name="Imported reviewed project")
            assert "error" not in imported, imported
            assert imported["workspace"]["review"]["checks"] == {}
            assert not rpc("review-status", sessionId=imported["sessionId"])["validated"]
            prepared = rpc("review-prepare", sessionId=imported["sessionId"], requestId="prepare-import")
            assert not prepared["findings"] and prepared.get("validationId"), prepared
            accepted = rpc("review-accept", sessionId=imported["sessionId"], validationId=prepared["validationId"])
            assert "error" not in accepted, accepted

            project = rpc("project-open", id=project["project"]["id"])
            renamed = copy.deepcopy(mapping)
            for node in renamed["nodes"]:
                if node["label"] == "Person": node["label"] = "Human"
            for relation in renamed["edges"]:
                for endpoint in ("sourceType", "targetType"):
                    if relation[endpoint] == "Person": relation[endpoint] = "Human"
            checked = rpc("review-validate", sessionId=project["sessionId"], requestId="rename", mapping=renamed)
            rejected = rpc("review-accept", sessionId=project["sessionId"], validationId=checked["validationId"])
            assert "virtual properties" in rejected.get("error", ""), rejected
            assert "error" not in rpc("project-open", id=project["project"]["id"])

            manifest = {"format":"hdc-ingest-project","version":1,"installationId":str(uuid.uuid4()),"projectId":str(uuid.uuid4()),"publicationId":str(uuid.uuid4()),"name":"Offline publication","schemaRevision":1,"publishedAt":"2026-11-13T00:00:00Z","tables":[{k:v for k,v in {**t,"path":str(Path(t["path"]).relative_to(root.resolve()))}.items() if k in ("name","path","version","rows","fields")} for t in opened["tables"]],"mapping":mapping,"sample":None}
            linked = rpc("etl-link", installationId=manifest["installationId"], manifest=manifest, dataRoot=str(root))
            assert "error" not in linked, linked
            detached = rpc("etl-unlink", sessionId=linked["sessionId"])
            assert not detached["workspace"]["etlLink"]["follow"]
            checked = rpc("review-validate", sessionId=detached["sessionId"], requestId="detached", mapping=mapping)
            detached = rpc("review-accept", sessionId=detached["sessionId"], validationId=checked["validationId"])
            assert "error" not in detached, detached
            assert [t["version"] for t in detached["tables"]] == [t["version"] for t in linked["tables"]]

            reopened = rpc("open", path=str(demo))
            session = reopened["sessionId"]
            warning_mapping = copy.deepcopy(mapping)
            next(e for e in warning_mapping["edges"] if e["label"] == "KNOWS")["targetType"] = "Paper"
            checked = rpc("review-validate", sessionId=session, requestId="warnings", mapping=warning_mapping)
            assert checked["findings"] and all(f["kind"] == "missing-endpoint" for f in checked["findings"]), checked
            assert rpc("review-accept", sessionId=session, validationId=checked["validationId"]).get("error")
            warned = rpc("review-accept", sessionId=session, validationId=checked["validationId"], acknowledgeWarnings=True)
            assert warned["workspace"]["review"]["warnings"], warned
            checked = rpc("review-validate", sessionId=warned["sessionId"], requestId="restore-mapping", mapping=mapping)
            assert not checked["findings"], checked
            restored = rpc("review-accept", sessionId=warned["sessionId"], validationId=checked["validationId"])
            assert "error" not in restored, restored

            reopened = rpc("open", path=str(demo))
            session = reopened["sessionId"]
            assert rpc("review-status", sessionId=session)["validated"]
            shutil.copytree(demo / "people.lance", demo / "new_people.lance")
            reopened = rpc("open", path=str(demo))
            session = reopened["sessionId"]
            status = rpc("review-status", sessionId=session)
            assert status["newTables"] == ["new_people"] and status["validated"], status
            checked = rpc("review-validate", sessionId=session, requestId="validate-exclusion", mapping=mapping)
            assert checked.get("validationId"), checked
            # Changing the directory after validation must invalidate acceptance.
            shutil.copytree(demo / "people.lance", demo / "later_people.lance")
            stale = rpc("review-accept", sessionId=session, validationId=checked["validationId"])
            assert "changed" in stale.get("error", ""), stale
            shutil.rmtree(demo / "later_people.lance")
            accepted = rpc("review-accept", sessionId=session, validationId=checked["validationId"])
            assert "error" not in accepted, accepted
            reopened = rpc("open", path=str(demo))
            assert rpc("review-status", sessionId=reopened["sessionId"])["newTables"] == []
            assert rpc("review-accept", sessionId=session, validationId=checked["validationId"]).get("error")
            assert not descriptor.exists()
            print("Graph review HTTP smoke passed: discovery, validation, acceptance, keyless queries, records, reopen, new tables, exclusions, stale receipts, concurrent records, project result retention, portable review, rename protection, detached publications and explicit warnings.")
        finally:
            if os.name != "nt":
                os.killpg(process.pid, signal.SIGTERM)
            else:
                process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


if __name__ == "__main__":
    main()
