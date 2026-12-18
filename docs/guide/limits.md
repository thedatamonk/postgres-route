# Accuracy and limits

What you see are real events from a real Postgres. But the setup differs from a normal server in a few ways, and some things are worked out rather than measured.

## Times are longer than normal

Watching costs time. In our test, tracing made a full scan of `users` about 44% slower: 170 ms became 245 ms. Short queries on warm pages have fewer events and lose less.

Use the times to compare runs inside this tool. Do not compare them with another server.

## Settings that differ from a normal Postgres

| Setting | Here | Why |
|---|---|---|
| `shared_buffers` | 32 MB | So that `users` does not fit and you can watch pages come and go. The default is 128 MB. |
| [`io_method`](https://www.postgresql.org/docs/current/runtime-config-resource.html#GUC-IO-METHOD) | `sync` | So that your session does its own file reads. By default, Postgres 19 gives reads to helper processes, which the tracer does not follow. |
| Parallel query | off for your session | Same reason: parallel workers are separate processes. |

## What is worked out, not measured

- **Why a page left the buffer pool.** Postgres has no trace point for it. If your query loaded a page into the same buffer, the tool says your query did it.
- **Readahead.** Linux does not report it. The tool calls it readahead if a page showed up in the Linux cache while your query was reading the same file.
- **Disk or Linux cache.** A file read looks the same in both cases. The *before* row of the OS page cache tells you whether the page was there already.

## The Linux cache is Docker's

On a Mac, Docker runs a small Linux machine. The OS page cache you see belongs to that machine, and macOS has its own cache below it. So "not in the Linux cache" does not always mean a real disk was involved. **Drop caches** empties the cache of that whole Linux machine, so other containers may be slower for a moment.

## The page inspector shows the present

Maps, timeline and WAL belong to the saved run. The page inspector reads the page *now*. Some column types, such as `numeric`, are shown as raw bytes. For index types other than B-tree, it shows only the page header.

## Other limits

- A statement may run for 60 seconds at most.
- One request at a time.
- Only the first 200 result rows, 5,000 WAL records and 250,000 trace events of a run are kept. The app says so when WAL records or events were cut.
- If your SQL leaves a transaction open, the tool commits it right after the run.
- Only SQL you run in the workbench is traced, not what the [Data tab](./data.md) reads or other programs do.

> [!WARNING]
> **Keep it on your own machine.** There is no login, and your SQL runs with full rights. The ports are open only to your own computer. Do not change that.
