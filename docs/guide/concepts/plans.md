# Query plans

**The problem.** SQL says *what* you want, not *how* to get it. There are usually several ways, and one can be a thousand times slower than another.

**The idea.** Before it runs your query, Postgres estimates the cost of the different ways and picks the cheapest. The chosen list of steps is the **plan**.

## An example

Find a user by email. There is no index on `email`, so the only way is to read the whole table:

```sql
SELECT * FROM users WHERE email = 'user_520@example.com'
```

Now add an index and run it again:

```sql
CREATE INDEX users_email_idx ON users (email)
```

| | Without the index | With it |
|---|---|---|
| Step | Seq Scan on `users` | Index Scan on `users_email_idx` |
| Pages missed | 10,301 | 6 |
| Time, cold | 139.8 ms | 7.05 ms |

Same question, same answer, another plan. **Reset data** removes the index again.

## Steps you will meet

- **Seq Scan**: read every page of the table.
- **Index Scan**: find the place in an index, then fetch the row.
- **Aggregate**: combine rows, for example to count them.
- **ModifyTable**: insert, update or delete the rows it is given.

## How to read it

Steps feed the step above them, so start at the bottom. Each step's time and page counts include the steps below it.

![The plan of the full count](../img/plan.png)

## Where you see it

The [plan tree](../views.md#plan-tree) shows the plan of the same run that you see in the timeline.

**Postgres docs:** [using EXPLAIN](https://www.postgresql.org/docs/current/using-explain.html), [auto_explain](https://www.postgresql.org/docs/current/auto-explain.html), which is where the tool gets the plan from
