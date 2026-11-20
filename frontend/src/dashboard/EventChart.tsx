import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Period } from "./contracts";
import { utc } from "./components";

export default function EventChart({ period }: { period: Period }) {
  return <div className="event-chart" aria-label="Gráfico de eventos por intervalo UTC">
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <BarChart data={period.items} accessibilityLayer margin={{ top: 16, right: 16, bottom: 8, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="start" tickFormatter={value => utc(String(value))} minTickGap={40} tick={{ fontSize: 12 }} />
        <YAxis allowDecimals={false} width={45} />
        <Tooltip labelFormatter={value => `${utc(String(value))} UTC (início)`} />
        <Bar dataKey="count" name="Eventos" fill="var(--accent)" isAnimationActive={false} maxBarSize={44} />
      </BarChart>
    </ResponsiveContainer>
  </div>;
}
