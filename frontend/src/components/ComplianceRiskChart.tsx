import { useId } from "react";
import {
  Bar,
  BarChart,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Empty } from "./ui";
import { RISK_ORDER, riskMeta, type Tone } from "../utils/risk";

type RiskData = {
  name: string;
  value: number;
};

type Props = {
  data: RiskData[];
};

interface Row {
  key: string;
  label: string;
  value: number;
  fill: string;
  order: number;
}

// Theme tokens as CSS variables, so the bars follow light and dark mode.
const TONE_FILL: Record<Tone, string> = {
  danger: "rgb(var(--danger))",
  warn: "rgb(var(--warn))",
  ok: "rgb(var(--ok))",
  brand: "rgb(var(--brand))",
  neutral: "rgb(var(--line-strong))",
};

const ROW_HEIGHT = 44;

/** "High Risk" -> the high tier. Unknown names keep their own label, in grey, last. */
function toRows(data: RiskData[]): Row[] {
  return data
    .map((item) => {
      const meta = riskMeta(item.name.trim().split(/\s+/)[0]);
      return {
        key: item.name,
        label: meta?.label ?? item.name,
        value: item.value,
        fill: TONE_FILL[meta?.tone ?? "neutral"],
        order: meta ? RISK_ORDER.indexOf(meta.level) : RISK_ORDER.length,
      };
    })
    .sort((a, b) => a.order - b.order);
}

function share(value: number, total: number): number {
  return total > 0 ? Math.round((value / total) * 100) : 0;
}

export default function ComplianceRiskChart({ data }: Props) {
  const titleId = useId();
  const rows = toRows(data);
  const total = rows.reduce((sum, row) => sum + Math.max(0, row.value), 0);
  const hasRiskData = rows.some((row) => row.value > 0);
  const reduceMotion =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  return (
    <section aria-labelledby={titleId} className="border-t border-line pt-5">
      <h2 id={titleId} className="section-title">
        Systems by risk tier
      </h2>
      <p className="meta mt-0.5">
        How your AI systems split across the EU AI Act risk tiers.
      </p>

      {!hasRiskData ? (
        <div className="mt-4">
          <Empty
            title="No assessed systems yet"
            message="Once systems are classified, this shows how many sit in each risk tier."
          />
        </div>
      ) : (
        <>
          <div
            aria-hidden="true"
            className="mt-4"
            style={{ height: rows.length * ROW_HEIGHT + 8 }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                layout="vertical"
                data={rows}
                margin={{ top: 4, right: 40, bottom: 4, left: 0 }}
              >
                <XAxis type="number" hide allowDecimals={false} />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={104}
                  tickLine={false}
                  axisLine={{ stroke: "rgb(var(--line-strong))" }}
                  tick={{ fill: "rgb(var(--muted))", fontSize: 13 }}
                />
                <Tooltip
                  cursor={{ fill: "rgb(var(--surface-2))" }}
                  content={({ active, payload }) => {
                    const row = payload?.[0]?.payload as Row | undefined;
                    if (!active || !row) return null;
                    return (
                      <div className="rounded-md border border-line bg-surface px-3 py-2 text-[0.8125rem] text-ink">
                        <p className="font-medium">{row.label}</p>
                        <p className="text-muted">
                          {row.value} {row.value === 1 ? "system" : "systems"},{" "}
                          {share(row.value, total)}% of the total
                        </p>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="value"
                  barSize={20}
                  radius={[0, 4, 4, 0]}
                  isAnimationActive={!reduceMotion}
                >
                  {rows.map((row) => (
                    <Cell key={row.key} fill={row.fill} />
                  ))}
                  <LabelList
                    dataKey="value"
                    position="right"
                    offset={8}
                    fill="rgb(var(--ink))"
                    fontSize={13}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <table className="sr-only">
            <caption>AI systems by risk tier</caption>
            <thead>
              <tr>
                <th scope="col">Risk tier</th>
                <th scope="col">Systems</th>
                <th scope="col">Share</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.label}</th>
                  <td>{row.value}</td>
                  <td>{share(row.value, total)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
