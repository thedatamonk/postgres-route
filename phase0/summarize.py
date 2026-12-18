#!/usr/bin/env python3
"""Summarise a trace: page requests, hit/miss, and the file read behind each miss.

Usage: summarize.py trace.jsonl   (reads relations.txt from the same folder)
       summarize.py --selftest
A miss is matched to the last file_read by the same pid that covers its block and
falls between the page's buffer_read_start and buffer_read_done.
"""
import json, os, sys

SEGMENT_BLOCKS = 131072  # 1 GB segment / 8 KB
FIRST_USER_REL = 16384   # lower relfilenodes are system catalogs


def pages(events):
    """One dict per finished page request, in completion order."""
    started, reads, out = {}, {}, []
    for i, e in enumerate(events):
        key = (e["pid"], e.get("db"), e.get("rel"), e.get("fork"), e.get("block"))
        if e["ev"] == "buffer_read_start":
            started[key] = i
        elif e["ev"] == "file_read":
            reads.setdefault(e["pid"], []).append((i, e))
        elif e["ev"] == "buffer_read_done":
            since, read = started.pop(key, None), None
            if not e["found"] and since is not None:
                block = e["block"] % SEGMENT_BLOCKS
                for j, r in reversed(reads.get(e["pid"], [])):
                    if j < since:
                        break
                    if r["block_in_segment"] <= block < r["block_in_segment"] + r["blocks"]:
                        read = r
                        break
            out.append({**e, "read": read})
    return out


def counts(label, ps):
    misses = [p for p in ps if not p["found"]]
    matched = sum(p["read"] is not None for p in misses)
    print(f"{label}: {len(ps)} page requests, {len(ps) - len(misses)} hits, "
          f"{len(misses)} misses, {matched}/{len(misses)} misses matched to a file read")


def main(path):
    with open(path) as f:
        events = [json.loads(line) for line in f if line.startswith("{")]
    with open(os.path.join(os.path.dirname(path), "relations.txt")) as f:
        names = {int(p[1]): p[0] for p in (line.strip().split("|") for line in f) if len(p) == 3}
    ps = pages(events)
    user = [p for p in ps if p["rel"] >= FIRST_USER_REL]
    counts("system catalog", [p for p in ps if p["rel"] < FIRST_USER_REL])
    counts("user relations", user)
    reads = [e for e in events if e["ev"] == "file_read"]
    used = {id(p["read"]) for p in ps if p["read"]}
    print(f"file reads: {len(reads)} covering {sum(r['blocks'] for r in reads)} blocks, "
          f"{len(reads) - len(used)} not matched to any miss")
    if len(user) <= 50:
        print(f"{'page':<24}{'result':<8}file read")
        for p in user:
            r = p["read"]
            detail = f"{r['latency_ns'] / 1000:.1f} us, {r['blocks']} block(s)" if r else "-"
            if not p["found"] and not r:
                detail = "NO MATCH"
            page = f"{names.get(p['rel'], p['rel'])} block {p['block']}"
            print(f"{page:<24}{'hit' if p['found'] else 'miss':<8}{detail}")


def selftest():
    def buf(ev, block, **kw):
        return dict(pid=1, ev=ev, db=5, rel=16500, fork=0, block=block, **kw)
    read = dict(pid=1, ev="file_read", block_in_segment=7, blocks=2, latency_ns=10)
    ps = pages([
        read,  # before the request: must not match block 8's neighbour below
        buf("buffer_read_start", 7), buf("buffer_read_start", 8), {**read, "latency_ns": 20},
        buf("buffer_read_done", 7, found=0), buf("buffer_read_done", 8, found=0),
        buf("buffer_read_start", 7), buf("buffer_read_done", 7, found=1),
        buf("buffer_read_start", 8), buf("buffer_read_done", 8, found=0),
    ])
    assert [p["read"] and p["read"]["latency_ns"] for p in ps] == [20, 20, None, None]
    print("ok")


if __name__ == "__main__":
    selftest() if sys.argv[1:] == ["--selftest"] else main(sys.argv[1])
