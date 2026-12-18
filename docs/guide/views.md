# Reading the views

This page is about the **Workbench** tab. For the other one, see [browsing the data](./data.md).

Everything here describes one run: the one selected in the **History**. The views are linked. Select a page in one, and the others follow.

## Controls

| Button | What it does | What you lose |
|---|---|---|
| **Run and trace** | Runs your SQL once, traced. Changes are committed. | Nothing |
| **Drop caches** | Empties the buffer pool and the Linux cache, so the next run starts cold. | No data. Only the cached copies. |
| **Checkpoint** | Writes all dirty pages to their files. | Nothing |
| **Vacuum** | Cleans up dead row versions in all tables. | Only versions that nobody can see any more |
| **Reset data** | Reloads `users`, `users_spaced` and `orders`. | **Every change you made to these three tables**, and any index you added to them. It asks first. |

Checkpoint and Vacuum are traced too, so they appear in the history.

## Summary

The line of numbers at the top. It counts only pages of *your* tables and indexes. Postgres also looks up its own notes about your tables, in the **system catalog**. That work is counted separately in the line below.

## Timeline

![The timeline](./img/timeline-cold.png)

Time runs from left to right, and each lane shows one kind of work:

| Lane | What it shows |
|---|---|
| **Buffer pool** | Each page your query asked for. Red is a miss, blue is a hit, light blue is a new page added to the file. |
| **File reads** | Each time Postgres asked Linux for file contents. The width is the time it took. The number is how many pages it fed. |
| **WAL** | Each record written to the log. |
| **Flushes** | Dirty pages that *this session* had to write out itself. Usually empty: background processes do most of that. |
| **System catalog** | All work on Postgres's own tables, drawn quietly. |

With many events, the buffer pool lane switches to bars: the taller the bar, the more pages.

**To move around:** drag to zoom in, double-click to see everything again. With the keyboard, use the arrow keys, `+`, `-` and `0`. Hover for details, click to select.

## Event list

![The event list](./img/events.png)

The same events as text. Neighbouring events of the same kind are folded into one line: *users blocks 94 to 10,299* instead of ten thousand lines. Click a line to open it.

When you zoom the timeline, the list shows only that part. When you select a page in the maps, it shows only events about that page. **Show all events** brings the rest back.

## Cache maps

![The cache maps](./img/maps-lookup.png)

Two caches, before and after the run, for one table or index at a time. Pick it in the dropdown.

**The strips** show the whole file, block 0 on the left. The darker a cell, the more of its pages are cached. An orange outline means your query touched pages there. Click to zoom in.

**The squares** show 64 pages one by one:

| | Buffer pool | OS page cache |
|---|---|---|
| Grey | not cached | not cached |
| Blue | cached, clean | |
| Red | cached, dirty | |
| Green | | cached |

A letter means the page changed during the run, and says why:

| Letter | Meaning |
|---|---|
| **R** | Your request did it |
| **A** | Linux read it ahead |
| **B** | Something in the background, such as autovacuum or the checkpointer |

## Selected page

The page you clicked last: how often the run asked for it, and where it was before and after.

## Page inspector

![The page inspector](./img/inspector-hot.png)

The contents of the selected page, after you press **Read this page**. The bar is the 8 KB page, drawn to scale. Red items were changed by the run you are looking at. The triangle marks the selected item.

- **On a table page** each item is a row version, with the transactions that wrote and replaced it. An arrow goes from an old version to the newer one after a [HOT update](./concepts/hot.md).
- **On an index page** each item is a key and the place it points to. Click the place to go there.

Two things to remember:

- It shows the page **as it is now**, not as it was during the run. If the page changed since, it says so.
- Reading a page **loads it into the buffer pool**. Your next run may find it there. That is why it waits for a click.

## WAL panel

![The WAL panel](./img/wal-update.png)

Every log record from the run. **Bytes** is the size of the record, and **Page images** says how much of that is copies of whole pages. Click a record to select its page, or one of the pages on the right. Records written by other processes are marked *background*.

## Plan tree

![The plan tree](./img/plan.png)

The steps Postgres chose, with the real numbers from this run. Start at the bottom. **Hit** and **Read** are pages found in the buffer pool and pages that had to be fetched.

## Result

The first 200 rows of the last statement.
