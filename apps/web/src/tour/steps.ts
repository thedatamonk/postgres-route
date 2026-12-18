// The guided tour: all of its text and what each step does. Edit it here.
//
// In the text, {misses} and the like are filled in from the run the step shows:
//   {hits} {misses} {fileReads} {walRecords} {duration} {poolPages}
// {packed.walRecords} takes the number from the run saved as "packed" instead.

/** Runs the tour makes and comes back to. */
export type RunName = "cold" | "warm" | "packed" | "spaced" | "scan";

export interface TourStep {
  title: string;
  /** CSS selector of the panel to highlight. */
  target: string;
  text: string;
  /** Docs page that explains more, see docs/guide. */
  learn: string;
  /** Which of the tour's runs to show. */
  shows?: RunName;
  /** Table or index to open in the cache maps. */
  map?: string;
  /** Select the page of this table that the shown run changed. */
  page?: string;
  /** Something to run, only when the learner clicks. Next stays off until it has run. */
  run?: {
    button: string;
    warning?: string;
    first?: "drop-caches" | "reset-data";
    sql: string;
    /** Replaces `text` once it has run. */
    after: string;
  };
}

const LOOKUP = "SELECT * FROM users WHERE id = 520";

export const steps: TourStep[] = [
  {
    title: "Type SQL, see what Postgres did",
    learn: "index",
    target: "aside",
    text: "You type SQL here and it runs on a real Postgres. While it runs, a tracer records every page Postgres touches. We call that a traced request. Each one is saved in the history below, so you can always come back to it.",
  },
  {
    title: "A cold lookup",
    learn: "concepts/buffer-pool",
    target: ".timeline",
    shows: "cold",
    text: "Postgres stores tables in pages of 8 KB and keeps recently used ones in memory, in its buffer pool. Let's empty that memory first, then look up one user. This shows the slowest case: nothing is ready yet.",
    run: {
      button: "Drop caches and run the lookup",
      first: "drop-caches",
      sql: LOOKUP,
      after: "Time runs from left to right. Each red line is a miss: a page Postgres needed that was not in its buffer pool. This lookup had {misses}. The bar below a miss is the file read that fetched the page, and a wider bar took longer. The grey lane is Postgres looking up its own notes about your tables.",
    },
  },
  {
    title: "The same story as a list",
    learn: "views#event-list",
    target: ".columns",
    shows: "cold",
    text: "Events of the same kind are folded into one line, so a big query stays readable. Find the line that starts with \"users block\" and open it, then click the miss inside. That is the page holding the row you asked for. The box on the right shows where that page was before and after.",
  },
  {
    title: "Two caches, not one",
    learn: "concepts/os-cache",
    target: ".maps",
    shows: "cold",
    map: "users_pkey",
    text: "Each square is one page of the index users_pkey, which Postgres used to find the row. Orange outlines mark the pages this lookup touched. Linux keeps its own cache below Postgres, and the squares marked A are pages it read ahead, guessing they would be needed soon. Pick \"users\" in the dropdown to see the table's page.",
  },
  {
    title: "The same lookup, now warm",
    learn: "tutorials/cold-and-warm",
    target: ".timeline",
    shows: "warm",
    text: "The pages are in memory now. Run exactly the same lookup again and compare.",
    run: {
      button: "Run it again",
      sql: LOOKUP,
      after: "This time: {hits} hits, {misses} misses and {fileReads} file reads. Blue lines are hits, pages that were already in the buffer pool. The query took {duration}, against {cold.duration} when it was cold. Keeping the right pages in memory is a large part of what makes a database fast.",
    },
  },
  {
    title: "An update on packed pages",
    learn: "concepts/mvcc",
    target: ".maps",
    shows: "packed",
    map: "users_pkey",
    text: "Postgres never overwrites a row: an UPDATE writes a new version of it. In the table users every page is full, so the new version has to go to another page. Let's see what that costs.",
    run: {
      button: "Reset data and run the update",
      warning: "This first reloads users, users_spaced and orders. Any changes you made to them are lost.",
      first: "reset-data",
      sql: "UPDATE users SET name = 'x' WHERE id = 520",
      after: "The row moved, so the index had to learn its new place. The red square is an index page that is now dirty: changed in memory, but not yet written to its file. The update also wrote {walRecords} records to the WAL, the log Postgres uses to recover after a crash.",
    },
  },
  {
    title: "The same update with room to spare",
    learn: "concepts/hot",
    target: ".maps",
    shows: "spaced",
    map: "users_spaced_pkey",
    text: "The table users_spaced has the same rows, but its pages are only 90% full. Now the new version can stay on the same page as the old one.",
    run: {
      button: "Run the update",
      sql: "UPDATE users_spaced SET name = 'x' WHERE id = 520",
      after: "No red square this time: the index did not change at all. Postgres calls this a HOT update. It wrote {walRecords} WAL records instead of {packed.walRecords}. This is why leaving some free space can help tables that are updated often.",
    },
  },
  {
    title: "Look inside the page",
    learn: "concepts/pages",
    target: ".inspector",
    shows: "spaced",
    page: "users_spaced",
    text: "This is the page the update changed. Click \"Read this page\" to see all its 8 KB, drawn to scale. Both versions of the row are there: the arrow goes from the old one to the new one. The old one is marked HEAP_HOT_UPDATED, and its ctid says where the new one is, so the index can keep pointing to the old place.",
  },
  {
    title: "Reading the whole table",
    learn: "concepts/ring-buffer",
    target: ".maps",
    shows: "scan",
    map: "users",
    text: "Counting all users means reading every page of the table. The table is bigger than the buffer pool, so you might expect it to fill the pool completely. Let's empty both caches and see.",
    run: {
      button: "Drop caches and count all users",
      first: "drop-caches",
      sql: "SELECT count(*) FROM users",
      after: "The orange outline runs across the whole strip: every page was touched. But afterwards only {poolPages} pages of users are in the buffer pool. Postgres reuses a small ring of buffers for big scans, so one large query does not push out the pages everyone else needs. The Linux cache below has no such rule and fills up.",
    },
  },
  {
    title: "The plan, and where to go next",
    learn: "concepts/plans",
    target: ".plan-panel",
    shows: "scan",
    text: "Before running SQL, Postgres picks a plan: the steps it will take. Read it from the bottom up, and compare the pages read in each step with the timeline. From here, try your own SQL. A good start: SELECT * FROM orders WHERE user_id = 520, first cold, then again.",
  },
];
