# How it works

You do not need this page to use the tool. It is for when you wonder how it can know all this.

## The parts

```mermaid
flowchart TB
  W[Web app<br/>port 5173] --> B[Backend<br/>port 4000]
  B -- your SQL --> P[(Postgres 19)]
  B -- snapshots --> P
  B -- start and stop tracing --> A[Agent]
  B --> H[(Run history<br/>SQLite)]
  subgraph C[Postgres container]
    P
    A -- watches one session --> P
  end
```

- The **web app** draws what it gets. It does no measuring.
- The **backend** runs one request at a time, so nothing else disturbs the run.
- The **agent** sits next to Postgres and can see what Postgres cannot report itself: each event as it happens, and the Linux cache.

## One request, end to end

1. The agent starts the tracer on the session that will run your SQL. This takes about a second.
2. The backend takes a **snapshot**: what is in the buffer pool, what is in the Linux cache, and the current position in the WAL.
3. It runs your SQL once.
4. It takes a second snapshot and stops the tracer.
5. It puts the pieces together and saves the result in `data/traces.sqlite`.

The snapshots use a second connection, so they never show up in your trace.

## Where the events come from

The tracer is [bpftrace](https://github.com/bpftrace/bpftrace), a Linux tool that can watch a running program. It listens in two places:

- **Inside Postgres.** Postgres has built-in trace points for events like "buffer read started" and "WAL record inserted". They only exist if Postgres was compiled with them, so this tool compiles its own.
- **In Linux.** For file reads, it watches the system calls that Postgres uses to ask Linux for data.

## How the pieces are matched

- **A miss and its file read.** The read that covers the missing page and happened between the start and the end of the request for it.
- **A WAL record and your query.** The tracer notes the log position after each record your session writes. The same position identifies the record in [`pg_walinspect`](https://www.postgresql.org/docs/current/pgwalinspect.html).
- **The plan.** [`auto_explain`](https://www.postgresql.org/docs/current/auto-explain.html) logs the plan of the same run. Your query is not run a second time.

## How the labels are decided

The two snapshots show *that* a page changed. The trace tells *why*:

- **R, request:** the trace has an event that explains the change.
- **A, readahead:** the page appeared in the Linux cache, your query did not ask for it, but it did read other pages of the same file.
- **B, background:** nothing in the trace explains it.

**Postgres docs:** [dynamic tracing](https://www.postgresql.org/docs/current/dynamic-trace.html), [pg_buffercache](https://www.postgresql.org/docs/current/pgbuffercache.html), [pageinspect](https://www.postgresql.org/docs/current/pageinspect.html)

**Other sources:** [mincore](https://man7.org/linux/man-pages/man2/mincore.2.html) in the Linux manual, the call that says which parts of a file are cached
