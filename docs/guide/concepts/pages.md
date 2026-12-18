# Pages and files

**The problem.** A table can hold millions of rows. Reading or writing them one at a time from a file would be far too slow.

**The idea.** Work in fixed blocks. Postgres cuts every table and index into blocks of 8 KB, and always reads or writes a whole one. This block is called a **page**.

## An example

The `users` table has 1,000,000 rows in 10,300 pages, so about 97 rows per page. To show you one user, Postgres has to fetch the whole page that user is on, with about 96 others. The next query for one of those neighbours gets its page for free.

A page is named by its table and its position in the file, starting at 0: *`users` block 4*.

## What is inside a page

![A table page drawn to scale](../img/inspector-hot.png)

From left to right:

- **Header**, 24 bytes. Among other things it holds the position in the log of the last change to this page.
- **Line pointers**, 4 bytes each. A small numbered list that says where each row starts.
- **Free space** in the middle.
- **Rows**, filled in from the end of the page towards the middle.
- **Special space** at the very end. Table pages do not use it. Index pages keep links to their neighbours there.

A row's address is its page and its number in the list: `(4, 92)` is item 92 on block 4. Postgres calls this address a **ctid**. Indexes store ctids.

## Files next to the table

Each table has a main file and two small helpers:

- The **free space map** remembers which pages have room for new rows.
- The **visibility map** remembers which pages hold only rows that everyone can see.

You sometimes see them in the event list, as `users free space map block 2`.

## Where you see it

The [page inspector](../views.md#page-inspector) shows the inside of one page. The [cache maps](../views.md#cache-maps) show one square per page.

**Postgres docs:** [page layout](https://www.postgresql.org/docs/current/storage-page-layout.html), [file layout](https://www.postgresql.org/docs/current/storage-file-layout.html), [free space map](https://www.postgresql.org/docs/current/storage-fsm.html), [visibility map](https://www.postgresql.org/docs/current/storage-vm.html)
