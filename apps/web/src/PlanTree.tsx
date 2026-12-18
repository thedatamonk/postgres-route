import { num } from "./format.ts";
import { Learn } from "./Learn.tsx";

/** The fields we use from auto_explain's JSON. */
interface PlanNode {
  "Node Type": string;
  "Relation Name"?: string;
  "Index Name"?: string;
  "Actual Total Time"?: number;
  "Actual Rows"?: number;
  "Actual Loops"?: number;
  "Shared Hit Blocks"?: number;
  "Shared Read Blocks"?: number;
  "Shared Dirtied Blocks"?: number;
  Plans?: PlanNode[];
}

function Rows({ node, depth }: { node: PlanNode; depth: number }) {
  const loops = node["Actual Loops"] ?? 1;
  const on = node["Index Name"] ?? node["Relation Name"];
  return (
    <>
      <tr>
        <td style={{ paddingLeft: 12 + depth * 22 }}>
          {depth > 0 && <span className="branch" aria-hidden="true" />}
          {node["Node Type"]}{on && <> on <code>{on}</code></>}
        </td>
        <td>{((node["Actual Total Time"] ?? 0) * loops).toFixed(2)} ms</td>
        <td>{num((node["Actual Rows"] ?? 0) * loops)}</td>
        <td>{num(node["Shared Hit Blocks"] ?? 0)}</td>
        <td>{num(node["Shared Read Blocks"] ?? 0)}</td>
        <td>{num(node["Shared Dirtied Blocks"] ?? 0)}</td>
      </tr>
      {node.Plans?.map((child, i) => <Rows key={i} node={child} depth={depth + 1} />)}
    </>
  );
}

export function PlanTree({ plans }: { plans: unknown[] }) {
  if (plans.length === 0) return null;
  return (
    <section className="panel plan-panel">
      <h2>Plan <Learn page="concepts/plans" /></h2>
      <div className="scroll">
        <table className="plan">
          <thead><tr><th>Step</th><th>Time</th><th>Rows</th><th>Hit</th><th>Read</th><th>Dirtied</th></tr></thead>
          <tbody>{(plans as { Plan: PlanNode }[]).map((p, i) => <Rows key={i} node={p.Plan} depth={0} />)}</tbody>
        </table>
      </div>
      <p className="hint">Each step's time and page counts include the steps below it.</p>
    </section>
  );
}
