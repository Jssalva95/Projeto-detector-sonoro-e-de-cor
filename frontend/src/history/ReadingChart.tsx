import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';
import type { Reading } from './contracts';
import { localTime } from './api';
export default function ReadingChart({ readings }: { readings: Reading[] }) {
  return <div className="event-chart" aria-label="Amplitude bruta por horário das leituras desta página">
    <ResponsiveContainer width="100%" height="100%" minWidth={0}><ScatterChart margin={{ top: 16, right: 16, bottom: 16, left: 0 }} accessibilityLayer>
      <CartesianGrid strokeDasharray="3 3" />
      <XAxis type="number" dataKey="time" domain={['dataMin','dataMax']} name="Horário" tickFormatter={v => localTime(new Date(Number(v)).toISOString())} minTickGap={60} />
      <YAxis type="number" dataKey="sound_amplitude" name="Amplitude bruta" width={65} domain={['auto','auto']} />
      <Tooltip formatter={(value, name) => [name === 'Horário' ? localTime(new Date(Number(value)).toISOString()) : value, name]} />
      <Scatter name="Leituras desta página" data={readings.map(r => ({ ...r, time: Date.parse(r.timestamp) }))} fill="var(--accent)" isAnimationActive={false} />
    </ScatterChart></ResponsiveContainer>
  </div>;
}
